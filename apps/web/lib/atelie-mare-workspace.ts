import {campaignRequestSchema, campaignTitles, type CampaignResult, type CampaignStore,
  type CampaignTitle} from '@compor/remote-mcp/campaign-direction';
import type {Actor} from './agent-auth.ts';
import {portableSvg, proofOf, serveAsset, type Run} from './atelie-mare-assets.ts';
import {readForm, recoveryNotice, submitReview} from './atelie-mare-commands.ts';
import {reopenAtelieSvg} from './atelie-mare-proof.ts';
import {documentView, html, type Soul} from './atelie-mare-view.ts';

type AccountSoul={read(actor:Actor):Promise<Soul|null>;write(actor:Actor,soul:Soul):Promise<void>};
type Options={appOrigin:string;resolveActor:()=>Promise<Actor|null>;store:CampaignStore;soul:AccountSoul};
type ReadResult=Extract<CampaignResult,{status:'found'}>;

async function activeProof(projectId:string,read:ReadResult|undefined,run:Run){
  if(!read||read.contract.workspace?.choice==='C')return {approvals:[]};
  // A rejected premise suspends the proof. A draft preserves the last approved pair of route and title.
  const source=read.contract.review==='approved'?read:await run({op:'proof',projectId});
  if(source.status==='absent')return {approvals:[]};
  if(source.status!=='found'||source.version>read.version)throw Error('proof_unavailable');
  const proofVersion=proofOf(source);
  if(!proofVersion)return {approvals:[]};
  const result=await run({op:'approvals',projectId,version:proofVersion.version});
  if(result.status!=='approvals'||result.version!==proofVersion.version)throw Error('approvals_unavailable');
  return {proofVersion,approvals:result.proofs};
}

function editSoul(task:string,text:FormDataEntryValue|null,previous:Soul|null){
  if(task==='soul-start'&&!previous)return {text:'',active:false};
  if(!previous||!['soul-enable','soul-disable','soul-save'].includes(task)||
    typeof text!=='string'||text.length>500||task==='soul-enable'&&!text.trim())return;
  return {text,active:task==='soul-enable'||task==='soul-save'&&previous.active};
}

async function workspace(request:Request,options:Options){
  const {searchParams:params}=new URL(request.url);
  const scope=campaignRequestSchema.safeParse({op:'read',projectId:params.get('projectId')});
  const post=request.method==='POST';
  if(!scope.success||params.getAll('projectId').length!==1||(!post&&request.method!=='GET')||
    post&&request.headers.get('origin')!==options.appOrigin)return html('<h1>Pedido inválido</h1>',403);
  const {projectId}=scope.data;
  const actor=await options.resolveActor();
  if(!actor)return html('<h1>Abra uma sessão no Compor para continuar</h1>',401);
  const run:Run=input=>options.store.execute({actor,token:actor.token},input);
  if(!post&&params.has('asset'))return serveAsset(params,projectId,run);

  const input=post?await readForm(request).catch(()=>null):null;
  const task=input?.get('task');
  if(post&&(!input||typeof task!=='string'))return html('<h1>Formulário inválido</h1>',400);
  let notice='';
  if(input&&typeof task==='string'&&!task.startsWith('soul-')&&!['preview','portable','reopen'].includes(task)){
    const read=await run({op:'read',projectId});
    if(read.status!=='found'&&read.status!=='absent')return html('<h1>Projeto indisponível</h1>',read.status==='not_found'?404:403);
    const result=await submitReview(input,projectId,read.status==='found'?read.contract.review:undefined,run);
    if(result instanceof Response)return result;
    notice=result;
  }
  // A concurrent write can win between the read and submit. Render the forms
  // from the same snapshot as the history, including on a conflict.
  const history=await run({op:'history',projectId});
  if(history.status==='not_found'||history.status==='revoked')
    return html('<h1>Projeto indisponível</h1>',history.status==='not_found'?404:403);
  if(history.status!=='history')return html('<h1>Histórico indisponível</h1>',503);
  const latest=history.revisions[0];
  const contract=latest?.contract,revision=latest?.version??0;
  const [proof,personal,receipt]=await Promise.all([
    activeProof(projectId,latest?{status:'found',projectId,...latest}:undefined,run),
    options.soul.read(actor),post?'':recoveryNotice(params,projectId,run),
  ]);
  let soul=personal,preview:CampaignTitle|undefined,reopened:NonNullable<Awaited<ReturnType<typeof reopenAtelieSvg>>>|undefined;
  if(input&&typeof task==='string'&&!notice){
    const title=campaignTitles.find(value=>value===input.get('title'));
    if(task.startsWith('soul-')){
      const updated=editSoul(task,input.get('soul'),soul);
      if(!updated)return html('<h1>Escreva uma preferência para ativar o SOUL.</h1>',400);
      await options.soul.write(actor,updated);
      soul=updated;
      notice='SOUL atualizado apenas neste navegador.';
    }else if(task==='reopen'&&proof.proofVersion){
      const svg=input.get('svg');
      reopened=svg instanceof File?await reopenAtelieSvg(await svg.text())??undefined:undefined;
      notice=reopened?'Arquivo portátil reconhecido. Você pode mudar só o título.':'SVG não reconhecido. Nenhum arquivo ou contrato foi alterado.';
    }else if(task==='portable'&&proof.proofVersion&&title){
      const oldChoice=input.get('reopenedChoice'),variant=input.get('reopenedProof');
      if((oldChoice==='A'||oldChoice==='B')&&(variant==='poster1'||variant==='poster2'||variant==='banner'))
        return portableSvg(oldChoice,title,variant,`atelie-mare-${variant}-editado.svg`);
      return html('<h1>Prova portátil inválida</h1>',400);
    }else if(task==='preview'&&title){
      if(input.get('version')!==String(revision)||proof.proofVersion?.version!==revision)
        notice='Outra aba alterou o projeto. Confira a versão atual antes de reaplicar.';
      else preview=title;
    }else return html('<h1>Comando inválido</h1>',400);
  }
  return documentView({projectId,revision,contract,revisions:history.revisions,...proof,soul,notice:notice||receipt,preview,reopened});
}

export function atelieMareWorkspace(options:Options){
  return async(request:Request)=>{
    const start=performance.now();
    const response=await workspace(request,options).catch(()=>html(
      '<h1>Não foi possível verificar o resultado</h1><p>Consulte o estado antes de reenviar a alteração.</p>',503));
    response.headers.append('Server-Timing',`workspace;dur=${(performance.now()-start).toFixed(1)}`);
    return response;
  };
}
