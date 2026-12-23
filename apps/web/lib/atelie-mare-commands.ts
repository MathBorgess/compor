import {campaignRequestSchema, campaignTitles, type CampaignContract} from '@compor/remote-mcp/campaign-direction';
import {endpoint, facts, headers, html} from './atelie-mare-view.ts';
import type {Run} from './atelie-mare-assets.ts';

export async function readForm(request:Request) {
  const media=request.headers.get('content-type')??'';
  const limit=media.startsWith('multipart/form-data;')?700_000:media.startsWith('application/x-www-form-urlencoded')?4096:0;
  if(!limit||!request.body)throw Error('invalid_form');
  const chunks:Uint8Array[]=[];
  const reader=request.body.getReader();
  let size=0;
  try{
    for(;;){
      const item=await reader.read();
      if(item.done)break;
      size+=item.value.length;
      if(size>limit)throw Error('invalid_form');
      chunks.push(item.value);
    }
    return await new Response(Buffer.concat(chunks),{headers:{'content-type':media}}).formData();
  }finally{await reader.cancel().catch(()=>{});}
}

function actionFor(task:FormDataEntryValue|null, input:FormData){
  if(task==='A'||task==='B'||task==='C')return {kind:'choose',choice:task};
  if(task==='font-selected'||task==='font-cleared')return {kind:'font',status:task==='font-selected'?'selected':'cleared'};
  if(task==='image')return {kind:'image',imageId:input.get('imageId')};
  if(task==='apply')return {kind:'title',title:campaignTitles.find(title=>title===input.get('title'))};
  if(task==='undo')return {kind:'undo'};
}

export async function submitReview(input:FormData,projectId:string,review:CampaignContract['review']|undefined,run:Run){
  const task=input.get('task');
  const version=input.get('version');
  const expectedVersion=typeof version==='string'&&/^(0|[1-9][0-9]{0,9})$/.test(version)?Number(version):NaN;
  const action=actionFor(task,input);
  const invalid=()=>html('<h1>Comando inválido</h1>',400);
  if(!action&&task!=='draft'&&task!=='approve'&&task!=='approve_variant')return invalid();
  const command=campaignRequestSchema.safeParse(task==='approve_variant'?
    {op:'approve_variant',projectId,expectedVersion,proof:input.get('proof')}:
    {op:'review_contract',projectId,commandId:input.get('commandId'),expectedVersion,facts,
      review:task==='approve'?'approved':task==='draft'?'draft':review,action});
  if(!command.success)return invalid();
  const result=await run(command.data);
  if(result.status==='applied'||result.status==='approved_variant'){
    const section=task==='approve_variant'||task==='image'?'provas':task==='apply'||task==='undo'?'editar':
      action?.kind==='choose'?'rotas':action?.kind==='font'?'referencias':'contrato';
    return new Response(null,{status:303,headers:{...headers,Location:`${endpoint}?projectId=${projectId}#${section}`}});
  }
  if(result.status==='conflict')return 'Outra aba alterou o projeto. Confira a versão atual antes de reaplicar.';
  if(result.status==='command_conflict')return 'Este comando já foi usado. Confira o histórico antes de continuar.';
  return 'Comando recusado. Nenhuma alteração foi gravada.';
}

export async function recoveryNotice(params:URLSearchParams,projectId:string,run:Run){
  if(params.has('receipt')){
    const request=campaignRequestSchema.parse({op:'receipt',projectId,commandId:params.get('receipt')});
    const result=await run(request);
    if(result.status==='applied')return `Comando confirmado na v${result.version}.`;
    if(result.status==='absent')return 'Sem recibo para essa alteração. Confira a versão atual antes de decidir.';
    throw Error('receipt_unavailable');
  }
  if(params.has('variant')){
    const request=campaignRequestSchema.parse({op:'approve_variant',projectId,
      expectedVersion:Number(params.get('version')),proof:params.get('variant')});
    if(request.op!=='approve_variant')throw Error('invalid_variant');
    const result=await run({op:'approvals',projectId,version:request.expectedVersion});
    if(result.status!=='approvals')throw Error('approval_unavailable');
    return result.proofs.includes(request.proof)?`Peça aprovada na v${result.version}.`:
      `Não há aprovação desta peça na v${result.version}. Confira antes de decidir.`;
  }
  return params.has('soul')?'Confira o estado do SOUL salvo neste navegador.':'';
}
