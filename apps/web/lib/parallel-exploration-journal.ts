import {isReplaceableExplorationOutcome,replaceableExplorationOutcomes} from './exploration-image-outcome.ts';
import {validateCompletedExplorationPlan,validateExplorationInput} from '@compor/agents-api/exploration-plan-contract';
import {parseVisualInputManifest, visualInputMatchesProject} from '@compor/agents-api/visual-input-contract';
import * as z from './schema.ts';
import {afterRequests,createStudioDatabase} from './studio-indexed-db.ts';
import {validateVisualSnapshot, type SelectedVisualInput} from './selected-visual-input.ts';
import {creationContextSchema} from './studio-domain.ts';
import {parallelPositionSchema,parallelProgressSchema,observeParallelChild,replaceRejectedParallelChild,pauseParallelWait,restoreParallelWait,resumeParallelWait,reconcileParallelGates,parallelWaitElapsed,type ParallelObservation,type ParallelGates} from './parallel-exploration-progress.ts';

const id=z.uuid();
const conversationId=z.union([id,z.literal('references')]);
const journalIdentity={version:z.literal(1),userId:id,projectId:id,batchId:id,conversationId,planRequestId:id,credentialSource:z.enum(['byok','default']),context:z.unknown(),visualInput:z.optional(z.unknown()),creationContext:z.optional(creationContextSchema),revision:z.number().check(z.int()).check(z.nonnegative())};
const scopeSchema=z.strictObject({userId:id,projectId:id,batchId:id});
const requestVisualScopeSchema=z.strictObject({userId:id,projectId:id,conversationId,requestId:id});
const epoch=z.number().check(z.int()).check(z.nonnegative()).check(z.maximum(Number.MAX_SAFE_INTEGER-1));
const replacementSchema=z.strictObject({position:parallelPositionSchema,previousId:id,requestId:id,intentId:id,expectedEpoch:epoch,intentEpoch:z.optional(epoch),state:z.enum(['prepared','submitted','observed','abandoned']),revocationRequested:z.boolean(),revocationConfirmed:z.boolean(),revocationEpoch:z.optional(epoch)}).check(z.refine(value=>value.previousId!==value.requestId&&(value.intentEpoch===undefined||value.intentEpoch===value.expectedEpoch+1)&&(!['submitted','observed'].includes(value.state)||value.intentEpoch!==undefined)&&(!value.revocationConfirmed||value.revocationRequested)&&(value.revocationEpoch===undefined||value.revocationConfirmed)));
const journalSchema=z.strictObject({...journalIdentity,intentId:z.optional(id),plan:z.unknown(),progress:parallelProgressSchema,replacements:z.optional(z.array(replacementSchema))});
const preparationSchema=z.strictObject({...journalIdentity,imageIds:z.array(id).check(z.minLength(3)).check(z.maxLength(3)),intentId:z.optional(id),expectedEpoch:z.optional(epoch),intentEpoch:z.optional(epoch),planSubmitted:z.optional(z.boolean()),revocationRequested:z.optional(z.boolean()),revocationConfirmed:z.optional(z.boolean()),revocationEpoch:z.optional(epoch),plan:z.nullable(z.unknown()),stage:z.enum(['planning','planned','executing','completed','failed'])}).check(z.refine(value=>new Set(value.imageIds).size===3&&(value.stage==='planning'||value.stage==='failed'?value.plan===null:value.plan!==null)&&(value.intentId===undefined)===(value.expectedEpoch===undefined)&&(value.intentEpoch===undefined||value.expectedEpoch!==undefined&&value.intentEpoch===value.expectedEpoch+1)&&(!value.planSubmitted||value.intentEpoch!==undefined||value.stage==='planned')&&(!value.revocationConfirmed||value.revocationRequested===true)&&(value.revocationEpoch===undefined||value.revocationConfirmed===true)));
export type ParallelPreparation=z.infer<typeof preparationSchema>;
export type ParallelJournal=z.infer<typeof journalSchema>;
export type ParallelScope=z.infer<typeof scopeSchema>;
export type ParallelReplacement=z.infer<typeof replacementSchema>;
export type ParallelJournalUpdate=
 | {kind:'observe';observation:ParallelObservation;now:number;visible:boolean}
 | {kind:'observe_replacement';observation:ParallelObservation&{previousId:string};now:number;visible:boolean}
 | {kind:'pause';now:number}
 | {kind:'restore'}
 | {kind:'gates';now:number;gates:ParallelGates}
 | {kind:'resume';now:number;gates:ParallelGates};

