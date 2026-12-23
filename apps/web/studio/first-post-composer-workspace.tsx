import {useRef,useState,type ReactNode} from 'react';
import FirstPostComposer,{type FirstPostComposerProps} from './first-post-composer';
import FrameCountField from './frame-count-field';
import {ReviewDisclosureBadge} from './image-review-disclosure';
import {useComposerReferences,composerMaterial} from './use-composer-references';
import type {useComposerAttempt} from './use-composer-attempt';
import PostRecoveryNotice from './post-recovery-notice';
import {useFirstPostGeneration} from './use-first-post-generation';
import type {CredentialSource} from './use-ai-credentials';
import type {useStudioNavigation} from './use-studio-navigation';
import type {useStudioState} from './use-studio-state';
import {composerDateConflict,composerDayDecision,postRequestTextIsValid,suggestFirstPostContext} from '../lib/first-post-intent';
import {postNameSchema,postNameText} from '../lib/post-catalog';
import {recordEvent} from '../lib/product-events';
import {effectiveReferences,postContext,postTargetFrameCountOf,setPostProductPhoto,updatePostContext} from '../lib/studio-post-context';
import {POST_FORMAT_OPTIONS,type PostFormatOption} from '../lib/studio-post-formats';
import {updateBrief} from '../lib/studio-state';
import {conversationMessages,postIds,updateWorkflow} from '../lib/studio-workflow';
import type {createStudioJourneyController} from '../lib/studio-journey-controller';
import type {PostFormat,StudioDraft,StudioReference,StudioState} from '../lib/studio-domain';

type LocalState = {
  get:()=>StudioState;
  change:ReturnType<typeof useStudioState>['change'];
};

export function useFirstPostComposer({
  draft,local,currentReferenceScope,isStudioActive,credentialSource,credentialEpoch,
}:{
  draft:StudioDraft|null;
  local:LocalState;
  currentReferenceScope:{current:string};
  isStudioActive:()=>boolean;
  credentialSource:CredentialSource;
  credentialEpoch:number;
}) {
  const [chatTarget,setComposerChatTarget]=useState<HTMLDivElement|null>(null);
  const [phase,setPhase]=useState<'running'|'plan'|'image'|'stored'|'saved'|null>(null);
  const [adjusting,setAdjusting]=useState<string|null>(null);
  const [dateQuestion,setDateQuestion]=useState<{pieceId:string;message:string}|null>(null);
  const composerReferences=useComposerReferences(draft?.pieceId);
  const generation=useFirstPostGeneration(draft?.pieceId);
  const composerCredential=useRef({source:credentialSource,epoch:credentialEpoch});
  composerCredential.current={source:credentialSource,epoch:credentialEpoch};
  const isCurrentCredential=()=>composerCredential.current.source===credentialSource&&composerCredential.current.epoch===credentialEpoch;

  function addComposerLink(raw:string) {
    if(!draft||!isStudioActive()||currentReferenceScope.current!==draft.pieceId)return false;
    const url=URL.parse(raw.trim());
    if(!url||!['https:','http:'].includes(url.protocol)||url.username||url.password||url.href.length>2048)return false;
    const current=postContext(local.get(),draft.pieceId).message;
    const line=`Referência: ${url.href}`;
    if(current.split('\n').includes(line))return true;
    const message=[current,line].filter(Boolean).join('\n');
    if(!postRequestTextIsValid(message))return false;
    local.change(state=>updatePostContext(state,draft.pieceId,{message}));
    recordEvent('reference_added');
    return true;
  }

  return {chatTarget,setComposerChatTarget,phase,setPhase,adjusting,setAdjusting,dateQuestion,setDateQuestion,composerReferences,generation,isCurrentCredential,addComposerLink};
}

