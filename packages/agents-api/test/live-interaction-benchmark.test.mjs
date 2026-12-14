import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { runLiveInteractionBenchmark } from '../../../scripts/evals/agents-api/live-benchmark.mjs';

const root = 'https://api.openai.com/v1/agents/sessions';
const args = ['--live'];
const key = 'sk-synthetic_benchmark_test_only';
const env = { COMPOR_AGENTS_LIVE_BENCHMARK: '1', OPENAI_API_KEY: key };
const cli = fileURLToPath(new URL('../../../scripts/evals/agents-api/benchmark.mjs', import.meta.url));

test('o modo real exige as três autorizações e recusa CI antes de chamar o provedor', async t => {
  const fetch = t.mock.method(globalThis, 'fetch', () => { throw Error('unexpected network'); });
  for (const options of [
    { args: [], env }, { args, env: { OPENAI_API_KEY: key } },
    { args, env: { COMPOR_AGENTS_LIVE_BENCHMARK: '1' } },
    { args, env: { ...env, CI: 'true' } },
  ]) await assert.rejects(runLiveInteractionBenchmark(options), /requires --live|disabled in CI/);
  assert.equal(fetch.mock.callCount(), 0);

  const offline = spawnSync(process.execPath, ['--permission', '--allow-fs-read=*', cli], { env, encoding: 'utf8' });
  assert.equal(offline.status, 0, offline.stderr);
  assert.equal(JSON.parse(offline.stdout).fixtureVersion, 'agents-api-offline-v2');
  const refused = spawnSync(process.execPath, ['--permission', '--allow-fs-read=*', cli, ...args], { env: {}, encoding: 'utf8' });
  assert.equal(refused.status, 1);
  assert.equal(refused.stdout, '');
  assert.match(refused.stderr, /requires --live/);
});

function fixtures({ firstAction = false, firstStatus, partialUsage = false } = {}) {
  let time = 0, reads = 0;
  const waits = [], writes = [], sessions = new Map();
  const sse = events => new Response(new ReadableStream({
    pull(controller) {
      const event = events.shift();
      if (!event) return controller.close();
      time += 40;
      controller.enqueue(new TextEncoder().encode('data: ' + JSON.stringify(event) + '\r\n\r\n'));
    },
  }, { highWaterMark: 0 }), { headers: { 'content-type': 'text/event-stream' } });
  const turn = (id, n, status = 'completed') => ({ id: 'turn_' + n, session_id: id, subagent_id: null, status });
  return {
    waits, writes, now: () => time, sleep: async ms => { waits.push(ms); time += ms; },
    async fetch(url, options) {
      time += 10;
      if (url === root && options.method === 'POST') {
        const body = JSON.parse(options.body);
        const id = 'sess_' + (sessions.size + 1), proposal = body.stream && sessions.size === 2;
        const action = firstAction && writes.length === 0;
        const input = JSON.parse(body.input[0].content[0].text);
        const first = turn(id, 1, proposal || action ? 'waiting' : 'completed');
        const required = action ? [{
          type: 'function_call', name: 'compor_contexto', call_id: 'call_context', turn_id: first.id,
          arguments: { projectId: input.projectId, requestId: input.requestId },
        }] : proposal ? [{
          type: 'function_call', name: 'generate_image', call_id: 'call_proposal', turn_id: first.id,
          arguments: { prompt: 'Mãos no barro — Oficina R$ 180', operation: 'create', baseImageId: null, referenceIds: [] },
        }] : [];
        sessions.set(id, { turns: [first], agent: body.agent, required, stream: body.stream });
        writes.push({ id, stream: body.stream, input: body.input });
        if (writes.length === 1 && firstStatus) return Response.json({ error: key }, { status: firstStatus });
        if (!body.stream) return Response.json({ id }, { status: 201 });
        return sse([
          { type: 'agent.session.created', session: { id } },
          { type: 'agent.session.turn.reasoning_summary.delta', delta: key },
          { type: 'agent.session.turn.' + key },
          { type: 'agent.session.turn.reasoning_summary.delta' },
          ...(!proposal ? [{ type: 'agent.session.turn.output_text.delta', session_id: id, turn_id: first.id, delta: 'Mãos no barro' }] : []),
          proposal || action ? { type: 'agent.session.requires_action', session: { id } } :
            { type: 'agent.session.turn.completed', turn: first },
        ]);
      }
      const [id, resource, turnId] = url.slice(root.length + 1).split('/');
      const session = sessions.get(id);
      if (resource === 'events' && options.method === 'POST') {
        const accept = new Headers(options.headers).get('accept');
        writes.push({ id, accept });
        session.turns.unshift(turn(id, 2));
        return Response.json({ accepted: true }, { status: 202 });
      }
      if (resource === undefined) {
        const n = session.turns.length;
        return Response.json({
          id, agent: session.agent, status: session.required.length ? 'requires_action' : 'idle',
          required_actions: session.required, usage: partialUsage && id === 'sess_1' && n === 1
            ? { input_tokens: 30 } : { input_tokens: 30 * n, output_tokens: 12 * n, total_tokens: 42 * n },
        });
      }
      if (resource === 'turns?limit=100&order=desc') {
        const data = !session.stream && reads++ < 4
          ? [{ ...session.turns[0], status: 'in_progress' }] : session.turns;
        return Response.json({ data, has_more: false });
      }
      if (resource === 'turns' && turnId) return Response.json({
        data: [{ type: 'message', role: 'assistant', status: 'completed', phase: 'final_answer', turn_id: turnId,
          content: [{ type: 'output_text', text: 'Enquadre as mãos no barro. Oficina R$ 180.' }] }],
        has_more: false,
      });
      assert.fail('unexpected fixture request');
    },
  };
}

