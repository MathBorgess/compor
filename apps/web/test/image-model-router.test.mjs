import assert from 'node:assert/strict';
import {test} from 'node:test';
import {routeImageModels} from '../lib/image-model-router.ts';

// Synthetic, prequalified offers only. No credentials, live tariffs or model calls.
const request={mode:'explore',change:'explore',format:'single',originals:0,needsText:false,grossLimitMicroUSD:300_000};
const offer=(profile,overrides={})=>({
  profile,version:'pilot-v1',enabled:true,authorized:true,format:'single',
  qualifiedFor:['refine','quick','artisan','text','economy','spatial','difficult'],
  maxMicroUSD:20_000,latencyMs:500,...overrides,
});
const all=['flare','sunburst','flux','muse','seedream','gemini'].map(profile=>offer(profile));
function routed(input,offers=all){
  const result=routeImageModels({...request,...input},offers);
  assert.equal(result.status,'routed',JSON.stringify(result));
  assert.equal(result.retryAutomatically,false);
  return result;
}
function blocked(input,offers,reason){
  const result=routeImageModels({...request,...input},offers);
  assert.equal(result.status,'blocked');
  assert.equal(result.reason,reason);
  assert.equal(result.retryAutomatically,false);
  assert.equal(Object.hasOwn(result,'items'),false);
  return result;
}
const profiles=result=>result.items.map(item=>item.profile);
const refinement={mode:'refine',origin:'seedream',change:'distance'};
const correct={mode:'correct',change:'hands'};

test('B + E01 retains the eligible gesture executor for all distances with zero attachments',()=>{
  const plan=routed(refinement,[offer('flare',{maxMicroUSD:1000}),offer('seedream',{maxMicroUSD:28_000})]);
  assert.equal(plan.grossMicroUSD,84_000);
  assert.deepEqual(profiles(plan),['seedream','seedream','seedream']);
  assert.deepEqual(plan.items.map(item=>item.position),[1,2,3]);
  for(const item of plan.items){
    assert.equal(item.model,'bytedance-seed/seedream-5-5');
    assert.equal(item.operator,'seed');
    assert.equal(item.provider,'openrouter');
    assert.equal(item.reason,'refine');
    assert.equal(item.version,'pilot-v1');
    assert.ok(item.explanation);
  }
  assert.deepEqual(profiles(routed({...refinement,change:'angle',pin:'flare'})),['flare','flare','flare']);
  assert.deepEqual(profiles(routed({...refinement,change:'light'},[offer('flare'),offer('seedream',{enabled:false})])),['flare','flare','flare']);
});

test('a private evaluation is bound to a separate explicit grant and ceiling, never a studio activation',()=>{
  const catalog=[offer('seedream',{enabled:false,qualifiedFor:[],evaluationAuthorized:true})];
  const trial={...refinement,purpose:'evaluation'};
  assert.deepEqual(profiles(routed(trial,catalog)),['seedream','seedream','seedream']);
  blocked(refinement,catalog,'no_eligible_profile');
  blocked({...trial,grossLimitMicroUSD:undefined},catalog,'invalid_request');
  blocked(trial,all,'no_eligible_profile');
  blocked(trial,[{...catalog[0],authorized:false}],'no_eligible_profile');
});

test('quick divergence shares three slots, alternates ties by explicit batch and replays deterministically',()=>{
  const first=routed({quickBatchIndex:0});
  assert.deepEqual(profiles(first),['flux','flare','flux']);
  assert.deepEqual(profiles(routed({quickBatchIndex:1})),['flare','flux','flare']);
  assert.deepEqual(routed({quickBatchIndex:0}),first);
  assert.deepEqual(routed({quickBatchIndex:2},[...all].reverse()),first);
  assert.equal(first.items[0].model,'black-forest-labs/flux-3-1-image');
  assert.equal(first.items[1].model,'gpt-image-2.6-flare');
  assert.deepEqual(profiles(routed({},[offer('flare'),offer('flux',{enabled:false})])),['flare','flare','flare']);
});

