import { generatedSignalsSchema, type GeneratedSignal } from './generated-feedback-contract.ts';
import type { StudioReference } from './studio-domain.ts';

export type Feedback = {referenceId:string;text:string};
export type Hint = Feedback & {projectId:string;scope:'other_project'};
export type FeedbackResult = {referenceFeedback:Feedback[];accountHints:Hint[];availability:'available'|'partial'|'unavailable'};

function active<T extends {id:string;supersedes:string|null}>(signals:T[]) {
  const superseded=new Set(signals.map(item=>item.supersedes).filter(value=>value!==null));
  return signals.filter(item=>!superseded.has(item.id));
}
export function newest<T extends {createdAt:string;id:string;supersedes:string|null}>(items:T[]) {
  return active(items).sort((a,b)=>b.createdAt.localeCompare(a.createdAt)||b.id.localeCompare(a.id));
}
export function generatedComments(projectId:string,generated:GeneratedSignal[]){
  const signals=newest(generated.filter(item=>item.projectId===projectId));
  return (reference:StudioReference)=>{
    const source=reference.source;
    if(!source||!('kind' in source)||source.kind!=='generated'||source.projectId!==projectId)return [];
    const signal=signals.find(item=>item.imageId===source.imageId&&item.comment.trim());
    return signal?[{referenceId:reference.id,text:signal.comment}]:[];
  };
}
export async function readSignals<T extends {pieceId?:string}>(
  projectId:string, pieceId:string|undefined, fetchApi:typeof fetch, path:string,
  scope:'project'|'account', parse:(value:unknown)=>T[],
) {
  async function read(piece?:string){
    const response=await fetchApi(path,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({projectId,scope:piece?'project':scope,pieceId:piece}),signal:AbortSignal.timeout(5000)});
    if(!response.ok)throw Error('feedback unavailable');
    const signals=parse(await response.json());
    if(signals.some(signal=>signal.pieceId!==piece))throw Error('feedback scope mismatch');
    return signals;
  }
  return (await Promise.all([read(),...(pieceId?[read(pieceId)]:[])])).flat();
}
export async function readGenerated(projectId:string,pieceId:string|undefined,fetchApi:typeof fetch){
  const signals=await readSignals(projectId,pieceId,fetchApi,'/api/studio/explorations/signals','project',value=>generatedSignalsSchema.parse(value).signals);
  if(signals.some(item=>item.projectId!==projectId))throw Error('project mismatch');
  return signals;
}

/** The connected studio never asks for historical Pinterest comments. */
export async function loadStudioFeedback(projectId:string,references:StudioReference[],fetchApi:typeof fetch=fetch,pieceId?:string):Promise<FeedbackResult>{
  try{
    const generated=await readGenerated(projectId,pieceId,fetchApi);
    return {referenceFeedback:references.flatMap(generatedComments(projectId,generated)).slice(0,20),accountHints:[],availability:'available'};
  }catch{return {referenceFeedback:[],accountHints:[],availability:'unavailable'};}
}
