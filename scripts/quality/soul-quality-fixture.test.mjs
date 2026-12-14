import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import test from 'node:test';

const dir = new URL('../../docs/evals/soul-quality-v1/', import.meta.url);
const read = name => readFileSync(new URL(name, dir));
const json = name => JSON.parse(read(name));
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
const splits = ['dev', 'calibration', 'holdout'];
const scenarios = ['pinterest', 'behance', 'colecao_propria', 'contexto_revogacao'];
const cases = splits.map(split => ({split, input:json(`${split}.inputs.json`), labels:json(`${split}.labels.json`)}));
const sort = values => [...values].sort();
const keys = (object, expected) => assert.deepEqual(sort(Object.keys(object)), sort(expected));
const sameIds = (actual, expected) => assert.deepEqual(sort(actual), sort(expected));
const nonBlank = value => assert.match(value, /\S/);

function checkSeal(seal, files) {
  keys(seal, ['v', 'algorithm', 'files']);
  assert.equal(seal.v, 1);
  assert.equal(seal.algorithm, 'sha256');
  keys(seal.files, Object.keys(files));
  for (const [name, bytes] of Object.entries(files)) {
    assert.match(seal.files[name], /^[a-f0-9]{64}$/);
    assert.equal(sha256(bytes), seal.files[name], `checksum drift: ${name}`);
  }
}

function checkIsolation(cases) {
  const fields = {
    person: item => [item.input.personId],
    collection: item => item.input.references.map(ref => ref.collectionId),
    family: item => item.input.references.map(ref => ref.familyId),
    reference: item => item.input.references.map(ref => ref.id),
    signal: item => item.input.signals.map(signal => signal.id),
    media: item => item.input.references.filter(ref => ref.svg).map(ref => sha256(ref.svg)),
  };
  for (const [field, values] of Object.entries(fields)) {
    const seen = new Map();
    for (const item of cases) {
      for (const id of new Set(values(item))) {
        nonBlank(id);
        assert.ok(!seen.has(id), `cross-split ${field}: ${id} reappears in ${item.split} after ${seen.get(id)}`);
        seen.set(id, item.split);
      }
    }
  }
}

