import {z} from 'zod';
import {validateExplorationInput} from '@compor/agents-api/exploration-plan-contract';
import type {ExplorationPlannerInput,PlannerResult,PlannerBindings} from '@compor/agents-api/exploration-planner';
import type {Actor} from './agent-auth.ts';
import type {ReferenceAuthorityStore} from './reference-authority-store.ts';
import {deriveExplorationIntent} from './exploration-intent.ts';
import {parseVisualInputManifest,visualInputMatchesProject,MAX_VISUAL_REQUEST_BYTES,type VisualInputManifest,type VisualReferenceImage} from '@compor/agents-api/visual-input-contract';
import {parseVisualInput,visualInputDigest} from '@compor/agents-api/visual-input';
const id=z.string().uuid();
const schema=z.strictObject({op:z.enum(['submit','poll']),projectId:id,conversationId:z.union([z.literal('references'),id]),batchId:id,requestId:id,context:z.unknown(),visualInput:z.unknown().optional(),referenceImages:z.unknown().optional(),intentId:id.optional(),apiKey:z.string().regex(/^sk-[^\s]{20,300}$/).optional()});
const reply=(value:unknown,status:number)=>Response.json(value,{status,headers:{'Cache-Control':'no-store'}});
const containsCredential=(value:unknown,key:string):boolean=>typeof value==='string'?value.includes(key):Array.isArray(value)?value.some(item=>containsCredential(item,key)):value!==null&&typeof value==='object'?Object.values(value).some(item=>containsCredential(item,key)):false;
type Planner={submit:(input:ExplorationPlannerInput)=>Promise<PlannerResult>;poll:(input:ExplorationPlannerInput)=>Promise<PlannerResult>};
type VisualAuthority={manifestDigest:string;consentSecret:string|null};
type PlannerScope={actor:Actor;projectId:string;conversationId:string;batchId:string;requestId:string};
type SelectionStore=Pick<ReferenceAuthorityStore,'read'|'readSnapshot'>;
type Dependencies={
 appOrigin:string;apiKey:string;allowSubmit:boolean;visualMode?:'disabled'|'required';
 resolveActor:()=>Promise<Actor|null>;ownsProject:(actor:Actor,projectId:string)=>Promise<boolean>;
 bindings:PlannerBindings;plannerFor:(intent?:{intentId:string;intentSecret:string;visualAuthority?:VisualAuthority;scope:PlannerScope})=>Planner;
 prepareVisualAuthority?:(input:PlannerScope & {visualInput:VisualInputManifest;consentHeader:string|null})=>Promise<VisualAuthority|null>;
 selectionStore?:SelectionStore;requiresPixelReview?:boolean;
};

