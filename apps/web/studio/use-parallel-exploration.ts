"use client";

import {inspectSavedPause,archiveBeforeNewBatch} from '../lib/parallel-exploration-client-recovery.ts';
import {useCallback,useEffect,useRef,useState} from 'react';
import {visualChoiceOf} from '../lib/visual-choice.ts';
import {readExplorationGate} from '../lib/exploration-feedback.ts';
import {audienceResolution} from '../lib/studio-context.ts';
import {pendingSelectionQuestion} from '../lib/studio-state.ts';
import {postContext} from '../lib/studio-post-context.ts';
import {createParallelJournalStore,type ParallelPreparation} from '../lib/parallel-exploration-journal.ts';
import {createParallelIntentClient} from '../lib/parallel-exploration-intent-client.ts';
import {parallelExplorationContext,parallelVisualReferences} from '../lib/parallel-exploration-context.ts';
import {createParallelDispatcher} from '../lib/parallel-exploration-dispatch.ts';
import {observeWithinDeadline,ParallelObservationError} from '../lib/parallel-exploration-observer.ts';
import {resumeParallelReview} from '../lib/parallel-exploration-resume-client.ts';
import {createParallelExplorationClient,type BatchSnapshot} from '../lib/parallel-exploration-client.ts';
import {PARALLEL_WAIT_MS,parallelWaitElapsed,type ParallelGates,type ParallelProgress} from '../lib/parallel-exploration-progress.ts';
import type {StudioState} from '../lib/studio-domain.ts';
import type {StoredReference} from '../lib/studio-storage.ts';
import {hasExternalReferences,prepareSelectedVisualCandidates,type SelectedVisualInput} from '../lib/selected-visual-input.ts';
import {ensureReferenceAuthorityConsent} from '../lib/reference-authority-consent.ts';
import {isReplaceableExplorationOutcome} from '../lib/exploration-image-outcome.ts';
import type {VisualAuthorityScope} from '../lib/reference-visual-authority.ts';
import {parseVisualInputManifest,type VisualInputManifest} from '@compor/agents-api/visual-input-contract';

type Props={userId:string;projectId:string;conversationId:string;state:StudioState|null;getState:()=>StudioState|null;source:'byok'|'default';credentialEpoch:number;hasApiKey:boolean;getApiKey:()=>string;isAuthenticated:()=>boolean;available:boolean;selectionPending?:boolean;selectedVisualsAvailable?:boolean;selectedVisualsRequired?:boolean;checkReferenceAuthority?:()=>Promise<boolean>;createVisualAuthoritySnapshot?:(scope:VisualAuthorityScope,manifest:VisualInputManifest)=>Promise<void>;visualAuthorityHeaders?:(scope:VisualAuthorityScope,manifest:VisualInputManifest)=>Promise<Record<string,string>>;loadReference?:(id:string)=>Promise<StoredReference|null|undefined>;visible:boolean;idea:string;onCompleted:(imageId:string,ordinal:number,conversationId:string,creationContext?:StudioState['drafts'][number]['creationContext'])=>Promise<void>};
export type ParallelPauseOutcome='idle'|'revoked'|'unconfirmed';
type ParallelPauseState=ParallelPauseOutcome|'pausing';
type RunningExploration={stop:()=>Promise<ParallelPauseOutcome>;stopping:()=>boolean;valid:()=>boolean};
const pauseScope=(props:Props)=>JSON.stringify([props.userId,props.projectId,props.conversationId,props.source,props.credentialEpoch]);
const abortableWait=(ms:number,signal:AbortSignal)=>new Promise<void>(resolve=>{
  if(signal.aborted){resolve();return;}
  const done=()=>{clearTimeout(timer);signal.removeEventListener('abort',done);resolve();};
  const timer=setTimeout(done,ms);
  signal.addEventListener('abort',done,{once:true});
});
const fingerprint=(state:StudioState,idea:string,scope:string)=>JSON.stringify({idea,visualChoice:visualChoiceOf(state,scope),brief:state.brief,persona:state.persona,direction:state.direction,offerFacts:state.offerFacts,references:state.references});

