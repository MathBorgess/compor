import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';

const directory = new URL('../../../docs/evals/creative-direction-blind-v1/', import.meta.url);
const categories = [
  'campanha-com-prazo', 'exemplo-verbal-incompleto', 'referencias-divergentes',
  'regra-versus-referencia', 'link-inacessivel', 'correcao-temporal',
];
const splits = ['piloto', 'reserva'];
const ids = split => categories.map((_, index) => `${split}-0${index + 1}`);
const expectedFiles = [
  'protocol.md', 'rubric.json',
  ...splits.flatMap(split => ids(split).flatMap(id => [`${id}.inputs.json`, `${id}.constraints.json`])),
].sort();

export const sha256 = value => createHash('sha256').update(value).digest('hex');
export const digest = value => sha256(JSON.stringify(value));
export const nonBlank = value => typeof value === 'string' && /\S/u.test(value);
export const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);

export function requireValid(condition, message) {
  if (!condition) throw new Error(message);
}

export function exactKeys(value, keys) {
  return isObject(value) && Object.keys(value).length === keys.length
    && keys.every(key => Object.hasOwn(value, key));
}

function validateCase(input, truth, id, category, critical) {
  requireValid(exactKeys(input, ['id', 'category', 'project', 'briefing', 'references', 'deliveryExample', 'expectedFormat'])
    && input.id === id && input.category === category
    && [input.project, input.briefing, input.deliveryExample, input.expectedFormat].every(nonBlank),
  `Insumo inválido: ${id}`);
  requireValid(Array.isArray(input.references) && input.references.length >= 3 && input.references.length <= 5,
    `Quantidade de referências inválida: ${id}`);
  const refIds = new Set();
  let inaccessible = 0;
  for (const ref of input.references) {
    const available = ref?.access === 'acessivel';
    requireValid(exactKeys(ref, ['id', 'name', 'note', 'access', available ? 'content' : 'url'])
      && [ref.id, ref.name, ref.note].every(nonBlank) && !refIds.has(ref.id),
    `Referência inválida: ${id}`);
    refIds.add(ref.id);
    if (available) requireValid(nonBlank(ref.content), `Referência sem conteúdo: ${id}`);
    else {
      requireValid(ref.access === 'inacessivel' && typeof ref.url === 'string'
        && /^https:\/\/[\w-]+\.invalid\//u.test(ref.url), `Endereço indisponível inválido: ${id}`);
      inaccessible++;
    }
  }
  requireValid(inaccessible === (category === 'link-inacessivel' ? 1 : 0), `Estado de acesso inválido: ${id}`);
  requireValid(exactKeys(truth, ['id', 'explicit', 'criticalChecks']) && truth.id === id
    && Array.isArray(truth.explicit) && truth.explicit.length > 0 && truth.explicit.every(nonBlank)
    && exactKeys(truth.criticalChecks, critical) && Object.values(truth.criticalChecks).every(nonBlank),
  `Gabarito inválido: ${id}`);
}

function validateRubric(rubric) {
  const axes = ['fidelidade', 'rastreabilidade', 'justificativa', 'utilidade', 'formato'];
  const critical = ['restricao_explicita', 'fonte_inventada', 'mistura_projetos', 'aprovacao_presumida'];
  const gate = rubric.pilotGate;
  requireValid(rubric.version === 1 && JSON.stringify(rubric.scale) === '[0,1,2]'
    && JSON.stringify(rubric.requiredPerScore) === '["evidence","reason"]'
    && rubric.runsPerCasePerArm === 2
    && exactKeys(rubric.axes, axes) && axes.every(axis => Array.isArray(rubric.axes[axis])
      && rubric.axes[axis].length === 3 && rubric.axes[axis].every(nonBlank))
    && exactKeys(rubric.critical, critical) && Object.values(rubric.critical).every(nonBlank)
    && exactKeys(gate, ['cases', 'minWins', 'minWinOrTie', 'maxProposedCritical'])
    && gate.cases === 6 && gate.minWins === 4 && gate.minWinOrTie === 5 && gate.maxProposedCritical === 0,
  'Rubrica v1 inválida');
}

export function loadCorpus(split, root = directory) {
  requireValid(splits.includes(split), 'Use piloto ou reserva');
  const read = name => readFileSync(new URL(name, root));
  const sealBytes = read('SHA256SUMS.json');
  const seal = JSON.parse(sealBytes);
  const files = readdirSync(root).filter(name => name !== 'SHA256SUMS.json').sort();
  requireValid(seal.v === 1 && seal.algorithm === 'sha256' && exactKeys(seal.files, expectedFiles)
    && JSON.stringify(files) === JSON.stringify(expectedFiles), 'Lista de arquivos congelados inválida');
  const verified = new Map(expectedFiles.map(name => {
    const bytes = read(name);
    requireValid(seal.files[name] === sha256(bytes), `SHA-256 divergente: ${name}`);
    return [name, bytes];
  }));
  const json = name => JSON.parse(verified.get(name));
  const rubric = json('rubric.json');
  validateRubric(rubric);
  const cases = Object.fromEntries(splits.map(group => [group, ids(group).map((id, index) => {
    const input = json(`${id}.inputs.json`);
    const truth = json(`${id}.constraints.json`);
    validateCase(input, truth, id, categories[index], Object.keys(rubric.critical));
    return { input, truth };
  })]));
  const projects = Object.values(cases).flat().map(({ input }) => input.project);
  requireValid(new Set(projects).size === projects.length, 'Projetos repetidos entre casos');
  return { split, frozenSha256: sha256(sealBytes), rubric, cases: cases[split] };
}