test('budget, measured useful cost and latency take precedence over quick alternation',()=>{
  const mixed=[offer('flux',{maxMicroUSD:10_000}),offer('flare',{maxMicroUSD:40_000})];
  assert.deepEqual(profiles(routed({quickBatchIndex:1},mixed)).sort(),['flare','flux','flux']);
  const constrained=routed({grossLimitMicroUSD:59_999},mixed);
  assert.deepEqual(profiles(constrained),['flux','flux','flux']);
  for(const item of constrained.items)assert.deepEqual(item.eligible,['flux']);
  blocked({grossLimitMicroUSD:29_999},mixed,'budget');
  const cheap=offer('flare',{usefulCostMicroUSD:9000});
  const slow=offer('flux',{latencyMs:501});
  assert.equal(profiles(routed({},[cheap,slow])).filter(p=>p==='flare').length,2);
  assert.equal(profiles(routed({},[offer('flare'),slow])).filter(p=>p==='flare').length,2);
  assert.deepEqual(profiles(routed({deadlineMs:500},[cheap,slow])),['flare','flare','flare']);
});

test('each exploration position may have a different task, including spatial constraints and tactile material',()=>{
  const items=[{focus:'artisan'},{spatial:'negative-space'},{focus:'economy'}];
  const result=routed({items});
  assert.deepEqual(profiles(result),['seedream','gemini','muse']);
  assert.deepEqual(result.items.map(item=>item.provider),['openrouter','gemini','openrouter']);
  assert.equal(result.items[1].model,'gemini-nano-banana-3');
  assert.equal(result.items[2].operator,'meta');
  assert.equal(result.items[2].model,'meta/muse-image-2');
});

test('moving a hand clear of a label and repairing anatomy are different single-image corrections',()=>{
  const moved=routed({...correct,change:'spatial',items:[{spatial:'overlap'}]});
  assert.deepEqual(profiles(moved),['gemini']);
  const repair=routed({...correct,items:[{spatial:'overlap',difficulty:'anatomy'}]});
  assert.deepEqual(profiles(repair),['sunburst']);
  assert.equal(repair.items[0].model,'gpt-image-2.6-sunburst');
  assert.equal(repair.items[0].provider,'openai');
  assert.equal(repair.items[0].reason,'difficult');
  assert.deepEqual(profiles(routed({...correct,change:'text'})),['flare']);
  assert.deepEqual(profiles(routed({...correct,change:'prices'})),['sunburst']);
  assert.equal(routed({items:[{},{difficulty:'confirmed-recurrence'},{}]}).items[1].profile,'sunburst');
  assert.equal(profiles(routed({})).includes('sunburst'),false);
});

test('an explicitly fixed profile never overrides capability, format, approval or credential constraints',()=>{
  const input={...refinement,pin:'seedream'};
  for(const [overrides,reason] of [
    [{authorized:false},'unauthorized'],[{enabled:false},'disabled'],
    [{format:'story'},'format'],[{qualifiedFor:['artisan']},'unqualified'],
    [{supportsPromptOnly:false},'requires_original'],[{maxMicroUSD:null},'unknown_price'],
  ]){
    const result=blocked(input,[offer('seedream',overrides),offer('flare')],'no_eligible_profile');
    assert.ok(result.exclusions.some(e=>e.profile==='seedream'&&e.reason===reason));
  }
  blocked({...input,originals:11},[offer('seedream')],'no_eligible_profile');
  blocked({...input,needsText:true},[offer('seedream',{supportsText:false})],'no_eligible_profile');
  blocked({...input,needsText:true},[offer('seedream',{qualifiedFor:['refine']})],'no_eligible_profile');
  assert.deepEqual(profiles(routed({...input,originals:1})),['seedream','seedream','seedream']);
});

