import { createHmac } from 'node:crypto';
import { digest, exactKeys, isObject, loadCorpus, nonBlank, requireValid } from './corpus.mjs';

export const evaluators = ['1', '2'];
export const arms = ['A', 'B'];
const metadataFields = ['model', 'effort', 'budget', 'revision', 'elapsedMs'];

function normalize(run) {
  requireValid(exactKeys(run, ['caseId', 'arm', 'run', 'metadata', 'output'])
    && arms.includes(run.arm) && [1, 2].includes(run.run)
    && isObject(run.metadata) && metadataFields.every(field => Object.hasOwn(run.metadata, field))
    && ['model', 'effort', 'budget', 'revision'].every(field => nonBlank(run.metadata[field]))
    && Number.isFinite(run.metadata.elapsedMs) && run.metadata.elapsedMs >= 0,
  'Execução inválida: declare modelo, effort, orçamento, revisão e duração');
  if (run.output === null) return null;
  const { output } = run;
  requireValid(exactKeys(output, ['markdown', 'sources']) && nonBlank(output.markdown) && Array.isArray(output.sources),
    'Saída inválida: forneça Markdown e fontes (ou null se a execução falhou)');
  const sources = output.sources.map(source => {
    requireValid(exactKeys(source, ['name', 'note', 'url']) && nonBlank(source.name)
      && typeof source.note === 'string' && (source.url === null || nonBlank(source.url)), 'Fonte inválida');
    return { name: source.name, note: source.note, url: source.url };
  });
  return { markdown: output.markdown, sources };
}

const runKey = (caseId, run, arm) => [caseId, run, arm].join(':');

function indexRuns(runs, cases, runsPerArm) {
  requireValid(Array.isArray(runs) && runs.length === cases.length * arms.length * runsPerArm,
    'Forneça exatamente duas execuções por caso e braço, inclusive falhas');
  const caseIds = new Set(cases.map(({ input }) => input.id));
  const indexed = new Map();
  for (const run of runs) {
    const output = normalize(run);
    const key = runKey(run.caseId, run.run, run.arm);
    requireValid(caseIds.has(run.caseId) && !indexed.has(key), 'Caso desconhecido ou execução duplicada');
    indexed.set(key, { output, producer: Object.fromEntries(metadataFields.map(field => [field, run.metadata[field]])) });
  }
  return indexed;
}

function visibleInput({ project, briefing, references, deliveryExample, expectedFormat }) {
  return { project, briefing, references: references.filter(ref => ref.access === 'acessivel'),
    deliveryExample, expectedFormat };
}

export function preparePackets({ split, seed, runs }) {
  const corpus = loadCorpus(split);
  requireValid(typeof seed === 'string' && /^[a-f0-9]{64}$/u.test(seed),
    'Use uma semente privada de 32 bytes em hexadecimal minúsculo');
  const indexed = indexRuns(runs, corpus.cases, corpus.rubric.runsPerCasePerArm);
  const opaque = (...values) => createHmac('sha256', Buffer.from(seed, 'hex'))
    .update(JSON.stringify([corpus.frozenSha256, split, ...values])).digest('hex').slice(0, 24);
  const order = [...corpus.cases].sort((a, b) => opaque('ordem', a.input.id).localeCompare(opaque('ordem', b.input.id)));
  const start = Number.parseInt(opaque('posição')[0], 16) % 2;
  const pairs = order.flatMap(({ input }, index) => [1, 2].map(run => {
    const pairId = opaque('dupla', input.id, run);
    const results = arms.map(arm => ({
      id: opaque('saída', input.id, run, arm), arm, ...indexed.get(runKey(input.id, run, arm)),
    }));
    return { pairId, caseId: input.id, run, results: (index + run + start) % 2 ? results.reverse() : results };
  }));
  const inputs = new Map(corpus.cases.map(({ input }) => [input.id, visibleInput(input)]));
  const packets = Object.fromEntries(evaluators.map(evaluator => {
    const reverse = evaluator === '2';
    const shown = reverse ? pairs.toReversed() : pairs;
    return [evaluator, {
      version: 1, evaluator, rubric: corpus.rubric,
      pairs: shown.map(({ pairId, caseId, results }) => ({
        pairId, input: inputs.get(caseId),
        outputs: (reverse ? results.toReversed() : results).map(({ id, output }) => ({ id, output })),
      })),
    }];
  }));
  const mapping = {
    version: 1, split, frozenSha256: corpus.frozenSha256,
    packetDigests: Object.fromEntries(evaluators.map(id => [id, digest(packets[id])])),
    pairs: pairs.map(({ results, ...pair }) => ({
      ...pair, results: results.map(({ id, arm, producer }) => ({ id, arm, producer })),
    })),
  };
  return { packets, sealedMapping: { mapping, sha256: digest(mapping) } };
}
