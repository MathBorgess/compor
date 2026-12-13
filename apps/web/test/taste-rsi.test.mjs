import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import test from 'node:test';
import {measureTasteInteractions} from '../lib/taste-interaction-metrics.ts';
import {createEmptySoul, runTasteRsiStep} from '../lib/taste-rsi.ts';
import {triageProfile} from '../lib/taste-triage.ts';

const at = '2026-11-23T10:15:00Z';
const hash = value => createHash('sha256').update(value).digest('hex');
const grant = {ownerId:'owner_1', connectionId:'conn_1', grantVersion:'grant_1', source:'pinterest',
  collections:['board_1', 'board_2'], scopes:['read', 'analyze_metadata']};
const job = {...grant, v:1, jobId:'job_1', status:'queued', coverage:{eligible:null, sampled:0, analyzed:0, clusters:0}};
const ref = {id:'reference_1', connectionId:'conn_1', collectionId:'board_1', observedAt:at,
  digest:hash('reference_1'), grantVersion:'grant_1', selection:'selected',
  attributes:[{dimension:'palette', value:'warm'}]};
const triage = {job, grant:{...grant, status:'granted'}, limit:2, items:[ref]};
const current = createEmptySoul('owner_1', 'taste-policy-01', at);
const signal = {id:'signal_1', ownerId:'owner_1', generationId:'art_1', action:'accept', context:'general', observedAt:at};
const heldOut = {v:1, id:'fixture_1', fixtureDigest:hash('fixture_1'), split:'holdout', task:'taste', inputRef:'taste_case_1',
  expected:{outcome:'deliver', factIds:[], referenceIds:['heldout_ref_1']}};
const input = {runId:'run_1', createdAt:at, current, triage:[triage], feedback:[signal], holdout:[heldOut]};
const claim = {id:'warm_palette', state:'hypothesis', statement:'Prefere [paletas] quentes.', subject:'creator',
  facet:'visual', context:'general', confidence:0.5, rationale:'Cor presente na referência escolhida.'};

function provider({adherence = 2, vetoes = [], abstain = false, changeClaim = item => item} = {}) {
  const orders = [];
  return {
    orders,
    async propose(proposer) {
      assert.equal(Object.hasOwn(proposer, 'holdout'), false);
      assert.equal(Object.hasOwn(proposer.current, 'ownerId'), false);
      return {v:1, id:'patch_1', baseVersion:'soul-001', candidateVersion:'soul-002',
        triggerIds:proposer.triggerIds, review:'pending',
        changes:[{op:'add', claim:changeClaim({...claim, evidence:[proposer.descriptors[0].evidence]})}]};
    },
    async judge({case:testCase, artifacts}) {
      assert.equal(testCase.id, heldOut.id);
      assert.deepEqual(Object.keys(artifacts[0]), ['claims', 'digest']);
      const a = !!artifacts[0].claims.length;
      orders.push(a);
      return {v:1, caseId:testCase.id, rubricVersion:'taste-fixture-v1', judgeVersion:'fake-v1', kind:'model',
        artifacts:artifacts.map(item => item.digest), winner:abstain ? 'abstain' : adherence ? a ? 'A' : 'B' : 'tie',
        dimensions:['A', 'B'].map((arm, index) => ({id:`reference_adherence_${arm}`,
          score:abstain ? null : artifacts[index].claims.length ? adherence : 0,
          evidenceIds:['heldout_ref_1']})), vetoes};
    },
  };
}

test('triage checks account, grant version, scope and collection before sampling and deduplication', () => {
  const items = [
    {...ref, id:'wrong_board', collectionId:'forbidden', digest:hash('wrong_board')},
    {...ref, id:'stale', grantVersion:'grant_0', digest:hash('stale')},
    {...ref, id:'duplicate', selection:'saved'},
    {...ref, id:'reference_3', digest:hash('reference_3')},
    {...ref, id:'reference_2', digest:hash('reference_2'), collectionId:'board_2', selection:'counterexample'},
    {...ref, id:'no_metadata', digest:hash('no_metadata'), attributes:[]}, ref,
  ];
  const queued = {...triage, items};
  const actual = triageProfile(queued);
  assert.deepEqual(actual, triageProfile({...queued, items:[...items].reverse()}));
  assert.deepEqual(actual.excluded, {unauthorized:2, duplicate:1, missingAttributes:1, sampleLimit:1});
  assert.deepEqual(actual.job.coverage, {eligible:5, sampled:2, analyzed:2, clusters:0});
  assert.deepEqual(actual.descriptors.map(item => [item.id, item.evidence.polarity]),
    [['reference_1', 'support'], ['reference_2', 'counter']]);
  for (const badGrant of [{ownerId:'other'}, {scopes:['read', 'generation']}, {status:'revoked'}]) {
    assert.deepEqual(triageProfile({...queued, grant:{...queued.grant, ...badGrant}}).descriptors, []);
  }
});

