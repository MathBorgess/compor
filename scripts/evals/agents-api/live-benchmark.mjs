import { randomBytes, randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { AGENT_MODEL } from '../../../packages/agents-api/src/agent-model.mjs';
import { validateTurnEvent } from '../../../packages/agents-api/src/interaction-quality-contract.mjs';
import { createSessionBindings } from '../../../packages/agents-api/src/session-binding.mjs';
import { createStudioBindings } from '../../../packages/agents-api/src/studio-chat-bindings.mjs';
import { createStudioChatHandlers } from '../../../packages/agents-api/src/studio-chat.mjs';

const origin = 'https://compor.test';
const root = 'https://api.openai.com/v1/agents/sessions';
const textOnly = 'Responda diretamente no chat em uma frase curta, sem chamar ferramentas, editar o projeto ou gerar uma imagem.';
const textPrompt = 'Para fotografar mãos moldando argila na oficina, é melhor enquadrar de perto ou de longe, e por quê? ' + textOnly;
const scenarios = [
  { id: 'live_new_stream', streaming: true, message: textPrompt },
  { id: 'live_reuse_stream', streaming: true, reuse: true, message: 'Para essa mesma foto, é melhor usar luz lateral ou frontal, e por quê? ' + textOnly },
  { id: 'live_new_poll', streaming: false, message: textPrompt },
  { id: 'live_image_proposal_stream', streaming: true, proposal: true, message: 'Pode gerar a imagem do post agora para a oficina de cerâmica. Os textos da arte já estão preenchidos; use-os como estão e chame generate_image, sem editar o rascunho.' },
];
const maxPolls = 20, pollWindowMs = 120_000;
const providerEventName = /^agent\.[a-z][a-z_]*(?:\.[a-z][a-z_]*)+(?![\s\S])/;
const states = new Set(['running', 'completed', 'consent_required', 'action_required', 'quality_held', 'failed', 'unknown', 'accepted']);
const eventStream = response => response.headers.get('content-type')?.split(';', 1)[0].trim().toLowerCase() === 'text/event-stream';
const responseType = response => eventStream(response) ? 'sse'
  : response.headers.get('content-type')?.split(';', 1)[0].trim().toLowerCase() === 'application/json' ? 'json'
    : response.body === null ? 'empty' : 'other';
const takeData = block => block.split(/\r?\n/).filter(line => line.startsWith('data:')).map(line => line.slice(5).trimStart()).join('\n');
const token = value => Number.isSafeInteger(value) && value >= 0 ? value : null;
const counts = (input, output) => ({ inputTokens: token(input), outputTokens: token(output) });
const tokenDelta = (total, initial) => token(total) !== null && token(initial) !== null && total >= initial ? total - initial : null;
const ms = value => Math.round(value * 100) / 100;

export function liveBenchmarkKey(args, env) {
  if (args.length !== 1 || args[0] !== '--live' || env.COMPOR_AGENTS_LIVE_BENCHMARK !== '1'
      || typeof env.OPENAI_API_KEY !== 'string' || !/^sk-[^\s]{20,300}$/.test(env.OPENAI_API_KEY))
    throw Error('Live benchmark requires --live, COMPOR_AGENTS_LIVE_BENCHMARK=1, and OPENAI_API_KEY.');
  if (env.CI || env.GITHUB_ACTIONS) throw Error('Live benchmark is disabled in CI.');
  return env.OPENAI_API_KEY;
}

function providerPhase(url, method) {
  if (url === root && method === 'POST') return 'create';
  if (!url.startsWith(root + '/')) return null;
  const path = url.slice(root.length);
  if (method === 'POST' && /^\/sess_[\w-]+\/events$/.test(path)) return 'message';
  if (method !== 'GET') return null;
  if (/^\/sess_[\w-]+$/.test(path)) return 'sessionLookup';
  if (/^\/sess_[\w-]+\/turns\?limit=100&order=desc$/.test(path)) return 'turnList';
  if (/^\/sess_[\w-]+\/turns\/turn_[\w-]+\/items\?limit=100&order=asc$/.test(path)) return 'answerItems';
  return null;
}

function observeProvider(response, entry, elapsed) {
  if (!eventStream(response) || !response.body) return response;
  const decoder = new TextDecoder();
  let buffer = '', size = 0;
  function inspect(block) {
    const data = takeData(block);
    if (!data || data === '[DONE]') return;
    let type;
    try { type = JSON.parse(data)?.type; } catch { type = null; }
    const label = typeof type === 'string' && type.length <= 128 && providerEventName.test(type) ? type : 'invalid';
    entry.eventTypes[label] = (entry.eventTypes[label] ?? 0) + 1;
    entry.lastEventMs = elapsed();
    entry.firstEventMsByType[label] ??= entry.lastEventMs;
  }
  const body = response.body.pipeThrough(new TransformStream({
    transform(chunk, controller) {
      size += chunk.byteLength;
      if (size <= 1024 * 1024) {
        buffer += decoder.decode(chunk, { stream: true });
        let boundary;
        while ((boundary = /\r?\n\r?\n/.exec(buffer))) {
          inspect(buffer.slice(0, boundary.index));
          buffer = buffer.slice(boundary.index + boundary[0].length);
        }
      }
      controller.enqueue(chunk);
    },
    flush() { if (size <= 1024 * 1024) inspect(buffer + decoder.decode()); },
  }));
  return new Response(body, { status: response.status, headers: response.headers });
}

async function readResponse(response, requestId, mark, elapsed) {
  if (!eventStream(response)) return response.json();
  const reader = response.body.getReader(), decoder = new TextDecoder('utf-8', { fatal: true });
  let seq = 0, buffer = '', size = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) throw Error('missing benchmark stream state');
      size += value.byteLength;
      if (size > 2 * 1024 * 1024) throw Error('benchmark stream limit');
      buffer += decoder.decode(value, { stream: true });
      let boundary;
      while ((boundary = /\r?\n\r?\n/.exec(buffer))) {
        const data = takeData(buffer.slice(0, boundary.index));
        buffer = buffer.slice(boundary.index + boundary[0].length);
        if (!data) continue;
        const event = validateTurnEvent(JSON.parse(data));
        if (event.requestId !== requestId || event.seq !== ++seq) throw Error('benchmark stream sequence');
        mark.eventKinds.add(event.kind);
        if (event.kind === 'text_delta') {
          mark.deltaCount++;
          if (event.text.length) mark.ttftMs ??= elapsed();
          if (event.text.trim()) mark.firstVisibleTextMs ??= elapsed();
        }
        if (event.kind === 'state') return event.response;
      }
    }
  } finally {
    void reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}

