import {Buffer} from 'node:buffer';
import {isUuidText as uuid} from '@compor/agents-api/uuid-text';
import type {Actor} from './agent-auth.ts';
import {byokJsonMediaType} from './openai-byok-transport.ts';

export type ImageEvaluationScope = Readonly<{
  projectId:string;
  requestId:string;
  provider:'openrouter'|'gemini';
}>;

export type ImageEvaluationDeps = {
  appOrigin:string;
  service:string;
  resolveActor:()=>Promise<Actor|null>;
  ownsProject:(actor:Actor,projectId:string)=>Promise<boolean>;
  authorizeEvaluation:(actor:Actor,scope:ImageEvaluationScope)=>Promise<boolean>;
  env?:Record<string,string|undefined>;
  fetch?:typeof fetch;
};

function internalRequest(request:Request,appOrigin:string) {
  const url=new URL(request.url);
  if(url.protocol!=='https:'&&!(url.protocol==='http:'&&['localhost','127.0.0.1'].includes(url.hostname)))return false;
  if(request.method!=='POST'||request.body!==null||url.search||url.hash||url.origin!==appOrigin||
    request.headers.get('origin')!==appOrigin||request.headers.get('sec-fetch-site')==='cross-site')return false;
  const byok=['x-compor-openai-key','x-compor-openrouter-key','x-compor-gemini-key','x-api-key'];
  return !byok.some(name=>request.headers.has(name))&&
    request.headers.get('content-type')?.split(';')[0].trim().toLowerCase()!==byokJsonMediaType;
}

function administrativeHeaders(key:string|undefined):HeadersInit|null {
  if(!key||key.length>8192)return null;
  const headers={'content-type':'application/json',apikey:key};
  if(/^sb_secret_[A-Za-z0-9_-]{20,300}$/.test(key))return headers;
  if(!/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(key))return null;
  // Legacy JWT format check only. Supabase authenticates the credential.
  const claims:unknown=JSON.parse(Buffer.from(key.split('.')[1],'base64url').toString('utf8'));
  if(!claims||typeof claims!=='object'||!('role' in claims)||claims.role!=='service_role')return null;
  return {...headers,authorization:'Bearer '+key};
}

async function readCredential(response:Response,provider:ImageEvaluationScope['provider']):Promise<string|null>{
  if(response.status!==200||!response.body||!/^application\/json(?:\s*;|$)/i.test(response.headers.get('content-type')??''))return null;
  const reader=response.body.getReader();
  const bytes=new Uint8Array(1024);
  let size=0;
  try{
    for(;;){
      const {value,done}=await reader.read();
      if(done)break;
      if(size+value.byteLength>bytes.length)return null;
      bytes.set(value,size);
      size+=value.byteLength;
    }
    const secret:unknown=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes.subarray(0,size)));
    if(typeof secret!=='string'||secret.length<20||secret.length>512)return null;
    const format=provider==='openrouter'?/^sk-or-[A-Za-z0-9_-]+$/:/^(?:AIza|AQ\.)[A-Za-z0-9_.-]+$/;
    return format.test(secret)?secret:null;
  }finally{
    bytes.fill(0);
    void reader.cancel().catch(()=>{});
    reader.releaseLock();
  }
}

/**
 * Internal evaluation only. The caller authorizes the exact provider and run
 * on the server, separately for each lookup. Never serialize or cache the result.
 */
export async function resolveImageEvaluationCredential(
  request:Request,scope:ImageEvaluationScope,deps:ImageEvaluationDeps,
):Promise<string|null>{
  try{
    const env=deps.env??process.env;
    if(typeof window!=='undefined'||env.COMPOR_IMAGE_EVALUATION_ENABLED!=='true'||request.signal.aborted||
      !internalRequest(request,deps.appOrigin))return null;
    const {projectId,requestId,provider}=scope;
    if(!uuid(projectId)||!uuid(requestId)||(provider!=='openrouter'&&provider!=='gemini'))return null;
    const service=new URL(deps.service);
    if(service.protocol!=='https:'||service.username||service.password||service.href!==service.origin+'/')return null;
    const identity=await deps.resolveActor();
    if(!identity||!uuid(identity.userId)||typeof identity.token!=='string'||!/^[^\s]{1,8192}$/.test(identity.token))return null;
    const actor=Object.freeze({userId:identity.userId,token:identity.token});
    if(request.signal.aborted||await deps.ownsProject(actor,projectId)!==true)return null;
    const operation=Object.freeze({projectId,requestId,provider});
    if(request.signal.aborted||await deps.authorizeEvaluation(actor,operation)!==true||request.signal.aborted)return null;

    const headers=administrativeHeaders(env.SUPABASE_SERVER_KEY);
    if(!headers)return null;
    const endpoint=provider==='openrouter'
      ?new URL('/rest/v1/rpc/compor_evaluation_openrouter_key',service)
      :new URL('/rest/v1/rpc/compor_evaluation_gemini_key',service);
    const signal=AbortSignal.any([request.signal,AbortSignal.timeout(5000)]);
    const response=await (deps.fetch??fetch)(endpoint,{
      method:'POST',headers,body:'{}',redirect:'error',cache:'no-store',signal,
    });
    const key=await readCredential(response,provider);
    return signal.aborted?null:key;
  }catch{return null;}
}
