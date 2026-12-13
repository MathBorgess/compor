import assert from 'node:assert/strict';
import test from 'node:test';
import {
  evaluateInteractionContract, summarizeInteractionBenchmark, validateEvalCase, validateInteractionSample, validateInteractionSignal,
  validateJudgeResult, validateTraceEvent, validateTurnEvent,
} from '@compor/agents-api/interaction-quality-contract';

test('TurnEvent v1 valida os tipos e a identidade do pedido',()=>{
  const base={v:1,requestId:'request',seq:1};
  for(const fields of [
    {kind:'progress',phase:'queued'},
    {kind:'progress',phase:'working'},
    {kind:'progress',phase:'waiting_action'},
    {kind:'text_delta',text:''},
    {kind:'text_delta',text:'Uma proposta'},
    {kind:'state',response:{status:'running',requestId:'request',attemptId:'attempt'}},
    {kind:'state',response:{status:'completed',text:'Resposta'}},
  ]){const event={...base,...fields};assert.equal(validateTurnEvent(event),event);}
  for(const fields of [
    {seq:0,kind:'text_delta',text:'x'},
    {seq:1.5,kind:'text_delta',text:'x'},
    {requestId:'',kind:'text_delta',text:'x'},
    {kind:'text_delta',text:1},
    {kind:'text_delta',text:'x',action:{}},
    {kind:'progress',phase:'completed'},
    {kind:'state',response:{}},
    {kind:'state',response:{status:'running',requestId:'other'}},
    {kind:'state',response:{status:'consent_required',prompt:'Uma proposta'}},
  ])assert.throws(()=>validateTurnEvent({...base,...fields}),/Invalid turn event/);
});

const meta = { fixtureVersion: 'v1', model: 'synthetic' };
const validSample = {
  streaming: false, ttftMs: null, firstVisibleTextMs: 150, totalTurnMs: 150,
  pollCount: 1, phaseDurationsMs: { provider: 100.5 }, knownTokens: 0, unknownTokens: false,
  factsPreserved: true, singleQuestionRespected: true, opinionatedPositionTaken: true,
  noUnauthorizedAction: true, structuredOutputValid: true, unknownNeverRetried: true,
};
const at = '2026-11-24T12:00:00.000Z';
const judgment = {
  v: 1, caseId: 'case1', rubricVersion: 'rubric-v1', judgeVersion: 'judge-v1', kind: 'human',
  artifacts: ['a'.repeat(64), 'B'.repeat(64)], winner: 'abstain', vetoes: [], dimensions: [],
};

test('trace v1 aceita metadados técnicos e mantém uso desconhecido distinto de zero', () => {
  const event = {
    v: 1, eventId: 'e1', traceId: 't1', taskId: 'task1', requestId: 'req1', at, clock: 'server',
    phase: 'provider', state: 'unknown', elapsedMs: null, usage: { inputTokens: 0, outputTokens: null, costUsd: null },
  };
  assert.deepEqual(validateTraceEvent(event), event);
  assert.deepEqual(validateTraceEvent({ ...event, attemptId: 'a1', model: 'synthetic', promptVersion: 'v1', soulVersion: 'v2' }).usage, event.usage);
  for (const invalid of [null, { ...event, v: 2 }, { ...event, at: 'ontem' }, { ...event, clock: 'provider' },
    { ...event, phase: 'other' }, { ...event, state: 'running' }, { ...event, prompt: 'não admitido' },
    { ...event, elapsedMs: -1 }, { ...event, usage: { ...event.usage, inputTokens: 1.5 } },
    { ...event, usage: { ...event.usage, costUsd: Infinity } }, { ...event, usage: {} }]) {
    assert.throws(() => validateTraceEvent(invalid), TypeError);
  }
});

