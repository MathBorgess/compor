import {z} from 'zod';
import {imageEvaluationSpec} from '@compor/images-api/evaluation';

// This is a server decision over an authenticated snapshot, never a grant to
// send a request. The caller binds the selected items to the reservation.
const profiles=z.enum(['flare','flux','seedream','sunburst','gemini','muse']);
const format=z.enum(['single','feed','story','carousel','collection']);
const task=z.enum(['refine','quick','artisan','text','economy','spatial','difficult']);
const microUSD=z.int().nonnegative().max(Math.floor(Number.MAX_SAFE_INTEGER/4));
const id=z.string().min(1).max(128);
const signals=z.strictObject({
  spatial:z.enum(['position','scale','perspective','depth','negative-space','alignment','overlap']).optional(),
  difficulty:z.enum(['anatomy','identity-detail','price-association','confirmed-recurrence']).optional(),
  focus:z.enum(['artisan','text','economy']).optional(),
});
const requestSchema=z.strictObject({
  purpose:z.enum(['studio','evaluation']).optional(),
  mode:z.enum(['explore','refine','correct']),
  change:z.enum(['explore','distance','light','angle','gesture','hands','text','spatial','identity','prices','material','economy']),
  format,originals:z.int().min(0).max(20),needsText:z.boolean(),
  origin:profiles.optional(),pin:profiles.optional(),
  items:z.array(signals).max(3).optional(),
  // Zero-based index of the explicit quick batch on this post, never a retry count.
  quickBatchIndex:z.int().nonnegative().optional(),
  deadlineMs:z.int().positive().optional(),
  grossLimitMicroUSD:microUSD.optional(),netLimitMicroUSD:microUSD.optional(),
  creditsOnly:z.boolean().optional(),fixedMicroUSD:microUSD.optional(),
  operationId:id.optional(),nowMs:z.int().nonnegative().optional(),
});

// One offer per profile for this exact format, size, payer, tariff and set of
// originals. "authorized" must come from the server's per-recipient checks.
const offerSchema=z.strictObject({
  profile:profiles,enabled:z.boolean(),authorized:z.boolean(),format,
  qualifiedFor:z.array(task).max(task.options.length),
  evaluationAuthorized:z.boolean().optional(),
  version:id.optional(),maxOriginals:z.int().nonnegative().max(20).optional(),
  supportsPromptOnly:z.boolean().optional(),supportsText:z.boolean().optional(),
  maxMicroUSD:microUSD.positive().nullable(),
  usefulCostMicroUSD:microUSD.optional(),latencyMs:z.int().positive().optional(),
  payer:id.optional(),
  // Verified, disjoint allocation for the whole operation, not per image.
  subsidy:z.strictObject({
    verified:z.boolean(),payer:id,profile:profiles,operationId:id,
    expiresAtMs:z.int().positive(),amountMicroUSD:microUSD,
  }).optional(),
});
const catalogSchema=z.array(offerSchema).max(profiles.options.length)
  .refine(rows=>new Set(rows.map(o=>o.profile)).size===rows.length);

export type ImageRouterProfile=z.infer<typeof profiles>;
export type ImageRouterRequest=z.infer<typeof requestSchema>;
export type ImageRouterOffer=z.infer<typeof offerSchema>;
type Task=z.infer<typeof task>;
type Signals=z.infer<typeof signals>;

function destination(profile:ImageRouterProfile){
  if(profile==='flare'||profile==='sunburst'){
    return {provider:'openai',operator:'openai',model:'gpt-image-2.6-'+profile,maxReferences:20} as const;
  }
  return imageEvaluationSpec(profile);
}

const preference:Partial<Record<Task,ImageRouterProfile>>={
  spatial:'gemini',difficult:'sunburst',text:'flare',artisan:'seedream',economy:'muse',
};
function requirements(request:ImageRouterRequest,signal:Signals){
  // A hand in front of a label is a spatial problem. The hand's anatomy
  // becomes a separate constraint only when it must actually be corrected.
  const {change}=request;
  const hard=signal.difficulty||['hands','identity','prices'].includes(change);
  const spatial=signal.spatial||change==='spatial';
  const literal=request.needsText||signal.focus==='text'||signal.difficulty==='price-association'||
    change==='text'||change==='prices';
  let primary:Task;
  if(hard)primary='difficult';
  else if(spatial)primary='spatial';
  else if(change==='text')primary='text';
  else if(change==='material')primary='artisan';
  else if(change==='economy')primary='economy';
  else if(request.mode!=='explore')primary='refine';
  else primary=signal.focus??(literal?'text':'quick');
  const required=new Set<Task>([primary]);
  if(spatial)required.add('spatial');
  if(literal)required.add('text');
  return {primary,required,preferred:primary==='refine'?request.origin:preference[primary]};
}
type Need=ReturnType<typeof requirements>;

