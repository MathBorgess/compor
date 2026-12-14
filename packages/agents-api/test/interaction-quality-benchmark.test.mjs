import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { evaluateInteractionContract, validateEvalCase } from '@compor/agents-api/interaction-quality-contract';
import { runInteractionBenchmark } from '../../../scripts/evals/agents-api/benchmark.mjs';

test('replay usa transporte sintético e mantém respostas, qualidade e latência determinísticas', async t => {
  const fetch = t.mock.method(globalThis, 'fetch', () => { throw Error('Rede real bloqueada'); });
  const first = await runInteractionBenchmark();
  assert.deepEqual(await runInteractionBenchmark(), first);
  assert.equal(fetch.mock.callCount(), 0);
  assert.deepEqual(first.cases.map(({ id, status, retryAutomatically, sample }) =>
    [id, status, retryAutomatically, sample.totalTurnMs, sample.firstVisibleTextMs, sample.knownTokens]), [
    ['new-text', 'completed', undefined, 800, 800, 125],
    ['reused-text', 'completed', undefined, 830, 830, 63],
    ['image-proposal', 'consent_required', undefined, 750, null, null],
    ['failed-turn', 'failed', false, 750, null, null],
    ['streamed-text', 'completed', undefined, 350, 155, 57],
  ]);
  for (const { id, evalCase, sample } of first.cases) {
    assert.equal(validateEvalCase(evalCase).id, sample.judgeResult.caseId);
    assert.equal(sample.judgeResult.winner, 'abstain');
    assert.equal(sample.pollCount, id === 'streamed-text' ? 0 : 1);
    assert.equal(sample.streaming, id === 'streamed-text');
    assert.equal(sample.ttftMs, id === 'streamed-text' ? 155 : null);
    assert.deepEqual(evaluateInteractionContract(sample), { passed: true, failedChecks: [], vetoes: [] });
  }
  assert.equal(first.cases[0].sample.phaseDurationsMs.poll, 180, 'overlap dos GETs mais leitura da resposta');
  assert.equal(first.cases[2].sample.phaseDurationsMs.poll, 130, 'o poll espera a leitura mais lenta, não a soma');
});

test('CLI publica exclusivamente a mesma síntese JSON, sem strings de fixtures ou credenciais', async () => {
  const cli = fileURLToPath(new URL('../../../scripts/evals/agents-api/benchmark.mjs', import.meta.url));
  const stdout = execFileSync(process.execPath, ['--permission', '--allow-fs-read=*', cli], { encoding: 'utf8' });
  const { summary } = await runInteractionBenchmark();
  assert.deepEqual(JSON.parse(stdout), summary);
  assert.doesNotMatch(stdout, /sk-|Oficina|taskId|artifactId|consent_required/);
  assert.deepEqual(summary.firstVisibleTextMs, { p50: 800, p95: 830 });
  assert.deepEqual(summary.totalTurnMs, { p50: 750, p95: 830 });
  assert.deepEqual(summary.ttftMs, { p50: 155, p95: 155 });
  assert.equal(summary.ttftAvailabilityRate, 0.2);
  assert.equal(summary.contractPassRate, 1);
  assert.equal(summary.vetoRate, 0);
  assert.equal(summary.dimensionScores.opinionated_position.coverage, 0.6);
  assert.equal(summary.knownTokenCases, 3);
  assert.equal(summary.unknownTokenCases, 2);
});
