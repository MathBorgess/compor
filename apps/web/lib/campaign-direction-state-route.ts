import {campaignMcpRequestSchema, type CampaignStore} from '@compor/remote-mcp/campaign-direction';
import type {Actor} from './agent-auth.ts';

const reply=(value:unknown,status=200)=>Response.json(value,{status,headers:{'Cache-Control':'no-store'}});

async function readCommand(request:Request) {
  if (!request.body || !/^application\/json(?:\s*;|$)/i.test(request.headers.get('content-type')??'')) throw Error('invalid_request');
  const reader=request.body.getReader(),chunks:Uint8Array[]=[];
  let length=0;
  try {
    for (;;) {
      const {done,value}=await reader.read();
      if(done)break;
      length+=value.byteLength;
      if(length>4096)throw Error('invalid_request');
      chunks.push(value);
    }
    return campaignMcpRequestSchema.parse(JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(chunks))));
  } finally { await reader.cancel().catch(()=>{}); }
}

export function campaignDirectionStateRoute({appOrigin,resolveActor,store}:{
  appOrigin:string;resolveActor:()=>Promise<Actor|null>;store:CampaignStore;
}) {
  return async (request:Request)=>{
    if(request.method!=='POST'||request.headers.get('origin')!==appOrigin)return reply({status:'invalid'},403);
    let command;
    try {command=await readCommand(request);} catch {return reply({status:'invalid'},400);}
    try {
      const actor=await resolveActor();
      if(!actor)return reply({status:'revoked'},401);
      const result=await store.execute({actor,token:actor.token},command);
      const status=result.status;
      return reply(result,status==='not_found'?404:status==='revoked'?403:status==='invalid'?400:
        status==='conflict'||status==='command_conflict'?409:200);
    } catch {return reply({status:'unknown',retryAutomatically:false},503);}
  };
}