async function readSavedPause(userId:string,projectId:string):Promise<ParallelPauseOutcome>{
  const store=createParallelJournalStore();
  try{
    if(localStorage.getItem(`compor-exploration-pending:${userId}`)!==null)return 'unconfirmed';
    const preparation=await store.loadPreparation(userId);
    if(!preparation)return 'idle';
    if(preparation.revocationConfirmed)return 'revoked';
    if(preparation.stage==='failed'||preparation.stage==='completed')return 'idle';
    const scope={userId,projectId:preparation.projectId,batchId:preparation.batchId};
    const journal=preparation.stage==='executing'?await store.load(scope):null;
    if(journal?.progress.children.every(item=>item.status==='completed'||isReplaceableExplorationOutcome(item.status)))return 'idle';
    if(preparation.intentId&&preparation.planSubmitted){
      const outcome=await inspectSavedPause(projectId,preparation,store,journal);
      if(outcome)return outcome;
    }
    if(preparation.projectId===projectId&&preparation.revocationRequested&&(await createParallelIntentClient().inspect(preparation)).state==='revoked')return 'revoked';
    return 'unconfirmed';
  }catch{return 'unconfirmed';}
  finally{store.close();}
}

/** Disabled unless the server explicitly supplies availability. A user gesture starts each session. */
export function useParallelExploration(props:Props){
  const [status,setStatus]=useState('Aguardando seu pedido.'),[progress,setProgress]=useState<ParallelProgress|null>(null),[completed,setCompleted]=useState(0),[phase,setPhase]=useState<'idle'|'generating'|'waiting'|'blocked'>('idle'),[countdown,setCountdown]=useState<number|null>(null),[paused,setPaused]=useState(false),[awaitingFeedback,setAwaitingFeedback]=useState(false),[legacyPending,setLegacyPending]=useState(false),[pageVisible,setPageVisible]=useState(true);
  const [epochStatus,setEpochStatus]=useState<'checking'|'ready'|'unavailable'>('checking');
  const [epochCheck,setEpochCheck]=useState(0);
  const [running,setRunning]=useState(false);
  const [postPause,setPostPause]=useState<{scope:string;state:ParallelPauseState}|null>(null);
  const postPauseRequest=useRef<{scope:string;promise:Promise<ParallelPauseOutcome>}|null>(null);
  const current=useRef(props),epoch=useRef<number|null>(null),run=useRef<RunningExploration|null>(null),pendingStart=useRef(false);current.current=props;
  const postPauseScope=pauseScope(props);
  const pauseState=postPause?.scope===postPauseScope?postPause.state:'idle';
  const audienceConflict=props.state?audienceResolution(props.state).status==='conflict':false;
  const visualChoice=props.state&&visualChoiceOf(props.state,props.conversationId);
  const ready=!audienceConflict&&(visualChoice?Boolean(props.selectedVisualsAvailable):Boolean(props.idea.trim()||props.state?.brief.offer.trim()||props.state?.brief.direction.trim()));
  const showPause=useCallback((status:string)=>{
    setPaused(true);
    setPhase('idle');
    setCountdown(null);
    setStatus(status);
  },[]);
  const pause=useCallback(()=>{
    void run.current?.stop();
    showPause('Exploração pausada.');
  },[showPause]);
  const onArchived=useCallback(()=>{
    epoch.current=null;
    setEpochStatus('checking');
    setEpochCheck(value=>value+1);
    setPhase('idle');
    setProgress(null);
    setStatus('Tentativa arquivada. Você pode pedir novas propostas.');
  },[]);
  // A focus event can open this screen before session revalidation has finished.
  const canReadEpoch=props.available&&props.visible&&pageVisible&&props.isAuthenticated();
  useEffect(()=>{
    let live=true;epoch.current=null;setEpochStatus('checking');
    if(!canReadEpoch)return;
    void createParallelIntentClient().readEpoch(props.projectId).then(value=>{
      if(live){epoch.current=value;setEpochStatus('ready');}
    }).catch(()=>{if(live)setEpochStatus('unavailable');});
    return()=>{live=false;};
  },[canReadEpoch,props.userId,props.projectId,epochCheck]);
  useEffect(()=>{if(run.current&&!run.current.stopping()&&!run.current.valid())pause();});
  useEffect(()=>{const onHide=()=>run.current?.stop();window.addEventListener('pagehide',onHide);return()=>{window.removeEventListener('pagehide',onHide);run.current?.stop();};},[]);
  useEffect(()=>{const update=()=>{const visible=document.visibilityState==='visible'&&document.hasFocus();setPageVisible(visible);if(!visible&&run.current&&!run.current.stopping())pause();};document.addEventListener('visibilitychange',update);window.addEventListener('blur',update);window.addEventListener('focus',update);update();return()=>{document.removeEventListener('visibilitychange',update);window.removeEventListener('blur',update);window.removeEventListener('focus',update);};},[pause]);

  /** Confirms a pause, not availability for a foreground image claim. */
  function pauseForPost():Promise<ParallelPauseOutcome>{
    if(postPauseRequest.current?.scope===postPauseScope)return postPauseRequest.current.promise;
    if(!props.isAuthenticated()){
      setPostPause({scope:postPauseScope,state:'unconfirmed'});
      return Promise.resolve('unconfirmed');
    }
    const stopping=run.current?.stop();
    if(stopping)showPause('Confirmando a pausa das propostas…');
    setPostPause({scope:postPauseScope,state:'pausing'});
    const promise=(async():Promise<ParallelPauseOutcome>=>{
      const result=(await stopping)??'idle';
      const outcome=result==='idle'?await readSavedPause(props.userId,props.projectId):result;
      return pauseScope(current.current)===postPauseScope&&current.current.isAuthenticated()?outcome:'unconfirmed';
    })();
    postPauseRequest.current={scope:postPauseScope,promise};
    void promise.then(outcome=>{
      if(postPauseRequest.current?.promise!==promise)return;
      postPauseRequest.current=null;
      if(pauseScope(current.current)===postPauseScope){
        setPostPause({scope:postPauseScope,state:outcome});
        if(stopping)showPause(outcome==='unconfirmed'?'A pausa das propostas ainda não foi confirmada.':'Exploração pausada.');
      }
    });
    return promise;
  }
  async function start(expectedPlanRequestId?:string){
    if(props.selectedVisualsRequired&&!props.selectedVisualsAvailable){setStatus('O envio das imagens selecionadas está indisponível.');return;}
    if(pendingStart.current||run.current||postPauseRequest.current||!props.available||!props.visible||!pageVisible||!props.hasApiKey||!props.isAuthenticated()||!ready)return;
    const capturedEpoch=epoch.current;
    if(capturedEpoch===null){setStatus('Não foi possível verificar a intenção. Atualize a tela antes de pedir propostas.');return;}
    pendingStart.current=true;
    setRunning(true);
    setPaused(false);
    setPostPause(null);
    setLegacyPending(false);
    setPhase('generating');
    setStatus('Verificando as condições para gerar propostas…');
    const identity={userId:props.userId,projectId:props.projectId,conversationId:props.conversationId,source:props.source,credentialEpoch:props.credentialEpoch,key:props.getApiKey(),visual:props.selectedVisualsAvailable===true};
    const initial=props.getState(),initialQuestion=initial?pendingSelectionQuestion(initial,identity.conversationId):null;
    let active=true,stoppedAt:number|null=null,dispatcher:ReturnType<typeof createParallelDispatcher>|null=null,last:{preparation:ParallelPreparation;snapshot:BatchSnapshot;progress:ParallelProgress}|null=null,snapshotFingerprint:string|null=null;
    const stopController=new AbortController();
    const sleep=(ms:number)=>abortableWait(ms,stopController.signal);
    const read=<T>(query:(signal:AbortSignal)=>Promise<T>)=>observeWithinDeadline(signal=>query(AbortSignal.any([signal,stopController.signal])));
    const store=createParallelJournalStore();
    let stopping:Promise<ParallelPauseOutcome>|null=null,freezing:Promise<unknown>|null=null;
    const seen=new Set<string>();
    let waitingAfterBatch=false;
    const scopeValid=()=>{
      const p=current.current,s=p.getState();
      if(!s)return false;
      // Confirming a new reference may overlap the visible post-batch timer.
      // Only the wait continues. Planning and dispatch still require availability.
      if(!p.available&&!(waitingAfterBatch&&p.selectionPending))return false;
      return document.visibilityState==='visible'&&document.hasFocus()&&p.visible&&!(p.selectedVisualsRequired&&!p.selectedVisualsAvailable)&&(p.selectedVisualsAvailable===true)===identity.visual&&p.userId===identity.userId&&p.projectId===identity.projectId&&p.conversationId===identity.conversationId&&p.source===identity.source&&p.credentialEpoch===identity.credentialEpoch&&p.hasApiKey&&p.getApiKey()===identity.key&&p.isAuthenticated()&&!s.adjustments.some(item=>!['completed','failed'].includes(item.status))&&audienceResolution(s).status!=='conflict'&&(pendingSelectionQuestion(s,identity.conversationId)===initialQuestion||pendingSelectionQuestion(s,identity.conversationId)===null)&&(snapshotFingerprint===null||fingerprint(s,p.idea,p.conversationId)===snapshotFingerprint);
    };
    const valid=()=>active&&scopeValid();
    const pendingCommand=()=>dispatcher?.pendingCommand;
    const stop=():Promise<ParallelPauseOutcome>=>{
      if(stopping)return stopping;
      active=false;const pausedAt=Date.now();stoppedAt=pausedAt;stopController.abort();
      const revoking=dispatcher?.stop()??Promise.resolve('idle' as const);
      if(last){
        const scope={userId:last.preparation.userId,projectId:last.preparation.projectId,batchId:last.preparation.batchId};
        freezing=(async()=>{const journal=await store.load(scope);if(journal)await store.update(scope,journal.revision,{kind:'pause',now:pausedAt});})();
      }
      stopping=Promise.all([revoking,freezing]).then(([result])=>result==='unknown'?'unconfirmed':result,()=> 'unconfirmed');
      return stopping;
    };
    const owner={stop,stopping:()=>stopping!==null,valid:scopeValid};
    run.current=owner;
    async function publishConfirmed(snapshot:BatchSnapshot,preparation:ParallelPreparation){
      for(const image of [...snapshot.images].sort((a,b)=>a.ordinal-b.ordinal)){
        if(!valid())return;
        if(image.status!=='completed'||seen.has(image.requestId))continue;
        await current.current.onCompleted(image.requestId,image.ordinal,preparation.conversationId,preparation.creationContext);
        if(!valid())return;
        seen.add(image.requestId);
        setCompleted(value=>value+1);
      }
    }
    async function requireGate(allowResume:boolean){
      const status=await read(signal=>readExplorationGate(identity.projectId,signal));if(!valid())throw Error('paused');
      if(status==='active'){setAwaitingFeedback(false);return 'active' as const;}
      if(!allowResume){setAwaitingFeedback(true);setStatus('Aguardando sua decisão sobre as propostas.');return 'blocked' as const;}
      return 'resume' as const;
    }
    async function watchCompleted(preparation:ParallelPreparation){
      const scope={userId:preparation.userId,projectId:preparation.projectId,batchId:preparation.batchId};
      let journal=await store.loadForRecovery(scope);if(!journal)throw Error('journal_missing');
      const client=createParallelExplorationClient({store,canInspect:valid});
      const observed=await read(signal=>client.inspectBatch(preparation,Date.now,false,signal));
      journal=observed.journal;if(observed.snapshot.state!=='completed'||!journal.progress.children.every(item=>item.status==='completed'))throw Error('batch_unconfirmed');
      last={preparation,snapshot:observed.snapshot,progress:journal.progress};setProgress(journal.progress);
      await publishConfirmed(observed.snapshot,preparation);
    }
    async function freezeWait(scope:{userId:string;projectId:string;batchId:string}){
      if(freezing)await freezing.catch(()=>{});
      const saved=await store.load(scope);
      if(saved&&saved.progress.wait.mode==='running')await store.update(scope,saved.revision,{kind:'pause',now:stoppedAt??Date.now()});
    }
    async function finishWait(preparation:ParallelPreparation){
      waitingAfterBatch=true;
      const scope={userId:preparation.userId,projectId:preparation.projectId,batchId:preparation.batchId};
      let journal=await store.load(scope);if(!journal)throw Error('journal_missing');
      if(!valid()){await freezeWait(scope);throw Error('paused');}
      const gates:ParallelGates={visible:true,sessionActive:true,originalCredential:true,generationAllowed:true,questionResolved:true,feedbackAllowed:true,noOtherPending:true};
      journal=await store.update(scope,journal.revision,{kind:'resume',now:Date.now(),gates});
      while(valid()&&!parallelWaitElapsed(journal.progress,Date.now(),gates)){
        const next=journal.progress.wait.mode==='running'?journal.progress.wait.nextAt:Date.now()+PARALLEL_WAIT_MS;
        const seconds=Math.max(0,Math.ceil((next-Date.now())/1000));setPhase('waiting');setCountdown(seconds);setStatus(`Próximo lote em ${seconds}s.`);await sleep(Math.min(1000,Math.max(1,next-Date.now())));
      }
      if(!valid()){await freezeWait(scope);throw Error('paused');}
      const latest=await store.loadPreparation(identity.userId);if(!latest||latest.batchId!==preparation.batchId)throw Error('journal_missing');
      if(!valid()){await freezeWait(scope);throw Error('paused');}
      const nextEpoch=await store.retireCompleted(scope,latest.revision,Date.now(),gates);
      if(current.current.userId===identity.userId&&current.current.projectId===identity.projectId)epoch.current=nextEpoch;
      if(!valid())throw Error('paused');
      setCountdown(null);
      setPhase('idle');
      setStatus('Lote concluído. Peça mais propostas para gerar outro.');
      return nextEpoch;
    }
    try{
      if(!navigator.locks)throw Error('locks_unavailable');
      await navigator.locks.request(`compor-exploration:${identity.userId}`,{ifAvailable:true},async lock=>{
        if(!lock||!valid())throw Error('busy');
        if(localStorage.getItem(`compor-exploration-pending:${identity.userId}`)!==null){setPhase('blocked');setLegacyPending(true);setStatus('Há uma exploração anterior a consultar no fluxo original.');return;}
        let nextEpoch=capturedEpoch,allowResume=true;
        for(;;){
          if(!valid())return;
          if(current.current.checkReferenceAuthority&&!await read(current.current.checkReferenceAuthority)){setStatus('Consulte a seleção de referências antes de gerar.');setPhase('blocked');return;}if(!valid())return;
          const gateState=await requireGate(allowResume);if(gateState==='blocked')return;
          let existing=await store.loadPreparation(identity.userId);
          if(expectedPlanRequestId!==undefined&&(existing?.planRequestId!==expectedPlanRequestId||existing.stage!=='planned')){setStatus('Este plano mudou. Consulte a tentativa anterior antes de continuar.');setPhase('blocked');return;}
          if(existing&&expectedPlanRequestId===undefined&&existing.intentId&&existing.planSubmitted&&['planning','planned','executing'].includes(existing.stage)){
            if(initial)snapshotFingerprint=fingerprint(initial,props.idea,props.conversationId);
            setStatus('Verificando o pedido anterior…');
            const archived=await archiveBeforeNewBatch({projectId:identity.projectId,saved:existing,store,valid,signal:stopController.signal,sleep,
              onWait:seconds=>setStatus(`O lote anterior foi concluído. Novas propostas em ${seconds}s.`)});
            if(!valid())return;
            if(archived){
              existing=null;
              setProgress(null);
              try{nextEpoch=await createParallelIntentClient().readEpoch(identity.projectId);}
              catch{if(valid()){epoch.current=null;setEpochStatus('unavailable');}throw Error('intent_unavailable');}
              if(!valid())return;
              epoch.current=nextEpoch;
            }else if(existing.stage==='planned'&&existing.projectId===identity.projectId&&existing.conversationId===identity.conversationId){
              setStatus('Consulte o plano anterior ou escolha continuar o mesmo plano.');
              setPhase('blocked');return;
            }
          }
          if(existing){
            snapshotFingerprint=null;
            if(existing.projectId!==identity.projectId||existing.conversationId!==identity.conversationId){setStatus('Abra o projeto e a conversa da tentativa anterior para consultá-la.');setPhase('blocked');return;}
            if(existing.stage==='executing'){
              await watchCompleted(existing);if(!valid())return;
              await finishWait(existing);return;
            }
            if(existing.stage!=='planned'){setStatus('Consulte a tentativa anterior antes de pedir novas propostas.');setPhase('blocked');return;}
          }
          const state=current.current.getState();if(!state||!valid())return;
          snapshotFingerprint=fingerprint(state,current.current.idea,current.current.conversationId);
          if(identity.visual&&(!current.current.createVisualAuthoritySnapshot||!current.current.visualAuthorityHeaders)&&state.references.some(reference=>reference.source&&('originUrl' in reference.source||reference.source.kind==='generated'))){setStatus('Referências externas ou geradas ainda não estão disponíveis neste fluxo. Remova-as para continuar com seus uploads.');setPhase('blocked');return;}
          const context=await read(signal=>parallelExplorationContext(state,identity.projectId,identity.conversationId,current.current.idea,fetch,signal));if(!valid())return;
          if(existing&&JSON.stringify(existing.context)!==JSON.stringify(context)){setStatus('O contexto mudou desde o planejamento. Consulte a tentativa anterior antes de continuar.');setPhase('blocked');return;}
          if(existing&&identity.visual&&existing.visualInput===undefined){setStatus('O plano anterior não contém as imagens selecionadas. Consulte a tentativa antes de continuar.');setPhase('blocked');return;}
          const references=parallelVisualReferences(state.references);
          if(identity.visual&&references.length&&!current.current.loadReference)throw Error('visual_storage_unavailable');
          let visualSnapshot:SelectedVisualInput|undefined;
          if(identity.visual&&!existing){
            setStatus('Preparando as referências selecionadas…');
            const externalConsent=hasExternalReferences(references);
            visualSnapshot=await prepareSelectedVisualCandidates({references,projectId:identity.projectId,externalConsent,loadReference:current.current.loadReference??(async()=>null)});
            if(!valid())return;
            if(externalConsent)await ensureReferenceAuthorityConsent(identity.userId,valid);
            if(!valid())return;
          }
          const preparation=existing??{version:1,userId:identity.userId,projectId:identity.projectId,batchId:crypto.randomUUID(),conversationId:identity.conversationId,planRequestId:crypto.randomUUID(),credentialSource:identity.source,intentId:crypto.randomUUID(),expectedEpoch:nextEpoch,planSubmitted:false,revocationRequested:false,imageIds:[crypto.randomUUID(),crypto.randomUUID(),crypto.randomUUID()],context,...(visualSnapshot?{visualInput:visualSnapshot.manifest}:{}),creationContext:{postContext:identity.conversationId==='references'?{objective:'',message:'',action:''}:postContext(state,identity.conversationId),references:visualSnapshot?state.references.filter(reference=>visualSnapshot.manifest.entries.some(entry=>entry.id===reference.id.toLowerCase())):[]},plan:null,stage:'planning',revision:0};
          if(existing&&existing.credentialSource!==identity.source){setStatus('O plano anterior depende da fonte e chave originais.');setPhase('blocked');return;}
          setProgress(null);
          dispatcher=createParallelDispatcher({store,allowed:valid,canInspect:valid,visible:()=>false,...(current.current.createVisualAuthoritySnapshot?{createVisualAuthoritySnapshot:current.current.createVisualAuthoritySnapshot}:{}),...(current.current.visualAuthorityHeaders?{visualAuthorityHeaders:current.current.visualAuthorityHeaders}:{}),beforePlan:async(value,signal)=>{if(gateState==='resume'){if(!valid())throw Error('paused');const manifest=value.visualInput===undefined?undefined:parseVisualInputManifest(value.visualInput),scope:VisualAuthorityScope={userId:value.userId,projectId:value.projectId,conversationId:value.conversationId,requestId:value.planRequestId,batchId:value.batchId,purpose:'parallel'};const authority=manifest&&current.current.visualAuthorityHeaders?{requestId:value.planRequestId,headers:await current.current.visualAuthorityHeaders(scope,manifest)}:undefined;if(!valid())throw Error('paused');await resumeParallelReview(value,identity.key,signal,fetch,authority);if(!valid())throw Error('paused');setAwaitingFeedback(false);}allowResume=false;},onPlanning:value=>{if(active){setPhase('generating');setStatus(value==='planning'?'Planejando três caminhos…':'Aguardando confirmação das propostas…');}},onUnavailable:()=>{if(active)setStatus('Sem confirmação recente. As tentativas continuam preservadas.');},onSnapshot:async({snapshot,journal})=>{
            if(!valid())return;setProgress(journal.progress);last={preparation:await store.loadPreparation(identity.userId)??preparation,snapshot,progress:journal.progress};
            await publishConfirmed(snapshot,last.preparation);
          },sleep,now:Date.now});
          if(existing)await dispatcher.resumePlanned(existing,crypto.randomUUID(),identity.key);else await dispatcher.start(preparation,identity.key,visualSnapshot);
          if(last&&last.snapshot.images.some(image=>image.status==='unknown'))await dispatcher.stop();
          dispatcher=null;snapshotFingerprint=null;
          if(!valid())return;
          if(!last||last.snapshot.state!=='completed'||!last.progress.children.every(item=>item.status==='completed')){setStatus(last?.snapshot.state==='partial'&&last.snapshot.images.some(item=>item.status==='quality_held')?'Uma proposta foi retida pela revisão de qualidade. Consulte o lote para pedir reposição.':'Algumas propostas precisam de consulta. Nenhuma será repetida automaticamente.');setPhase('blocked');return;}
          await finishWait(last.preparation);return;
        }
      });
    }catch(error){
      if(active){
        if(error instanceof Error&&error.message==='generated_choice_required'){
          setStatus('Use “Mais como esta” para escolher o que manter da proposta e o que variar.');
        }else if(error instanceof Error&&error.message==='generated_plan_unavailable'){
          setStatus('Não foi possível recuperar a descrição da proposta. Remova-a e escolha outra para continuar.');
        }else if(error instanceof ParallelObservationError){
          // The observation deadline must never abort an in-flight command.
          setStatus(error.reason==='timeout'?(dispatcher?'A consulta automática foi pausada após 2 minutos. Consulte a mesma tentativa para acompanhar o resultado.':'A verificação foi pausada após 2 minutos. Nenhum novo lote foi enviado.')
            :error.reason==='busy'?'O lote não foi admitido. Verifique o encerramento da tentativa antes de pedir novas propostas.'
            :'O envio das propostas foi recusado. Verifique o encerramento da tentativa antes de continuar.');
        }else{
          void stop();setStatus('Não foi possível confirmar esta tentativa. Ela permanece preservada.');
        }
        setPhase('blocked');
      }
    }
    finally{
      active=false;
      const release=()=>{
        store.close();
        if(run.current===owner){run.current=null;pendingStart.current=false;setRunning(false);}
      };
      const command=!stopping&&pendingCommand();
      if(command){
        // Observation ended. Keep only cancellation and the journal alive until
        // the command settles or a pause finishes recording its revocation.
        owner.stop=()=>stopping??stop().finally(release);
        void command.then(()=>{if(!stopping)release();});
      }else{
        if(stopping)await stopping;
        release();
      }
    }
  }
  return {start,pause,pauseForPost,pauseState,running,status,progress,completed,phase,countdown,paused,awaitingFeedback,legacyPending,epochReady:epochStatus==='ready',epochStatus,recheckEpoch:()=>setEpochCheck(value=>value+1),onArchived,ready,audienceConflict,clearLegacyPending:()=>setLegacyPending(false)};
}