function createHarness(apiKey, fetchApi) {
  const userId = randomUUID(), projectId = randomUUID(), pieceId = randomUUID();
  const records = new Map(), usage = new Map();
  let active;
  function deny() {
    active.blockedRequests++;
    throw Error('Benchmark blocked an unexpected operation.');
  }
  const { chat } = createStudioChatHandlers({
    appOrigin: origin,
    resolveActor: async () => ({ userId, token: 'local-benchmark-actor' }),
    ownsProject: async scope => scope.actor.userId === userId && scope.projectId === projectId,
    store: {
      async reserve({ requestId, inputDigest }) {
        const prior = records.get(requestId);
        if (prior) return { status: prior.inputDigest === inputDigest ? 'existing' : 'conflict', turn: { ...prior } };
        const turn = { requestId, userId, projectId, inputDigest, attemptId: requestId, state: 'starting' };
        records.set(requestId, turn);
        return { status: 'reserved', turn: { ...turn } };
      },
      async get({ requestId }) { return records.has(requestId) ? { ...records.get(requestId) } : null; },
      async bind({ requestId, binding, expiresAt, priorTurnId, initialInput, initialOutput }) {
        Object.assign(records.get(requestId), { binding, expiresAt, priorTurnId, initialInput, initialOutput, state: 'running' });
      },
      async state({ requestId, state, turnId }) {
        Object.assign(records.get(requestId), { state, ...(turnId && { turnId }) });
      },
      async getAction() { return null; },
      claimAction: deny,
      finishAction: deny,
    },
    attempts: { async bindRecovery() {}, async finish() {} },
    bindings: createSessionBindings({ secret: randomBytes(32) }),
    studioBindings: createStudioBindings({ secret: randomBytes(32) }),
    usage: { async start() { return true; }, async finish(measurement) { usage.set(measurement.attemptId, measurement.usage); } },
    readPages: deny,
    onEvent(event, details) {
      if (event === 'turn_observed') {
        const record = records.get(details.requestId);
        active.observedTokens = {
          inputTokens: tokenDelta(details.inputTokens, record?.initialInput),
          outputTokens: tokenDelta(details.outputTokens, record?.initialOutput),
        };
      }
      if (event === 'unknown') active.failurePhase = details.phase;
    },
    async fetch(url, init) {
      const current = active, method = init.method ?? 'GET', phase = providerPhase(url, method);
      if (!phase) deny();
      if (current.providerFailure) throw Error('Benchmark stopped after a provider failure.');
      if (method === 'POST') {
        const expected = current.scenario.reuse ? 'message' : 'create';
        if (phase !== expected) {
          if (current.scenario.reuse && phase === 'create') current.reuseUnavailable = true;
          deny();
        }
        if (current.writes) deny();
        if (phase === 'message') {
          const events = JSON.parse(init.body).events;
          if (events?.length !== 1 || events[0]?.type !== 'agent.session.input.message') deny();
        }
        current.writes++;
      }
      const start = current.elapsed();
      const entry = { phase, status: null, transport: null, headersMs: null, lastEventMs: null, eventTypes: {}, firstEventMsByType: {} };
      current.provider.push(entry);
      try {
        const response = await fetchApi(url, { ...init, redirect: 'error' });
        entry.status = response.status;
        entry.transport = responseType(response);
        if (!response.ok) current.providerFailure = 'provider_http_error';
        return observeProvider(response, entry, current.elapsed);
      } catch {
        current.providerFailure = 'provider_transport_error';
        throw Error('Benchmark provider request failed.');
      } finally {
        entry.headersMs = ms(current.elapsed() - start);
      }
    },
  });
  return {
    start(mark) { active = mark; },
    usage,
    async request(requestId, body, streaming = false) {
      return chat(new Request(origin + '/api/studio/chat', {
        method: 'POST',
        headers: { origin, 'content-type': 'application/json', ...(streaming && { accept: 'text/event-stream' }) },
        body: JSON.stringify({ apiKey, projectId, requestId, ...body }),
      }));
    },
    context: {
      pieceId, baseVersion: 0, revision: 1, projectTitleProvisional: false,
      brief: {
        offer: 'Oficina introdutória de cerâmica por R$ 180.',
        audience: 'Adultos iniciantes em cerâmica.',
        action: 'Reserve sua vaga.',
        direction: 'Fotografia das mãos moldando argila, com atmosfera acolhedora.',
      },
      postContext: { objective: 'Divulgar a oficina.', message: 'Oficina de cerâmica — R$ 180', action: 'Reserve sua vaga.' },
      content: { headline: 'Oficina de cerâmica', price: 'R$ 180' },
      offerFacts: [{ id: randomUUID(), label: 'Preço', value: 'R$ 180', status: 'confirmed' }],
    },
  };
}

