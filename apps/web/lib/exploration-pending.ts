import {explorationImageOutcomes} from './exploration-image-outcome.ts';
/** Reserve a local marker only while the session is current and before the request is sent. */
export function markBeforeDispatch(storage:Pick<Storage,'setItem'|'getItem'|'removeItem'>, key:string, value:string, current:()=>boolean):boolean {
  if (!current()) return false;
  storage.setItem(key,value);
  if (current()) return true;
  if (storage.getItem(key)===value) storage.removeItem(key);
  return false;
}
import * as z from './schema.ts';
import {pendingSchema} from './exploration-batch.ts';


/** Read-only consultation; never removes the marker or dispatches a generation. */
export async function readSerialPendingState({storage,userId,projectId,conversationId,fetchApi=fetch}:{storage:Pick<Storage,'getItem'>;userId:string;projectId:string;conversationId:string;fetchApi?:typeof fetch}){
  const key=`compor-exploration-pending:${userId}`;
  const raw=storage.getItem(key);
  if(raw===null)return 'absent';
  const pending=pendingSchema.parse(JSON.parse(raw));
  if(pending.projectId!==projectId)return 'other_project';
  if(!pending.conversationId)return 'missing_conversation';
  if(pending.conversationId!==conversationId)return 'other_conversation';
  if(pending.notStartedReceipt){
    return pending.notStartedReceipt.userId===userId&&storage.getItem(key)===raw?'not_started':'unknown';
  }
  const response=await fetchApi(`/api/studio/explorations?${new URLSearchParams({projectId})}`,{cache:'no-store'});
  if(!response.ok)throw Error('inspection_unavailable');
  const rows=z.object({images:z.array(z.object({id:z.uuid(),project_id:z.uuid(),state:z.enum(explorationImageOutcomes)})).check(z.maxLength(100))}).parse(await response.json()).images;
  if(storage.getItem(key)!==raw)return 'unknown';
  const row=rows.find(item=>item.id===pending.requestId&&item.project_id===projectId);
  return row?.state ?? 'unknown';
}

export async function inspectSerialPending(options:Parameters<typeof readSerialPendingState>[0]):Promise<string>{
  const state=await readSerialPendingState(options);
  switch(state){
    case 'absent':return 'Não há recibo pendente neste navegador.';
    case 'other_project':return 'Abra o projeto de origem para consultar a tentativa.';
    case 'missing_conversation':return 'A tentativa antiga não identifica a conversa de origem. O recibo foi preservado.';
    case 'other_conversation':return 'Abra a conversa de origem para consultar a tentativa.';
    case 'not_started':return 'Foi confirmado que a tentativa anterior não foi enviada. O recibo permanece preservado.';
    case 'failed':return 'A imagem da tentativa anterior não chegou. O recibo permanece preservado.';
    case 'completed':return 'A tentativa anterior foi confirmada. O recibo permanece preservado.';
    case 'rejected':return 'A tentativa anterior foi recusada. O recibo permanece preservado.';
    case 'quality_held':return 'A proposta anterior foi retida pela revisão. O recibo permanece preservado.';
    default:return 'A tentativa anterior ainda não foi confirmada. O recibo permanece preservado.';
  }
}
