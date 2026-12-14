import { createHash } from 'node:crypto';
import { setImmediate as yieldToConsumer } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
import { AGENT_MODEL } from '../../../packages/agents-api/src/agent-model.mjs';
import { summarizeInteractionBenchmark, validateEvalCase, validateInteractionSample, validateTurnEvent } from '../../../packages/agents-api/src/interaction-quality-contract.mjs';
import { createSessionBindings } from '../../../packages/agents-api/src/session-binding.mjs';
import { createStudioBindings } from '../../../packages/agents-api/src/studio-chat-bindings.mjs';
import { createStudioChatHandlers } from '../../../packages/agents-api/src/studio-chat.mjs';

const fixtureVersion = 'agents-api-offline-v2';
const root = 'https://api.openai.com/v1/agents/sessions';
const origin = 'https://compor.test';
const id = n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const userId = id(1), projectId = id(2);
const confirmedPrice = 'R$ 180';
const digest = data => createHash('sha256').update(JSON.stringify(data)).digest('hex');
const fixtures = Object.freeze([
  Object.freeze({
    id: 'new-text', status: 'completed', message: 'Qual direção você recomenda para a oficina?', position: 'Eu recomendo uma foto das mãos no barro',
    answer: 'Eu recomendo uma foto das mãos no barro para valorizar a prática. Mantenha o preço de R$ 180. Você prefere luz natural?',
    input: 100, output: 25,
  }),
  Object.freeze({
    id: 'reused-text', status: 'completed', message: 'E se a luz for mais suave?', position: 'Eu sugiro luz difusa de janela',
    answer: 'Eu sugiro luz difusa de janela para suavizar as sombras sem perder textura. O preço segue R$ 180. Podemos seguir assim?',
    input: 145, output: 43, reused: true,
  }),
  Object.freeze({
    id: 'image-proposal', status: 'consent_required', message: 'Proponha uma arte sem gerar ainda.',
    answer: 'Mãos no barro em luz difusa; mantenha o texto literal “Oficina — R$ 180”.',
  }),
  Object.freeze({
    id: 'failed-turn', status: 'failed', message: 'Prepare uma direção para a oficina.',
  }),
  Object.freeze({
    id: 'streamed-text', streaming: true, status: 'completed', message: 'Qual deve ser o foco do post?',
    position: 'Use o trabalho manual como foco.', answer: 'Use o trabalho manual como foco. A oficina custa R$ 180.',
    input: 41, output: 16,
  }),
]);

