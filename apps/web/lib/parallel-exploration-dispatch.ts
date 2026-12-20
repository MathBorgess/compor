import {byokJsonHeaders} from './openai-byok-transport.ts';
import * as z from './schema.ts';
import {validateCompletedExplorationPlan,validateExplorationContext} from '@compor/agents-api/exploration-plan-contract';
import {createParallelJournalStore,parseParallelPreparation,type ParallelPreparation,type ParallelJournal} from './parallel-exploration-journal.ts';
import {createParallelIntentClient} from './parallel-exploration-intent-client.ts';
import {createParallelExplorationClient,ParallelBatchAbsent,type BatchSnapshot} from './parallel-exploration-client.ts';
import {observeParallelBatch,observeWithinDeadline,ParallelObservationError} from './parallel-exploration-observer.ts';
import {parseVisualInputManifest,type VisualInputManifest} from '@compor/agents-api/visual-input-contract';
import {assertReferenceVisualCapability,type VisualAuthorityScope} from './reference-visual-authority.ts';
import {selectedVisualInputImages,visualInputImages,type SelectedVisualInput} from './selected-visual-input.ts';

const response=z.object({status:z.enum(['running','completed','failed','unknown','unavailable','busy','conflict']),retryAutomatically:z.literal(false),requestId:z.optional(z.uuid()),batchId:z.optional(z.uuid()),plan:z.optional(z.unknown()),planBinding:z.optional(z.string().check(z.minLength(1)).check(z.maxLength(8192)))});
type Store=ReturnType<typeof createParallelJournalStore>;
type Options={store:Store;createVisualAuthoritySnapshot?:(scope:VisualAuthorityScope,manifest:VisualInputManifest)=>Promise<void>;visualAuthorityHeaders?:(scope:VisualAuthorityScope,manifest:VisualInputManifest)=>Promise<Record<string,string>>;fetchApi?:typeof fetch;allowed:()=>boolean;canInspect:()=>boolean;visible:()=>boolean;beforePlan?:(preparation:ParallelPreparation,signal:AbortSignal)=>Promise<void>;onPlanning:(status:string)=>void;onSnapshot:(value:{snapshot:BatchSnapshot;journal:ParallelJournal})=>void|Promise<void>;onUnavailable:()=>void;sleep:(ms:number)=>Promise<void>;now:()=>number};

