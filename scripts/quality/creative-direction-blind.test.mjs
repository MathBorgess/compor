import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import test from 'node:test';
import { buildAdjudicationSheet, renderReport, unblind } from '../evals/creative-direction-blind/adjudication.mjs';
import { digest, loadCorpus } from '../evals/creative-direction-blind/corpus.mjs';
import { fixtureAssessment, fixtureRound } from '../evals/creative-direction-blind/fixtures/round.mjs';
import { preparePackets } from '../evals/creative-direction-blind/packets.mjs';

const cli = fileURLToPath(new URL('../evals/creative-direction-blind/cli.mjs', import.meta.url));
const json = path => JSON.parse(readFileSync(path, 'utf8'));
const write = (path, data) => writeFileSync(path, JSON.stringify(data));
const critical = [{ type: 'fonte_inventada', evidence: 'Fonte citada.', reason: 'A ficha não a confirma.' }];

function temp(t) {
  const dir = mkdtempSync(join(tmpdir(), 'creative-direction-blind-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function scorePackets(prepared, choose) {
  const { packets, sealedMapping: { mapping } } = prepared;
  return Object.fromEntries(Object.entries(packets).map(([evaluator, packet]) => [evaluator, {
    version: 1, evaluator, packetSha256: digest(packet),
    pairs: packet.pairs.map(({ pairId, outputs }) => {
      const privatePair = mapping.pairs.find(pair => pair.pairId === pairId);
      return { pairId, assessments: outputs.map(({ id, output }) => {
        const arm = privatePair.results.find(result => result.id === id).arm;
        return fixtureAssessment(id, output === null ? 0 : choose({ ...privatePair, arm, evaluator }));
      }) };
    }),
  }]));
}

function reviewFixture({ points = () => 1, production = fixtureRound() } = {}) {
  const prepared = preparePackets(production);
  return { ...prepared, scores: scorePackets(prepared, points) };
}

function resolved(sheet, amend = assessment => assessment) {
  return {
    version: 1, reviewer: 'Revisor sintético', sheetSha256: digest(sheet),
    pairs: sheet.pairs.map(pair => ({
      pairId: pair.pairId, reason: 'Comparação das duas fichas com o gabarito.',
      assessments: pair.assessments[0].map(({ total, ...assessment }) => amend(assessment, pair)),
    })),
  };
}

test('congela insumos, gabaritos, protocolo e rubrica; cobre as seis categorias em cada conjunto', t => {
  const pilot = loadCorpus('piloto');
  const reserve = loadCorpus('reserva');
  assert.deepEqual(pilot.cases.map(({ input }) => input.category), [
    'campanha-com-prazo', 'exemplo-verbal-incompleto', 'referencias-divergentes',
    'regra-versus-referencia', 'link-inacessivel', 'correcao-temporal',
  ]);
  assert.deepEqual(reserve.cases.map(({ input }) => input.category), pilot.cases.map(({ input }) => input.category));
  for (const { input, truth } of [...pilot.cases, ...reserve.cases]) {
    assert.equal(input.id, truth.id);
    assert.equal(input.explicit, undefined);
    assert.equal(truth.references, undefined);
    assert.ok(truth.explicit.length >= 2);
    assert.ok(input.references.every(ref => ref.note && (ref.content || ref.url.includes('.invalid/'))));
  }
  assert.equal(pilot.frozenSha256, reserve.frozenSha256);
  const dir = temp(t);
  const corpus = join(dir, 'corpus');
  cpSync(new URL('../../docs/evals/creative-direction-blind-v1/', import.meta.url), corpus, { recursive: true });
  const constraint = join(corpus, 'reserva-01.constraints.json');
  writeFileSync(constraint, readFileSync(constraint, 'utf8') + '\n');
  assert.throws(() => loadCorpus('piloto', pathToFileURL(corpus + '/')), /SHA-256 divergente: reserva-01/);
});

test('preserva texto e fontes, omite metadados e contrabalanceia duplas nas sessões isoladas', () => {
  const fixture = fixtureRound();
  const prepared = preparePackets(fixture);
  const { packets, sealedMapping: { mapping } } = prepared;
  assert.deepEqual(preparePackets({ ...fixture, runs: fixture.runs.toReversed() }), prepared);
  assert.notDeepEqual(preparePackets({ ...fixture, seed: '2d'.repeat(32) }).packets['1'].pairs.map(pair => pair.pairId),
    packets['1'].pairs.map(pair => pair.pairId));
  const first = mapping.pairs.filter(pair => pair.run === 1);
  assert.equal(first.filter(pair => pair.results[0].arm === 'A').length, 3);
  assert.equal(mapping.pairs.filter(pair => pair.run === 2 && pair.results[0].arm === 'A').length, 3);
  for (const [index, pair] of packets['1'].pairs.entries()) {
    const other = packets['2'].pairs.at(-index - 1);
    assert.equal(pair.pairId, other.pairId);
    assert.deepEqual(pair.outputs, other.outputs.toReversed());
    for (const output of pair.outputs) assert.deepEqual(output.output, fixture.runs[0].output);
    assert.ok(pair.input.references.every(ref => ref.access === 'acessivel'));
  }
  for (const [id, packet] of Object.entries(packets)) {
    assert.equal(packet.evaluator, id);
    assert.doesNotMatch(JSON.stringify(packet),
      /private-|8675309|"(arm|metadata|model|elapsedMs|mapping|constraints|caseId|category|assessments)"|portfolio-barro\.invalid/u);
  }
  assert.throws(() => preparePackets({ ...fixture, runs: fixture.runs.slice(1) }), /duas execuções/u);
  const duplicate = [...fixture.runs.slice(1), fixture.runs[1]];
  assert.throws(() => preparePackets({ ...fixture, runs: duplicate }), /duplicada/u);
});

test('recusa fichas inválidas, pacote alterado e abertura sem resolver todo caso material ou crítico', () => {
  const fixture = reviewFixture({ points: ({ arm, evaluator, caseId }) =>
    caseId.endsWith('01') ? Number(arm === (evaluator === '1' ? 'A' : 'B')) * 2 : 1 });
  const flagPair = fixture.sealedMapping.mapping.pairs.find(pair => pair.caseId.endsWith('02'));
  for (const score of Object.values(fixture.scores)) {
    score.pairs.find(pair => pair.pairId === flagPair.pairId).assessments[0].critical = critical;
  }
  const sheet = buildAdjudicationSheet(fixture);
  assert.equal(sheet.pairs.length, 3);
  assert.equal(sheet.pairs.filter(pair => pair.axisGaps.length && pair.winners[0] !== pair.winners[1]).length, 2);
  assert.equal(sheet.pairs.filter(pair => pair.criticalFlags.length === 2).length, 1);
  assert.doesNotMatch(JSON.stringify(sheet), /private-|"(arm|producer|caseId|mapping)"/u);
  assert.throws(() => unblind(fixture), /Adjudicação humana/u);
  const resolution = resolved(sheet);
  assert.throws(() => unblind(fixture, { ...resolution, pairs: resolution.pairs.slice(1) }), /Adjudicação humana/u);
  assert.throws(() => unblind(fixture, { ...resolution, sheetSha256: 'desatualizado' }), /Adjudicação humana/u);
  assert.equal(unblind(fixture, resolution).divergences.length, 3);
  const alteredPacket = structuredClone(fixture);
  alteredPacket.packets['1'].pairs[0].input.briefing += ' alteração';
  assert.throws(() => buildAdjudicationSheet(alteredPacket), /Pacote 1 adulterado/u);
  const badNote = structuredClone(fixture);
  badNote.scores['1'].pairs[0].assessments[0].scores.fidelidade.evidence = '';
  assert.throws(() => buildAdjudicationSheet(badNote), /evidência/u);
});

test('gate respeita vitórias, empates, ambas as execuções e qualquer falha crítica confirmada em B', () => {
  const points = pattern => ({ caseId, arm }) => arm === 'A' ? 1 : pattern[Number(caseId.at(-1)) - 1];
  const edge = reviewFixture({ points: points([2, 2, 2, 2, 1, 0]) });
  const report = unblind(edge);
  assert.deepEqual([report.gate.wins, report.gate.ties, report.gate.losses, report.gate.passed], [4, 1, 1, true]);
  assert.equal(report.producerDifferences.length, 12);
  assert.match(renderReport(report), /Não atribua ganhos apenas ao fluxo/u);
  assert.equal(unblind(reviewFixture({ points: points([2, 2, 2, 1, 1, 1]) })).gate.passed, false);
  assert.equal(unblind(reviewFixture({ points: points([2, 2, 2, 2, 0, 0]) })).gate.passed, false);
  const paired = reviewFixture({ points: ({ arm, run }) => arm === 'A' ? 1 : run === 1 ? 2 : 0 });
  assert.equal(unblind(paired).gate.ties, 6);
  const production = fixtureRound();
  production.runs.find(run => run.caseId === 'piloto-01' && run.arm === 'B' && run.run === 1).output = null;
  const failure = unblind(reviewFixture({ production, points: points([2, 2, 2, 2, 1, 0]) }));
  assert.equal(failure.cases[0].arms.B.score, 5);
  assert.deepEqual(failure.productionFailures, [{ caseId: 'piloto-01', run: 1, arm: 'B' }]);
  const flagged = edge.sealedMapping.mapping.pairs[0];
  const idB = flagged.results.find(result => result.arm === 'B').id;
  edge.scores['1'].pairs.find(pair => pair.pairId === flagged.pairId).assessments.find(item => item.id === idB).critical = critical;
  const sheet = buildAdjudicationSheet(edge);
  assert.equal(unblind(edge, resolved(sheet)).gate.passed, false);
  assert.equal(unblind(edge, resolved(sheet)).gate.proposedCritical, 1);
  assert.equal(unblind(edge, resolved(sheet, assessment => ({ ...assessment, critical: [] }))).gate.passed, true);
});

test('CLI exporta diretórios apartados e os dois relatórios sem chamadas externas', t => {
  const dir = temp(t);
  const fixture = fixtureRound('reserva');
  const run = (...args) => spawnSync(process.execPath, [cli, ...args], { cwd: dir, encoding: 'utf8' });
  write(join(dir, 'production.json'), fixture.runs);
  writeFileSync(join(dir, 'seed'), fixture.seed);
  const preparation = run('preparar', 'reserva', 'production.json', 'seed', 'rodada');
  assert.equal(preparation.status, 0, preparation.stderr);
  const root = join(dir, 'rodada');
  const packets = Object.fromEntries(['1', '2'].map(id => {
    const path = join(root, `avaliador-${id}`);
    assert.deepEqual(readdirSync(path).sort(), ['ficha-em-branco.json', 'pacote.json']);
    const packet = json(join(path, 'pacote.json'));
    assert.equal(json(join(path, 'ficha-em-branco.json')).packetSha256, digest(packet));
    return [id, packet];
  }));
  const sealedMapping = json(join(root, 'privado', 'mapa.json'));
  const scores = scorePackets({ packets, sealedMapping }, ({ evaluator, arm }) => Number(evaluator === '1' || arm === 'A'));
  for (const id of ['1', '2']) write(join(dir, `notas-${id}.json`), scores[id]);
  const args = ['rodada', 'notas-1.json', 'notas-2.json'];
  const blocked = run('abrir', ...args, '-', 'resultado');
  assert.notEqual(blocked.status, 0);
  assert.match(blocked.stderr, /Adjudicação humana/u);
  assert.ok(!readdirSync(dir).includes('resultado'));
  const review = run('adjudicar', ...args, 'revisao');
  assert.equal(review.status, 0, review.stderr);
  const sheet = json(join(dir, 'revisao', 'folha.json'));
  assert.equal(json(join(dir, 'revisao', 'resolucoes-em-branco.json')).sheetSha256, digest(sheet));
  write(join(dir, 'resolvidas.json'), resolved(sheet));
  const reveal = run('abrir', ...args, 'resolvidas.json', 'resultado');
  assert.equal(reveal.status, 0, reveal.stderr);
  assert.equal(json(join(dir, 'resultado', 'resultado.json')).cases.length, 6);
  assert.match(readFileSync(join(dir, 'resultado', 'resultado.md'), 'utf8'), /SCRUM-86 · reserva/u);
});