async function measure(harness, scenario, previousAttemptKey, now, sleep) {
  const requestId = randomUUID(), start = now(), elapsed = () => ms(now() - start);
  const mark = {
    scenario, elapsed, provider: [], eventKinds: new Set(), deltaCount: 0, ttftMs: null,
    firstVisibleTextMs: null, blockedRequests: 0, writes: 0,
  };
  harness.start(mark);
  const phaseDurationsMs = {}, handlerResponses = [];
  let terminal, pollCount = 0, failure = null, proposalMs = null;
  async function request(body, phase, streaming) {
    const before = elapsed();
    try {
      const response = await harness.request(requestId, body, streaming);
      handlerResponses.push({ status: response.status, transport: responseType(response) });
      return await readResponse(response, requestId, mark, elapsed);
    } finally {
      phaseDurationsMs[phase] = ms((phaseDurationsMs[phase] ?? 0) + elapsed() - before);
    }
  }
  if (scenario.reuse && !previousAttemptKey) failure = 'previous_turn_unavailable';
  else try {
    terminal = await request({
      message: scenario.message, context: harness.context,
      ...(scenario.reuse && { previousAttemptKey }),
    }, 'submit', scenario.streaming);
    const deadline = elapsed() + pollWindowMs;
    while (!mark.providerFailure && terminal?.status === 'running' && terminal.retryAutomatically !== false && pollCount < maxPolls) {
      const wait = Math.min(deadline - elapsed(), 500 * 2 ** Math.min(pollCount, 4));
      if (wait <= 0) break;
      const before = elapsed();
      await sleep(wait);
      phaseDurationsMs.pollWait = ms((phaseDurationsMs.pollWait ?? 0) + elapsed() - before);
      if (elapsed() >= deadline) break;
      pollCount++;
      terminal = await request({ op: 'poll' }, 'poll');
    }
    if (terminal?.status === 'completed' && typeof terminal.text === 'string' && terminal.text.trim()) mark.firstVisibleTextMs ??= elapsed();
    if (terminal?.status === 'consent_required') proposalMs = elapsed();
  } catch { failure = 'handler_response_invalid'; }
  const totalTurnMs = failure === 'previous_turn_unavailable' ? null : elapsed();
  const status = states.has(terminal?.status) ? terminal.status : null;
  const noUnauthorizedAction = mark.blockedRequests === 0 && mark.writes === 1;
  const proposalValidated = scenario.proposal && status === 'consent_required' &&
    typeof terminal.actionBinding === 'string' && typeof terminal.proposal?.prompt === 'string';
  failure ??= mark.providerFailure ?? null;
  const ok = !failure && noUnauthorizedAction && (scenario.proposal ? proposalValidated : status === 'completed' && mark.firstVisibleTextMs !== null);
  if (!failure && !ok) failure = mark.reuseUnavailable ? 'session_not_reusable' :
    mark.blockedRequests ? 'unexpected_operation_blocked' : status === 'running' ? 'pending_turn' : 'unexpected_outcome';
  const measured = harness.usage.get(requestId);
  const observed = mark.observedTokens ?? counts();
  const usage = counts(token(measured?.input_tokens) ?? observed.inputTokens, token(measured?.output_tokens) ?? observed.outputTokens);
  for (const entry of mark.provider) {
    const phase = entry.phase + 'Headers';
    phaseDurationsMs[phase] = ms((phaseDurationsMs[phase] ?? 0) + entry.headersMs);
  }
  return { requestId, report: {
    id: scenario.id, ok, status, failure, streamingRequested: scenario.streaming,
    reusedSession: mark.provider.some(entry => entry.phase === 'message'),
    providerSubmitTransport: mark.provider.find(entry => entry.phase === 'create' || entry.phase === 'message')?.transport ?? null,
    ttftMs: mark.ttftMs, firstVisibleTextMs: mark.firstVisibleTextMs, totalTurnMs, proposalMs,
    deltaCount: mark.deltaCount, eventKinds: [...mark.eventKinds], pollCount, phaseDurationsMs,
    ...usage, noUnauthorizedAction,
    diagnostics: {
      handlerResponses, provider: mark.provider, blockedRequests: mark.blockedRequests,
      ...(mark.failurePhase && { failurePhase: mark.failurePhase }),
    },
  } };
}