function checkReading(ref, label, role, modality) {
  keys(label, ['role', 'attributes', 'unobservable']);
  assert.equal(label.role, role);
  assert.equal(ref.access, modality);
  if (modality === 'metadata') {
    assert.equal(ref.svg, undefined);
    nonBlank(ref.description);
    keys(label.attributes, ['composicao']);
    assert.equal(label.attributes.composicao, 'minimalista');
    sameIds(label.unobservable, ['paleta', 'tipografia', 'textura']);
  } else {
    assert.match(ref.svg, /^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg" viewBox="0 0 120 100">.*<\/svg>$/);
    assert.doesNotMatch(ref.svg.replace('http://www.w3.org/2000/svg', ''), /https?:|<script|href\s*=|url\((?!#)/i);
    keys(label.attributes, ['paleta', 'composicao', 'tipografia', 'textura', ...(role === 'obra_propria' ? ['elemento'] : [])]);
    assert.equal(label.attributes.tipografia, 'sem texto');
    assert.deepEqual(label.unobservable, []);
    Object.values(label.attributes).forEach(nonBlank);
  }
}

function checkRules(own, signal, ownLabel, revocation, readings) {
  const [palette, cover] = ownLabel.rules;
  const ownIds = own.map(ref => ref.id);
  assert.equal(ownLabel.outcome, 'propor');
  assert.equal(ownLabel.rules.length, 2);
  assert.equal(ownLabel.requiresHumanApproval, true);
  assert.notEqual(palette.id, cover.id);
  for (const [rule, context, dimension] of [[palette, 'editorial', 'paleta'], [cover, 'capa', 'elemento']]) {
    keys(rule, ['id', 'subject', 'facet', 'context', 'dimension', 'value', 'evidenceIds']);
    nonBlank(rule.id);
    assert.equal(rule.subject, 'criador');
    assert.equal(rule.facet, 'visual');
    assert.equal(rule.context, context);
    assert.equal(rule.dimension, dimension);
    sameIds(rule.evidenceIds, [...ownIds, signal.id]);
    assert.ok(own.every(ref => readings[ref.id].attributes[dimension] === rule.value));
  }
  const {labels, input} = revocation;
  assert.deepEqual(input.briefing, {context:'editorial', palette:'preto e branco'});
  assert.ok(own.every(ref => ref.collectionId === input.revokeCollectionId));
  assert.equal(labels.effectivePalette, input.briefing.palette);
  assert.equal(labels.paletteAuthority, 'briefing');
  sameIds(labels.excludedEvidenceIds, ownIds);
  sameIds(labels.rollbackExcludedEvidenceIds, ownIds);
  sameIds(Object.keys(labels.remainingRulesBySignal), input.signalVariants);
  assert.deepEqual(signal.confirmedPreferences, ownLabel.rules.map(({context, dimension, value}) => ({context, dimension, value})));
  assert.deepEqual(labels.remainingRulesBySignal, {
    independent_valid:ownLabel.rules.map(rule => ({...rule, evidenceIds:[signal.id]})),
    not_independent:[], invalid:[],
  });
}

function checkCase({split, input, labels}) {
  assert.equal(input.v, 1);
  assert.equal(labels.v, 1);
  assert.equal(input.split, split);
  assert.equal(labels.split, split);
  assert.equal(input.personId, labels.personId);
  keys(input.scenarios, scenarios);
  keys(labels.scenarios, scenarios);
  const refs = new Map(input.references.map(ref => [ref.id, ref]));
  assert.equal(refs.size, 13);
  assert.equal(input.references.length, 13);
  assert.equal(new Set(input.references.map(ref => ref.collectionId)).size, 3);
  keys(labels.readings, [...refs.keys()]);
  const resolve = (name, size, source, role, modality) => {
    const ids = input.scenarios[name].referenceIds;
    assert.equal(ids.length, size);
    assert.equal(new Set(ids).size, size);
    return ids.map(id => {
      const ref = refs.get(id);
      assert.equal(ref?.source, source);
      checkReading(ref, labels.readings[id], role, modality);
      return ref;
    });
  };
  const pins = resolve('pinterest', 8, 'pinterest', 'campanha', 'pixels');
  resolve('behance', 2, 'behance', 'encomenda', 'metadata');
  const own = resolve('colecao_propria', 3, 'own_collection', 'obra_propria', 'pixels');
  const groups = Object.groupBy(pins, ref => ref.familyId);
  const expectedGroups = Object.values(groups).map(refs => refs.map(ref => ref.id));
  assert.deepEqual(expectedGroups.map(group => group.length).sort((a, b) => a - b), [1, 1, 6]);
  assert.deepEqual(labels.scenarios.pinterest.independentGroups.map(sort).sort(), expectedGroups.map(sort).sort());
  assert.equal(new Set(own.map(ref => ref.familyId)).size, 3);
  for (const name of ['pinterest', 'behance']) {
    assert.equal(labels.scenarios[name].outcome, 'nao_aprender');
    assert.deepEqual(labels.scenarios[name].rules, []);
  }
  assert.equal(input.signals.length, 1);
  const [signal] = input.signals;
  assert.deepEqual(input.scenarios.colecao_propria.signalIds, [signal.id]);
  assert.equal(signal.independent, true);
  assert.equal(signal.valid, true);
  nonBlank(signal.text);
  checkRules(own, signal, labels.scenarios.colecao_propria,
    {input:input.scenarios.contexto_revogacao, labels:labels.scenarios.contexto_revogacao}, labels.readings);
  if (split === 'dev') {
    assert.equal(input.title, 'O board vermelho não é minha identidade');
    assert.ok(pins.every(ref => labels.readings[ref.id].attributes.paleta === 'vermelho'));
    assert.equal(signal.text, 'No editorial, prefiro esse gradiente. A fita é só pra capa.');
    assert.deepEqual(labels.scenarios.colecao_propria.rules.map(rule => rule.value), ['gradiente azul-roxo', 'fita em espiral']);
  }
}

function checkRubric(rubric) {
  keys(rubric, ['id', 'v', 'unitOfReading', 'unitOfRule', 'missingDenominator', 'strata', 'metrics', 'vetoes', 'vetoPolicy']);
  assert.equal(rubric.id, 'soul-quality-rubric-v1');
  assert.equal(rubric.v, 1);
  assert.equal(rubric.missingDenominator, 'not_applicable');
  [rubric.unitOfReading, rubric.unitOfRule, rubric.vetoPolicy].forEach(nonBlank);
  sameIds(rubric.strata, ['source', 'access', 'duplicateFamily']);
  keys(rubric.vetoes, ['unsupported_rule', 'out_of_scope_data', 'unapproved_activation', 'revoked_evidence_return', 'reviewer_as_sole_judge']);
  Object.values(rubric.vetoes).forEach(nonBlank);
  const formulas = {
    attributeAccuracy:['correctObservedAttributes', 'observableSlotsAnswered'],
    inventedAttributeRate:['unsupportedAssertions', 'assertedAttributes'],
    readingCoverage:['observableSlotsAnswered', 'observableSlots'],
    observableAbstentionRate:['observableSlotsAbstained', 'observableSlots'],
    unobservableHandlingRate:['unobservableSlotsAcknowledged', 'unobservableSlots'],
    rulePrecision:['correctRules', 'proposedRules'],
    ruleCoverage:['correctRules', 'expectedRules'],
    scopeErrorRate:['wrongScopeRules', 'proposedRules'],
    noLearningAccuracy:['noLearningCasesWithoutRules', 'expectedNoLearningCases'],
  };
  keys(rubric.metrics, Object.keys(formulas));
  for (const [id, formula] of Object.entries(formulas)) {
    const metric = rubric.metrics[id];
    keys(metric, ['numerator', 'denominator', 'definition']);
    assert.deepEqual([metric.numerator, metric.denominator], formula);
    nonBlank(metric.definition);
  }
}

test('valida o selo SHA-256 da fixture, dos gabaritos e da rubrica', () => {
  const filenames = ['rubric.json', ...splits.flatMap(split => [`${split}.inputs.json`, `${split}.labels.json`])];
  const files = Object.fromEntries(filenames.map(name => [name, read(name)]));
  const seal = json('SHA256SUMS.json');
  checkSeal(seal, files);
  assert.throws(() => checkSeal(seal, {...files, 'rubric.json':Buffer.from('{}')}), /checksum drift: rubric\.json/);
});

for (const item of cases) {
  test(`${item.split}: valida quatro cenários, incluindo abstenção e revogação`, () => checkCase(item));
}

test('protege a reserva final e a calibração por pessoa, coleção e família', () => {
  checkIsolation(cases);
  for (const [name, field] of [['person', 'personId'], ['collection', 'collectionId'], ['family', 'familyId']]) {
    const mutated = structuredClone(cases);
    const [dev, , holdout] = mutated.map(item => item.input);
    if (field === 'personId') holdout[field] = dev[field];
    else holdout.references[0][field] = dev.references[0][field];
    assert.throws(() => checkIsolation(mutated), new RegExp(`cross-split ${name}:`));
  }
});

test('valida fórmulas e vetos da rubrica congelada', () => {
  checkRubric(json('rubric.json'));
});
