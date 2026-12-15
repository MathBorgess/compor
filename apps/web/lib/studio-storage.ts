import * as z from './schema.ts';
import {referenceSchema, type StudioReference, type StudioState, type StudioScope} from './studio-domain.ts';
const assetKinds = ['base','preview','art-layer'] as const;
const maxArtBytes = 4 * 1024 * 1024;
const maxArtPixels = 16_000_000;
export interface DraftAssetAddress {pieceId:string;baseVersion:number;kind:typeof assetKinds[number];frameId?:string}
export interface DraftAssetMetadata extends DraftAssetAddress {mime:string;size:number;width:number;height:number}
export interface StoredReference {metadata:StudioReference;file:Blob}
export interface StoredDraftAsset {metadata:DraftAssetMetadata;file:Blob}
interface StoredRecord {key:string;scope:string;metadata:StudioReference|DraftAssetMetadata;file:Blob}
const assetMetadataSchema=z.strictObject({pieceId:z.string(),baseVersion:z.number(),kind:z.enum(assetKinds),frameId:z.optional(z.string()),mime:z.string(),size:z.number(),width:z.number(),height:z.number()});
const recordSchema=z.object({key:z.string(),scope:z.string(),metadata:z.union([referenceSchema,assetMetadataSchema]),file:z.instanceof(Blob)});
function parseRecord(input:unknown):StoredRecord {const value=recordSchema.safeParse(input);if(!value.success)throw new StudioStorageError('studio_storage_corrupt');return value.data;}
import {studioImageDimensions,studioImageDimensionsMatch} from './studio-image.ts';
import { parseStudioState, STUDIO_LIMITS } from './studio-state.ts';
import {effectiveReferences,selectScopedReference,unselectScopedReference} from './studio-post-context.ts';
import {referenceSelectionProjection,referenceSelectionWriteSchema} from './reference-selection-projection.ts';
import {campaignRecordSchema, type CampaignRecord} from './campaign-direction.ts';

export class StudioStorageError extends Error {
  code:string; currentRevision?:number;
  constructor(code:string, {currentRevision}: {currentRevision?:number} = {}) { super(code); this.name='StudioStorageError'; this.code=code; if(Number.isSafeInteger(currentRevision))this.currentRevision=currentRevision; }
}
const uuid = (value:unknown):value is string => typeof value==='string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
function scopeOf({userId,projectId}: Partial<StudioScope>={}) { if(!uuid(userId)||!uuid(projectId))throw new StudioStorageError('studio_storage_invalid');return JSON.stringify([userId,projectId]); }
const referenceKey = (scope:string,id:string) => {if(!uuid(id))throw new StudioStorageError('studio_storage_invalid');return JSON.stringify([scope,id]);};
function draftAddress(scope:string,{pieceId,baseVersion,kind,frameId}:Partial<DraftAssetAddress>={}) {
  if(!uuid(pieceId)||typeof baseVersion!=='number'||!Number.isSafeInteger(baseVersion)||baseVersion<0||
    !kind||!assetKinds.includes(kind)||(frameId!==undefined&&!uuid(frameId))||
    (kind==='art-layer'&&(baseVersion!==0||!frameId)))throw new StudioStorageError('studio_storage_invalid');
  return{key:frameId===undefined?JSON.stringify([scope,pieceId,baseVersion,kind]):JSON.stringify([scope,pieceId,baseVersion,kind,frameId]),pieceId,baseVersion,kind,...(frameId===undefined?{}:{frameId})};
}
const storageError = (error: unknown) => error instanceof StudioStorageError ? error : new StudioStorageError(error instanceof Error && error.name==='QuotaExceededError'?'studio_storage_quota':'studio_storage_unavailable');
function validImageMetadata({mime,size,width,height}: Pick<DraftAssetMetadata,'mime'|'size'|'width'|'height'>, art=false) {
  return (mime==='image/png'||mime==='image/jpeg') && Number.isSafeInteger(size) && size>0
    && size<=(art ? maxArtBytes : STUDIO_LIMITS.referenceBytes) && Number.isSafeInteger(width) && width>0
    && Number.isSafeInteger(height) && height>0 && width*height<=(art ? maxArtPixels : 40_000_000);
}
const metadataValid = (value: StudioReference) => value && Object.getPrototypeOf(value)===Object.prototype && referenceSchema.safeParse(value).success && uuid(value.id) && typeof value.name==='string' && value.name.length>0 && value.name.length<=200 && !/sk-[A-Za-z0-9_-]{20,}/.test(value.name) && validImageMetadata(value);
const assetMetadataValid = (value: DraftAssetMetadata) => {
  const art = value.kind === 'art-layer';
  if (art && (value.baseVersion!==0 || !value.frameId)) return false;
  return uuid(value.pieceId) && (value.frameId === undefined || uuid(value.frameId)) && Number.isSafeInteger(value.baseVersion)
    && value.baseVersion >= 0 && validImageMetadata(value,art);
};
const recordValid = (record: StoredRecord,asset=false) => record && (asset?("pieceId" in record.metadata && assetMetadataValid(record.metadata)):("id" in record.metadata && metadataValid(record.metadata))) && record.file instanceof Blob && record.file.size===record.metadata.size && record.file.type===record.metadata.mime;
function matchesDraftAsset(record:StoredRecord,scope:string,address:DraftAssetAddress):record is StoredRecord & {metadata:DraftAssetMetadata} {
  const metadata=record.metadata;
  return record.scope===scope && 'pieceId' in metadata && recordValid(record,true)
    && metadata.pieceId===address.pieceId && metadata.baseVersion===address.baseVersion
    && metadata.kind===address.kind && metadata.frameId===address.frameId;
}

