"use client";

import { useEffect, useRef, useState } from "react";
import * as z from '../lib/schema.ts';
import { createExplorationPrompt } from "@compor/agile-deliberation/exploration";
import { pendingSelectionQuestion } from "../lib/studio-state";
import type { StudioState } from "../lib/studio-domain";
import {audienceResolution} from '../lib/studio-context.ts';
import {createParallelJournalStore} from '../lib/parallel-exploration-journal.ts';
import { markBeforeDispatch } from "../lib/exploration-pending";
import { BATCH_SIZE,pendingSchema,readBatchProgress,recordBatchCompletion,nextBatch,freezeBatchWait,resumeBatchWait,reviewBatchProgress,resumeAfterFeedback,selectedExplorationKey,type BatchProgress } from "../lib/exploration-batch";
import {readExplorationGate,readExplorationSignals,planningCriteria} from '../lib/exploration-feedback.ts';
import {currentGeneratedFeedback} from '../lib/generated-feedback-contract.ts';
import {postContext} from '../lib/studio-post-context.ts';
import {explorationClosureReasons,explorationImageOutcomes,explorationProviderOutcomes,explorationQualityReasons} from '../lib/exploration-image-outcome.ts';

const responseSchema = z.object({ status: z.enum([...explorationImageOutcomes, "busy", "blocked", "awaiting_feedback", "not_started"]), requestId: z.string().check(z.uuid()), retryAutomatically: z.optional(z.boolean()), qualityReason:z.optional(z.enum(explorationQualityReasons)), closureReason:z.optional(z.enum(explorationClosureReasons)), providerOutcome:z.optional(z.enum(explorationProviderOutcomes)) });
const resumeSchema=z.object({status:z.enum(['resumed','not_paused','blocked'])});
const listSchema = z.object({ images: z.array(z.object({ id: z.string().check(z.uuid()), project_id: z.string().check(z.uuid()), state: z.enum(explorationImageOutcomes) })).check(z.maxLength(100)) });
const qualityHeldMessage='Uma proposta foi retida pela revisão de qualidade. Peça novas propostas para retomar.';
const failedMessage='A imagem não chegou. Você pode tentar de novo.';
const qualityHeldKey=(userId:string)=>`compor-exploration-quality-held:${userId}`;

type LoopProps = { conversationId?:string; userId: string; projectId: string; state: StudioState | null; getState: () => StudioState | null; hasApiKey: boolean; canUseAI?:boolean; credentialSource?:"default"|"byok"; credentialEpoch?:number; getApiKey: () => string; isAuthenticated: () => boolean; enabled: boolean; idea?:string;onCompleted?:(imageId:string,ordinal:number,conversationId:string,creationContext?:StudioState['drafts'][number]['creationContext'])=>Promise<void> };
export type ExplorationProgress = {requestId:string;position:number;total:number;startedAt:number};

function waitForTurn(signal: AbortSignal,delay=3000) {
  return new Promise<void>((resolve, reject) => {
    if (signal.aborted) { reject(new DOMException("Interrompido", "AbortError")); return; }
    const timer = setTimeout(() => { signal.removeEventListener("abort", onAbort); resolve(); }, delay);
    const onAbort = () => { clearTimeout(timer); reject(new DOMException("Interrompido", "AbortError")); };
    signal.addEventListener("abort", onAbort, { once: true });
  });
}