function parseJournalVisualInput(value:Pick<ParallelJournal,'visualInput'|'projectId'>) {
  if(value.visualInput!==undefined&&!visualInputMatchesProject(value.visualInput,value.projectId))throw Error('parallel_invalid_visual_input');
  return value.visualInput===undefined?undefined:parseVisualInputManifest(value.visualInput);
}

/** Creative context stays local; authentication, tokens and planBinding are rejected by the strict schema. */
export function parseParallelJournal(input:unknown):ParallelJournal {
  const value=journalSchema.parse(input);
  const visualInput=parseJournalVisualInput(value);
  if(!validateExplorationInput(value.context,visualInput)||!validateCompletedExplorationPlan(value.plan,value.context,visualInput))throw Error('parallel_invalid_plan');
  const heads=new Map<number,string>(),requests=new Set<string>(),intents=new Set<string>();
  for(const [index,claim] of (value.replacements??[]).entries()){
    if((heads.has(claim.position)&&heads.get(claim.position)!==claim.previousId)||requests.has(claim.requestId)||intents.has(claim.intentId)||claim.intentId===value.intentId||(['prepared','submitted'].includes(claim.state)&&index!==(value.replacements?.length??0)-1))throw Error('parallel_invalid_replacement');
    requests.add(claim.requestId);intents.add(claim.intentId);heads.set(claim.position,claim.state==='observed'?claim.requestId:claim.previousId);
  }
  for(const [position,head] of heads)if(value.progress.children.find(item=>item.position===position)?.requestId!==head)throw Error('parallel_invalid_replacement');
  return value;
}
export function parseParallelPreparation(input:unknown):ParallelPreparation {
  const value=preparationSchema.parse(input);
  const visualInput=parseJournalVisualInput(value);
  if(!validateExplorationInput(value.context,visualInput)||(value.plan!==null&&!validateCompletedExplorationPlan(value.plan,value.context,visualInput)))throw Error('parallel_invalid_plan');
  return value;
}

export class ParallelJournalError extends Error {
  constructor(public code:string){super(code);this.name='ParallelJournalError';}
}
const failCode=(error:unknown)=>error instanceof ParallelJournalError?error:new ParallelJournalError(error instanceof Error&&error.name==='QuotaExceededError'?'parallel_storage_quota':'parallel_storage_unavailable');
const key=(scope:ParallelScope)=>JSON.stringify([scope.userId,scope.projectId,scope.batchId]);
export {key as parallelJournalKey,scopeSchema as parallelJournalScopeSchema};

type JournalOptions={indexedDB?:IDBFactory;name?:string};

function sameScope(value:ParallelScope,scope:ParallelScope) {
  return value.userId===scope.userId&&value.projectId===scope.projectId&&value.batchId===scope.batchId;
}

function archivePreparation(tx:IDBTransaction,value:ParallelPreparation) {
  tx.objectStore('preparationHistory').add(value,JSON.stringify([value.userId,value.batchId,value.intentId]));
}

function saveJournal(store:IDBObjectStore,address:ParallelScope,input:ParallelJournal) {
  const value=parseParallelJournal(input);
  store.put(value,key(address));
  return value;
}

function requestVisualKey({userId,projectId,conversationId,requestId}:z.infer<typeof requestVisualScopeSchema>) {
  return JSON.stringify([userId,projectId,conversationId,requestId]);
}

function checkVisualSnapshotQuota(records:unknown[],snapshot:SelectedVisualInput){
  let bytes=0,files=0;
  for(const item of records){
    if(!item||typeof item!=='object'||!('blobs' in item)||!Array.isArray(item.blobs)||item.blobs.some(blob=>!(blob instanceof Blob)))throw new ParallelJournalError('parallel_storage_corrupt');
    files+=item.blobs.length;bytes+=item.blobs.reduce((sum,blob)=>sum+blob.size,0);
  }
  if(files+snapshot.blobs.length>500||bytes+snapshot.blobs.reduce((sum,blob)=>sum+blob.size,0)>256*1024*1024)throw new ParallelJournalError('parallel_storage_quota');
}

async function readVisualSnapshot(raw:{manifest:unknown;blobs:unknown},projectId:string):Promise<SelectedVisualInput>{
  try{
    if(!Array.isArray(raw.blobs)||raw.blobs.some(blob=>!(blob instanceof Blob)))throw Error();
    const snapshot={manifest:parseVisualInputManifest(raw.manifest),blobs:raw.blobs};
    if(!visualInputMatchesProject(snapshot.manifest,projectId))throw Error();await validateVisualSnapshot(snapshot);return snapshot;
  }catch{throw new ParallelJournalError('parallel_storage_corrupt');}
}