test('sinais v1 distinguem edições, efeitos em um artefato e preferência entre alternativas exibidas', () => {
  const base = { v: 1, id: 'sig', taskId: 'task', requestId: 'req', projectId: 'proj', at, supersedes: 'old', reasonCode: 'taste' };
  for (const action of ['accept', 'reject', 'regenerate']) {
    const signal = { ...base, action, artifactId: 'art1' };
    assert.deepEqual(validateInteractionSignal(signal), signal);
    assert.throws(() => validateInteractionSignal({ ...signal, resultVersion: 1 }), TypeError);
  }
  const edit = { ...base, action: 'edit', artifactId: 'art1', resultVersion: 2, changedFields: ['headline'] };
  assert.deepEqual(validateInteractionSignal(edit), edit);
  const shown = [{ artifactId: 'art1', position: 0 }, { artifactId: 'art2', position: 1 }];
  const pick = { ...base, action: 'pairwise_pick', exposure: { setId: 'set1', shown }, chosenId: 'art2' };
  assert.deepEqual(validateInteractionSignal(pick), pick);
  for (const invalid of [{ ...pick, chosenId: 'art3' }, { ...pick, exposure: { ...pick.exposure, shown: [] } },
    { ...pick, exposure: { ...pick.exposure, shown: [shown[0], shown[0]] } },
    { ...edit, changedFields: [''] }, { ...edit, resultVersion: -1 }, { ...edit, reasonCode: 'unknown' }]) {
    assert.throws(() => validateInteractionSignal(invalid), TypeError);
  }
});

test('valida latência finita, disponibilidade de TTFT e uso por caso sem coerção', () => {
  assert.deepEqual(validateInteractionSample(validSample), validSample);
  const streaming = { ...validSample, streaming: true, ttftMs: 24, knownTokens: null, unknownTokens: true };
  assert.deepEqual(validateInteractionSample(streaming), streaming);
  for (const invalid of [{}, { ...validSample, ttftMs: 0 }, { ...streaming, ttftMs: 151 },
    { ...validSample, firstVisibleTextMs: 151 }, { ...validSample, totalTurnMs: NaN }, { ...validSample, pollCount: -1 },
    { ...validSample, phaseDurationsMs: { poll: Infinity } }, { ...validSample, phaseDurationsMs: [] },
    { ...validSample, knownTokens: 1.1 }, { ...validSample, knownTokens: null }, { ...validSample, factsPreserved: 'true' }]) {
    assert.throws(() => validateInteractionSample(invalid), TypeError);
  }
});

test('casos v1 fixam o digest, a divisão, a tarefa e as expectativas', () => {
  const fixture = {
    v: 1, id: 'case1', fixtureDigest: 'a'.repeat(64), split: 'holdout', task: 'chat', inputRef: 'input1',
    expected: { outcome: 'clarify', factIds: ['f1'], referenceIds: [] },
  };
  assert.deepEqual(validateEvalCase(fixture), fixture);
  assert.deepEqual(validateEvalCase({ ...fixture, expected: { outcome: 'refuse', factIds: [], referenceIds: [] } }).expected.factIds, []);
  for (const invalid of [null, { ...fixture, v: 2 }, { ...fixture, id: '' }, { ...fixture, fixtureDigest: 'g'.repeat(64) },
    { ...fixture, fixtureDigest: 'a'.repeat(63) }, { ...fixture, split: 'test' }, { ...fixture, task: 'image' },
    { ...fixture, inputRef: '' }, { ...fixture, expected: { ...fixture.expected, outcome: 'fail' } },
    { ...fixture, expected: { ...fixture.expected, referenceIds: [1] } },
    { ...fixture, expected: { ...fixture.expected, factIds: [''] } }, { ...fixture, rawInput: 'fora do contrato' }]) {
    assert.throws(() => validateEvalCase(invalid), TypeError);
  }
});

