import { z } from 'zod';
import type { Actor } from './agent-auth.ts';
import { pinPreviewSchema } from './reference-exploration-contract.ts';
const inputSchema=z.strictObject({projectId:z.uuid(),previewUrl:pinPreviewSchema,consent:z.literal(true)});
const reply=(body:unknown,status:number)=>Response.json(body,{status,headers:{'Cache-Control':'no-store'}});
export function createReferencePreviewRoute({appOrigin,resolveActor,ownsProject}:{appOrigin:string;resolveActor:()=>Promise<Actor|null>;ownsProject:(actor:Actor,projectId:string)=>Promise<boolean>}) {
  return async(request:Request)=>{
    if(request.headers.get('origin')!==appOrigin||!/^application\/json(?:\s*;|$)/i.test(request.headers.get('content-type')??''))return reply({error:'invalid_request'},400);
    if(!request.body)return reply({error:'invalid_request'},400);
    let input:z.infer<typeof inputSchema>;
    try {
      const reader=request.body.getReader(),chunks:Uint8Array[]=[];let total=0;
      try{for(;;){const {value,done}=await reader.read();if(done)break;total+=value.length;if(total>4096)throw Error('too large');chunks.push(value);}}finally{await reader.cancel().catch(()=>{});}
      input=inputSchema.parse(JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(chunks))));
    }catch{return reply({error:'invalid_request'},400);}
    try{
      const actor=await resolveActor();if(!actor?.userId||!actor.token||!await ownsProject(actor,input.projectId))return reply({error:'not_found'},404);
      return reply({error:'pinterest_disconnected_retired'},410);
    }catch{return reply({error:'unavailable'},503);}
  };
}
