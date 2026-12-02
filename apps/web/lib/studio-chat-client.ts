import {byokJsonHeaders} from './openai-byok-transport';
import {imageRejectedBeforeDispatch} from './image-dispatch-state';
import {chatResponseSchema,pendingInspectionSchema,errorResponseSchema,defaultCredentialNotSubmittedSchema,
  type ChatResponse,type PendingInspection} from './studio-chat-contract';

type Request = {
  path:string;
  body:Record<string,unknown>;
  credentialSource:'default'|'byok';
  key:string;
  authorityHeaders:Record<string,string>;
  conversationId?:string;
  signal:AbortSignal;
  credentialIsCurrent:()=>boolean;
};
const validAssetId=(value:unknown):value is string=>typeof value==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);

export function sendStudioChatRequest(options:Request,inspection:true,fetchApi?:typeof fetch):Promise<PendingInspection>;
export function sendStudioChatRequest(options:Request,inspection?:false,fetchApi?:typeof fetch):Promise<ChatResponse>;
export async function sendStudioChatRequest(
  {path,body,key,conversationId,authorityHeaders,signal,credentialSource,credentialIsCurrent}:Request,
  inspection=false,
  fetchApi:typeof fetch=fetch,
):Promise<ChatResponse|PendingInspection>{
  const response = await fetchApi(path, {
    method: "POST",
    headers: { "content-type": "application/json",...authorityHeaders,...(credentialSource==='byok'?byokJsonHeaders(key):{}) },
    body: JSON.stringify({ ...body, ...(conversationId&&path.startsWith("/api/studio/")?{conversationId}:{}) }),
    signal,
  });
  if(!credentialIsCurrent())throw Error('A fonte da IA mudou. A tentativa anterior foi preservada.');
  const input:unknown = await response.json();
  if(!credentialIsCurrent())throw Error('A fonte da IA mudou. A tentativa anterior foi preservada.');
  if(inspection){if(!response.ok)throw Error('Consulta indisponível.');return pendingInspectionSchema.parse(input);}
  const envelope = errorResponseSchema.parse(input);
  if(response.status===503&&envelope.error==='default_credential_unavailable'){
    const fresh=path==='/api/studio/chat'&&(body.op===undefined||body.op==='submit'||body.op==='reference_selection');
    const proof=defaultCredentialNotSubmittedSchema.safeParse(input);
    if(credentialSource==='default'&&fresh&&proof.success&&proof.data.requestId===body.requestId)return proof.data;
    throw Error('A IA do Compor está indisponível. A tentativa anterior continua preservada para consulta.');
  }
  if (path === "/api/agent/image" && response.status === 502 && envelope.error === "result_unknown")
    return validAssetId(envelope.assetId)
      ? {status:"unknown",assetId:envelope.assetId,retryAutomatically:false}
      : {status:"failed",closureReason:"result_unknown",providerOutcome:"unconfirmed",retryAutomatically:false};
  if (path === "/api/agent/image" && imageRejectedBeforeDispatch(response.status,envelope.error))
    return {status:"failed",error:"image_invalid_request"};
  if (path === "/api/agent/image" && response.ok && (envelope.status === "busy" || envelope.status === "blocked"))
    return {status:"failed",error:`image_${envelope.status}`};
  if (
    path === "/api/studio/chat" &&
    body.op !== "poll" &&
    [400, 401, 403, 404, 413].includes(response.status) &&
    [
      "invalid_request",
      "unauthorized",
      "invalid_origin",
      "not_found",
    ].includes(envelope.error ?? "")
  )
    return { status: "failed" };
  if (!response.ok && response.status !== 202 && envelope.status !== "failed")
    throw Error(
      envelope.error === "turn_in_progress"
        ? "Uma solicitação anterior ainda está em andamento."
        : "Não foi possível concluir a consulta. O resultado pode estar incerto.",
    );
  return chatResponseSchema.parse(input);
}