const normalized=(value:ImageRouterRequest['format'])=>value==='feed'?'single':value;
function requiresQuote(request:ImageRouterRequest){
  return request.grossLimitMicroUSD!==undefined||request.netLimitMicroUSD!==undefined||request.creditsOnly===true;
}

function incompatible(request:ImageRouterRequest,need:Need,offer:ImageRouterOffer){
  if(normalized(offer.format)!==normalized(request.format))return 'format';
  if(need.required.has('text')&&offer.supportsText===false)return 'text';
  if(request.originals===0&&offer.supportsPromptOnly===false)return 'requires_original';
  const limit=destination(offer.profile).maxReferences;
  if(request.originals>Math.min(limit,offer.maxOriginals??limit))return 'original_limit';
  if(request.deadlineMs!==undefined&&(offer.latencyMs===undefined||offer.latencyMs>request.deadlineMs))return 'deadline';
  if(offer.maxMicroUSD===null&&(offer.profile!=='flare'||requiresQuote(request)))return 'unknown_price';
  return null;
}

function exclusion(request:ImageRouterRequest,need:Need,offer:ImageRouterOffer){
  if(request.pin&&offer.profile!==request.pin)return 'not_pinned';
  if(!offer.authorized)return 'unauthorized';
  if(request.purpose==='evaluation'){
    if(!offer.evaluationAuthorized)return 'trial_not_authorized';
  }else{
    if(!offer.enabled)return 'disabled';
    if([...need.required].some(t=>!offer.qualifiedFor.includes(t)))return 'unqualified';
  }
  return incompatible(request,need,offer);
}

function verifiedCredit(request:ImageRouterRequest,offer:ImageRouterOffer){
  const grant=offer.subsidy;
  if(!grant?.verified||grant.payer!==offer.payer||grant.operationId!==request.operationId||
    grant.profile!==offer.profile||request.nowMs===undefined||grant.expiresAtMs<=request.nowMs)return 0;
  return grant.amountMicroUSD;
}

function price(request:ImageRouterRequest,offers:ImageRouterOffer[]){
  if(offers.some(o=>o.maxMicroUSD===null))return {grossMicroUSD:null,subsidyMicroUSD:null,netMicroUSD:null};
  // Fixed charges (e.g. planning) are already priced by the caller. No image
  // grant can cover those charges or another profile of the same provider.
  let grossMicroUSD=request.fixedMicroUSD??0,subsidyMicroUSD=0;
  for(const offer of new Set(offers)){
    const amount=offers.filter(row=>row===offer).length*(offer.maxMicroUSD??0);
    grossMicroUSD+=amount;
    subsidyMicroUSD+=Math.min(amount,verifiedCredit(request,offer));
  }
  const netMicroUSD=grossMicroUSD-subsidyMicroUSD;
  if(grossMicroUSD>(request.grossLimitMicroUSD??Infinity)||
    netMicroUSD>(request.netLimitMicroUSD??Infinity)||(request.creditsOnly&&netMicroUSD>0))return null;
  return {grossMicroUSD,subsidyMicroUSD,netMicroUSD};
}

const fast=['flux','flare'] as const;
const quickProfile=(p:ImageRouterProfile)=>p==='flux'||p==='flare';
function rank(offers:ImageRouterOffer[],needs:Need[],batchIndex:number){
  let missedDifficulty=0,missedSpatial=0,misses=0,cost=0,latency=0,alternation=0;
  const pair=new Set<ImageRouterProfile>();
  for(const [i,offer] of offers.entries()){
    const {primary,preferred}=needs[i];
    if(primary==='quick'){
      if(quickProfile(offer.profile))pair.add(offer.profile);
      else misses++;
      if(offer.profile!==fast[(batchIndex%2+i)%2])alternation++;
    }else if(preferred&&offer.profile!==preferred){
      if(primary==='difficult')missedDifficulty++;
      else if(primary==='spatial')missedSpatial++;
      else misses++;
    }
    cost+=offer.usefulCostMicroUSD??offer.maxMicroUSD??Infinity;
    latency+=offer.latencyMs??Infinity;
  }
  // Lexicographic policy. A cheaper homogeneous batch must not displace a
  // viable quick pair. In a tie the catalog's fixed order is the last key.
  return [missedDifficulty,missedSpatial,misses,-pair.size,cost,latency,alternation,...offers.map(o=>profiles.options.indexOf(o.profile))];
}
function better(a:number[],b:number[]){
  const i=a.findIndex((n,i)=>n!==b[i]);
  return i!==-1&&a[i]<b[i];
}