/** One user-authorized attempt; callers hold the account Web Lock and validate all gates. */
export function createParallelDispatcher(options:Options){
  const {store,allowed,canInspect,visible,onPlanning,onSnapshot,onUnavailable,sleep,now}=options,fetchApi=options.fetchApi??fetch,intents=createParallelIntentClient(fetchApi);
  const recovery=createParallelExplorationClient({store,fetchApi,canInspect});
  const headers={'content-type':'application/json'};
  let active=true,started=false,current:ParallelPreparation|null=null;
  let savingIntent:Promise<ParallelPreparation>|null=null;
  let stopping:Promise<'revoked'|'unknown'>|null=null;
  const commandAbort=new AbortController();
  // Mutations are sequential. Observation may end before the current command
  // settles, so keep it cancellable independently of the read deadline.
  let pendingCommand:Promise<void>|undefined;
  function track<T>(command:Promise<T>){
    const clear=()=>{pendingCommand=undefined;};
    pendingCommand=command.then(clear,clear);
    return command;
  }
  const stillAllowed=()=>active&&allowed();
  const ensure=()=>{if(!stillAllowed())throw Error('parallel_paused');};
  const abortableSleep=(ms:number)=>new Promise<void>(resolve=>{
    if(commandAbort.signal.aborted){resolve();return;}
    let settled=false;
    const finish=()=>{if(settled)return;settled=true;commandAbort.signal.removeEventListener('abort',finish);resolve();};
    commandAbort.signal.addEventListener('abort',finish,{once:true});
    void sleep(ms).then(finish,finish);
  });
  const credentialHeader=(value:ParallelPreparation,key:string):Record<string,string>=>value.credentialSource==='byok'?{'x-compor-openai-key':key}:{};
  function authorityScope(value:ParallelPreparation):VisualAuthorityScope{return {userId:value.userId,projectId:value.projectId,conversationId:value.conversationId,requestId:value.planRequestId,batchId:value.batchId,purpose:'parallel'};}
  async function authority(value:ParallelPreparation){
    if(value.visualInput===undefined||!options.visualAuthorityHeaders)return undefined;
    const authorityHeaders=await options.visualAuthorityHeaders(authorityScope(value),parseVisualInputManifest(value.visualInput));ensure();
    return {requestId:value.planRequestId,headers:authorityHeaders};
  }
  async function visualSnapshot(value:ParallelPreparation){
    if(value.visualInput===undefined)return null;
    const snapshot=await store.loadVisualSnapshot({userId:value.userId,projectId:value.projectId,batchId:value.batchId},value.conversationId);
    if(!snapshot||JSON.stringify(snapshot.manifest)!==JSON.stringify(parseVisualInputManifest(value.visualInput)))throw Error('visual_snapshot_unavailable');
    return snapshot;
  }
  async function readPlan(value:ParallelPreparation,key:string,op:'submit'|'poll',signal:AbortSignal){
    const visual=value.visualInput===undefined?undefined:parseVisualInputManifest(value.visualInput);
    const snapshot=op==='submit'?await visualSnapshot(value):null;ensure();
    const images=snapshot?await visualInputImages(snapshot):undefined;ensure();
    const visualAuthority=op==='submit'?await authority(value):undefined;ensure();
    if(visualAuthority&&visual)assertReferenceVisualCapability(value.userId,visual,visualAuthority.headers);
    signal.throwIfAborted();
    const result=await fetchApi('/api/studio/exploration-batches/plan',{method:'POST',headers:{...headers,...visualAuthority?.headers,...(value.credentialSource==='byok'?byokJsonHeaders(key):{})},signal:op==='submit'?commandAbort.signal:AbortSignal.any([signal,commandAbort.signal]),body:JSON.stringify({op,projectId:value.projectId,conversationId:value.conversationId,batchId:value.batchId,requestId:value.planRequestId,context:value.context,...(visual?{visualInput:visual}:{}),...(images?{referenceImages:images}:{}),...(op==='submit'?{intentId:value.intentId}:{})})});
    const payload=response.parse(await result.json());
    if(payload.requestId!==undefined&&payload.requestId!==value.planRequestId)throw Error('plan_mismatch');
    if(payload.status==='completed'&&(!result.ok||payload.batchId!==value.batchId||payload.requestId!==value.planRequestId||!payload.planBinding||!validateExplorationContext(value.context)||!validateCompletedExplorationPlan(payload.plan,value.context,visual)))throw Error('plan_mismatch');
    return payload;
  }
  function confirmIntent(value:ParallelPreparation,key:string,snapshot?:SelectedVisualInput){
    return observeWithinDeadline(async(_signal,remaining)=>{
      if(snapshot&&options.createVisualAuthoritySnapshot){
        await options.createVisualAuthoritySnapshot(authorityScope(value),snapshot.manifest);ensure();remaining();
      }
      const intentAuthority=await authority(value);ensure();remaining();
      const epoch=await track(intents.create(value,key,intentAuthority,commandAbort.signal));ensure();remaining();
      current=await store.updatePreparation(value.userId,value.revision,{kind:'intent_confirmed',epoch});ensure();remaining();
      if(options.beforePlan)await track(options.beforePlan(current,commandAbort.signal));
      return current;
    },now);
  }
  async function start(input:unknown,apiKey:string,snapshot?:SelectedVisualInput):Promise<void>{
    if(started)throw Error('parallel_already_started');started=true;ensure();
    const preparation=parseParallelPreparation(input);
    if(!preparation.intentId||preparation.expectedEpoch===undefined||preparation.stage!=='planning'||preparation.planSubmitted||preparation.revocationRequested||(preparation.credentialSource==='byok'&&!/^sk-[^\s]{20,300}$/.test(apiKey)))throw Error('parallel_invalid');
    if(Boolean(snapshot)!==(preparation.visualInput!==undefined))throw Error('visual_snapshot_unavailable');
    savingIntent=store.createBeforePlanning(preparation,snapshot);
    current=await savingIntent;savingIntent=null;ensure();
    current=await confirmIntent(current,apiKey,snapshot);ensure();
    current=await store.updatePreparation(current.userId,current.revision,{kind:'plan_submitted'});ensure();
    onPlanning('planning');
    const attempt=current;
    const plan=await observeWithinDeadline(async(signal,remaining)=>{
      let result=await track(readPlan(attempt,apiKey,'submit',signal));
      while(result.status==='running'&&stillAllowed()){
        await abortableSleep(Math.min(3000,remaining()));
        ensure();remaining();
        result=await readPlan(attempt,apiKey,'poll',signal);
      }
      return result;
    },now);
    ensure();
    if(plan.status!=='completed'||!plan.planBinding)throw Error('plan_unconfirmed');
    current=await store.updatePreparation(current.userId,current.revision,{kind:'planned',plan:plan.plan});ensure();
    await executePlanned(current,plan.planBinding,apiKey);
  }
  async function executePlanned(preparation:ParallelPreparation,binding:string,apiKey:string):Promise<void>{
    current=preparation;ensure();
    const snapshot=await visualSnapshot(current);ensure();
    const visual=snapshot?.manifest;
    if(!validateExplorationContext(current.context)||!validateCompletedExplorationPlan(current.plan,current.context,visual))throw Error('plan_mismatch');
    const ids=current.plan.version===2?current.plan.referenceIds:visual?.entries.map(entry=>entry.id)??[];
    const images=snapshot?await selectedVisualInputImages(snapshot,ids):undefined;ensure();
    current=await store.prepareExecution({userId:current.userId,projectId:current.projectId,batchId:current.batchId},current.revision);ensure();
    const attempt=current;
    onPlanning('executing');
    // The command is sent once. Observation is independent, read-only and may
    // display individual receipts before the command itself returns.
    const executionAuthority=await observeWithinDeadline(()=>authority(attempt),now);ensure();
    if(executionAuthority&&visual)assertReferenceVisualCapability(attempt.userId,visual,executionAuthority.headers);
    const command=fetchApi('/api/studio/exploration-batches/execute',{method:'POST',headers:{...headers,...executionAuthority?.headers,...credentialHeader(attempt,apiKey)},signal:commandAbort.signal,body:JSON.stringify({projectId:attempt.projectId,conversationId:attempt.conversationId,batchId:attempt.batchId,intentId:attempt.intentId,planRequestId:attempt.planRequestId,context:attempt.context,plan:attempt.plan,planBinding:binding,imageIds:attempt.imageIds,...(visual?{visualInput:visual,referenceImages:images}:{})})}).catch(()=>null);
    track(command);
    let refusal:ParallelObservationError|undefined;
    void command.then(async result=>{
      if(!result||![403,409].includes(result.status))return;
      const raw:unknown=await result.json();
      if(result.status===403&&z.strictObject({error:z.enum(['invalid_origin','invalid_plan','invalid_intent','visual_authorization_unavailable'])}).safeParse(raw).success){
        refusal=new ParallelObservationError('refused');
      }else if(result.status===409){
        const decision=z.strictObject({batchId:z.uuid(),status:z.enum(['busy','blocked','cooldown','awaiting_feedback','revoked','conflict','partial']),retryAutomatically:z.literal(false)}).safeParse(raw);
        if(decision.success&&decision.data.batchId===attempt.batchId)refusal=new ParallelObservationError('busy');
      }
    }).catch(()=>{/* A lost or unrecognized response leaves the receipts authoritative. */});
    await observeWithinDeadline((signal,remaining)=>observeParallelBatch({
      inspect:async()=>{
        // An absent read started before the response can race with reservation.
        const rejected=refusal;
        remaining();
        try{return await recovery.inspectBatch(attempt,now,visible,AbortSignal.any([commandAbort.signal,signal]));}
        catch(error){
          if(rejected&&error instanceof ParallelBatchAbsent)throw rejected;
          throw error;
        }
      },
      isActive:()=>active&&!signal.aborted&&canInspect(),onObservation:onSnapshot,onUnavailable,
      sleep:ms=>abortableSleep(Math.min(ms,remaining())),intervalMs:3000,
    }),now);
  }
  /** Explicit continuation of the same validated plan, with a fresh intent; never replans. */
  async function resumePlanned(preparation:ParallelPreparation,newIntentId:string,apiKey:string):Promise<void>{
    if(started)throw Error('parallel_already_started');started=true;ensure();
    if(preparation.stage!=='planned'||!preparation.intentId||preparation.expectedEpoch===undefined||!preparation.planSubmitted||(preparation.credentialSource==='byok'&&!/^sk-[^\s]{20,300}$/.test(apiKey)))throw Error('parallel_invalid');
    const manifest=preparation.visualInput===undefined?undefined:parseVisualInputManifest(preparation.visualInput);
    if(manifest?.entries.some(entry=>entry.inputOrigin==='external')){
      const original=await observeWithinDeadline(()=>authority(preparation),now);ensure();
      if(!original)throw Error('reference_authority_unavailable');
      assertReferenceVisualCapability(preparation.userId,manifest,original.headers);
    }
    current=preparation;
    await visualSnapshot(current);ensure();
    // The current revoke endpoint does not prove the epoch at which its
    // tombstone was created. Never adopt the account's later epoch here.
    const recovered=await observeWithinDeadline(signal=>recovery.inspectPlan(preparation,apiKey,AbortSignal.any([commandAbort.signal,signal])),now);ensure();
    if(recovered.status!=='completed'||!recovered.binding)throw Error('plan_unconfirmed');
    let latest=await store.loadPreparation(current.userId);ensure();
    if(!latest||latest.intentId!==current.intentId||latest.stage!=='planned')throw Error('parallel_conflict');
    const state=await intents.inspect(latest);ensure();
    if(state.state==='consumed')throw Error('intent_consumed');
    if(!latest.revocationRequested)latest=await store.updatePreparation(latest.userId,latest.revision,{kind:'revoke'});current=latest;ensure();
    const revoked=state.state==='revoked'?{status:'revoked' as const,revocationEpoch:state.revocationEpoch}:await intents.revoke(latest);ensure();
    if(revoked.status!=='revoked')throw Error('intent_unconfirmed');
    if(!latest.revocationConfirmed||latest.revocationEpoch===undefined&&revoked.revocationEpoch!=null)latest=await store.updatePreparation(latest.userId,latest.revision,{kind:'revoke_confirmed',...(revoked.revocationEpoch==null?{}:{epoch:revoked.revocationEpoch})});current=latest;ensure();
    if(latest.revocationEpoch===undefined)throw Error('revocation_epoch_unverified');
    const scope={userId:latest.userId,projectId:latest.projectId,batchId:latest.batchId};
    savingIntent=store.reissuePlannedIntent(scope,latest.revision,newIntentId,latest.revocationEpoch);
    current=await savingIntent;savingIntent=null;ensure();
    current=await confirmIntent(current,apiKey);ensure();
    await executePlanned(current,recovered.binding,apiKey);
  }
  async function revokeCurrentIntent():Promise<'revoked'|'unknown'>{
    const value=savingIntent?await savingIntent.catch(()=>current):current;
    if(!value?.intentId)return 'unknown';
    const revoke=intents.revoke(value).catch(()=>'unknown' as const);
    try{const latest=await store.loadPreparation(value.userId);if(latest?.intentId===value.intentId&&!latest.revocationRequested)current=await store.updatePreparation(latest.userId,latest.revision,{kind:'revoke'});}catch{/* Still request revocation; preserve the existing journal. */}
    const result=await revoke;if(result==='unknown'||result.status!=='revoked')return 'unknown';
    try{
      let latest=await store.loadPreparation(value.userId);
      if(!latest||latest.intentId!==value.intentId)return 'unknown';
      if(!latest.revocationRequested)latest=await store.updatePreparation(latest.userId,latest.revision,{kind:'revoke'});
      if(!latest.revocationConfirmed)current=await store.updatePreparation(latest.userId,latest.revision,{kind:'revoke_confirmed',...(result.revocationEpoch==null?{}:{epoch:result.revocationEpoch})});
      return 'revoked';
    }catch{return 'unknown';}
  }
  /** Locally stop first, then request server-side revocation; unknown stays blocked. */
  function stop(){
    if(stopping)return stopping;
    active=false;commandAbort.abort();
    stopping=revokeCurrentIntent();
    return stopping;
  }
  return {start,resumePlanned,stop,get pendingCommand(){return pendingCommand;}};
}
