import {useEffect,useEffectEvent,useRef,useState} from 'react';
import {readStudioImageHold,type ActiveStudioImageHold,type PostAttemptInspection} from '../lib/studio-image-hold';

import {usePostRecovery,type PostController,type PostRecoveryOptions} from './use-post-recovery';

/** Work remains attached to the original request, even when the conversation is hidden. */
export function useComposerAttempt(projectId:string, pieceId:string|undefined, active:boolean, pendingRequestId:string|undefined, authenticatedFetch:typeof fetch,options:PostRecoveryOptions) {
  const recoveryRef=useRef<PostController|null>(null);
  const recovery=usePostRecovery(projectId,pieceId,recoveryRef,options);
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
  const readHold=useEffectEvent(async(signal:AbortSignal)=>{
    let submission:string|null=null;
    try{submission=localStorage.getItem(recovery.marker);}catch{/* Checked before submitting. */}
    const hold=await refreshHold(signal);
    if(!signal.aborted&&hold?.screen==='none'&&(submission||recovery.blocker))await recovery.checkMarker();
  });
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
      const released=!accountHold||(await refreshHold())?.screen==='none';
      const checked=released?await recovery.checkInspection(requestId):true;
      if(checked!==true){
        if(recoveryRef.current===owner)setInspection({requestId,status:checked||'unknown'});
        return checked||'unknown';
      }
      const current=options.session.get()?.adjustments.find(item=>item.id===requestId);
      if(pendingRequestId===requestId&&(current?.status==='completed'||current?.status==='failed'))return current.status;
      const result=await owner.inspect(requestId);
      if(recoveryRef.current===owner)setInspection({requestId,status:result});
      if(['completed','failed','quality_held'].includes(result))await refreshHold();
      return result;
    }catch{if(recoveryRef.current===owner)setInspection({requestId,status:'unavailable'});}
    finally{inspectionLock.current=null;}
  }

  function resume(){
    if(!requestId||inspectionLock.current||recovery.blocker)return;
    setInspection(null);
    recoveryRef.current?.resume(requestId);
  }
  return {recovery,resume,hold:accountHold,samePost,requestId,status,inspect,refreshHold,recoveryRef};
}