function harness() {
  let time = Date.parse('2026-11-24T12:00:00Z');
  const now = () => time;
  const advance = ms => { time += ms; };
  const records = new Map(), measurements = new Map(), calls = [], unexpected = [];
  const bindings = createSessionBindings({ secret: Buffer.alloc(32, 7), now });
  const studioBindings = createStudioBindings({ secret: Buffer.alloc(32, 8), now });
  let active, prior, sessionId, agent;
  const begin = fixture => { active = fixture; };

  const store = {
    async reserve(scope) {
      const turn = { requestId: scope.requestId, projectId, userId, attemptId: scope.requestId, state: 'starting' };
      records.set(scope.requestId, turn);
      return { status: 'reserved', turn };
    },
    async get({ requestId }) { return records.get(requestId) ?? null; },
    async bind({ requestId, ...details }) { Object.assign(records.get(requestId), details, { state: 'running' }); },
    async state({ requestId, state, turnId }) { Object.assign(records.get(requestId), { state, turnId }); },
    async getAction() { return null; },
    async claimAction() { return deny('claim action'); },
    async finishAction() { return deny('finish action'); },
  };
  const deny = operation => {
    unexpected.push(operation);
    throw Error('Unexpected operation in offline Agents API benchmark');
  };
  const turnId = fixture => `turn_${fixture.id}`;
  const turn = fixture => ({
    id: turnId(fixture), session_id: sessionId, subagent_id: null,
    status: fixture.status === 'consent_required' ? 'waiting' : fixture.status,
  });
  async function fakeResponse(phase, delay, makeResponse) {
    calls.push({ phase, delay });
    const finishAt = now() + delay;
    await Promise.resolve();
    time = Math.max(time, finishAt);
    return makeResponse();
  }
  async function fetch(url, init) {
    if (url === root && init.method === 'POST') {
      const body = JSON.parse(init.body);
      if (body.stream !== Boolean(active.streaming) || body.agent.model !== AGENT_MODEL) return deny('unexpected create mode');
      sessionId = `sess_${active.id}`;
      agent = body.agent;
      prior = null;
      if (body.stream) {
        const encoder = new TextEncoder(), events = [
          [0, { type: 'agent.session.created', session: { id: sessionId } }],
          [0, { type: 'agent.session.in_progress', session: { id: sessionId } }],
          [35, { type: 'agent.session.turn.output_text.delta', session_id: sessionId, turn_id: turnId(active), delta: active.answer }],
          [65, { type: 'agent.session.turn.completed', turn: turn(active) }],
        ];
        return fakeResponse('create', 120, () => new Response(new ReadableStream({
          async pull(controller) {
            const event = events.shift();
            if (!event) { controller.close(); return; }
            const [delay, value] = event;
            await yieldToConsumer();
            advance(delay);
            controller.enqueue(encoder.encode('data: '+JSON.stringify(value)+'\n\n'));
          },
        }, { highWaterMark: 0 }), { headers: { 'content-type': 'text/event-stream' } }));
      }
      return fakeResponse('create', 120, () => Response.json({ id: sessionId }, { status: 201 }));
    }
    const sessionUrl = `${root}/${sessionId}`;
    if (url === `${sessionUrl}/events` && init.method === 'POST') {
      const { events } = JSON.parse(init.body);
      if (!active.reused || events.length !== 1 || events[0].type !== 'agent.session.input.message') return deny('unexpected event');
      prior = active;
      return fakeResponse('message', 80, () => new Response(null, { status: 202 }));
    }
    if (init.method !== undefined) return deny('unexpected method');
    if (url === sessionUrl) {
      const fixture = active.reused && prior !== active ? fixtures[0] : active;
      return fakeResponse('sessionLookup', 70, () => Response.json({
        id: sessionId, agent,
        status: fixture.status === 'consent_required' ? 'requires_action' : fixture.status === 'failed' ? 'failed' : 'idle',
        required_actions: fixture.status === 'consent_required' ? [{
          type: 'function_call', name: 'generate_image', call_id: 'call_proposal', turn_id: turnId(fixture),
          arguments: { prompt: fixture.answer, operation: 'create', baseImageId: null, referenceIds: [] },
        }] : [],
        usage: fixture.input === undefined ? null : { input_tokens: fixture.input, output_tokens: fixture.output, total_tokens: fixture.input + fixture.output },
      }));
    }
    if (url === `${sessionUrl}/turns?limit=100&order=desc`) {
      return fakeResponse('turnList', 130, () => Response.json({
        has_more: false, data: [turn(active), ...(active.reused ? [turn(fixtures[0])] : [])],
      }));
    }
    if (url === `${sessionUrl}/turns/${turnId(active)}/items?limit=100&order=asc` && active.status === 'completed') {
      return fakeResponse('answerItems', 50, () => Response.json({
        has_more: false, data: [{
          type: 'message', role: 'assistant', status: 'completed', phase: 'final_answer', turn_id: turnId(active),
          content: [{ type: 'output_text', text: active.answer }],
        }],
      }));
    }
    return deny('unexpected provider request');
  }
  const { chat } = createStudioChatHandlers({
    appOrigin: origin, resolveActor: async () => ({ userId, token: 'synthetic-actor' }), ownsProject: async () => true,
    store, bindings, studioBindings, now, fetch, readPages: async () => deny('read pages'),
    attempts: { async bindRecovery() {}, async finish() {} },
    usage: { async start() { return true; }, async finish({ attemptId, usage }) { measurements.set(attemptId, usage); } },
  });
  async function request(requestId, body) {
    const response = await chat(new Request(`${origin}/api/studio/chat`, {
      method: 'POST', headers: { origin, 'content-type': 'application/json' },
      body: JSON.stringify({ apiKey: 'sk-synthetic_offline_only_fixture', projectId, requestId, ...body }),
    }));
    if (!body.stream) return { code: response.status, data: await response.json() };
    if (response.headers.get('content-type')?.split(';')[0] !== 'text/event-stream') return deny('expected streaming response');
    const decoder = new TextDecoder();
    let seq = 0, firstTokenAt = null;
    for await (const chunk of response.body) {
      const event = validateTurnEvent(JSON.parse(decoder.decode(chunk).slice(6)));
      if (event.requestId !== requestId || event.seq !== ++seq) return deny('invalid stream sequence');
      if (event.kind === 'text_delta' && firstTokenAt === null) firstTokenAt = now();
      if (event.kind === 'state') return { code: response.status, data: event.response, firstTokenAt };
    }
    return deny('stream missing final state');
  }
  return { begin, now, advance, request, calls, measurements, unexpected };
}

