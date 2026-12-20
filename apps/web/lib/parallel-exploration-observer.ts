import {isReplaceableExplorationOutcome} from './exploration-image-outcome.ts';
import type {BatchSnapshot} from './parallel-exploration-client.ts';
import type {ParallelJournal} from './parallel-exploration-journal.ts';

type Observation={snapshot:BatchSnapshot;journal:ParallelJournal};
type Options={inspect:()=>Promise<Observation>;isActive:()=>boolean;onObservation:(value:Observation)=>void|Promise<void>;onUnavailable:()=>void;sleep:(ms:number)=>Promise<void>;intervalMs:number};

export class ParallelObservationError extends Error {
  constructor(readonly reason:'timeout'|'refused'|'busy'){super(reason);}
}

/** Each phase gets its own clock. Only read requests receive this abort signal. */
export async function observeWithinDeadline<T>(
  run:(signal:AbortSignal,remaining:()=>number)=>Promise<T>,
  now:()=>number=Date.now,
):Promise<T>{
  const controller=new AbortController(),deadline=now()+120_000;
  const error=new ParallelObservationError('timeout');
  const remaining=()=>{
    const ms=deadline-now();
    if(ms<=0||controller.signal.aborted)throw error;
    return ms;
  };
  let timer:ReturnType<typeof setTimeout>|undefined;
  const timeout=new Promise<never>((_,reject)=>{
    timer=setTimeout(()=>{reject(error);controller.abort(error);},120_000);
  });
  try{
    const result=await Promise.race([run(controller.signal,remaining),timeout]);
    remaining();
    return result;
  }finally{clearTimeout(timer);}
}

/** Read-only observation; the in-flight execute command is deliberately not owned here. */
export async function observeParallelBatch({inspect,isActive,onObservation,onUnavailable,sleep,intervalMs}:Options):Promise<void>{
  if(!Number.isSafeInteger(intervalMs)||intervalMs<500||intervalMs>60_000)throw Error('invalid_observation_interval');
  while(isActive()){
    try{
      const value=await inspect();
      if(!isActive())return;
      await onObservation(value);
      if(value.snapshot.images.some(image=>image.status==='unknown')||value.snapshot.images.every(image=>image.status==='completed'||isReplaceableExplorationOutcome(image.status)))return;
    }catch(error){
      if(error instanceof ParallelObservationError)throw error;
      if(!isActive())return;
      onUnavailable();
    }
    if(isActive())await sleep(intervalMs);
  }
}