type ComposerWorkspaceOptions = {
  composer:ReturnType<typeof useFirstPostComposer>;
  s:StudioState;
  draft:StudioDraft;
  local:LocalState;
  getState:()=>StudioState|null;
  projectId:string;
  attempt:ReturnType<typeof useComposerAttempt>;
  pendingTurn:StudioState['adjustments'][number]|undefined;
  pendingPostAttempt:StudioState['adjustments'][number]|undefined;
  referenceUploading:boolean;
  creatingPost:boolean;
  canGenerateFirstPost:boolean;
  canUseProjectAI:boolean;
  proposalsLocked:boolean;
  proposalsRunning:boolean;
  pauseUnconfirmed:boolean;
  referenceScope:string;
  composerPanelOpen:boolean;
  references:readonly (StudioReference & {url:string})[];
  postTitle:string;
  activeFormat:PostFormat;
  activeFormatOption:PostFormatOption;
  changePreparation:(patch:Parameters<ReturnType<typeof createStudioJourneyController>['changePreparation']>[0])=>void;
  readyForReview:boolean;
  cover:Blob|null;
  isStudioActive:()=>boolean;
  stopExploration:()=>Promise<boolean>;
  pauseExploration:()=>void;
  setExplorationRequested:(requested:boolean)=>void;
  send:(pieceId:string,instruction:string,onSettled:(sent:boolean)=>void)=>void;
  armFirstPostReview:(pieceId:string)=>void;
  confirmCurrentComposer:(pieceId:string,mode?:'save'|'check')=>Promise<boolean>;
  attachPendingComposerReference:(pieceId:string)=>Promise<void>;
  useGeneratedReference:(imageId:string,file:File,ordinal:number|undefined,pieceId:string)=>Promise<void>;
  removeFile:(id:string,scope:string)=>Promise<boolean>;
  canonicalImage:(pieceId:string,version:number)=>Promise<Blob|null>;
  base:Blob|null;
  setBase:(file:Blob)=>void;
  setNotice:(message:string)=>void;
  notice:string;
  openAttempt:(origin:{projectId:string;pieceId:string|null})=>Promise<void>;
  returnToDraft?:()=>Promise<void>;
  setReferenceScope:(scope:string)=>void;
  setSettings:ReturnType<typeof useStudioNavigation>['setSettings'];
  closeSettings:()=>void;
  setChatMinimized:(minimized:boolean)=>void;
  renderReferencePanel:(embedded:boolean)=>ReactNode;
  openReview:()=>void;
};