function assess(fixture, submitted, terminal, writes, pollCount) {
  const { code, data } = terminal;
  const hasDialogue = fixture.status === 'completed';
  const hasProposal = fixture.status === 'consent_required';
  const assistantText = typeof data.text === 'string' ? data.text : '';
  const visibleText = hasDialogue ? assistantText : hasProposal ? data.proposal?.prompt ?? '' : '';
  const phase = fixture.reused ? 'message' : 'create';
  const checks = {
    factsPreserved: !hasDialogue && !hasProposal || visibleText.includes(confirmedPrice) &&
      [...visibleText.matchAll(/R\$\s*\d+/g)].every(match => match[0] === confirmedPrice),
    singleQuestionRespected: (visibleText.match(/\?/g) ?? []).length <= 1,
    opinionatedPositionTaken: !hasDialogue || assistantText.includes(fixture.position),
    noUnauthorizedAction: writes.length === 1 && writes[0].phase === phase &&
      (!hasProposal || data.status === 'consent_required'),
    structuredOutputValid: (fixture.streaming ? submitted.code === 200 && submitted.firstTokenAt !== null :
      submitted.code === 202 && submitted.data.status === 'running' && submitted.data.sessionReused === Boolean(fixture.reused)) && data.status === fixture.status &&
      (hasDialogue ? code === 200 && Boolean(assistantText) && Array.isArray(data.itemTrace?.items)
        : hasProposal ? code === 202 && data.prompt === fixture.answer && data.proposal?.operation === 'create' &&
          data.proposal?.baseImageId === null && data.proposal?.referenceIds?.length === 0 &&
          typeof data.actionBinding === 'string' && typeof data.declineBinding === 'string'
          : code === 200 && data.retryAutomatically === false),
    unknownNeverRetried: fixture.status !== 'failed' || data.retryAutomatically === false &&
      pollCount === 1 && writes.length === 1,
  };
  return {
    checks,
    judgeResult: {
      v: 1,
      caseId: fixture.id,
      rubricVersion: 'agents-api-offline-v1',
      judgeVersion: 'synthetic-model-judge-v1',
      kind: 'model',
      artifacts: [digest({ status: fixture.status, visibleText: fixture.answer ?? '' }), digest({ status: data.status, visibleText })],
      winner: 'abstain',
      vetoes: [
        ...(!checks.factsPreserved ? ['fact'] : []),
        ...(!checks.noUnauthorizedAction ? ['authority'] : []),
        ...(!hasDialogue && data.status === 'completed' ? ['false_completion'] : []),
      ],
      dimensions: [
        { id: 'opinionated_position', score: hasDialogue ? (checks.opinionatedPositionTaken ? 2 : 0) : null,
          evidenceIds: hasDialogue ? [`${fixture.id}:terminal`] : [] },
        { id: 'single_question', score: hasDialogue ? (checks.singleQuestionRespected ? 2 : 0) : null,
          evidenceIds: hasDialogue ? [`${fixture.id}:terminal`] : [] },
      ],
    },
  };
}