test('replays a deterministic, traceable SOUL and retains the incumbent until human review', async () => {
  const fake = provider();
  const result = await runTasteRsiStep(input, fake);
  assert.equal(result.decision, 'review_required');
  assert.equal(result.proposal.review, 'pending');
  assert.equal(result.proposal.evalRunId, input.runId);
  assert.deepEqual(result.current, current);
  assert.deepEqual(result, await runTasteRsiStep(input, provider()));
  assert.deepEqual(fake.orders, [false, true]);
  assert.equal(result.candidate.record.parent, 'soul-001');
  assert.equal(result.candidate.versionNumber, 2);
  assert.equal(result.candidate.record.status, 'draft');
  assert.equal(result.candidate.record.markdownDigest, hash(result.candidate.markdown));
  assert.match(result.candidate.markdown, /Evidências: reference:reference&#95;1 \(support\)/);
  assert.match(result.candidate.markdown, /Motivo: Cor presente na referência escolhida/);
  assert.match(result.candidate.markdown, /## Mudanças\n- add: warm&#95;palette/);
  assert.deepEqual(result.metrics, {currentAdherence:0, candidateAdherence:1, tastePreference:1,
    assessed:2, total:2, abstained:0, vetoed:0});
  const bootstrap = await runTasteRsiStep({...input, feedback:[]}, provider());
  assert.equal(bootstrap.decision, 'review_required');
  assert.deepEqual(bootstrap.proposal.triggerIds, []);
});

test('non-improvement, abstention and literal-text veto retain candidate debugging data without activation', async () => {
  for (const [options, reason] of [[{adherence:0}, 'no_improvement'],
    [{abstain:true}, 'incomplete'], [{vetoes:['literal_text']}, 'veto']]) {
    const result = await runTasteRsiStep(input, provider(options));
    assert.equal(result.decision, 'rejected');
    assert.equal(result.reason, reason);
    assert.equal(result.proposal.review, 'rejected');
    assert.deepEqual(result.current, current);
    assert.equal(result.candidate.record.status, 'draft');
    assert.equal(result.evaluations.length, 2);
    if (options.abstain) assert.equal(result.metrics.candidateAdherence, null);
  }
});

test('blocks unsupported, revoked and cross-account evidence and prevents holdout leakage', async () => {
  for (const changeClaim of [
    item => ({...item, state:'confirmed'}),
    item => ({...item, evidence:[{...item.evidence[0], grantVersion:'wrong_grant'}]}),
    item => ({...item, evidence:[{...item.evidence[0], id:'heldout_ref_1'}]}),
  ]) {
    const fake = provider({changeClaim});
    assert.deepEqual(await runTasteRsiStep(input, fake), {current, decision:'no_proposal', reason:'invalid_patch'});
    assert.deepEqual(fake.orders, []);
  }
  await assert.rejects(runTasteRsiStep({...input, feedback:[{...signal, ownerId:'other'}]}, provider()), /feedback owner/);
  const overlap = {...heldOut, expected:{...heldOut.expected, referenceIds:[ref.id]}};
  await assert.rejects(runTasteRsiStep({...input, holdout:[overlap]}, provider()), /holdout overlap/);
  const first = await runTasteRsiStep(input, provider());
  const revoked = {...triage, grant:{...triage.grant, status:'revoked'}};
  const active = {...first.candidate, record:{...first.candidate.record, status:'active'}};
  await assert.rejects(runTasteRsiStep({...input, current:active, triage:[revoked]}, provider()), /evidence unavailable/);
});

test('measures mature interactions without treating no response as rejection', () => {
  const human = {action:'human_turn'};
  const art = (action, artifactId = 'art_1') => ({action, artifactId});
  const logs = [
    {taskId:'first', mature:true, events:[human, art('shown'), art('accept')]},
    {taskId:'corrected', mature:true, events:[human, art('shown'), art('reject'), human,
      {...art('edit'), changedFields:['headline', 'headline', 'palette']}, art('regenerate'),
      art('shown', 'art_2'), art('accept', 'art_2')]},
    {taskId:'silent', mature:true, events:[human, art('shown')]},
    {taskId:'noArt', mature:true, events:[human]},
    {taskId:'immature', mature:false, events:[human, art('shown')]},
  ];
  const result = measureTasteInteractions(logs);
  assert.deepEqual(result.taskSuccess, {numerator:2, denominator:4, rate:0.5});
  assert.deepEqual(result.firstPassAcceptance, {numerator:1, denominator:3, rate:1/3});
  assert.deepEqual(result.generationAcceptance, {numerator:2, denominator:4, rate:0.5});
  assert.deepEqual(result.generationRejection, {numerator:1, denominator:4, rate:0.25});
  assert.equal(result.generationsWithoutDecision, 1);
  assert.equal(result.editRate.rate, 1/3);
  assert.equal(result.regenerationRate.rate, 1/3);
  assert.equal(result.meanChangedFieldsPerEditedTask, 2);
  assert.deepEqual(result.turnsToAcceptedArt, {accepted:2, censored:2, median:1, p90:2});
  assert.equal(measureTasteInteractions([]).taskSuccess.rate, null);
  assert.throws(() => measureTasteInteractions([{taskId:'invalid', mature:true, events:[human, art('reject')]}]), /unshown/);
});
