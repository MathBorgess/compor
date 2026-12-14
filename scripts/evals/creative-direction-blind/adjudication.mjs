import { digest, exactKeys, loadCorpus, nonBlank, requireValid } from './corpus.mjs';
import { evaluators } from './packets.mjs';

const total = scores => Object.values(scores).reduce((sum, { score }) => sum + score, 0);
const winner = ([left, right]) => left.total > right.total ? left.id : right.total > left.total ? right.id : 'empate';

function validateAssessment(assessment, shown, rubric) {
  requireValid(exactKeys(assessment, ['id', 'scores', 'critical']) && assessment.id === shown.id
    && exactKeys(assessment.scores, Object.keys(rubric.axes)) && Array.isArray(assessment.critical),
  `Ficha inválida: ${shown.id}`);
  for (const score of Object.values(assessment.scores)) {
    requireValid(exactKeys(score, ['score', 'evidence', 'reason']) && rubric.scale.includes(score.score)
      && [score.evidence, score.reason].every(nonBlank) && (shown.output !== null || score.score === 0),
    `Nota, evidência ou motivo inválidos: ${shown.id}`);
  }
  const kinds = new Set();
  for (const flag of assessment.critical) {
    requireValid(exactKeys(flag, ['type', 'evidence', 'reason']) && Object.hasOwn(rubric.critical, flag.type)
      && [flag.evidence, flag.reason].every(nonBlank) && !kinds.has(flag.type) && shown.output !== null,
    `Falha crítica inválida ou repetida: ${shown.id}`);
    kinds.add(flag.type);
  }
  return { ...assessment, total: total(assessment.scores) };
}

function assessmentsFor(records, shown, rubric) {
  requireValid(Array.isArray(records) && records.length === shown.outputs.length
    && new Set(records.map(record => record?.id)).size === shown.outputs.length,
  `Esperadas todas as saídas da dupla ${shown.pairId}`);
  return shown.outputs.map(output => validateAssessment(
    records.find(record => record?.id === output.id), output, rubric,
  ));
}

function indexScores(scores, packet, packetDigest) {
  requireValid(exactKeys(scores, ['version', 'evaluator', 'packetSha256', 'pairs']) && scores.version === 1
    && scores.evaluator === packet.evaluator && scores.packetSha256 === packetDigest
    && Array.isArray(scores.pairs) && scores.pairs.length === packet.pairs.length,
  `Ficha não corresponde ao pacote do avaliador ${packet.evaluator}`);
  const shown = new Map(packet.pairs.map(pair => [pair.pairId, pair]));
  const assessed = new Map();
  for (const record of scores.pairs) {
    requireValid(exactKeys(record, ['pairId', 'assessments']) && shown.has(record.pairId)
      && !assessed.has(record.pairId), 'Dupla desconhecida ou duplicada na ficha');
    assessed.set(record.pairId, assessmentsFor(record.assessments, shown.get(record.pairId), packet.rubric));
  }
  return assessed;
}

function compare(assessments, axes) {
  const [first, second] = assessments;
  const axisDifferences = first.flatMap(left => {
    const right = second.find(item => item.id === left.id);
    return axes.flatMap(axis => {
      const gap = Math.abs(left.scores[axis].score - right.scores[axis].score);
      return gap ? [{ id: left.id, axis, gap }] : [];
    });
  });
  const axisGaps = axisDifferences.filter(({ gap }) => gap >= 2);
  const winners = assessments.map(winner);
  const criticalFlags = assessments.flatMap((records, index) => records.flatMap(({ id, critical }) =>
    critical.map(flag => ({ evaluator: evaluators[index], id, ...flag }))));
  const material = axisGaps.length > 0 || winners[0] !== winners[1] || criticalFlags.length > 0;
  return { material, axisGaps, axisDifferences, winners, criticalFlags };
}