type ImageStore = 'references'|'draftAssets';
interface ImageUsage {store:ImageStore;key:IDBValidKey;scope?:string;size:number}

function checkGlobalBudget(usage:ImageUsage[],replacementKey:string|null,newSize:number) {
  let files=1,bytes=newSize;
  for(const {store,key,size} of usage){
    if(!Number.isSafeInteger(size)||size<=0)throw new StudioStorageError('studio_storage_corrupt');
    if(store==='draftAssets'&&key===replacementKey)continue;
    files++;
    bytes+=size;
  }
  if(files>STUDIO_LIMITS.localFiles||bytes>STUDIO_LIMITS.localFileBytes)throw new StudioStorageError('studio_storage_quota');
}

function backfillImageUsage(tx:IDBTransaction,store:ImageStore) {
  const request=tx.objectStore(store).openCursor();
  request.onsuccess=()=>{
    const cursor=request.result;
    if(!cursor)return;
    const parsed=recordSchema.safeParse(cursor.value);
    const record=parsed.success?parsed.data:null;
    // Keep unreadable legacy rows in place and fail closed on new allocations.
    const usage:ImageUsage=record&&recordValid(record,store==='draftAssets')
      ? {store,key:cursor.primaryKey,scope:record.scope,size:record.file.size}
      : {store,key:cursor.primaryKey,size:0};
    tx.objectStore('imageUsage').add(usage);
    cursor.continue();
  };
}

function writeImage(tx:IDBTransaction,store:ImageStore,method:'add'|'put',record:StoredRecord) {
  const usage:ImageUsage={store,key:record.key,scope:record.scope,size:record.file.size};
  tx.objectStore('imageUsage')[method](usage);
  tx.objectStore(store)[method](record);
}

function deleteImage(tx:IDBTransaction,store:ImageStore,key:string) {
  tx.objectStore('imageUsage').delete([store,key]);
  tx.objectStore(store).delete(key);
}

function afterRequests(requests:IDBRequest[],run:()=>void,fail:(error:unknown)=>void) {
  let remaining=requests.length;
  for(const request of requests)request.onsuccess=()=>{
    if(--remaining)return;
    try{run();}catch(error){fail(error);}
  };
}

const archiveStateSchema=z.optional(z.object({state:z.catchall(z.object({schemaVersion:z.number()}),z.unknown())}));
function archiveState(tx:IDBTransaction,scope:string,input:unknown) {
  const previous=archiveStateSchema.parse(input)?.state;
  if(previous&&[1,2,3].includes(previous.schemaVersion)){
    tx.objectStore('stateArchives').put({key:JSON.stringify([scope,previous.schemaVersion]),scope,state:previous});
    if(previous.schemaVersion===1)tx.objectStore('legacyStates').put({scope,state:previous});
  }
}

/**
 * Browser-only content. IDB retains state/reference/draft asset stores and archives schemas 1–3 before their first converted save.
 * References and draft assets share an atomic 256 MiB / 500 blob budget for this database;
 * existing per-project reference limits still apply. Quota errors never evict content.
 * State is limited to 512 KiB per project, without a global project/state count limit.
 * Scope keys segregate app state, not access from other same-origin code.
 */
