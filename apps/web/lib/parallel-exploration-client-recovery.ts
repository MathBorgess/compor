import {inspectStudioAttempts} from './studio-attempts.ts';
import {createParallelExplorationClient} from './parallel-exploration-client.ts';
import type {createParallelJournalStore,ParallelJournal,ParallelPreparation} from './parallel-exploration-journal.ts';
import {observeWithinDeadline} from './parallel-exploration-observer.ts';
import {PARALLEL_WAIT_MS,type ParallelGates} from './parallel-exploration-progress.ts';

export async function inspectSavedPreparation(projectId:string,saved:ParallelPreparation,signal?:AbortSignal){
  if(!saved.intentId)return null;
  const {batchId,intentId}=saved;
  const reference=(await inspectStudioAttempts({projectId,batchId,intentId},signal))?.references;
  if(!reference||reference.status==='unverified'||reference.projectId!==saved.projectId||
    reference.conversationId!==saved.conversationId||reference.batchId!==batchId||reference.intentId!==intentId)return null;
  return reference;
}

/** A post needs a confirmed pause, never a new batch, archival or an elapsed wait. */
export async function inspectSavedPause(projectId:string,saved:ParallelPreparation,store:ReturnType<typeof createParallelJournalStore>,journal:ParallelJournal|null){
  const source=await inspectSavedPreparation(projectId,saved);
  if(!source)return null;
  if(source.status!=='archivable'&&source.status!=='completed')return 'unconfirmed';
  if(journal?.replacements?.length||journal?.progress.children.some(item=>item.status==='unknown')||
    source.status==='archivable'&&journal?.progress.children.some(item=>item.status!=='unconfirmed')||
    source.status==='completed'&&(!journal||journal.intentId!==saved.intentId))return 'unconfirmed';
  const {userId,batchId}=saved,latest=await store.loadPreparation(userId);
  if(latest?.revision!==saved.revision||latest.intentId!==saved.intentId||latest.batchId!==saved.batchId||
    latest.planRequestId!==saved.planRequestId||latest.projectId!==saved.projectId||latest.conversationId!==saved.conversationId||
    journal&&(await store.load({userId,batchId,projectId:saved.projectId}))?.revision!==journal.revision)return 'unconfirmed';
  return source.status==='archivable'?'revoked':'idle';
}

type Options={
  projectId:string;
  saved:ParallelPreparation;
  store:ReturnType<typeof createParallelJournalStore>;
  valid:()=>boolean;
  signal:AbortSignal;
  sleep:(ms:number)=>Promise<void>;
  onWait:(seconds:number)=>void;
};

/** Called only under the account lock for a fresh gesture. No provider calls,
 * new authority, retries or reliance on a cached inspection from the panel. */
export async function archiveBeforeNewBatch({projectId,saved,store,valid,signal,sleep,onWait}:Options){
  if(!valid()||!saved.intentId||!['planning','planned','executing'].includes(saved.stage))return false;
  const scope={userId:saved.userId,projectId:saved.projectId,batchId:saved.batchId};
  const reference=await observeWithinDeadline(deadline=>inspectSavedPreparation(projectId,saved,AbortSignal.any([signal,deadline])));
  if(!valid())return false;
  if(reference?.status==='archivable'){
    await store.archiveTerminalPreparation(scope,saved.revision,{revokedIntentId:saved.intentId,planRequestId:saved.planRequestId});
    return true;
  }
  if(saved.stage!=='executing'||reference?.status!=='completed')return false;

  const client=createParallelExplorationClient({store,canInspect:valid});
  const {snapshot,journal}=await observeWithinDeadline(deadline=>client.readBatch(saved,AbortSignal.any([signal,deadline])));
  if(!valid()||snapshot.state!=='completed'||snapshot.images.some(item=>item.status!=='completed')||
    journal.replacements?.length||journal.progress.children.some(item=>item.status!=='running'&&item.status!=='unconfirmed'))return false;

  // No local confirmation was observed. Commit receipts and archive together
  // only after a visible interval. Loss of visibility cancels this gesture.
  const confirmedAt=Date.now(),end=confirmedAt+PARALLEL_WAIT_MS;
  while(valid()&&Date.now()<end){
    const remaining=end-Date.now();
    onWait(Math.ceil(remaining/1000));
    await sleep(Math.min(1000,remaining));
  }
  if(!valid())return false;
  const gates:ParallelGates={visible:true,sessionActive:true,originalCredential:true,generationAllowed:true,questionResolved:true,feedbackAllowed:true,noOtherPending:true};
  await store.retireCompleted(scope,saved.revision,Date.now(),gates,{revision:journal.revision,confirmedAt,images:snapshot.images});
  return true;
}