export function useExplorationLoop(props: LoopProps) {
  const [paused, setPaused] = useState(false);
  const [status, setStatus] = useState("Aguardando contexto e conexão.");
  const [blocked, setBlocked] = useState(false);
  const [parallelBlocked,setParallelBlocked]=useState(false);
  const [awaitingFeedback, setAwaitingFeedback] = useState(false);
  const [awaitingNextBatch, setAwaitingNextBatch] = useState(false);
  const [resuming, setResuming] = useState(false);
  const [resumeError, setResumeError] = useState<string|null>(null);
  const [completed, setCompleted] = useState(0);
  const [phase, setPhase] = useState<'idle'|'generating'|'waiting'|'blocked'>('idle');
  const [countdown, setCountdown] = useState<number|null>(null);
  const [requestProgress,setRequestProgress]=useState<ExplorationProgress|null>(null);
  const current = useRef(props);
  const stopCurrent = useRef<(() => void) | null>(null);
  const resumeRequested = useRef(false);
  const nextBatchApproved = useRef(false);
  const resumeInFlight = useRef(false);
  const resumeSequence = useRef(0);
  const questionKey = `compor-exploration-answer:${props.userId}:${props.projectId}`;
  const [resumedQuestion, setResumedQuestion] = useState<{key:string;id:string}|null>(null);
  const question = props.state ? pendingSelectionQuestion(props.state,props.conversationId??'references') : null;
  const awaitingAnswer = question !== null && (resumedQuestion?.key !== questionKey || resumedQuestion.id !== question);
  const waitsForAnswer = useRef(awaitingAnswer);
  current.current = props;
  waitsForAnswer.current = awaitingAnswer;
  const unresolvedChat = props.state?.adjustments.some(item => !["completed", "failed"].includes(item.status)) ?? false;
  const waitsForChat = useRef(unresolvedChat);
  waitsForChat.current = unresolvedChat;
  const audienceConflict = props.state ? audienceResolution(props.state).status==='conflict' : false;
  const ready = !audienceConflict && Boolean(props.idea?.trim() || props.state?.brief.offer.trim() || props.state?.brief.direction.trim());

  useEffect(()=>()=>{resumeSequence.current++;nextBatchApproved.current=false;},[props.userId,props.projectId,props.conversationId,props.credentialSource,props.credentialEpoch]);
  const previousEnabled=useRef(props.enabled);
  useEffect(()=>{if(previousEnabled.current&&!props.enabled){resumeSequence.current++;nextBatchApproved.current=false;}previousEnabled.current=props.enabled;},[props.enabled]);

  useEffect(() => {
    try {
      const id=localStorage.getItem(questionKey);
      setResumedQuestion(id ? {key:questionKey,id} : null);
    } catch { setResumedQuestion(null); }
  },[questionKey]);

  useEffect(() => {
    const key=`compor-exploration-batch:${props.userId}:${props.projectId}`;
    try {
      setAwaitingFeedback(localStorage.getItem(key)!==null && readBatchProgress(localStorage,key,`compor-exploration-sequence:${props.userId}:${props.projectId}`,()=>crypto.randomUUID()).awaitingFeedback);
    } catch { setAwaitingFeedback(false); }
  },[props.userId,props.projectId]);

  useEffect(() => {
    if (!props.enabled || !props.hasApiKey || !ready || paused || blocked || awaitingFeedback || awaitingNextBatch || awaitingAnswer || unresolvedChat) return;
    const source = props.credentialSource ?? "byok", epoch = props.credentialEpoch ?? 0;
    const scope=props.conversationId;
    const sameCredential = () => current.current.userId===props.userId && current.current.projectId===props.projectId && current.current.conversationId===scope && current.current.isAuthenticated() && (current.current.credentialSource ?? "byok") === source && (current.current.credentialEpoch ?? 0) === epoch;
    const cancel = new AbortController();
    let active = true;
    let dispatched = false;
    const pendingKey = `compor-exploration-pending:${props.userId}`;
    const rejectedKey = `compor-exploration-rejected:${props.userId}`;
    const notStartedKey = `compor-exploration-not-started:${props.userId}`;
    const sequenceKey = (projectId: string) => `compor-exploration-sequence:${props.userId}:${projectId}`;
    const batchKey = (projectId: string) => `compor-exploration-batch:${props.userId}:${projectId}`;
    let progress:BatchProgress|null=null;
    const cancelCurrent = () => {
      if(progress?.nextAt!==null && progress?.nextAt!==undefined) {
        try { progress=freezeBatchWait(progress,Date.now());localStorage.setItem(batchKey(props.projectId),JSON.stringify(progress)); } catch { /* Preserve stop even when storage fails. */ }
      }
      active = false;
      // An already dispatched request may settle, but a stopped view leaves its receipt for a later explicit reconciliation.
      if (!dispatched || (current.current.enabled && !waitsForAnswer.current && !waitsForChat.current)) cancel.abort();
    };
    stopCurrent.current = cancelCurrent;
    const stop = (message: string) => { if (active) { setStatus(message); setBlocked(true); setPhase('blocked'); setCountdown(null); } };
    async function run() {
      if (!navigator.locks) { stop("Exploração pausada: este navegador não oferece coordenação entre abas."); return; }
      setStatus('Preparando as propostas…');
      try {
        await navigator.locks.request(`compor-exploration:${props.userId}`, { signal: cancel.signal }, async () => {
          if (!active) return;
          // Check inside the same account lock used by the parallel flow.
          const journal=createParallelJournalStore();
          try {if(await journal.loadPreparation(props.userId)){setParallelBlocked(true);stop('Há um lote paralelo anterior a consultar. A exploração sequencial permanece pausada.');return;}setParallelBlocked(false);}
          finally {journal.close();}
          if(!active||cancel.signal.aborted)return;
          if (localStorage.getItem(rejectedKey) !== null) { stop("A chave foi recusada. Corrija a conexão e retome a exploração."); return; }
          if (localStorage.getItem(notStartedKey) !== null) { stop("Não foi possível iniciar a exploração. Verifique a conexão e retome quando estiver pronto."); return; }
          if (localStorage.getItem(qualityHeldKey(props.userId)) !== null) { stop(qualityHeldMessage); return; }
          progress=readBatchProgress(localStorage,batchKey(props.projectId),sequenceKey(props.projectId),()=>crypto.randomUUID());
          const prior = localStorage.getItem(pendingKey);
          if (prior !== null) {
            const explicitlyRequested=resumeRequested.current;
            resumeRequested.current=false;
            const pending = pendingSchema.parse(JSON.parse(prior));
            if(pending.projectId!==props.projectId){stop('Há uma exploração anterior em outro projeto. Abra o projeto de origem para consultar o recibo.');return;}
            if(!pending.conversationId){stop('Há uma exploração antiga sem conversa de origem identificada. O recibo foi preservado; procure ajuda para recuperá-lo.');return;}
            if(pending.conversationId!==(scope??'references')){stop('Há uma exploração anterior em outra conversa. Abra a conversa de origem para consultar o recibo.');return;}
            if(pending.notStartedReceipt) {
              if(pending.notStartedReceipt.userId!==props.userId||localStorage.getItem(pendingKey)!==prior){stop('Não foi possível confirmar a origem da resposta. O recibo foi preservado.');return;}
              if(!explicitlyRequested){stop('O pedido anterior não foi enviado. Peça propostas para consultar essa confirmação.');return;}
              localStorage.setItem(notStartedKey,'1');
              localStorage.removeItem(pendingKey);
              stop('Foi confirmado que o pedido anterior não foi enviado. Peça propostas para tentar novamente.');
              return;
            }
            const response = await fetch(`/api/studio/explorations?${new URLSearchParams({ projectId: pending.projectId })}`, { cache: "no-store", signal: cancel.signal });
            if (!response.ok) throw Error("unconfirmed");
            const rows = listSchema.parse(await response.json()).images;
            if(!active||!sameCredential())return;
            const match = rows.find(row => row.id === pending.requestId && row.project_id === pending.projectId);
            if (match?.state === "quality_held") {
              if (localStorage.getItem(pendingKey) !== prior) { stop("O resultado da exploração não foi confirmado. A sequência foi interrompida."); return; }
              localStorage.setItem(qualityHeldKey(props.userId),pending.requestId);
              localStorage.removeItem(pendingKey);
              stop(qualityHeldMessage);
              return;
            }
            if (match?.state === "rejected") {
              // Persist the pause before removing the receipt: reload or another
              // tab must not restart the loop after a confirmed rejection.
              if (localStorage.getItem(pendingKey) !== prior) { stop("O resultado da exploração não foi confirmado. A sequência foi interrompida."); return; }
              localStorage.setItem(rejectedKey, "1");
              localStorage.removeItem(pendingKey);
              stop("A chave foi recusada. Corrija a conexão e retome a exploração.");
              return;
            }
            if (match?.state === "failed") {
              // Keep the receipt across reloads. Only an explicit request
              // may replace a confirmed failure with a new dispatch.
              if (!explicitlyRequested) { stop(failedMessage); return; }
              if (localStorage.getItem(pendingKey) !== prior) { stop("O resultado da exploração não foi confirmado. A sequência foi interrompida."); return; }
              localStorage.removeItem(pendingKey);
            } else {
              if (match?.state !== "completed") { stop("Uma exploração anterior ainda não foi confirmada. Consulte seu estado antes de continuar."); return; }
              const confirmedAt=Date.now();
              const reconciled=freezeBatchWait(recordBatchCompletion(progress,pending,confirmedAt),confirmedAt);
              localStorage.setItem(batchKey(pending.projectId),JSON.stringify(reconciled));
              localStorage.setItem(sequenceKey(pending.projectId),String(reconciled.sequence));
              progress=reconciled;
              await current.current.onCompleted?.(pending.requestId,pending.sequence+1,pending.conversationId,pending.creationContext);
              if(!active||!sameCredential())return;
              localStorage.removeItem(pendingKey);
              setCompleted(value=>value+1);
              stop('A tentativa anterior foi confirmada. Peça propostas para continuar.');
              return;
            }
          }
          if(progress.awaitingFeedback) {
            if(!resumeRequested.current) { if(active)setAwaitingFeedback(true); return; }
            progress=resumeAfterFeedback(progress);
            localStorage.setItem(batchKey(props.projectId),JSON.stringify(progress));
          }
          resumeRequested.current=false;
          if(progress.remainingMs!==null) {
            progress=resumeBatchWait(progress,Date.now());
            localStorage.setItem(batchKey(props.projectId),JSON.stringify(progress));
          }
          while (active && !cancel.signal.aborted) {
            const { getState, getApiKey, isAuthenticated } = current.current;
            const state = getState();
            const apiKey = getApiKey();
            if (!isAuthenticated() || !current.current.hasApiKey || !sameCredential() || (source === "byok" && !/^sk-[^\s]{20,300}$/.test(apiKey)) || !state || state.adjustments.some(item => !["completed", "failed"].includes(item.status))) return;
            if(progress.nextAt!==null) {
              while(active && !cancel.signal.aborted && progress.nextAt>Date.now()) {
                const seconds=Math.ceil((progress.nextAt-Date.now())/1000);
                setPhase('waiting');setCountdown(seconds);setStatus(`Próximo lote em ${seconds}s.`);
                await waitForTurn(cancel.signal,Math.min(1000,progress.nextAt-Date.now()));
              }
              if(!active||cancel.signal.aborted)return;
              if(!nextBatchApproved.current){setAwaitingNextBatch(true);setPhase('idle');setCountdown(null);setStatus('Lote concluído. Peça mais propostas para gerar outro.');return;}
              nextBatchApproved.current=false;
              progress=nextBatch(resumeAfterFeedback(progress),Date.now(),()=>crypto.randomUUID());
              localStorage.setItem(batchKey(props.projectId),JSON.stringify(progress));
              continue;
            }
            const gate=await readExplorationGate(props.projectId,cancel.signal);
            if(!active || cancel.signal.aborted)return;
            if(gate==='awaiting_feedback') {
              progress={...progress,awaitingFeedback:true};
              localStorage.setItem(batchKey(props.projectId),JSON.stringify(progress));
              setAwaitingFeedback(true);setPhase('idle');setCountdown(null);return;
            }
            const generatedSignals=await readExplorationSignals(props.projectId,props.conversationId||'references',fetch,cancel.signal);
            const latestState=current.current.getState();
            if(!active || cancel.signal.aborted || !latestState)return;
            const engaged=new Set(generatedSignals.filter(item=>item.projectId===props.projectId&&(item.action==='selected'||Boolean(item.comment.trim()))).map(item=>item.imageId));
            for(const reference of latestState.references)if(reference.source && 'kind' in reference.source && reference.source.kind==='generated' && reference.source.projectId===props.projectId)engaged.add(reference.source.imageId);
            for(const batch of progress.reviewBatches)for(const id of batch.imageIds)if(localStorage.getItem(selectedExplorationKey(props.userId,props.projectId,id))==='1')engaged.add(id);
            progress=reviewBatchProgress(progress,engaged);
            localStorage.setItem(batchKey(props.projectId),JSON.stringify(progress));
            if(progress.awaitingFeedback) { setAwaitingFeedback(true);setPhase('idle');setCountdown(null);return; }
            const sequence=progress.sequence;
            const {accepted,rejected}=planningCriteria(state.direction);
            const feedback=currentGeneratedFeedback(generatedSignals);
            const audience=audienceResolution(latestState);
            if(audience.status==='conflict')return;
            const { prompt,composition,contrast } = createExplorationPrompt({ idea:current.current.idea??'', offer: latestState.brief.offer, audience: audience.value, facts:latestState.offerFacts?.map(({label,value,status})=>({label,value,status})), goal: latestState.brief.action, direction: latestState.brief.direction, accepted, rejected, feedback, sequence });
            const requestId = crypto.randomUUID();
            const batch={id:progress.batchId,position:progress.completed+1};
            // This endpoint sends a textual prompt and plan, not selected image bytes.
            // Aggregated signals may inform that prompt but do not prove asset attribution.
            const pending={projectId:props.projectId,requestId,sequence,batchId:batch.id,position:batch.position,conversationId:props.conversationId??'references',creationContext:{postContext:props.conversationId&&props.conversationId!=='references'?postContext(latestState,props.conversationId):{objective:'',message:'',action:''},references:[]}};
            const marker=JSON.stringify(pending);
            if (!markBeforeDispatch(localStorage,pendingKey,marker,()=>active && !cancel.signal.aborted && current.current.enabled && current.current.isAuthenticated() && current.current.hasApiKey && sameCredential() && current.current.getApiKey() === apiKey)) return;
            setPhase('generating');setCountdown(null);setStatus(`Explorando caminho visual ${sequence + 1}…`);
            setRequestProgress({requestId,position:batch.position,total:BATCH_SIZE,startedAt:Date.now()});
            dispatched = true;
            let response:Response,result:z.infer<typeof responseSchema>;
            try {
              response = await fetch("/api/studio/explorations", { method: "POST", headers: { "content-type": "application/json", ...(source === "byok" ? {"x-compor-openai-key": apiKey} : {}), "x-compor-exploration-request-id": requestId }, body: JSON.stringify({ projectId: props.projectId, requestId, prompt,plan:{composition,contrast},batch }), signal: cancel.signal });
              result = responseSchema.parse(await response.json());
            } finally {
              setRequestProgress(value=>value?.requestId===requestId?null:value);
            }
            dispatched = false;
            if ([400,403,404,413,503].includes(response.status) && result.status === "not_started" && result.requestId === requestId && result.retryAutomatically === false) {
              if (localStorage.getItem(pendingKey) !== marker) { stop("O resultado da exploração não foi confirmado. A sequência foi interrompida."); return; }
              // No server reservation exists to query later. Preserve this
              // correlated response under the dispatch's original account,
              // project, conversation and source, without settling a stopped view.
              const saved=pendingSchema.parse({...pending,notStartedReceipt:{status:'not_started',httpStatus:response.status,requestId,userId:props.userId,credentialSource:source,retryAutomatically:false}});
              localStorage.setItem(pendingKey,JSON.stringify(saved));
              if(!active||!sameCredential())return;
              localStorage.setItem(notStartedKey, "1");
              localStorage.removeItem(pendingKey);
              stop("Não foi possível iniciar a exploração. Verifique a conexão e retome quando estiver pronto.");
              return;
            }
            // Aborting a request is not guaranteed to win the race with its
            // response. Other late results still require server reconciliation.
            if(!active||!sameCredential())return;
            if (((response.status===200&&result.qualityReason)||response.status===409) && result.status === "quality_held" && result.requestId === requestId && result.retryAutomatically === false) {
              if (localStorage.getItem(pendingKey) !== marker) { stop("O resultado da exploração não foi confirmado. A sequência foi interrompida."); return; }
              localStorage.setItem(qualityHeldKey(props.userId),requestId);
              localStorage.removeItem(pendingKey);
              stop(qualityHeldMessage);
              return;
            }
            if ((response.status === 401 || response.status === 409) && result.status === "rejected" && result.requestId === requestId && result.retryAutomatically === false) {
              if (localStorage.getItem(pendingKey) !== marker) { stop("O resultado da exploração não foi confirmado. A sequência foi interrompida."); return; }
              localStorage.setItem(rejectedKey, "1");
              localStorage.removeItem(pendingKey);
              stop("A chave foi recusada. Corrija a conexão e retome a exploração.");
              return;
            }
            if (response.status === 409 && result.status === "busy" && result.requestId === requestId) {
              localStorage.removeItem(pendingKey);
              if (active) setStatus("Outra geração está em andamento. A exploração aguardará sua conclusão.");
              await waitForTurn(cancel.signal);
              continue;
            }
            if (response.status === 409 && result.status === "blocked" && result.requestId === requestId) {
              localStorage.removeItem(pendingKey);
              stop("Há uma geração anterior com resultado desconhecido. Consulte essa tentativa antes de continuar.");
              return;
            }
            if (response.status === 409 && result.status === "awaiting_feedback" && result.requestId === requestId) {
              localStorage.removeItem(pendingKey);
              progress={...progress,awaitingFeedback:true};
              localStorage.setItem(batchKey(props.projectId),JSON.stringify(progress));
              if(active){setAwaitingFeedback(true);setPhase('idle');setCountdown(null);}
              return;
            }
            if (response.ok && result.status === "failed" && result.requestId === requestId && result.retryAutomatically === false) {
              if (localStorage.getItem(pendingKey) !== marker) { stop("O resultado da exploração não foi confirmado. A sequência foi interrompida."); return; }
              stop(failedMessage);
              return;
            }
            if (!response.ok || result.status !== "completed" || result.requestId !== requestId) { stop("O resultado da exploração não foi confirmado. A sequência foi interrompida."); return; }
            const completedAt=Date.now();
            progress=recordBatchCompletion(progress,pending,completedAt);
            // The visible delay starts only after the completion callback has
            // finished; a slow callback or a pause cannot consume that delay.
            progress=freezeBatchWait(progress,completedAt);
            localStorage.setItem(batchKey(props.projectId),JSON.stringify(progress));
            localStorage.setItem(sequenceKey(props.projectId), String(progress.sequence));
            await current.current.onCompleted?.(requestId,sequence+1,pending.conversationId,pending.creationContext);
            if(!active||!sameCredential())return;
            progress=resumeBatchWait(progress,Date.now());
            localStorage.setItem(batchKey(props.projectId),JSON.stringify(progress));
            localStorage.removeItem(pendingKey);
            setCompleted(value => value + 1);
          }
        });
      } catch {
        if (active && !cancel.signal.aborted) stop("Não foi possível confirmar a exploração. A sequência foi interrompida.");
      }
    }
    const onPageHide = () => { nextBatchApproved.current=false;cancelCurrent(); };
    window.addEventListener("pagehide", onPageHide);
    void run();
    return () => { cancelCurrent(); if (stopCurrent.current === cancelCurrent) stopCurrent.current = null; window.removeEventListener("pagehide", onPageHide); };
  }, [props.userId, props.projectId, props.hasApiKey, props.credentialSource, props.credentialEpoch, props.enabled, ready, paused, blocked, awaitingFeedback, awaitingNextBatch, awaitingAnswer, unresolvedChat]);

  async function resume() {
    if(resumeInFlight.current)return;
    const serial=++resumeSequence.current,source=props.credentialSource??'byok',epoch=props.credentialEpoch??0,scope=props.conversationId;
    const stillCurrent=()=>resumeSequence.current===serial&&current.current.userId===props.userId&&current.current.projectId===props.projectId&&current.current.conversationId===scope&&(current.current.credentialSource??'byok')===source&&(current.current.credentialEpoch??0)===epoch&&current.current.isAuthenticated()&&(current.current.state?pendingSelectionQuestion(current.current.state,scope??'references'):null)===question;
    try { localStorage.removeItem(`compor-exploration-rejected:${props.userId}`); localStorage.removeItem(`compor-exploration-not-started:${props.userId}`); }
    catch { setStatus('Não foi possível retomar. Verifique o armazenamento deste navegador.'); return; }
    if(awaitingFeedback||awaitingNextBatch) {
      resumeInFlight.current=true;setResuming(true);setResumeError(null);
      try {
        const response=await fetch('/api/studio/explorations/resume',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({projectId:props.projectId})});
        const result=resumeSchema.parse(await response.json());
        if(!response.ok||result.status==='blocked')throw Error('blocked');
        if(!stillCurrent()||!current.current.enabled)return;
      } catch {
        if(stillCurrent())setResumeError('Não foi possível retomar. Consulte qualquer geração pendente e tente novamente.');
        return;
      } finally { resumeInFlight.current=false;setResuming(false); }
    }
    if(!stillCurrent())return;
    try { if(question)localStorage.setItem(questionKey,question); localStorage.removeItem(qualityHeldKey(props.userId)); }
    catch { setStatus('Não foi possível retomar. Verifique o armazenamento deste navegador.');setBlocked(true);return; }
    if(awaitingNextBatch){nextBatchApproved.current=true;setAwaitingNextBatch(false);}
    resumeRequested.current=true;setResumedQuestion(question ? {key:questionKey,id:question} : null);setAwaitingFeedback(false);setBlocked(false);setPaused(false);setPhase('idle');
  }
  const running = props.enabled && !awaitingAnswer && !audienceConflict && !unresolvedChat;
  return { running, status: audienceConflict ? "Escolha qual público usar na faixa de contexto." : awaitingFeedback ? "Aguardando sua decisão sobre as propostas." : awaitingAnswer && !blocked ? "A exploração aguarda sua resposta no chat." : unresolvedChat ? "Há um pedido no chat ainda não confirmado. Consulte essa tentativa antes de explorar." : blocked ? status : paused ? "Exploração pausada." : !props.enabled ? "Exploração disponível na tela de referências." : !props.hasApiKey ? props.canUseAI ? "Aguardando seu pedido para começar." : "Conecte sua IA para explorar." : !ready ? "Aguardando uma ideia no briefing." : status, paused, blocked, parallelBlocked, awaitingFeedback, awaitingNextBatch, awaitingAnswer, resuming, resumeError, completed, progress:running&&!paused&&phase==='generating'?requestProgress:null, phase: running ? phase : 'idle' as const, countdown: running ? countdown : null, pause: () => { resumeSequence.current++;nextBatchApproved.current=false;stopCurrent.current?.(); setPaused(true); setPhase('idle'); setCountdown(null); }, resume };
}