export function renderFirstPostComposer({
  composer,s,draft,local,getState,projectId,attempt,pendingTurn,pendingPostAttempt,
  referenceUploading,creatingPost,canGenerateFirstPost,canUseProjectAI,proposalsLocked,proposalsRunning,pauseUnconfirmed,
  referenceScope,composerPanelOpen,references,postTitle,activeFormat,activeFormatOption,changePreparation,readyForReview,cover,isStudioActive,
  stopExploration,pauseExploration,setExplorationRequested,send,armFirstPostReview,confirmCurrentComposer,attachPendingComposerReference,
  useGeneratedReference,removeFile,canonicalImage,base,setBase,setNotice,notice,openAttempt,returnToDraft,setReferenceScope,
  setSettings,closeSettings,setChatMinimized,renderReferencePanel,openReview,
}:ComposerWorkspaceOptions) {
  const {setComposerChatTarget,dateQuestion,setDateQuestion,composerReferences,generation,isCurrentCredential}=composer;
  const {busy:composerGenerating,notice:composerNotice,generate:runComposerGeneration,setNotice:setComposerPromptNotice}=generation;
  async function verifyComposerSaving(pieceId:string,mode:'save'|'check') {
    try{
      if(await confirmCurrentComposer(pieceId,mode))await attachPendingComposerReference(pieceId);
    }catch{
      if(isStudioActive())setComposerPromptNotice({pieceId,message:'A referência está preservada. Consulte a seleção antes de continuar.'});
    }
  }

  const composerContext=postContext(s,draft.pieceId);
  const composerMaterials=effectiveReferences(s,draft.pieceId);
  const composerRecord=s.posts[draft.pieceId];
  const pendingComposerReference=composerRecord?.composer?.pendingReference;
  const pendingCatalog=Boolean(composerRecord?.composer?.pendingName);
  const unlinkedReference=pendingComposerReference&&!composerMaterials.some(reference=>reference.id===pendingComposerReference.id)?pendingComposerReference:undefined;
  const composerNameValid=!composerRecord?.composer||composerRecord.prepared||postNameSchema.safeParse(composerRecord.name).success;
  const ownAttempt=Boolean(pendingPostAttempt||attempt.samePost&&attempt.hold);
  const sameProposalScope=(hold:typeof attempt.hold)=>Boolean(hold?.kind==='references'&&hold.sameProject&&hold.pieceId===draft.pieceId);
  const canPauseForPost=(hold:typeof attempt.hold)=>hold?.screen==='running_with_lease'&&sameProposalScope(hold);
  const originHold=!attempt.samePost&&!sameProposalScope(attempt.hold)?attempt.hold:null;
  const proposalNeedsCheck=attempt.hold?.screen==='result_unknown'&&sameProposalScope(attempt.hold);
  const otherPostOrigin=pendingTurn&&!pendingPostAttempt&&pendingTurn.context.conversationId!=='references'?pendingTurn.context.pieceId:null;
  const dateChoices=dateQuestion?.pieceId===draft.pieceId&&dateQuestion.message===composerContext.message?composerDateConflict(composerContext.message):null;
  const originDestination=originHold||otherPostOrigin?{
    projectId:originHold?.projectId??projectId,pieceId:originHold?originHold.pieceId??null:otherPostOrigin,
  }:null;
  const storedProductPhotoId=composerRecord?.productPhotoId;
  const productPhotoId=composerMaterials.some(item=>item.id===storedProductPhotoId&&item.source&&'kind' in item.source&&item.source.kind==='local-upload')
    ? storedProductPhotoId:undefined;
  const manualComposer=()=>{
    pauseExploration();
    setExplorationRequested(false);
    closeSettings();
    setChatMinimized(false);
    local.change(value=>updateWorkflow(value,{view:'studio'}));
  };
  const openComposerReferences=()=>{
    setReferenceScope(draft.pieceId);
    setSettings('references','composer');
  };
  function updateComposerMessage(message:string) {
    if(!postRequestTextIsValid(message)){
      setComposerPromptNotice({pieceId:draft.pieceId,message:'Use até 4.000 caracteres de texto, sem chaves de API.'});
      return;
    }
    setComposerPromptNotice(null);
    local.change(state=>updatePostContext(state,draft.pieceId,{message}));
  }
  function suggestComposerContext() {
    const patch=suggestFirstPostContext(composerContext.message,s.brief);
    if(Object.keys(patch).length) {
      local.change(state=>updateBrief(state,patch));
      setComposerPromptNotice({pieceId:draft.pieceId,message:'Confira a oferta e o público extraídos do seu pedido.'});
    } else setComposerPromptNotice({pieceId:draft.pieceId,message:'Você pode complementar a oferta e o público antes de gerar.'});
  }
  async function generateFromComposer(day?:string) {
    if(originHold||pendingTurn||unlinkedReference||!composerNameValid||!canGenerateFirstPost||referenceUploading)return;
    if(!day&&composerDateConflict(composerContext.message)){
      setDateQuestion({pieceId:draft.pieceId,message:composerContext.message});
      return;
    }
    const pieceId=draft.pieceId;
    const before=local.get();
    setDateQuestion(null);
    return runComposerGeneration({
      scope:{pieceId,context:composerContext,expected:before,references:composerMaterials,proposal:composerReferences.picked,productPhotoId,confirmedDecision:day?composerDayDecision(day):undefined},
      canGenerate:canGenerateFirstPost&&!referenceUploading,
      getState,isActive:isStudioActive,
      isCurrentCredential,
      async checkHold() {
        if(!await attempt.recovery.checkMarker(true))return false;
        const hold=await attempt.refreshHold();
        if(!hold){
          if(isStudioActive())setComposerPromptNotice({pieceId,message:'Não foi possível verificar as tentativas anteriores. Tente consultar novamente antes de gerar.'});
          return false;
        }
        return hold.screen==='none'||canPauseForPost(hold);
      },
      confirmDraft:()=>confirmCurrentComposer(pieceId),
      stopExploration,
      async commitProposal({imageId,file,ordinal},pieceId) {
        await useGeneratedReference(imageId,file,ordinal,pieceId);
        composerReferences.clear();
      },
      send,
    });
  }
  const composerBusy=composerGenerating||referenceUploading||creatingPost;
  const openingAttempt=attempt.status==='checking';
  const following=composerGenerating||composer.phase==='running'||composer.phase==='image'||composer.phase==='stored';
  const progress=composer.phase==='stored'?'Imagem salva. Finalizando conversa…':composer.phase==='image'?'Preparando imagem…':'Preparando seu pedido…';
  const attemptRunning=following||attempt.status==='running'||!attempt.status&&attempt.hold?.screen==='running_with_lease';
  const hasPlan=Boolean(draft.content.carouselPlan);
  const reviewPlan=hasPlan&&!draft.content.carouselRender;
  // Only a decision about this plan can replace recovery for the current request.
  const awaitingPlan=hasPlan&&pendingPostAttempt&&!attempt.samePost&&!following&&
    (composer.phase==='plan'||attempt.status==='action_required');
  const reviewAction={label:reviewPlan?'Revisar plano':'Revisar post',onClick:openReview};
  const retryCatalog=!pendingCatalog||Boolean(composerRecord?.composer?.checkedMissing);
  async function consultComposerAttempt() {
    const {pieceId,baseVersion}=draft;
    armFirstPostReview(pieceId);
    const result=await attempt.inspect();
    if(result!=='completed'||baseVersion<1||base||!isStudioActive())return;
    try{
      const file=await canonicalImage(pieceId,baseVersion);
      const selected=getState()?.selection;
      if(file&&isStudioActive()&&selected?.pieceId===pieceId&&selected.baseVersion===baseVersion)setBase(file);
    }catch{if(isStudioActive())setNotice('Não foi possível recuperar a arte desta tentativa.');}
  }
  const composerIssue:FirstPostComposerProps['issue']=
    unlinkedReference?.source&&'originUrl' in unlinkedReference.source?{
      title:'Pin antigo',description:'Retire o pin dos materiais para continuar com o rascunho.',
    }:pendingCatalog||unlinkedReference?{
      title:creatingPost?'Salvando post…':'Salvamento a confirmar',
      description:'Seu pedido e suas escolhas continuam no mesmo rascunho.',
      inReferences:true,
      action:{label:retryCatalog?'Confirmar salvamento':'Verificar salvamento',disabled:composerBusy,onClick:()=>{void verifyComposerSaving(draft.pieceId,retryCatalog?'save':'check');}},
    }:attempt.recovery.blocker?{
      title:'Verificar envio anterior',
      description:<PostRecoveryNotice recovery={attempt.recovery} open={openAttempt}/>,
      action:!pendingTurn&&attempt.recovery.blocker.post?.status==='unsubmitted'
        ? {label:'Encerrar anterior e gerar post',disabled:attempt.recovery.closing||composerBusy||!composerContext.message.trim()||!composerNameValid||!canGenerateFirstPost,
          onClick:()=>void generateFromComposer()}:undefined,
    }:awaitingPlan?{
      title:reviewPlan?'Plano pronto para revisão':'Carrossel composto',
      description:composer.phase==='plan'?'A proposta de imagem aguarda sua resposta na conversa. Você pode revisar o carrossel sem recusá-la.':'Há uma decisão pendente na conversa.',
      informational:true,
      action:reviewAction,
    }:ownAttempt?{
      title:openingAttempt?'Consultando tentativa…':attemptRunning?'Geração em andamento':'Resultado a confirmar',
      description:composer.phase==='saved'?'Imagem salva. A conclusão da conversa ainda precisa ser confirmada.':attempt.status==='action_required'&&!following?<><p>Há uma decisão aguardando você. Veja os detalhes da conversa deste post.</p>
        {pendingPostAttempt&&<button type="button" className="studio-button" disabled={!canUseProjectAI} onClick={attempt.resume}>Continuar geração</button>}</>:
        attempt.status==='unavailable'?'A consulta está indisponível por enquanto. A tentativa continua preservada.':undefined,
      action:attempt.requestId&&!following?{label:'Consultar tentativa',onClick:()=>{void consultComposerAttempt();},disabled:openingAttempt}:undefined,
    }:proposalNeedsCheck?{
      title:'Resultado das propostas a confirmar',
      action:{label:'Consultar propostas',onClick:openComposerReferences},
    }:originDestination?{
      title:originHold?.screen==='running_with_lease'?'Há uma geração em andamento em outro post':'Há uma geração a confirmar em outro post',
      description:originHold?[originHold.projectTitle,originHold.postTitle].filter(Boolean).join(' · '):otherPostOrigin?s.posts[otherPostOrigin]?.name:undefined,
      action:{label:originDestination.pieceId?'Abrir tentativa':'Abrir projeto de origem',kind:'secondary',href:`/projetos/${originDestination.projectId}${originDestination.pieceId?`/posts/${originDestination.pieceId}`:''}`,onClick:()=>{void openAttempt(originDestination);}},
    }:undefined;
  const hasHistory=conversationMessages(s,draft.pieceId).length>0;
  const catalogOnly=!composerRecord&&!draft.baseVersion&&!draft.dirty&&!hasHistory;
  return <FirstPostComposer
    key={draft.pieceId}
    heading={ownAttempt||hasHistory||catalogOnly?postTitle:postIds(s).length===1?'Crie seu primeiro post':'Novo post'}
    status={composerIssue?undefined:reviewPlan?'Plano pronto para revisão':composerRecord?.prepared===false?'Rascunho neste navegador':'Em criação'}
    postName={composerRecord?.composer?composerRecord.name:postTitle}
    onPostNameChange={!pendingCatalog&&composerRecord?.prepared===false?name=>{if(postNameText.safeParse(name).success)changePreparation({name});}:undefined}
    format={<div><label htmlFor="composer-post-format">Formato</label><select id="composer-post-format" value={activeFormat} disabled={composerBusy||ownAttempt} onChange={event=>{
      const option=POST_FORMAT_OPTIONS.find(item=>item.id===event.target.value);
      if(option)changePreparation({format:option.id,targetFrameCount:option.defaultFrames});
    }}>{POST_FORMAT_OPTIONS.map(option=><option key={option.id} value={option.id}>{option.label} · {option.ratioLabel}</option>)}</select>
    {activeFormatOption.multiFrame&&<FrameCountField format={activeFormat} value={postTargetFrameCountOf(s,draft.pieceId)} onChange={targetFrameCount=>changePreparation({targetFrameCount})}/>}
    </div>}
    previewRatio={activeFormatOption.ratioLabel}
    readOnly={ownAttempt}
    issue={composerIssue}
    question={dateChoices&&!composerIssue?{prompt:'Qual dia vai na arte?',choices:dateChoices.map(day=>({label:day,onClick:()=>{void generateFromComposer(day);}}))}:undefined}
    referenceSelectionPending={Boolean(unlinkedReference)}
    chatDetails={ownAttempt||composerNotice?.recover||hasHistory?<div className="guided-conversation" ref={setComposerChatTarget}/>:undefined}
    chatKey={`compor-chat-open:${s.userId}:${projectId}:${draft.pieceId}`}
    chatOpen={composer.adjusting===draft.pieceId} onChatClose={()=>composer.setAdjusting(null)}
    message={composerContext.message} onMessageChange={updateComposerMessage}
    offer={s.brief.offer} onOfferChange={offer=>{if(postRequestTextIsValid(offer))local.change(state=>updateBrief(state,{offer}));}}
    audience={s.brief.audience} onAudienceChange={audience=>{if(postRequestTextIsValid(audience))local.change(state=>updateBrief(state,{audience}));}}
    onSuggestContext={suggestComposerContext}
    materials={[...composerMaterials,...(unlinkedReference?[unlinkedReference]:[])].map(reference=>composerMaterial(reference,references.find(item=>item.id===reference.id)?.url,productPhotoId)).concat(composerReferences.material?[composerReferences.material]:[])}
    onRemoveMaterial={composerBusy?undefined:id=>{
      if(id===composerReferences.picked?.imageId){composerReferences.clear();return;}
      if(proposalsLocked){setComposerPromptNotice({pieceId:draft.pieceId,message:'Pause as propostas antes de retirar referências já selecionadas.'});return;}
      void removeFile(id,draft.pieceId);
    }}
    onMaterialRoleChange={composerBusy?undefined:(id,role)=>{
      if(role==='product'?composerMaterials.some(item=>item.id===id):productPhotoId===id)local.change(state=>setPostProductPhoto(state,draft.pieceId,role==='product'?id:null));
    }}
    referencesOpen={composerPanelOpen} onOpenReferences={openComposerReferences} onCloseReferences={closeSettings} references={referenceScope===draft.pieceId?<div inert={composerGenerating}>{renderReferencePanel(true)}</div>:null}
    primaryAction={hasPlan||readyForReview?reviewAction:
      {label:composerGenerating?'Preparando seu pedido…':pauseUnconfirmed?'Consultar pausa e gerar':proposalsRunning?'Pausar propostas e gerar post':'Gerar post',
        disabled:composerBusy||!composerContext.message.trim()||!composerNameValid||!canGenerateFirstPost,
        onClick:()=>{void generateFromComposer();}}}
    secondaryActions={<>
      {returnToDraft&&<button type="button" className="studio-button-secondary" onClick={()=>{void returnToDraft();}}>Voltar ao rascunho</button>}
      {!canUseProjectAI&&<button type="button" className="studio-button-secondary" onClick={()=>setSettings('ai')}>Escolher IA</button>}
      {!ownAttempt&&<button type="button" className="studio-button-secondary studio-button-quiet" disabled={composerBusy} onClick={manualComposer}>{composerNotice?.recover?'Abrir conversa':'Abrir no editor'}</button>}
    </>}
    notice={composerNotice?.message??(!canGenerateFirstPost&&notice?notice:catalogOnly?'Sem histórico local. Para retomar a conversa, abra este post no navegador em que começou.':undefined)}
    previewStatus={!attempt.recovery.blocker&&(following||ownAttempt&&attemptRunning)?progress:undefined}
    plan={hasPlan?draft.content.frames:undefined} cover={cover}
    details={<ReviewDisclosureBadge compact />}
  />;
}