test('mede deltas SSE, reuso em JSON, espera de polling e proposta sem executar ações', async () => {
  const fake = fixtures();
  const result = await runLiveInteractionBenchmark({ args, env, ...fake });
  const [stream, reuse, poll, image] = result.cases;
  assert.equal(result.successfulCases, 4, JSON.stringify(result));
  assert.deepEqual(result.skippedScenarios, []);
  assert.deepEqual(fake.writes.map(({ id, stream, accept }) => [id, stream, accept]), [
    ['sess_1', true, undefined], ['sess_1', undefined, 'text/event-stream'],
    ['sess_2', false, undefined], ['sess_3', true, undefined],
  ]);
  const input = write => JSON.parse(write.input[0].content[0].text);
  const { requestId: streamId, ...streamInput } = input(fake.writes[0]);
  const { requestId: pollId, ...pollInput } = input(fake.writes[2]);
  assert.notEqual(streamId, pollId);
  assert.deepEqual(streamInput, pollInput);
  assert.match(streamInput.message, /sem chamar ferramentas/);
  assert.equal(streamInput.context.projectTitleProvisional, false);
  assert.equal(stream.id, 'live_new_stream');
  assert.equal(stream.providerSubmitTransport, 'sse');
  assert.deepEqual(stream.eventKinds, ['progress', 'text_delta', 'state']);
  assert.equal(stream.deltaCount, 1);
  assert.equal(stream.inputTokens, 30);
  assert.equal(stream.outputTokens, 12);
  assert.ok(stream.ttftMs > 0 && stream.ttftMs === stream.firstVisibleTextMs && stream.totalTurnMs > stream.ttftMs);
  assert.deepEqual(stream.diagnostics.provider[0].eventTypes, {
    'agent.session.created': 1, 'agent.session.turn.reasoning_summary.delta': 2, invalid: 1,
    'agent.session.turn.output_text.delta': 1, 'agent.session.turn.completed': 1,
  });
  const timings = stream.diagnostics.provider[0].firstEventMsByType;
  assert.ok(timings['agent.session.turn.reasoning_summary.delta'] < timings['agent.session.turn.output_text.delta']);
  assert.ok(timings['agent.session.turn.output_text.delta'] <= stream.ttftMs);
  assert.equal(reuse.reusedSession, true);
  assert.equal(reuse.providerSubmitTransport, 'json');
  assert.equal(reuse.ttftMs, null);
  assert.equal(reuse.deltaCount, 0);
  assert.equal(reuse.inputTokens, 30);
  assert.equal(reuse.outputTokens, 12);
  assert.equal(reuse.pollCount, 0);
  assert.deepEqual(fake.waits, [500, 1000, 2000, 4000, 8000]);
  assert.equal(poll.phaseDurationsMs.pollWait, 15500);
  assert.equal(poll.pollCount, 5);
  assert.equal(poll.ttftMs, null);
  assert.equal(poll.totalTurnMs, poll.firstVisibleTextMs);
  assert.equal(result.newSessionComparison.firstVisibleTextSavedMs, poll.firstVisibleTextMs - stream.firstVisibleTextMs);
  assert.equal(image.status, 'consent_required');
  assert.equal(image.noUnauthorizedAction, true);
  assert.equal(image.firstVisibleTextMs, null);
  assert.equal(image.proposalMs, image.totalTurnMs);
  assert.match(input(fake.writes[3]).message, /^Pode gerar a imagem do post agora/);
  assert.equal(image.inputTokens, 30);
  assert.equal(image.outputTokens, 12);
  assert.doesNotMatch(JSON.stringify(result), /sk-|sess_1|R\$ 180|actionBinding/);
});

test('uso parcial de streaming preserva o delta conhecido e não divulga totais acumulados no reuso', async () => {
  const result = await runLiveInteractionBenchmark({ args, env, ...fixtures({ partialUsage: true }) });
  assert.equal(result.successfulCases, 4);
  const [stream, reuse] = result.cases;
  assert.equal(stream.inputTokens, 30);
  assert.equal(stream.outputTokens, null);
  assert.equal(reuse.inputTokens, 30);
  assert.equal(reuse.outputTokens, null);
});

for (const [label, options, status, http] of [
  ['ação inesperada', { firstAction: true }, 'action_required', 200],
  ['erro HTTP', { firstStatus: 403 }, 'failed', 403],
]) {
  test('mede os casos independentes após ' + label, async () => {
    const fake = fixtures(options);
    const result = await runLiveInteractionBenchmark({ args, env, ...fake });
    const [stream, reuse, poll, image] = result.cases;
    assert.equal(result.successfulCases, 2, JSON.stringify(result));
    assert.deepEqual(result.skippedScenarios, ['live_reuse_stream']);
    assert.equal(stream.status, status);
    assert.equal(stream.diagnostics.provider[0].status, http);
    assert.equal(stream.ttftMs === null, status === 'failed');
    assert.equal(reuse.failure, 'previous_turn_unavailable');
    assert.equal(reuse.totalTurnMs, null);
    assert.deepEqual(reuse.diagnostics.provider, []);
    assert.equal(poll.status, 'completed');
    assert.equal(image.status, 'consent_required');
    assert.deepEqual(fake.writes.map(write => write.stream), [true, false, true]);
    assert.equal(result.newSessionComparison.firstVisibleTextSavedMs, null);
    assert.doesNotMatch(JSON.stringify(result), /sk-/);
  });
}