export function createStudioStorage({indexedDB=globalThis.indexedDB, name='compor-studio-v1', decodeImage=globalThis.createImageBitmap}: {indexedDB?:IDBFactory;name?:string;decodeImage?:(blob:Blob)=>Promise<Pick<ImageBitmap,'width'|'height'|'close'>>}={}) {
  if(typeof name!=='string'||!/^compor-studio-[a-z0-9-]{1,60}$/.test(name))throw new StudioStorageError('studio_storage_invalid');
  let connection:IDBDatabase|null=null, opening:Promise<IDBDatabase>|null=null, fileQueue:Promise<unknown>=Promise.resolve();
  const open=():Promise<IDBDatabase>=>{
    if(connection)return Promise.resolve(connection);
    if(opening)return opening;
    if(!indexedDB||typeof indexedDB.open!=='function')return Promise.reject(new StudioStorageError('studio_storage_unavailable'));
    opening=new Promise<IDBDatabase>((resolve,reject)=>{
      let request:IDBOpenDBRequest,settled=false;
      const rejectOnce=(error:unknown)=>{if(!settled){settled=true;reject(storageError(error));}};
      try{request=indexedDB.open(name,8);}catch(error){rejectOnce(error);return;}
      request.onupgradeneeded=()=>{
        const db=request.result;
        if(!db.objectStoreNames.contains('states'))db.createObjectStore('states',{keyPath:'scope'});
        if(!db.objectStoreNames.contains('legacyStates'))db.createObjectStore('legacyStates',{keyPath:'scope'});
        if(!db.objectStoreNames.contains('stateArchives'))db.createObjectStore('stateArchives',{keyPath:'key'});
        if(!db.objectStoreNames.contains('references'))db.createObjectStore('references',{keyPath:'key'}).createIndex('scope','scope');
        if(!db.objectStoreNames.contains('draftAssets'))db.createObjectStore('draftAssets',{keyPath:'key'}).createIndex('scope','scope');
        if(!db.objectStoreNames.contains('referenceCommands'))db.createObjectStore('referenceCommands',{keyPath:'scope'});
        if(!db.objectStoreNames.contains('referenceSync'))db.createObjectStore('referenceSync',{keyPath:'scope'});
        if(!db.objectStoreNames.contains('campaignDirections'))db.createObjectStore('campaignDirections',{keyPath:'scope'});
        if(!db.objectStoreNames.contains('imageUsage')){
          db.createObjectStore('imageUsage',{keyPath:['store','key']});
          const tx=request.transaction!;
          backfillImageUsage(tx,'references');
          backfillImageUsage(tx,'draftAssets');
        }
      };
      request.onerror=()=>rejectOnce(request.error);
      request.onblocked=()=>rejectOnce(new StudioStorageError('studio_storage_blocked'));
      request.onsuccess=()=>{const db=request.result;if(settled){db.close();return;}settled=true;connection=db;db.onversionchange=()=>{db.close();if(connection===db)connection=null;};resolve(db);};
    }).finally(()=>{opening=null;});
    return opening;
  };
  const transaction=async<T>(stores:string[],mode:IDBTransactionMode,action:(tx:IDBTransaction,done:(value:T)=>void,fail:(error:unknown)=>void)=>void):Promise<T>=>{
    const db=await open();
    return new Promise<T>((resolve,reject)=>{
      let tx:IDBTransaction,result:T,failure:StudioStorageError|null=null;
      try{tx=db.transaction(stores,mode);}catch(error){reject(storageError(error));return;}
      tx.oncomplete=()=>resolve(result);
      tx.onabort=()=>reject(failure??storageError(tx.error));
      tx.onerror=()=>{};
      const fail=(error:unknown)=>{failure=storageError(error);try{tx.abort();}catch{reject(failure);}};
      try{action(tx,value=>{result=value;},fail);}catch(error){fail(error);}
    });
  };
  const readState=(input:unknown,scope:string):StudioState|null=>{
    const record=z.optional(z.object({scope:z.string(),state:z.unknown()})).parse(input);
    if(record===undefined)return null;
    try{if(record.scope!==scope)throw Error();const state=parseStudioState(record.state);if(scopeOf(state)!==scope)throw Error();return state;}catch{throw new StudioStorageError('studio_storage_corrupt');}
  };
  async function load(scope:StudioScope):Promise<StudioState|null> {
    const key=scopeOf(scope);
    return transaction(['states'],'readonly',(tx,done,fail)=>{const request=tx.objectStore('states').get(key);afterRequests([request],()=>done(readState(request.result,key)),fail);});
  }
  async function save(value:unknown,{expectedRevision}: {expectedRevision?:number|null}={}):Promise<StudioState> {
    let state;try{state=parseStudioState(value);}catch{throw new StudioStorageError('studio_storage_invalid');}
    if(expectedRevision!==null && (typeof expectedRevision!=='number'||!Number.isSafeInteger(expectedRevision)||expectedRevision<0))throw new StudioStorageError('studio_storage_invalid');
    const scope=scopeOf(state);
    return transaction(['states','legacyStates','stateArchives'],'readwrite',(tx,done,fail)=>{
      const store=tx.objectStore('states'),request=store.get(scope);
      afterRequests([request],()=>{
        const existing=readState(request.result,scope);
        if((existing?.revision??null)!==expectedRevision)throw new StudioStorageError('studio_storage_conflict',{currentRevision:existing?.revision});
        if(existing && state.revision<=existing.revision){if(JSON.stringify(existing)===JSON.stringify(state)){done(state);return;}throw new StudioStorageError('studio_storage_invalid');}
        archiveState(tx,scope,request.result);
        store.put({scope,state});done(state);
      },fail);
    });
  }
  /** Selection changes and their pending command commit in one local transaction. */
  const authorityRecord=z.strictObject({scope:z.string(),commandId:z.uuid(),expectedRemoteRevision:z.number().check(z.int()).check(z.nonnegative()).check(z.maximum(Number.MAX_SAFE_INTEGER-1)),localRevision:z.number().check(z.int()).check(z.nonnegative()),selection:referenceSelectionWriteSchema});
  const authoritySync=z.strictObject({scope:z.string(),revision:z.number().check(z.int()).check(z.nonnegative()).check(z.maximum(Number.MAX_SAFE_INTEGER)),selection:referenceSelectionWriteSchema});
  type AuthorityCommand=z.infer<typeof authorityRecord>;
  async function readReferenceAuthority(scope:StudioScope){
    const address=scopeOf(scope);
    return transaction<{state:StudioState;pending:AuthorityCommand|null;confirmed:z.infer<typeof authoritySync>|null}>(['states','referenceCommands','referenceSync'],'readonly',(tx,done,fail)=>{
      const requests=[tx.objectStore('states').get(address),tx.objectStore('referenceCommands').get(address),tx.objectStore('referenceSync').get(address)];let remaining=requests.length;
      const finish=()=>{if(--remaining)return;try{const state=readState(requests[0].result,address);if(!state)throw new StudioStorageError('studio_storage_invalid');const pending=requests[1].result===undefined?null:authorityRecord.parse(requests[1].result),confirmed=requests[2].result===undefined?null:authoritySync.parse(requests[2].result);if(pending&&pending.scope!==address||confirmed&&confirmed.scope!==address)throw Error();done({state,pending,confirmed});}catch(error){fail(error instanceof StudioStorageError?error:new StudioStorageError('studio_storage_corrupt'));}};
      requests.forEach(request=>{request.onsuccess=finish;});
    });
  }
  /** Establish only an observed matching baseline; never adopt a later revision silently. */
  async function establishReferenceAuthority(scope:StudioScope,localRevision:number,remoteRevision:number,selection:z.infer<typeof referenceSelectionWriteSchema>){
    const address=scopeOf(scope),expected=referenceSelectionWriteSchema.parse(selection);
    if(!Number.isSafeInteger(localRevision)||localRevision<0||!Number.isSafeInteger(remoteRevision)||remoteRevision<0)throw new StudioStorageError('studio_storage_invalid');
    return transaction<void>(['states','referenceCommands','referenceSync'],'readwrite',(tx,done,fail)=>{
      const requests=[tx.objectStore('states').get(address),tx.objectStore('referenceCommands').get(address),tx.objectStore('referenceSync').get(address)];
      afterRequests(requests,()=>{const state=readState(requests[0].result,address),old=requests[2].result===undefined?null:authoritySync.parse(requests[2].result);if(!state||state.revision!==localRevision||requests[1].result!==undefined||JSON.stringify(referenceSelectionProjection(state))!==JSON.stringify(expected)||old&&(old.scope!==address||old.revision!==remoteRevision||JSON.stringify(old.selection)!==JSON.stringify(expected)))throw new StudioStorageError('studio_storage_conflict');tx.objectStore('referenceSync').put({scope:address,revision:remoteRevision,selection:expected});done();},fail);
    });
  }
  type ReferenceChange={kind:'select';reference:StudioReference;target:string}|{kind:'unselect';id:string;target:string};
  /** Queue the reviewed local selection against the exact remote revision shown to the person. */
  async function beginReferenceAuthorityAdoption(scope:StudioScope,{commandId,expectedLocalRevision,expectedRemoteRevision,selection}:{commandId:string;expectedLocalRevision:number;expectedRemoteRevision:number;selection:z.infer<typeof referenceSelectionWriteSchema>}){
    const address=scopeOf(scope),expected=referenceSelectionWriteSchema.parse(selection);
    if(!uuid(commandId)||!Number.isSafeInteger(expectedLocalRevision)||expectedLocalRevision<0)throw new StudioStorageError('studio_storage_invalid');
    return transaction<AuthorityCommand>(['states','referenceCommands'],'readwrite',(tx,done,fail)=>{
      const requests=[tx.objectStore('states').get(address),tx.objectStore('referenceCommands').get(address)];
      afterRequests(requests,()=>{
        const state=readState(requests[0].result,address);
        if(!state||state.revision!==expectedLocalRevision||requests[1].result!==undefined||JSON.stringify(referenceSelectionProjection(state))!==JSON.stringify(expected))throw new StudioStorageError('studio_storage_conflict');
        const command=authorityRecord.parse({scope:address,commandId,expectedRemoteRevision,localRevision:state.revision,selection:expected});
        tx.objectStore('referenceCommands').add(command);done(command);
      },fail);
    });
  }
  async function beginReferenceAuthorityChange(scope:StudioScope,{commandId,expectedLocalRevision,expectedRemoteRevision,change}:{commandId:string;expectedLocalRevision:number;expectedRemoteRevision:number;change:ReferenceChange}){
    const address=scopeOf(scope);
    if(!uuid(commandId)||!Number.isSafeInteger(expectedLocalRevision)||expectedLocalRevision<0||!Number.isSafeInteger(expectedRemoteRevision)||expectedRemoteRevision<0||expectedRemoteRevision>=Number.MAX_SAFE_INTEGER||!change||!['select','unselect'].includes(change.kind)||(change.target!=='references'&&!uuid(change.target)))throw new StudioStorageError('studio_storage_invalid');
    return transaction<{state:StudioState;command:AuthorityCommand|null}>(['states','references','referenceCommands','referenceSync','stateArchives','legacyStates'],'readwrite',(tx,done,fail)=>{
      const requests=[tx.objectStore('states').get(address),tx.objectStore('referenceCommands').get(address),tx.objectStore('referenceSync').get(address)];
      afterRequests(requests,()=>{
        const state=readState(requests[0].result,address),synced=requests[2].result===undefined?null:authoritySync.parse(requests[2].result);
        if(!state||state.revision!==expectedLocalRevision||requests[1].result!==undefined||!synced||synced.scope!==address||synced.revision!==expectedRemoteRevision||JSON.stringify(referenceSelectionProjection(state))!==JSON.stringify(synced.selection))throw new StudioStorageError('studio_storage_conflict');
        const apply=(reference?:StudioReference)=>{
          if(change.kind==='unselect'&&!effectiveReferences(state,change.target).some(item=>item.id===change.id))throw new StudioStorageError('studio_storage_invalid');
          const next=change.kind==='select'?selectScopedReference(state,reference!,change.target):unselectScopedReference(state,change.id,change.target);
          const selection=referenceSelectionProjection(next);
          archiveState(tx,address,requests[0].result);
          tx.objectStore('states').put({scope:address,state:next});
          if(JSON.stringify(selection)===JSON.stringify(synced.selection)){done({state:next,command:null});return;}
          const command=authorityRecord.parse({scope:address,commandId,expectedRemoteRevision,localRevision:next.revision,selection});
          tx.objectStore('referenceCommands').add(command);done({state:next,command});
        };
        if(change.kind==='select'){
          const metadata=referenceSchema.parse(change.reference);if(!uuid(metadata.id))throw new StudioStorageError('studio_storage_invalid');
          const request=tx.objectStore('references').get(referenceKey(address,metadata.id));request.onsuccess=()=>{try{const stored=parseRecord(request.result);if(stored.scope!==address||!('id' in stored.metadata)||!recordValid(stored)||JSON.stringify(stored.metadata)!==JSON.stringify(metadata))throw new StudioStorageError('studio_storage_corrupt');apply(metadata);}catch(error){fail(error);}};
        }else apply();
      },fail);
    });
  }
  /** Clear only the exact confirmed command and retain its synchronized revision. */
  async function confirmReferenceAuthorityChange(scope:StudioScope,commandId:string,remoteRevision:number){
    const address=scopeOf(scope);if(!uuid(commandId)||!Number.isSafeInteger(remoteRevision)||remoteRevision<1)throw new StudioStorageError('studio_storage_invalid');
    return transaction<void>(['states','referenceCommands','referenceSync'],'readwrite',(tx,done,fail)=>{
      const requests=[tx.objectStore('states').get(address),tx.objectStore('referenceCommands').get(address)];
      afterRequests(requests,()=>{
        const state=readState(requests[0].result,address);
        const parsed=authorityRecord.safeParse(requests[1].result);
        if(!state||!parsed.success||parsed.data.scope!==address||parsed.data.commandId!==commandId||remoteRevision!==parsed.data.expectedRemoteRevision+1||JSON.stringify(referenceSelectionProjection(state))!==JSON.stringify(parsed.data.selection))throw new StudioStorageError('studio_storage_conflict');
        tx.objectStore('referenceSync').put({scope:address,revision:remoteRevision,selection:parsed.data.selection});
        tx.objectStore('referenceCommands').delete(address);done();
      },fail);
    });
  }
  /** The server has either applied or permanently fenced the exact command. */
  async function clearResolvedReferenceCommand(scope:StudioScope,commandId:string){
    const address=scopeOf(scope);
    return transaction<void>(['referenceCommands','referenceSync'],'readwrite',(tx,done,fail)=>{
      const commands=tx.objectStore('referenceCommands'),request=commands.get(address);
      request.onsuccess=()=>{try{
        const parsed=authorityRecord.safeParse(request.result);
        if(!parsed.success||parsed.data.scope!==address||parsed.data.commandId!==commandId)throw new StudioStorageError('studio_storage_conflict');
        commands.delete(address);
        tx.objectStore('referenceSync').delete(address);
        done();
      }catch(error){fail(error);}};
    });
  }
  async function prepareFile({id,file,source}:{id:string;file:File;source?:StudioReference['source']}):Promise<StudioReference> {
    if(!uuid(id)||!(file instanceof Blob)||!['image/png','image/jpeg'].includes(file.type)||file.size<1||file.size>STUDIO_LIMITS.referenceBytes||typeof file.name!=='string'||file.name.length<1||file.name.length>200||/sk-[A-Za-z0-9_-]{20,}/.test(file.name)||typeof decodeImage!=='function')throw new StudioStorageError('studio_reference_invalid');
    const bytes=new Uint8Array(await file.slice(0,8).arrayBuffer());
    const png=[137,80,78,71,13,10,26,10].every((value,index)=>bytes[index]===value);
    const jpeg=bytes[0]===255&&bytes[1]===216&&bytes[2]===255;
    if((file.type==='image/png'&&!png)||(file.type==='image/jpeg'&&!jpeg))throw new StudioStorageError('studio_reference_invalid');
    let image;
    try{const dimensions=await studioImageDimensions(file);image=await decodeImage(file);if(!await studioImageDimensionsMatch(file,dimensions,image))throw Error();const metadata=referenceSchema.parse({id,name:file.name,mime:file.type,size:file.size,width:image.width,height:image.height,...(source ? {source}: {})});if(!metadataValid(metadata))throw Error();return metadata;}
    catch{throw new StudioStorageError('studio_reference_invalid');}
    finally{try{image?.close();}catch{}}
  }
  function putReference(input:StudioScope & {id:string;file:File;source?:StudioReference['source']}):Promise<StudioReference> {
    const task=fileQueue.then(async()=>{
      const scope=scopeOf(input),key=referenceKey(scope,input.id),metadata=await prepareFile(input);
      return transaction<StudioReference>(['references','imageUsage'],'readwrite',(tx,done,fail)=>{
        const request=tx.objectStore('imageUsage').getAll();
        afterRequests([request],()=>{
          const usage:ImageUsage[]=request.result;
          checkGlobalBudget(usage,null,metadata.size);
          const records=usage.filter(record=>record.store==='references'&&record.scope===scope);
          if(records.some(record=>record.key===key))throw new StudioStorageError('studio_reference_exists');
          if(records.length>=STUDIO_LIMITS.references||records.reduce((sum,record)=>sum+record.size,metadata.size)>STUDIO_LIMITS.referenceTotalBytes)throw new StudioStorageError('studio_storage_quota');
          writeImage(tx,'references','add',{key,scope,metadata,file:input.file});done(Object.freeze(metadata));
        },fail);
      });
    }).catch(error=>{throw storageError(error);});
    fileQueue=task.catch(()=>{});
    return task;
  }
  async function getReference(scope:StudioScope,id:string):Promise<StoredReference|null> {
    const scopeKey=scopeOf(scope),key=referenceKey(scopeKey,id);
    return transaction(['references'],'readonly',(tx,done,fail)=>{
      const request=tx.objectStore('references').get(key);
      request.onsuccess=()=>{const raw:unknown=request.result;if(raw===undefined){done(null);return;}let value;try{value=parseRecord(raw);}catch(error){fail(error);return;}if(value.scope!==scopeKey||!("id" in value.metadata)||!metadataValid(value.metadata)||value.metadata.id!==id||!(value.file instanceof Blob)||value.file.size!==value.metadata.size||value.file.type!==value.metadata.mime){fail(new StudioStorageError('studio_storage_corrupt'));return;}done({metadata:Object.freeze({...value.metadata}),file:value.file});};
    });
  }
  async function removeReference(scope:StudioScope,id:string):Promise<boolean> {
    const scopeKey=scopeOf(scope),key=referenceKey(scopeKey,id);
    return transaction(['states','references','imageUsage'],'readwrite',(tx,done,fail)=>{
      const request=tx.objectStore('states').get(scopeKey);
      afterRequests([request],()=>{const state=readState(request.result,scopeKey);if(state&&(state.references.some(item=>item.id===id)||[state.direction,...Object.values(state.posts).map(post=>post.direction)].some(direction=>direction.criteria.some(item=>[item.example.referenceId,item.counterexample.referenceId].includes(id)))||state.drafts.some(draft=>draft.creationContext?.references.some(reference=>reference.id===id))||state.adjustments.some(item=>item.context.references.some(reference=>reference.id===id))))throw new StudioStorageError('studio_reference_in_use');deleteImage(tx,'references',key);done(true);},fail);
    });
  }
  function putDraftAsset(input:StudioScope & DraftAssetAddress & {file:Blob;ifAbsent?:boolean;expectedRevision?:number}):Promise<DraftAssetMetadata> {
    const task=fileQueue.then(async()=>{
      const scope=scopeOf(input),address=draftAddress(scope,input),file=input.file;
      if(!(file instanceof Blob)||typeof decodeImage!=='function')throw new StudioStorageError('studio_draft_asset_invalid');
      let image:Pick<ImageBitmap,"width"|"height"|"close">|undefined,metadata:DraftAssetMetadata;
      try{
        const art=address.kind==='art-layer';
        if (art && file.size>maxArtBytes) throw Error();
        const dimensions=await studioImageDimensions(file, art ? {maxPixels:maxArtPixels} : undefined);
        image=await decodeImage(file);
        if(!await studioImageDimensionsMatch(file,dimensions,image))throw Error();
        metadata={pieceId:address.pieceId,baseVersion:address.baseVersion,kind:address.kind,...(address.frameId===undefined?{}:{frameId:address.frameId}),mime:file.type,size:file.size,width:image.width,height:image.height};
        if(!assetMetadataValid(metadata))throw Error();
      }catch{throw new StudioStorageError('studio_draft_asset_invalid');}
      finally{try{image?.close();}catch{}}
      const blob=file.slice(0,file.size,file.type);
      const expectedRevision=input.expectedRevision;
      return transaction<DraftAssetMetadata>(['draftAssets','imageUsage',...(expectedRevision===undefined?[]:['states'])],'readwrite',(tx,done,fail)=>{
        const request=tx.objectStore('imageUsage').getAll();
        const stateRequest=expectedRevision===undefined?null:tx.objectStore('states').get(scope);
        afterRequests(stateRequest?[request,stateRequest]:[request],()=>{
          if(stateRequest&&(!Number.isSafeInteger(expectedRevision)||readState(stateRequest.result,scope)?.revision!==expectedRevision))throw new StudioStorageError('studio_storage_conflict');
          const usage:ImageUsage[]=request.result;
          const immutable=address.kind==='art-layer'||(address.kind==='base'&&address.baseVersion>=1);
          if((immutable||input.ifAbsent)&&usage.some(record=>record.store==='draftAssets'&&record.key===address.key))throw new StudioStorageError('studio_draft_asset_exists');
          checkGlobalBudget(usage,address.key,metadata.size);
          writeImage(tx,'draftAssets','put',{key:address.key,scope,metadata,file:blob});done(Object.freeze(metadata));
        },fail);
      });
    }).catch(error=>{throw storageError(error);});
    fileQueue=task.catch(()=>{});return task;
  }
  async function getDraftAsset(scope:StudioScope,input:DraftAssetAddress):Promise<StoredDraftAsset|null> {
    const scopeKey=scopeOf(scope),address=draftAddress(scopeKey,input);
    return transaction(['draftAssets'],'readonly',(tx,done,fail)=>{
      const request=tx.objectStore('draftAssets').get(address.key);
      request.onsuccess=()=>{const raw:unknown=request.result;if(raw===undefined){done(null);return;}let value;try{value=parseRecord(raw);}catch(error){fail(error);return;}if(!matchesDraftAsset(value,scopeKey,address)){fail(new StudioStorageError('studio_storage_corrupt'));return;}done({metadata:Object.freeze({...value.metadata}),file:value.file});};
    });
  }
  // Preserve an existing destination, including one written by another tab.
  // Read source and create the destination in the same transaction so a
  // concurrent upload cannot be silently overwritten between check and copy.
  function copyDraftAsset(scope:StudioScope,source:DraftAssetAddress,target:DraftAssetAddress):Promise<'copied'|'exists'|'missing'> {
    const task=fileQueue.then(async()=>{
      const scopeKey=scopeOf(scope),from=draftAddress(scopeKey,source),to=draftAddress(scopeKey,target);
      if(from.pieceId!==to.pieceId || from.kind!==to.kind || from.key===to.key)throw new StudioStorageError('studio_storage_invalid');
      return transaction<'copied'|'exists'|'missing'>(['draftAssets','imageUsage'],'readwrite',(tx,done,fail)=>{
        const store=tx.objectStore('draftAssets');
        const sourceRequest=store.get(from.key),targetRequest=store.get(to.key),usageRequest=tx.objectStore('imageUsage').getAll();
        afterRequests([sourceRequest,targetRequest,usageRequest],()=>{
          if(targetRequest.result!==undefined){
            if(!matchesDraftAsset(parseRecord(targetRequest.result),scopeKey,to))throw new StudioStorageError('studio_storage_corrupt');
            done('exists');return;
          }
          if(sourceRequest.result===undefined){done('missing');return;}
          const original=parseRecord(sourceRequest.result);
          if(!matchesDraftAsset(original,scopeKey,from))throw new StudioStorageError('studio_storage_corrupt');
          checkGlobalBudget(usageRequest.result,null,original.file.size);
          const {key,...targetAddress}=to;
          const {mime,size,width,height}=original.metadata;
          writeImage(tx,'draftAssets','add',{key,scope:scopeKey,metadata:{...targetAddress,mime,size,width,height},file:original.file});done('copied');
        },fail);
      });
    }).catch(error=>{throw storageError(error);});
    fileQueue=task.catch(()=>{});return task;
  }
  async function removeDraftAsset(scope:StudioScope,input:DraftAssetAddress):Promise<boolean> {
    const address=draftAddress(scopeOf(scope),input);
    return transaction(['draftAssets','imageUsage'],'readwrite',(tx,done)=>{deleteImage(tx,'draftAssets',address.key);done(true);});
  }
  function campaignAt(input: unknown, scope: string): CampaignRecord | null {
    if (input === undefined) return null;
    const row = z.object({scope: z.literal(scope), record: campaignRecordSchema}).safeParse(input);
    if (!row.success) throw new StudioStorageError('studio_storage_corrupt');
    return row.data.record;
  }
  function loadCampaign(scope: StudioScope): Promise<CampaignRecord | null> {
    const key = scopeOf(scope);
    return transaction(['campaignDirections'], 'readonly', (tx, done, fail) => {
      const request = tx.objectStore('campaignDirections').get(key);
      afterRequests([request], () => done(campaignAt(request.result, key)), fail);
    });
  }
  function saveCampaign(scope: StudioScope, value: CampaignRecord, expectedRevision: number | null): Promise<CampaignRecord> {
    const key = scopeOf(scope), record = campaignRecordSchema.parse(value);
    if (record.revision !== (expectedRevision ?? 0) + 1) throw new StudioStorageError('studio_storage_invalid');
    return transaction(['campaignDirections'], 'readwrite', (tx, done, fail) => {
      const store = tx.objectStore('campaignDirections'), request = store.get(key);
      afterRequests([request], () => {
        const existing = campaignAt(request.result, key);
        if ((existing?.revision ?? null) !== expectedRevision) throw new StudioStorageError('studio_storage_conflict');
        store.put({scope: key, record});
        done(record);
      }, fail);
    });
  }
  return Object.freeze({load,save,loadCampaign,saveCampaign,readReferenceAuthority,establishReferenceAuthority,beginReferenceAuthorityAdoption,beginReferenceAuthorityChange,confirmReferenceAuthorityChange,clearResolvedReferenceCommand,putReference,getReference,removeReference,putDraftAsset,getDraftAsset,copyDraftAsset,removeDraftAsset,close(){connection?.close();connection=null;}});
}