const explanation:Record<Task,string>={
  quick:'Explorar rapidamente ideias distintas.',
  refine:'Manter o executor para comparar apenas a mudança escolhida.',
  artisan:'Destacar o material e a naturalidade do gesto.',
  text:'Preservar o texto literal e sua hierarquia.',
  economy:'Explorar com menor custo por proposta útil.',
  spatial:'Controlar a posição e a relação entre os elementos.',
  difficult:'Resolver o detalhe difícil mantendo as demais restrições.',
};
function explain(request:ImageRouterRequest,need:Need,profile:ImageRouterProfile){
  if(request.pin)return {reason:'pinned',explanation:'Modelo fixado para este pedido.'};
  const preferred=need.primary==='quick'?quickProfile(profile):need.preferred===profile;
  if(preferred)return {reason:need.primary,explanation:explanation[need.primary]};
  return {reason:'compatible',explanation:'Perfil compatível com a tarefa e os limites do pedido.'};
}

function blocked(reason:'invalid_request'|'invalid_catalog'|'no_eligible_profile'|'incompatible_refinement'|'budget'){
  return {status:'blocked',reason,retryAutomatically:false} as const;
}

/** Pure preflight. No image bytes, prompts, credentials or provider calls.
 * The caller must persist the decision, reserve and revalidate before send.
 * Never re-route a reservation, failed attempt or unknown provider result.
 */
export function routeImageModels(input:ImageRouterRequest,catalog:readonly ImageRouterOffer[]){
  const parsed=requestSchema.safeParse(input);
  if(!parsed.success)return blocked('invalid_request');
  const request=parsed.data;
  const count=request.mode==='correct'?1:3;
  if((request.items&&request.items.length!==count)||(request.mode!=='explore'&&request.change==='explore')||
    (request.purpose==='evaluation'&&request.grossLimitMicroUSD===undefined))return blocked('invalid_request');
  const verified=catalogSchema.safeParse(catalog);
  if(!verified.success)return blocked('invalid_catalog');
  const needs=Array.from({length:count},(_,i)=>requirements(request,request.items?.[i]??{}));
  const sorted=verified.data.sort((a,b)=>profiles.options.indexOf(a.profile)-profiles.options.indexOf(b.profile));
  const checks=needs.map(need=>sorted.map(offer=>({offer,excluded:exclusion(request,need,offer)})));
  const candidates=checks.map(list=>list.filter(c=>!c.excluded).map(c=>c.offer));
  const exclusions=checks.flatMap((list,i)=>list.flatMap(c=>c.excluded?
    [{position:i+1,profile:c.offer.profile,reason:c.excluded}]:[]));
  if(candidates.some(list=>!list.length))return {...blocked('no_eligible_profile'),exclusions};

  // Six profiles and exactly one or three positions bound the search to 216.
  let plans:ImageRouterOffer[][]=[[]];
  for(const list of candidates){
    plans=plans.flatMap(plan=>list.filter(o=>request.mode!=='refine'||!plan.length||o===plan[0]).map(o=>[...plan,o]));
  }
  if(!plans.length)return blocked('incompatible_refinement');
  const affordable=plans.flatMap(offers=>{
    const totals=price(request,offers);
    return totals?[{offers,totals,score:rank(offers,needs,request.quickBatchIndex??0)}]:[];
  });
  if(!affordable.length)return blocked('budget');
  const best=affordable.reduce((a,b)=>better(b.score,a.score)?b:a);
  const items=best.offers.map((offer,i)=>{
    const {profile,version,maxMicroUSD}=offer;
    const {provider,operator,model}=destination(profile);
    const eligible=candidates[i].filter(c=>affordable.some(plan=>plan.offers[i]===c)).map(c=>c.profile);
    return {
      position:i+1,profile,provider,operator,model,version:version??model,maxMicroUSD,
      task:needs[i].primary,eligible,
      ...explain(request,needs[i],profile),
    };
  });
  return {status:'routed',policyVersion:1,items,exclusions,...best.totals,retryAutomatically:false} as const;
}