test('a controlled trio cannot combine disjoint qualifications to bypass a shared profile',()=>{
  const catalog=[offer('gemini',{qualifiedFor:['spatial']}),offer('seedream',{qualifiedFor:['refine']})];
  blocked({...refinement,items:[{spatial:'alignment'},{},{}]},catalog,'incompatible_refinement');
  const combined={...correct,items:[{spatial:'position'}]};
  blocked(combined,[offer('sunburst',{qualifiedFor:['difficult']})],'no_eligible_profile');
});

test('a specialist requirement on one controlled variant selects a single executor for the whole comparison',()=>{
  const items=[{}, {spatial:'perspective'}, {}];
  assert.deepEqual(profiles(routed({...refinement,items})),['gemini','gemini','gemini']);
  items[2]={difficulty:'anatomy'};
  assert.deepEqual(profiles(routed({...refinement,items})),['sunburst','sunburst','sunburst']);
});

test('verified subsidy covers one profile on this operation, once across the entire batch',()=>{
  const input={...refinement,change:'hands',operationId:'order-1',nowMs:100,netLimitMicroUSD:30_000};
  const subsidy={verified:true,profile:'sunburst',payer:'account-a',operationId:'order-1',expiresAtMs:101,amountMicroUSD:30_000};
  const catalog=(override={})=>[offer('sunburst',{payer:'account-a',subsidy:{...subsidy,...override}})];
  const result=routed(input,catalog());
  assert.deepEqual([result.grossMicroUSD,result.subsidyMicroUSD,result.netMicroUSD],[60_000,30_000,30_000]);
  blocked({...input,netLimitMicroUSD:29_999},catalog(),'budget');
  blocked({...input,grossLimitMicroUSD:59_999},catalog(),'budget');
  blocked({...input,creditsOnly:true},catalog(),'budget');
  const full=routed({...input,creditsOnly:true},catalog({amountMicroUSD:100_000}));
  assert.deepEqual([full.subsidyMicroUSD,full.netMicroUSD],[60_000,0]);
  blocked({...input,fixedMicroUSD:1,creditsOnly:true},catalog({amountMicroUSD:100_000}),'budget');
  for(const mismatch of [{verified:false},{amountMicroUSD:0},{profile:'gemini'},{payer:'account-b'},{operationId:'other'},{expiresAtMs:100}]){
    blocked(input,catalog(mismatch),'budget');
  }
  blocked(input,[offer('sunburst')],'budget');
});

test('never count missing prices as free or use subsidy to bypass the gross limit',()=>{
  const control=[offer('flare',{maxMicroUSD:null})];
  blocked({},control,'no_eligible_profile');
  const unknown=routed({grossLimitMicroUSD:undefined},control);
  assert.equal(unknown.grossMicroUSD,null);
  assert.equal(unknown.netMicroUSD,null);
  blocked({grossLimitMicroUSD:undefined,creditsOnly:true},control,'no_eligible_profile');
  blocked({grossLimitMicroUSD:undefined},[offer('flux',{maxMicroUSD:null})],'no_eligible_profile');
  blocked({fixedMicroUSD:1,grossLimitMicroUSD:60_000},all,'budget');
});

test('reject malformed or ambiguous routing inputs with no executable plan',()=>{
  for(const bad of [{items:[{}]},{mode:'correct'},{items:[{}, {}, {profile:'sunburst'}]},
    {grossLimitMicroUSD:-1},{quickBatchIndex:1.1},{originals:-1},{pin:'unknown'},{prompt:'difícil'},
    {imageUrl:'https://invalid.test/example'},{priorStatus:'unknown'}]){
    blocked(bad,all,'invalid_request');
  }
  for(const bad of [[offer('flux'),offer('flux')],[offer('flux',{maxMicroUSD:1.5})],
    [offer('flare',{maxMicroUSD:Number.MAX_SAFE_INTEGER})],[offer('flux',{operator:'other'})]]){
    blocked({},bad,'invalid_catalog');
  }
});