function review({ sealedMapping, packets, scores }) {
  const { mapping, sha256 } = sealedMapping;
  requireValid(mapping?.version === 1 && digest(mapping) === sha256, 'Mapa privado adulterado');
  const corpus = loadCorpus(mapping.split);
  requireValid(mapping.frozenSha256 === corpus.frozenSha256, 'Mapa incompatível com o corpus congelado');
  requireValid(exactKeys(packets, evaluators) && exactKeys(scores, evaluators), 'Forneça dois pacotes e duas fichas');
  const records = evaluators.map(id => {
    const packet = packets[id];
    const expected = mapping.packetDigests[id];
    requireValid(packet?.evaluator === id && digest(packet) === expected, `Pacote ${id} adulterado`);
    return indexScores(scores[id], packet, expected);
  });
  const truth = new Map(corpus.cases.map(({ input, truth }) => [input.id, truth]));
  const shown = new Map(packets['1'].pairs.map(pair => [pair.pairId, pair]));
  const pairs = mapping.pairs.map(({ pairId, caseId }) => {
    const { explicit, criticalChecks } = truth.get(caseId);
    const assessments = records.map(record => record.get(pairId));
    return {
      ...shown.get(pairId), constraints: { explicit, criticalChecks }, assessments,
      ...compare(assessments, Object.keys(corpus.rubric.axes)),
    };
  });
  const sourceDigests = evaluators.map(id => digest(scores[id]));
  const sheet = { version: 1, rubric: corpus.rubric, sourceDigests, pairs: pairs.filter(pair => pair.material) };
  return { corpus, mapping, pairs, sheet };
}

export function buildAdjudicationSheet(input) {
  return review(input).sheet;
}

function indexResolutions(resolutions, sheet) {
  if (!resolutions && !sheet.pairs.length) return new Map();
  requireValid(exactKeys(resolutions, ['version', 'sheetSha256', 'reviewer', 'pairs'])
    && resolutions.version === 1 && nonBlank(resolutions.reviewer)
    && resolutions.sheetSha256 === digest(sheet) && Array.isArray(resolutions.pairs)
    && resolutions.pairs.length === sheet.pairs.length, 'Adjudicação humana ausente ou incompleta');
  const required = new Map(sheet.pairs.map(pair => [pair.pairId, pair]));
  const result = new Map();
  for (const pair of resolutions.pairs) {
    requireValid(exactKeys(pair, ['pairId', 'reason', 'assessments']) && required.has(pair.pairId)
      && !result.has(pair.pairId) && nonBlank(pair.reason), 'Resolução ausente, inválida ou duplicada');
    result.set(pair.pairId, {
      reviewer: resolutions.reviewer, reason: pair.reason,
      assessments: assessmentsFor(pair.assessments, required.get(pair.pairId), sheet.rubric),
    });
  }
  return result;
}

function summarize(cases, threshold) {
  const wins = cases.filter(item => item.winner === 'B').length;
  const ties = cases.filter(item => item.winner === 'empate').length;
  const proposedCritical = cases.flatMap(item => item.arms.B.runs).filter(run => run.critical.length).length;
  return {
    wins, ties, losses: cases.length - wins - ties, proposedCritical, threshold,
    passed: cases.length === threshold.cases && wins >= threshold.minWins
      && wins + ties >= threshold.minWinOrTie && proposedCritical <= threshold.maxProposedCritical,
  };
}

function finalScores(id, pair, resolution) {
  const accepted = resolution?.assessments.find(assessment => assessment.id === id);
  if (accepted) return {
    scores: Object.fromEntries(Object.entries(accepted.scores).map(([axis, { score }]) => [axis, score])),
    total: accepted.total, critical: accepted.critical,
  };
  const [first, second] = pair.assessments.map(records => records.find(assessment => assessment.id === id));
  return {
    scores: Object.fromEntries(Object.entries(first.scores)
      .map(([axis, { score }]) => [axis, (score + second.scores[axis].score) / 2])),
    total: (first.total + second.total) / 2, critical: [],
  };
}

