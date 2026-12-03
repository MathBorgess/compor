import {useEffect,useEffectEvent,useRef,useState} from 'react';
import {readStudioImageHold,type ActiveStudioImageHold,type PostAttemptInspection,type StudioPostRecovery} from '../lib/studio-image-hold';

/** Work remains attached to the original request, even when the conversation is hidden. */
export function useComposerAttempt(projectId:string, pieceId:string|undefined, active:boolean, pendingRequestId:string|undefined, authenticatedFetch:typeof fetch) {
  const recoveryRef=useRef<StudioPostRecovery|null>(null);
  const [accountHold,setAccountHold]=useState<ActiveStudioImageHold|null>(null);
  const holdRead=useRef(0);
  const [inspection,setInspection]=useState<{requestId:string;status:PostAttemptInspection|'checking'}|null>(null);
  const inspectionLock=useRef<string|null>(null);
  async function refreshHold(signal?:AbortSignal) {
    const sequence=++holdRead.current;
    const result=await readStudioImageHold(projectId,authenticatedFetch,signal);
    if(signal?.aborted||sequence!==holdRead.current)return null;
    if(result)setAccountHold(result.screen==='none'?null:result);
    return result;
  }
  const readHold=useEffectEvent(refreshHold);
  useEffect(()=>{
    if(!active||!pieceId)return;
    const controller=new AbortController();
    void readHold(controller.signal);
    return ()=>controller.abort();
  },[projectId,pieceId,active,pendingRequestId]);
  const samePost=Boolean(accountHold?.sameProject&&accountHold.pieceId===pieceId&&accountHold.kind!=='references');
  const requestId=samePost?accountHold?.requestId??pendingRequestId:pendingRequestId;
  const status=inspection?.requestId===requestId?inspection?.status:undefined;

  async function inspect() {
    if(!requestId||inspectionLock.current)return;
    const owner=recoveryRef.current;
    if(!owner)return;
    inspectionLock.current=requestId;
    setInspection({requestId,status:'checking'});
    try{
      const result=await owner.inspect(requestId);
      if(recoveryRef.current===owner)setInspection({requestId,status:result});
      if(['completed','failed','quality_held'].includes(result))await refreshHold();
      return result;
    }catch{if(recoveryRef.current===owner)setInspection({requestId,status:'unavailable'});}
    finally{inspectionLock.current=null;}
  }

  return {hold:accountHold,samePost,requestId,status,inspect,refreshHold,recoveryRef};
}