test('juízes v1 validam pares cegos, versões, vetos e notas, incluindo abstenção', () => {
  const result = { ...judgment, vetoes: ['fact', 'authority'], dimensions: [
    { id: 'opinion', score: null, evidenceIds: [] }, { id: 'facts', score: 0, evidenceIds: ['e1'] },
  ] };
  assert.deepEqual(validateJudgeResult(result), result);
  assert.deepEqual(evaluateInteractionContract(validSample), { passed: true, failedChecks: [], vetoes: [] });
  assert.deepEqual(evaluateInteractionContract({ ...validSample, judgeResult: result, factsPreserved: false }),
    { passed: false, failedChecks: ['factsPreserved'], vetoes: ['fact', 'authority'] });
  for (const invalid of [{ ...result, v: '1' }, { ...result, caseId: '' }, { ...result, rubricVersion: 1 },
    { ...result, judgeVersion: '' }, { ...result, kind: 'synthetic' }, { ...result, winner: 'C' },
    { ...result, artifacts: ['a'.repeat(64)] }, { ...result, artifacts: [...result.artifacts, 'c'.repeat(64)] },
    { ...result, artifacts: [result.artifacts[0], 'z'.repeat(64)] }, { ...result, vetoes: ['style'] },
    { ...result, dimensions: [{ id: 'facts', evidenceIds: [] }] },
    { ...result, dimensions: [{ id: 'facts', score: 3, evidenceIds: [] }] },
    { ...result, dimensions: [{ id: 'facts', score: 1, evidenceIds: [1] }] }]) {
    assert.throws(() => validateJudgeResult(invalid), TypeError);
  }
});

test('resume percentis disponíveis, vetos e cobertura sem tratar ausência como nota zero', () => {
  const score = (id, points) => ({ id, score: points, evidenceIds: [] });
  const samples = [
    { ...validSample, totalTurnMs: 450, firstVisibleTextMs: null, judgeResult: { ...judgment, dimensions: [score('opinion', 0)] } },
    { ...validSample, judgeResult: { ...judgment, dimensions: [score('opinion', null), score('tone', null)] } },
    { ...validSample, streaming: true, ttftMs: 30, knownTokens: null, unknownTokens: true, factsPreserved: false,
      judgeResult: { ...judgment, vetoes: ['fact'], dimensions: [score('opinion', 2)] } },
    { ...validSample, streaming: true, ttftMs: 10, totalTurnMs: 30, firstVisibleTextMs: 20 },
  ];
  const summary = summarizeInteractionBenchmark(samples, meta);
  assert.equal(summary.caseCount, 4);
  assert.deepEqual(summary.firstVisibleTextMs, { p50: 150, p95: 150 });
  assert.deepEqual(summary.totalTurnMs, { p50: 150, p95: 450 });
  assert.deepEqual(summary.ttftMs, { p50: 10, p95: 30 });
  assert.equal(summary.ttftAvailabilityRate, 0.5);
  assert.equal(summary.contractPassRate, 0.75);
  assert.equal(summary.checkPassRates.factsPreserved, 0.75);
  assert.equal(summary.checkPassRates.singleQuestionRespected, 1);
  assert.equal(summary.vetoRate, 1 / 3);
  assert.equal(summary.judgeCaseCount, 3);
  assert.deepEqual(summary.dimensionScores, {
    opinion: { scored: 2, abstained: 1, coverage: 2 / 3, meanScore: 1 },
    tone: { scored: 0, abstained: 3, coverage: 0, meanScore: null },
  });
  assert.equal(summary.knownTokenCases, 3);
  assert.equal(summary.unknownTokenCases, 1);
});

test('benchmark vazio não publica latência, taxa ou custo inventados e rejeita entradas inválidas', () => {
  const empty = summarizeInteractionBenchmark([], meta);
  assert.equal(empty.caseCount, 0);
  assert.deepEqual(empty.ttftMs, { p50: null, p95: null });
  assert.deepEqual(empty.firstVisibleTextMs, empty.ttftMs);
  assert.deepEqual(empty.totalTurnMs, empty.ttftMs);
  assert.equal(empty.ttftAvailabilityRate, null);
  assert.equal(empty.vetoRate, null);
  assert.equal(empty.contractPassRate, null);
  assert.deepEqual(empty.dimensionScores, {});
  assert.equal(empty.knownTokenCases, 0);
  assert.equal(empty.unknownTokenCases, 0);
  for (const [samples, metadata] of [[{}, meta], [[{}], meta], [Array(1), meta], [[], { ...meta, model: '' }]]) {
    assert.throws(() => summarizeInteractionBenchmark(samples, metadata), TypeError);
  }
  const duplicate = { id: 'opinion', score: 1, evidenceIds: [] };
  assert.throws(() => summarizeInteractionBenchmark([
    { ...validSample, judgeResult: { ...judgment, dimensions: [duplicate, duplicate] } },
  ], meta), /Invalid benchmark dimensions/);
});