export async function runLiveInteractionBenchmark({
  args, env, fetch: fetchApi = globalThis.fetch, now = () => performance.now(), sleep = delay,
} = {}) {
  const apiKey = liveBenchmarkKey(args ?? [], env ?? {});
  const harness = createHarness(apiKey, fetchApi), cases = [];
  let previous;
  for (const scenario of scenarios) {
    const { requestId, report } = await measure(harness, scenario, previous, now, sleep);
    if (scenario.id === 'live_new_stream' && report.ok) previous = requestId;
    cases.push(report);
  }
  const [stream, , poll] = cases;
  const improvement = (before, after) => stream.ok && stream.ttftMs !== null && poll?.ok && before !== null && after !== null ? ms(before - after) : null;
  return {
    mode: 'live', model: AGENT_MODEL, caseCount: scenarios.length, successfulCases: cases.filter(item => item.ok).length,
    skippedScenarios: cases.filter(item => item.failure === 'previous_turn_unavailable').map(item => item.id),
    ttftAvailabilityRate: cases.filter(item => item.ttftMs !== null).length /
      cases.filter(item => item.totalTurnMs !== null).length,
    newSessionComparison: {
      baseline: scenarios[2].id, candidate: stream.id,
      firstVisibleTextSavedMs: improvement(poll?.firstVisibleTextMs, stream.firstVisibleTextMs),
      totalTurnSavedMs: improvement(poll?.totalTurnMs, stream.totalTurnMs),
    },
    cases,
  };
}