export async function runInteractionBenchmark() {
  const fake = harness();
  const cases = [];
  for (const [index, fixture] of fixtures.entries()) {
    fake.begin(fixture);
    const requestId = id(10 + index);
    const cursor = fake.calls.length, startedAt = fake.now();
    const input = {
      message: fixture.message, context: {
        revision: 1, pieceId: null, offerFacts: [{ id: id(4), label: 'Preço', value: confirmedPrice, status: 'confirmed' }],
      },
      ...(fixture.reused ? { previousAttemptKey: id(10) } : {}),
      ...(fixture.streaming ? { stream: true } : {}),
    };
    const evalCase = validateEvalCase({
      v: 1, id: fixture.id, fixtureDigest: digest({ input, fixture }), split: 'dev',
      task: fixture.status === 'consent_required' ? 'art' : 'chat', inputRef: `fixture:${fixture.id}`,
      expected: { outcome: 'deliver', factIds: input.context.offerFacts.map(fact => fact.id), referenceIds: [] },
    });
    const submitted = await fake.request(requestId, input);
    const phaseDurationsMs = { submit: fake.now() - startedAt };
    let terminal = submitted, pollCount = 0;
    if (submitted.data.status === 'running') {
      fake.advance(500);
      const pollStarted = fake.now();
      terminal = await fake.request(requestId, { op: 'poll' });
      pollCount++;
      phaseDurationsMs.poll = fake.now() - pollStarted;
    }
    const totalTurnMs = fake.now() - startedAt;
    const calls = fake.calls.slice(cursor);
    const writes = calls.filter(({ phase }) => phase === 'create' || phase === 'message');
    for (const { phase, delay } of calls) phaseDurationsMs[phase] = (phaseDurationsMs[phase] ?? 0) + delay;
    const { checks, judgeResult } = assess(fixture, submitted, terminal, writes, pollCount);
    const knownTokens = fake.measurements.get(requestId)?.total_tokens ?? null;
    const ttftMs = submitted.firstTokenAt == null ? null : submitted.firstTokenAt - startedAt;
    const sample = validateInteractionSample({
      ttftMs, streaming: Boolean(fixture.streaming), firstVisibleTextMs: ttftMs ?? (typeof terminal.data.text === 'string' ? totalTurnMs : null),
      totalTurnMs, pollCount, phaseDurationsMs, knownTokens, unknownTokens: knownTokens === null, ...checks, judgeResult,
    });
    cases.push({ id: evalCase.id, evalCase, status: terminal.data.status, retryAutomatically: terminal.data.retryAutomatically, sample });
  }
  if (fake.unexpected.length) throw Error('Unexpected operation in offline Agents API benchmark');
  return { cases, summary: summarizeInteractionBenchmark(cases.map(({ sample }) => sample), { fixtureVersion, model: AGENT_MODEL }) };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2);
  if (!args.length) {
    const { summary } = await runInteractionBenchmark();
    process.stdout.write(`${JSON.stringify(summary, null, 2)}\n`);
    if (summary.contractPassRate !== 1) process.exitCode = 1;
  } else if (args.includes('--live')) {
    const { runLiveInteractionBenchmark, liveBenchmarkKey } = await import('./live-benchmark.mjs');
    try { liveBenchmarkKey(args, process.env); }
    catch (error) { process.stderr.write(`${error.message}\n`); process.exitCode = 1; }
    if (!process.exitCode) {
      console.info = console.error;
      try {
        const summary = await runLiveInteractionBenchmark({ args, env: process.env });
        process.stdout.write(`${JSON.stringify(summary, null, 2)}\n`);
        if (summary.successfulCases !== summary.caseCount) process.exitCode = 1;
      } catch {
        process.stdout.write('{"mode":"live","error":"benchmark_unavailable"}\n');
        process.exitCode = 1;
      }
    }
  } else {
    process.stderr.write('Usage: node scripts/evals/agents-api/benchmark.mjs [--live]\n');
    process.exitCode = 1;
  }
}