export function unblind(input, resolutions) {
  const { corpus, mapping, pairs, sheet } = review(input);
  const resolved = indexResolutions(resolutions, sheet);
  const blinded = new Map(pairs.map(pair => [pair.pairId, pair]));
  const divergences = [];
  const runs = mapping.pairs.flatMap(({ caseId, pairId, run, results }) => {
    const pair = blinded.get(pairId);
    const resolution = resolved.get(pairId);
    const armOf = id => results.find(result => result.id === id)?.arm ?? 'empate';
    if (pair.material || pair.axisDifferences.length) divergences.push({
      caseId, pairId, run, material: pair.material,
      axisDifferences: pair.axisDifferences.map(gap => ({ ...gap, arm: armOf(gap.id) })),
      winners: pair.winners.map(armOf), criticalFlags: pair.criticalFlags.map(flag => ({ ...flag, arm: armOf(flag.id) })),
      assessments: pair.assessments, resolution,
    });
    return results.map(({ id, arm, producer }) => ({
      caseId, pairId, run, arm, id, producer, failed: pair.outputs.find(output => output.id === id).output === null,
      evaluatorAssessments: pair.assessments.map(records => records.find(assessment => assessment.id === id)),
      ...finalScores(id, pair, resolution),
    }));
  });
  const cases = corpus.cases.map(({ input: { id, project } }) => {
    const arms = Object.fromEntries(['A', 'B'].map(arm => {
      const selected = runs.filter(run => run.caseId === id && run.arm === arm);
      return [arm, { score: selected.reduce((sum, run) => sum + run.total, 0) / selected.length, runs: selected }];
    }));
    return { id, project, arms, winner: winner(['A', 'B'].map(id => ({ id, total: arms[id].score }))) };
  });
  const producerDifferences = mapping.pairs.flatMap(({ caseId, run, results }) => {
    const [a, b] = results;
    const fields = ['model', 'effort', 'budget'].filter(field => a.producer[field] !== b.producer[field]);
    return fields.length ? [{ caseId, run, fields }] : [];
  });
  return {
    version: 1, split: corpus.split, frozenSha256: corpus.frozenSha256, cases, producerDifferences, divergences,
    productionFailures: runs.filter(run => run.failed).map(({ caseId, run, arm }) => ({ caseId, run, arm })),
    criticalFailures: runs.filter(run => run.critical.length).map(({ caseId, run, arm, critical }) =>
      ({ caseId, run, arm, critical })),
    gate: summarize(cases, corpus.rubric.pilotGate),
  };
}

export function renderReport(report) {
  const { gate, cases, producerDifferences, divergences, productionFailures, criticalFailures } = report;
  return [
    `# SCRUM-86 · ${report.split}`, '',
    `Gate: **${gate.passed ? 'passou' : 'não passou'}**. B: ${gate.wins} vitórias, ${gate.ties} empates, ${gate.losses} derrotas.`, '',
    '| Caso | A (atual) | B (proposto) | Vencedor |', '| --- | ---: | ---: | --- |',
    ...cases.map(item => `| ${item.id} · ${item.project} | ${item.arms.A.score} | ${item.arms.B.score} | ${item.winner} |`), '',
    `Falhas de produção: ${productionFailures.length}. Saídas com falha crítica confirmada: ${criticalFailures.length} (B: ${gate.proposedCritical}).`,
    ...productionFailures.map(item => `- ${item.caseId} · execução ${item.run} · ${item.arm}: sem saída.`),
    ...criticalFailures.map(item => `- ${item.caseId} · execução ${item.run} · ${item.arm}: ${item.critical.map(flag => flag.type).join(', ')}.`), '',
    `Duplas com divergência ou sinalização: ${divergences.length}; adjudicadas: ${divergences.filter(item => item.material).length}.`,
    ...divergences.map(item => `- ${item.caseId} · execução ${item.run} · preferências: ${item.winners.join(' / ')}; diferenças por eixo: ${item.axisDifferences.length}; flags: ${item.criticalFlags.length}.`), '',
    producerDifferences.length
      ? 'Modelo, effort ou orçamento divergiram. Não atribua ganhos apenas ao fluxo.'
      : 'Não houve diferenças declaradas de modelo, effort ou orçamento entre braços de cada dupla.',
    ...producerDifferences.map(item => `- ${item.caseId} · execução ${item.run}: ${item.fields.join(', ')}.`), '',
    'Amostra sintética pequena: não demonstra valor comercial nem substitui o teste funcional.', '',
  ].join('\n');
}