// Check every visual submission, including those that omit all textual sources.
// The manifest alone only accounts for originals sent as attachments.
async function matchesSelection(store:SelectionStore|undefined,input:ExplorationPlannerInput,digest:string){
 if(!input.visualInput||!store)return false;
 const sources:readonly {id:string;description?:string}[]=input.context.visualChoice?.sources??input.visualInput.entries;
 const {actor,projectId,conversationId,requestId,batchId}=input;
 const [mirror,snapshot]=await Promise.all([
  store.read(actor,projectId),store.readSnapshot(actor,projectId,requestId),
 ]);
 if(!mirror||!snapshot||snapshot.selectionRevision!==mirror.revision||
    snapshot.requestId!==requestId||snapshot.projectId!==projectId||snapshot.conversationId!==conversationId||
    snapshot.batchId!==batchId||snapshot.purpose!=='parallel'||snapshot.manifestDigest!==digest)return false;
 const {state}=mirror;
 const post=state.posts.find(item=>item.pieceId===conversationId);
 const selected=state.references.filter(ref=>
  (state.projectReferenceIds.includes(ref.id)&&!post?.excludedReferenceIds.includes(ref.id))||post?.referenceIds.includes(ref.id));
 return selected.length===sources.length&&selected.every((ref,index)=>
  ref.id===sources[index].id&&(ref.inputOrigin==='generated')===Boolean(sources[index].description));
}
export function createExplorationPlannerRoute(deps:Dependencies){
 return async(request:Request)=>{
  if(request.method!=='POST')return reply({error:'method_not_allowed'},405);
  if(request.headers.get('origin')!==deps.appOrigin)return reply({error:'invalid_origin'},403);
  if(!/^application\/json(?:\s*;|$)/i.test(request.headers.get('content-type')??''))return reply({error:'invalid_request'},400);
  let raw:unknown;try{if(!request.body)throw Error('missing');const reader=request.body.getReader(),chunks:Uint8Array[]=[];let size=0;try{for(;;){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>MAX_VISUAL_REQUEST_BYTES)throw Error('large');chunks.push(value);}raw=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(chunks))) as unknown;}finally{await reader.cancel().catch(()=>{});}}catch{return reply({error:'invalid_request'},400);}
  const parsed=schema.safeParse(raw);if(!parsed.success||!/^sk-[^\s]{20,300}$/.test(deps.apiKey)||(parsed.data.apiKey!==undefined&&parsed.data.apiKey!==deps.apiKey)||!validateExplorationInput(parsed.data.context,parsed.data.visualInput)||containsCredential(parsed.data.context,deps.apiKey)||(parsed.data.op==='submit'?parsed.data.intentId===undefined:parsed.data.intentId!==undefined))return reply({error:'invalid_request'},400);
  let visualInput:VisualInputManifest|undefined,referenceImages:readonly VisualReferenceImage[]|undefined;
  try{
   if(parsed.data.visualInput!==undefined){
    visualInput=parseVisualInputManifest(parsed.data.visualInput);
    if(parsed.data.op==='submit'){
     if(visualInput.entries.some(entry=>entry.inputOrigin==='generated'))return reply({error:'invalid_request'},400);
     ({visualInput,referenceImages}=parseVisualInput(visualInput,parsed.data.referenceImages));
    }
   }
   if(parsed.data.referenceImages!==undefined&&(visualInput===undefined||parsed.data.op==='poll'))throw Error('unbound images');
   if(visualInput!==undefined&&!visualInputMatchesProject(visualInput,parsed.data.projectId))throw Error('invalid visual scope');
  }catch{return reply({error:'invalid_request'},400);}
  if(parsed.data.op==='submit'&&(!deps.allowSubmit||(deps.visualMode==='disabled'&&visualInput!==undefined)||(deps.visualMode==='required'&&visualInput===undefined)))return reply({status:'unavailable',retryAutomatically:false},503);
  if(parsed.data.op==='submit'&&parsed.data.context.visualChoice&&deps.requiresPixelReview)return reply({status:'unavailable',error:'incompatible_pixel_review',retryAutomatically:false},503);
  let actor:Actor|null;try{actor=await deps.resolveActor();}catch{return reply({error:'unavailable'},503);}
  if(!actor)return reply({error:'unauthorized'},401);
  try{if(!await deps.ownsProject(actor,parsed.data.projectId))return reply({error:'not_found'},404);}catch{return reply({error:'unavailable'},503);}
  const input={actor,projectId:parsed.data.projectId,conversationId:parsed.data.conversationId,batchId:parsed.data.batchId,requestId:parsed.data.requestId,context:parsed.data.context,...(visualInput===undefined?{}:{visualInput}),...(referenceImages===undefined?{}:{referenceImages})};
  let visualAuthority:VisualAuthority|undefined;
  if(parsed.data.op==='submit'&&visualInput!==undefined){
   if(!deps.prepareVisualAuthority)return reply({status:'unavailable',retryAutomatically:false},503);
   try{
    const digest=visualInputDigest(visualInput);
    const [authority,selected]=await Promise.all([
     deps.prepareVisualAuthority({actor,projectId:input.projectId,conversationId:input.conversationId,batchId:input.batchId,requestId:input.requestId,visualInput,consentHeader:request.headers.get('x-compor-reference-consent')}),
     matchesSelection(deps.selectionStore,input,digest),
    ]);
    if(!selected||!authority||authority.manifestDigest!==digest||(authority.consentSecret!==null&&!/^[a-f0-9]{64}$/.test(authority.consentSecret)))
     return reply({error:'visual_references_not_authorized',retryAutomatically:false},403);
    visualAuthority=authority;
   }catch{return reply({status:'unavailable',retryAutomatically:false},503);}
  }
  try{let planner:Planner;if(parsed.data.op==='submit'){if(!parsed.data.intentId)return reply({error:'invalid_request'},400);const capability=deriveExplorationIntent(deps.bindings,{...input,intentId:parsed.data.intentId,purpose:'batch'});planner=deps.plannerFor({intentId:parsed.data.intentId,intentSecret:capability.intentSecret,...(visualAuthority?{visualAuthority}:{}),scope:{actor,projectId:input.projectId,conversationId:input.conversationId,batchId:input.batchId,requestId:input.requestId}});}else planner=deps.plannerFor();const result=await planner[parsed.data.op](input);const status=result.status==='running'||result.status==='unknown'?202:result.status==='conflict'||result.status==='busy'?409:result.status==='unavailable'?503:200;return reply(result,status);}catch{return reply({status:'unknown',retryAutomatically:false},503);}
 };
}