export function createParallelJournalConnection({indexedDB=globalThis.indexedDB,name='compor-parallel-exploration-v1'}:JournalOptions={}) {
  if(!/^compor-parallel-exploration-[a-z0-9-]{1,60}$/.test(name))throw new ParallelJournalError('parallel_storage_invalid');
  const {open,transaction:withTransaction,close}=createStudioDatabase(indexedDB,name,4,request=>{
    const db=request.result;
    for(const store of ['journals','preparations','preparationHistory','visualSnapshots']){
      if(!db.objectStoreNames.contains(store))db.createObjectStore(store);
    }
  },{
    normalize:failCode,
    unavailable:()=>new ParallelJournalError('parallel_storage_unavailable'),
    blocked:()=>new ParallelJournalError('parallel_storage_blocked'),
  });
  function transaction<T>(mode:IDBTransactionMode,action:(store:IDBObjectStore,done:(value:T)=>void,abort:(error:unknown)=>void)=>void,storeName='journals'):Promise<T>{
    return withTransaction(storeName,mode,(tx,done,abort)=>action(tx.objectStore(storeName),done,abort));
  }
  return {open,transaction,withTransaction,close};
}

/** Journal writes commit before resolving. Server reservation and external effects remain separate. */
export function createParallelJournalStore(options?:JournalOptions) {
  const {transaction,withTransaction,close}=createParallelJournalConnection(options);
  async function readJournal(scope:ParallelScope,recover:boolean):Promise<ParallelJournal|null>{
    const address=scopeSchema.parse(scope);
    return transaction(recover?'readwrite':'readonly',(store,done,abort)=>{
      const request=store.get(key(address));
      request.onsuccess=()=>{try{
        if(request.result===undefined){done(null);return;}
        const value=parseParallelJournal(request.result);
        if(!sameScope(value,address))throw Error();
        if(recover){
          const progress=restoreParallelWait(value.progress);
          if(progress.wait.mode!==value.progress.wait.mode){done(saveJournal(store,address,{...value,progress,revision:value.revision+1}));return;}
        }
        done(value);
      }catch{abort(new ParallelJournalError('parallel_storage_corrupt'));}};
    });
  }
  function load(scope:ParallelScope){
    return readJournal(scope,false);
  }
  /** A recovered view cannot infer elapsed visible time while the page was closed. */
  function loadForRecovery(scope:ParallelScope){
    return readJournal(scope,true);
  }
  async function loadPreparation(userId:string):Promise<ParallelPreparation|null>{
    const owner=id.parse(userId);
    return transaction('readonly',(store,done,abort)=>{const request=store.get(owner);request.onsuccess=()=>{try{if(request.result===undefined){done(null);return;}const value=parseParallelPreparation(request.result);if(value.userId!==owner)throw Error();done(value);}catch{abort(new ParallelJournalError('parallel_storage_corrupt'));}};},'preparations');
  }
  /** Commit the owner-wide preparation and any immutable transport blobs together. */
  async function createBeforePlanning(input:unknown,snapshot?:SelectedVisualInput):Promise<ParallelPreparation>{
    let value:ParallelPreparation;
    try{
      value=parseParallelPreparation(snapshot?structuredClone(input):input);
      if(value.revision!==0||value.stage!=='planning'||(value.intentId!==undefined&&(value.planSubmitted!==false||value.revocationRequested!==false)))throw Error();
      if(snapshot){
        if(value.visualInput===undefined||JSON.stringify(value.visualInput)!==JSON.stringify(snapshot.manifest))throw Error();
        snapshot={manifest:parseVisualInputManifest(snapshot.manifest),blobs:[...snapshot.blobs]};
        await validateVisualSnapshot(snapshot);
        value={...value,visualInput:snapshot.manifest};
      }else if(value.visualInput!==undefined)throw Error();
    }catch{throw new ParallelJournalError('parallel_storage_invalid');}
    return withTransaction<ParallelPreparation>(snapshot?['preparations','visualSnapshots']:'preparations','readwrite',(tx,done,abort)=>{
      const preparations=tx.objectStore('preparations'),snapshots=snapshot?tx.objectStore('visualSnapshots'):null;
      const existing=preparations.get(value.userId),all=snapshots?.getAll();
      afterRequests(all?[existing,all]:[existing],()=>{
        if(existing.result!==undefined)throw new ParallelJournalError('parallel_storage_exists');
        if(all&&snapshot)checkVisualSnapshotQuota(all.result,snapshot);
        preparations.add(value,value.userId);
        if(all&&snapshots&&snapshot){
          const {userId,projectId,batchId,conversationId}=value;
          snapshots.add({userId,projectId,batchId,conversationId,...snapshot},key(value));
        }
        done(value);
      },abort);
    });
  }
  async function loadSnapshot(address:string,scope:(ParallelScope&{conversationId:string})|z.infer<typeof requestVisualScopeSchema>):Promise<SelectedVisualInput|null>{
    const raw=await transaction('readonly',(store,done)=>{const request=store.get(address);request.onsuccess=()=>done(request.result);},'visualSnapshots');
    if(raw===undefined)return null;
    if(!raw||typeof raw!=='object'||!('manifest' in raw)||!('blobs' in raw)||Object.entries(scope).some(([field,value])=>!(field in raw)||Reflect.get(raw,field)!==value))throw new ParallelJournalError('parallel_storage_corrupt');
    return readVisualSnapshot(raw,scope.projectId);
  }
  /** Missing or corrupt bytes do not prevent the separate read-only receipt path. */
  async function loadVisualSnapshot(scope:ParallelScope,conversationId:string):Promise<SelectedVisualInput|null>{
    const address=scopeSchema.parse(scope);
    if(conversationId!=='references'&&!id.safeParse(conversationId).success)throw new ParallelJournalError('parallel_storage_invalid');
    return loadSnapshot(key(address),{...address,conversationId});
  }
  /** Standalone request snapshot for chat/artwork, committed before their separate journal permits dispatch. */
  async function saveRequestVisualSnapshot(scope:{userId:string;projectId:string;conversationId:string;requestId:string},input:SelectedVisualInput):Promise<void>{
    const parsed=requestVisualScopeSchema.parse(scope);
    let snapshot:SelectedVisualInput;
    try{snapshot={manifest:parseVisualInputManifest(input.manifest),blobs:[...input.blobs]};if(!visualInputMatchesProject(snapshot.manifest,parsed.projectId))throw Error();await validateVisualSnapshot(snapshot);}catch{throw new ParallelJournalError('parallel_storage_invalid');}
    const address=requestVisualKey(parsed);
    return transaction('readwrite',(store,done,abort)=>{
      const request=store.getAll();request.onsuccess=()=>{try{
        checkVisualSnapshotQuota(request.result,snapshot);
        store.add({...parsed,...snapshot},address);done();
      }catch(error){abort(error);}};
    },'visualSnapshots');
  }
  async function loadRequestVisualSnapshot(scope:{userId:string;projectId:string;conversationId:string;requestId:string}):Promise<SelectedVisualInput|null>{
    const parsed=requestVisualScopeSchema.parse(scope);
    return loadSnapshot(requestVisualKey(parsed),parsed);
  }
  async function updatePreparation(userId:string,revision:number,operation:{kind:'intent_confirmed';epoch:number}|{kind:'plan_submitted'}|{kind:'revoke'}|{kind:'revoke_confirmed';epoch?:number}|{kind:'planned';plan:unknown}|{kind:'executing'}|{kind:'failed'}|{kind:'completed'}):Promise<ParallelPreparation>{
    const owner=id.parse(userId);
    if(!Number.isSafeInteger(revision)||revision<0)throw new ParallelJournalError('parallel_storage_invalid');
    return transaction('readwrite',(store,done,abort)=>{const request=store.get(owner);request.onsuccess=()=>{try{
      const current=parseParallelPreparation(request.result);
      if(current.userId!==owner)throw new ParallelJournalError('parallel_storage_corrupt');
      if(current.revision!==revision)throw new ParallelJournalError('parallel_storage_conflict');
      let changes:Partial<ParallelPreparation>;
      if(operation.kind==='intent_confirmed'&&['planning','planned'].includes(current.stage)&&current.intentId&&current.expectedEpoch!==undefined&&!current.revocationRequested&&current.intentEpoch===undefined&&operation.epoch===current.expectedEpoch+1)changes={intentEpoch:operation.epoch};
      else if(operation.kind==='plan_submitted'&&current.stage==='planning'&&current.intentEpoch!==undefined&&!current.revocationRequested&&!current.planSubmitted)changes={planSubmitted:true};
      else if(operation.kind==='revoke'&&current.intentId&&!current.revocationRequested)changes={revocationRequested:true};
      else if(operation.kind==='revoke_confirmed'&&current.intentId&&current.revocationRequested&&(!current.revocationConfirmed||current.revocationEpoch===undefined&&operation.epoch!==undefined)&&current.expectedEpoch!==undefined&&(operation.epoch===undefined||operation.epoch>current.expectedEpoch))changes={revocationConfirmed:true,...(operation.epoch===undefined?{}:{revocationEpoch:operation.epoch})};
      else if(operation.kind==='planned'&&current.stage==='planning'&&(!current.intentId||current.planSubmitted)){
        let creationContext=current.creationContext;
        if(current.visualInput!==undefined&&creationContext){
          const visual=parseVisualInputManifest(current.visualInput);
          if(!validateExplorationInput(current.context,visual)||!validateCompletedExplorationPlan(operation.plan,current.context,visual))throw Error('parallel_invalid_plan');
          const ids=operation.plan.version===2?operation.plan.referenceIds:visual.entries.map(entry=>entry.id);
          if(creationContext.references.length!==visual.entries.length||creationContext.references.some((reference,index)=>reference.id.toLowerCase()!==visual.entries[index].id))throw Error('parallel_visual_context_mismatch');
          const wanted=new Set(ids);creationContext={...creationContext,references:creationContext.references.filter(reference=>wanted.has(reference.id.toLowerCase()))};
        }
        changes={...(creationContext?{creationContext}:{}),plan:operation.plan,stage:'planned'};
      }
      else if(operation.kind==='failed'&&current.stage==='planning')changes={stage:'failed'};
      else if(operation.kind==='executing'&&current.stage==='planned'&&!current.revocationRequested)changes={stage:'executing'};
      else if(operation.kind==='completed'&&current.stage==='executing')changes={stage:'completed'};
      else throw new ParallelJournalError('parallel_storage_invalid');
      const next=parseParallelPreparation({...current,...changes,revision:revision+1});
      store.put(next,owner);done(next);
    }catch(error){abort(error instanceof ParallelJournalError?error:new ParallelJournalError('parallel_storage_invalid'));}};},'preparations');
  }
  /** Call only after the matching authenticated status read following confirmed revocation. */
  async function archiveTerminalPreparation(scope:ParallelScope,expectedRevision:number,evidence:'plan_absent'|'plan_failed'|'batch_absent'|{revokedIntentId:string;planRequestId:string}):Promise<void>{
    const address=scopeSchema.parse(scope);
    return withTransaction<void>(['preparations','preparationHistory','journals'],'readwrite',(tx,done,abort)=>{
      const live=tx.objectStore('preparations'),request=live.get(address.userId),journal=tx.objectStore('journals').get(key(address));
      afterRequests([request,journal],()=>{
        const value=parseParallelPreparation(request.result);
        // The authenticated inspection can confirm a revoked plan even if the
        // earlier acknowledgement never reached this browser.
        const terminal=typeof evidence==='object'
          ?['planning','planned','executing'].includes(value.stage)&&value.planSubmitted&&value.intentId===evidence.revokedIntentId&&value.planRequestId===evidence.planRequestId
          :value.revocationConfirmed&&(value.stage==='planning'&&evidence==='plan_absent'||value.stage==='failed'&&evidence==='plan_failed'||(value.stage==='executing'||value.stage==='planned')&&evidence==='batch_absent');
        if(!sameScope(value,address)||value.revision!==expectedRevision||!value.intentId||!terminal)throw new ParallelJournalError('parallel_storage_conflict');
        if(typeof evidence==='object'&&journal.result!==undefined){
          const recorded=parseParallelJournal(journal.result);
          if(recorded.replacements?.length||recorded.progress.children.some(item=>item.status!=='unconfirmed'))throw new ParallelJournalError('parallel_storage_conflict');
        }
        archivePreparation(tx,value);live.delete(value.userId);done();
      },abort);
    });
  }
  /** A fresh user gesture can bind an already paid plan to a new intent after confirmed revocation. */
  async function reissuePlannedIntent(scope:ParallelScope,expectedRevision:number,newIntentId:string,expectedEpoch:number):Promise<ParallelPreparation>{
    const address=scopeSchema.parse(scope),nextId=id.parse(newIntentId),nextEpoch=epoch.parse(expectedEpoch);
    return withTransaction<ParallelPreparation>(['preparations','preparationHistory'],'readwrite',(tx,done,abort)=>{
      const live=tx.objectStore('preparations'),request=live.get(address.userId);
      request.onsuccess=()=>{try{
        const current=parseParallelPreparation(request.result);
        if(!sameScope(current,address)||current.revision!==expectedRevision||current.stage!=='planned'||current.planSubmitted!==true||!current.intentId||current.intentId===nextId||!current.revocationConfirmed||current.revocationEpoch!==nextEpoch)throw new ParallelJournalError('parallel_storage_conflict');
        const result=parseParallelPreparation({...current,intentId:nextId,expectedEpoch:nextEpoch,intentEpoch:undefined,revocationRequested:false,revocationConfirmed:false,revocationEpoch:undefined,revision:current.revision+1});
        archivePreparation(tx,current);live.put(result,address.userId);done(result);
      }catch(error){abort(error);}};
    });
  }
  /** Commit the execution claim and all three local slots together before POST. */
  async function prepareExecution(scope:ParallelScope,expectedRevision:number):Promise<ParallelPreparation>{
    const address=scopeSchema.parse(scope);
    return withTransaction<ParallelPreparation>(['preparations','journals'],'readwrite',(tx,done,abort)=>{
      const preparations=tx.objectStore('preparations'),journals=tx.objectStore('journals'),a=preparations.get(address.userId),b=journals.get(key(address));
      afterRequests([a,b],()=>{
        const current=parseParallelPreparation(a.result);
        if(!sameScope(current,address)||current.revision!==expectedRevision||current.stage!=='planned'||current.planSubmitted!==true||!current.intentId||current.intentEpoch===undefined||current.revocationRequested)throw new ParallelJournalError('parallel_storage_conflict');
        const progress={children:current.imageIds.map((requestId,index)=>({requestId,position:index+1,status:'unconfirmed',revision:0,confirmedAt:null})),wait:{mode:'none'}};
        const journal=parseParallelJournal({version:1,...address,conversationId:current.conversationId,planRequestId:current.planRequestId,intentId:current.intentId,credentialSource:current.credentialSource,context:current.context,...(current.visualInput!==undefined?{visualInput:current.visualInput}:{}),...(current.creationContext?{creationContext:current.creationContext}:{}),plan:current.plan,revision:0,progress});
        if(b.result!==undefined){const old=parseParallelJournal(b.result);const comparable={...old,intentId:current.intentId};if(JSON.stringify(comparable)!==JSON.stringify(journal))throw new ParallelJournalError('parallel_storage_conflict');}
        const result=parseParallelPreparation({...current,stage:'executing',revision:current.revision+1});journals.put(journal,key(address));preparations.put(result,address.userId);done(result);
      },abort);
    });
  }
  type ConfirmedUnseen={revision:number;confirmedAt:number;images:ParallelObservation[]};
  /** Remote completion proves the batch ended but cannot supply a fresh account epoch. */
  function retireCompleted(scope:ParallelScope,expectedRevision:number,now:number,gates:ParallelGates,unseen:ConfirmedUnseen):Promise<void>;
  function retireCompleted(scope:ParallelScope,expectedRevision:number,now:number,gates:ParallelGates):Promise<number>;
  async function retireCompleted(scope:ParallelScope,expectedRevision:number,now:number,gates:ParallelGates,unseen?:ConfirmedUnseen):Promise<number|void>{
    const address=scopeSchema.parse(scope);
    return withTransaction<number|void>(['preparations','journals','preparationHistory'],'readwrite',(tx,done,abort)=>{
      const preparations=tx.objectStore('preparations'),a=preparations.get(address.userId),b=tx.objectStore('journals').get(key(address));
      afterRequests([a,b],()=>{
        const preparation=parseParallelPreparation(a.result),journal=parseParallelJournal(b.result),last=journal.replacements?.at(-1);
        const lastEpoch=last?(last.revocationRequested?last.revocationConfirmed?last.revocationEpoch:undefined:last.intentEpoch):(preparation.revocationRequested?preparation.revocationConfirmed?preparation.revocationEpoch:undefined:preparation.intentEpoch);
        if(!sameScope(preparation,address)||preparation.stage!=='executing'||preparation.revision!==expectedRevision||preparation.intentEpoch===undefined||!preparation.intentId||journal.intentId!==preparation.intentId||!sameScope(journal,address)||last&&last.state!=='observed')throw Error();
        if(!unseen&&(lastEpoch===undefined||preparation.revocationRequested&&(!preparation.revocationConfirmed||preparation.revocationEpoch===undefined)))throw Error();
        let progress=journal.progress;
        if(unseen){
          if(last||journal.revision!==unseen.revision||journal.planRequestId!==preparation.planRequestId||journal.conversationId!==preparation.conversationId||
            progress.children.some(item=>item.status!=='running'&&item.status!=='unconfirmed'))throw Error();
          for(const {requestId,position,status,revision} of unseen.images){
            if(status!=='completed'||requestId!==preparation.imageIds[position-1])throw Error();
            progress=observeParallelChild(progress,{requestId,position,status,revision},unseen.confirmedAt,true);
          }
          saveJournal(tx.objectStore('journals'),address,{...journal,progress,revision:journal.revision+1});
        }
        if(!parallelWaitElapsed(progress,now,gates))throw Error();
        archivePreparation(tx,preparation);preparations.delete(address.userId);done(unseen?undefined:lastEpoch);
      },()=>abort(new ParallelJournalError('parallel_storage_conflict')));
    });
  }
  /** Persist one explicit replacement claim before creating authority or dispatching. */
  async function prepareReplacement(scope:ParallelScope,expectedRevision:number,claim:{position:number;previousId:string;requestId:string;intentId:string;expectedEpoch:number}):Promise<ParallelJournal>{
    const address=scopeSchema.parse(scope);
    return withTransaction<ParallelJournal>(['preparations','journals'],'readwrite',(tx,done,abort)=>{
      const preparations=tx.objectStore('preparations'),journals=tx.objectStore('journals'),a=preparations.get(address.userId),b=journals.get(key(address));
      afterRequests([a,b],()=>{
        const prep=parseParallelPreparation(a.result),journal=parseParallelJournal(b.result),history=journal.replacements??[],last=history.at(-1);
        const candidate=replacementSchema.parse({...claim,state:'prepared',revocationRequested:false,revocationConfirmed:false});
        const priorEpoch=last?(last.revocationRequested?last.revocationConfirmed?last.revocationEpoch:undefined:last.intentEpoch):(prep.revocationRequested?prep.revocationConfirmed?prep.revocationEpoch:undefined:prep.intentEpoch);
        if(!sameScope(prep,address)||prep.stage!=='executing'||!sameScope(journal,address)||journal.revision!==expectedRevision||prep.intentId!==journal.intentId||priorEpoch===undefined||candidate.expectedEpoch!==priorEpoch||last&&!['observed','abandoned'].includes(last.state)||journal.progress.children.some(item=>item.status!=='completed'&&!isReplaceableExplorationOutcome(item.status))||!journal.progress.children.some(item=>item.position===candidate.position&&item.requestId===candidate.previousId&&isReplaceableExplorationOutcome(item.status))||journal.progress.children.some(item=>item.requestId===candidate.requestId)||prep.imageIds.includes(candidate.requestId)||candidate.intentId===prep.intentId||history.some(item=>item.requestId===candidate.requestId||item.intentId===candidate.intentId))throw new ParallelJournalError('parallel_storage_conflict');
        done(saveJournal(journals,address,{...journal,replacements:[...history,candidate],revision:journal.revision+1}));
      },abort);
    });
  }
  async function updateReplacement(scope:ParallelScope,expectedRevision:number,operation:{kind:'intent_confirmed';epoch:number}|{kind:'submitted'}|{kind:'revoke'}|{kind:'revoke_confirmed';epoch?:number}):Promise<ParallelJournal>{
    const address=scopeSchema.parse(scope);
    return transaction('readwrite',(store,done,abort)=>{const request=store.get(key(address));request.onsuccess=()=>{try{
      const journal=parseParallelJournal(request.result),history=journal.replacements??[],current=history.at(-1);
      if(!sameScope(journal,address)||journal.revision!==expectedRevision||!current)throw new ParallelJournalError('parallel_storage_conflict');
      let next:ParallelReplacement;
      if(operation.kind==='intent_confirmed'&&current.state==='prepared'&&!current.revocationRequested&&current.intentEpoch===undefined&&operation.epoch===current.expectedEpoch+1)next={...current,intentEpoch:operation.epoch};
      else if(operation.kind==='submitted'&&current.state==='prepared'&&current.intentEpoch!==undefined&&!current.revocationRequested)next={...current,state:'submitted'};
      else if(operation.kind==='revoke'&&!current.revocationRequested)next={...current,revocationRequested:true};
      else if(operation.kind==='revoke_confirmed'&&current.revocationRequested&&(!current.revocationConfirmed||current.revocationEpoch===undefined&&operation.epoch!==undefined)&&(operation.epoch===undefined||operation.epoch>current.expectedEpoch))next={...current,revocationConfirmed:true,...(operation.epoch===undefined?{}:{revocationEpoch:operation.epoch})};
      else throw new ParallelJournalError('parallel_storage_conflict');
      done(saveJournal(store,address,{...journal,replacements:[...history.slice(0,-1),next],revision:journal.revision+1}));
    }catch(error){abort(error);}};});
  }
  /** Caller supplies the scoped authenticated status read after confirmed revocation. */
  async function abandonReplacement(scope:ParallelScope,expectedRevision:number,observation:ParallelObservation):Promise<ParallelJournal>{
    const address=scopeSchema.parse(scope);
    const observed=z.strictObject({requestId:id,position:parallelPositionSchema,status:z.enum(replaceableExplorationOutcomes),revision:z.number().check(z.int()).check(z.positive()).check(z.maximum(Number.MAX_SAFE_INTEGER))}).parse(observation);
    return transaction('readwrite',(store,done,abort)=>{const request=store.get(key(address));request.onsuccess=()=>{try{
      const journal=parseParallelJournal(request.result),history=journal.replacements??[],current=history.at(-1),child=journal.progress.children.find(item=>item.position===observed.position);
      if(!sameScope(journal,address)||journal.revision!==expectedRevision||!current||!['prepared','submitted'].includes(current.state)||!current.revocationConfirmed||current.position!==observed.position||current.previousId!==observed.requestId||!child||child.requestId!==current.previousId||child.status!==observed.status||observed.revision<child.revision)throw new ParallelJournalError('parallel_storage_conflict');
      done(saveJournal(store,address,{...journal,replacements:[...history.slice(0,-1),{...current,state:'abandoned'}],revision:journal.revision+1}));
    }catch(error){abort(error);}};});
  }
  async function update(scope:ParallelScope,expectedRevision:number,operation:ParallelJournalUpdate):Promise<ParallelJournal>{
    const address=scopeSchema.parse(scope);
    if(!Number.isSafeInteger(expectedRevision)||expectedRevision<0)throw new ParallelJournalError('parallel_storage_invalid');
    return transaction('readwrite',(store,done,abort)=>{
      const request=store.get(key(address));
      request.onsuccess=()=>{try{
        const current=parseParallelJournal(request.result);
        if(!sameScope(current,address))throw new ParallelJournalError('parallel_storage_corrupt');
        if(current.revision!==expectedRevision)throw new ParallelJournalError('parallel_storage_conflict');
        let progress,replacements=current.replacements;
        switch(operation.kind){
          case 'observe':progress=observeParallelChild(current.progress,operation.observation,operation.now,operation.visible);break;
          case 'observe_replacement':{
            const claim=replacements?.at(-1),observed=operation.observation;
            if(!claim||claim.state!=='submitted'||claim.position!==observed.position||claim.previousId!==observed.previousId||claim.requestId!==observed.requestId)throw new ParallelJournalError('parallel_storage_conflict');
            progress=replaceRejectedParallelChild(current.progress,observed,operation.now,operation.visible);
            replacements=[...replacements!.slice(0,-1),{...claim,state:'observed'}];break;
          }
          case 'pause':progress=pauseParallelWait(current.progress,operation.now);break;
          case 'restore':progress=restoreParallelWait(current.progress);break;
          case 'gates':progress=reconcileParallelGates(current.progress,operation.now,operation.gates);break;
          case 'resume':progress=resumeParallelWait(current.progress,operation.now,operation.gates);break;
          default:throw new ParallelJournalError('parallel_storage_invalid');
        }
        if(JSON.stringify(progress)===JSON.stringify(current.progress)&&replacements===current.replacements){done(current);return;}
        done(saveJournal(store,address,{...current,progress,...(replacements?{replacements}:{}),revision:current.revision+1}));
      }catch(error){abort(error instanceof ParallelJournalError?error:new ParallelJournalError('parallel_storage_invalid'));}};
    });
  }
  return {load,loadForRecovery,loadPreparation,createBeforePlanning,loadVisualSnapshot,saveRequestVisualSnapshot,loadRequestVisualSnapshot,updatePreparation,archiveTerminalPreparation,reissuePlannedIntent,prepareExecution,retireCompleted,prepareReplacement,updateReplacement,abandonReplacement,update,close};
}
