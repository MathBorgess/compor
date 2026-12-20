import {inspectStudioAttempts,closeUnsubmittedStudioAttempt} from '../lib/studio-attempts';
import {useEffect,useEffectEvent,useRef,useState,type RefObject} from 'react';
import {settleAdjustment} from '../lib/studio-state';
import type {PostAttemptInspection,StudioPostRecovery} from '../lib/studio-image-hold';
import type {useStudioState} from './use-studio-state';
import {uuid} from './studio-ui-types';

export type PostEvidence=NonNullable<NonNullable<Awaited<ReturnType<typeof inspectStudioAttempts>>>['post']>;
export type PostController=StudioPostRecovery & {
  resume:(id:string)=>void;
  recover:(post:PostEvidence)=>Promise<boolean>;
};
export type PostRecoveryOptions={
  userId:string;
  session:ReturnType<typeof useStudioState>;
  isActive:()=>boolean;
  projects:readonly {id:string;title:string}[];
};
export async function inspectPost(projectId:string,requestId:string,signal?:AbortSignal) {
  const post=(await inspectStudioAttempts({projectId,requestId},signal))?.post;
  return post?.requestId===requestId?post:null;
}

type Blocker={post:PostEvidence|null;error?:string};
export const storedHint=(user:string,project:string,piece:string,version:number)=>`compor-stored-image:${user}:${project}:${piece}:${version}`;
const closedHint=(user:string,project:string,id:string)=>`compor-closed-image:${user}:${project}:${id}`;
const deliveryHint=(user:string,project:string)=>`compor-image-delivery:${user}:${project}`;
/** Legacy markers identify a request, never the owner, destination or outcome. */
export function usePostRecovery(projectId:string,pieceId:string|undefined,controller:RefObject<PostController|null>,{userId,session,isActive,projects}:PostRecoveryOptions) {
  const marker=`compor-image-submission:${userId}`;
  const delivery=deliveryHint(userId,projectId);
  const [blocker,setBlocker]=useState<Blocker|null>(null);
  const [closing,setClosing]=useState(false);
  const [retired,setRetired]=useState<{id:string;stored:boolean}>();
  const closeLock=useRef(false);
  const sequence=useRef(0);
  const expected=useRef({userId,projectId,pieceId});
  expected.current={userId,projectId,pieceId};
  const current=()=>isActive()&&expected.current.userId===userId&&expected.current.projectId===projectId&&expected.current.pieceId===pieceId;

  async function retire(origin:string,id:string,stored=false) {
    const hint=closedHint(userId,origin,id);
    // Another project/another tab must obtain its own proof before settling local work.
    localStorage.setItem(hint,'1');
    if(origin===projectId){
      const local=session.get()?.adjustments.find(item=>item.id===id&&item.context.projectId===origin);
      if(local&&!['completed','failed'].includes(local.status)){
        // The local image request is settled. Do not synthesize an agent reply.
        session.change(value=>settleAdjustment(value,{requestId:id,status:stored?'completed':'failed',eventId:crypto.randomUUID()}));
        await session.flush();
      }
      if(!current())return;
      setRetired({id,stored});
      localStorage.removeItem(hint);
      if(localStorage.getItem(delivery)===id)localStorage.removeItem(delivery);
    }
    if(localStorage.getItem(marker)===id)localStorage.removeItem(marker);
  }

  async function closeEarlier(post:PostEvidence,live:()=>boolean) {
    const close=async()=>{
      if(!live()||localStorage.getItem(marker)!==post.requestId)return false;
      return closeUnsubmittedStudioAttempt({projectId:post.projectId,requestId:post.requestId});
    };
    // Use the sender's lock to avoid interrupting a live handoff from another tab.
    const key=`compor-image-target:${userId}:${post.projectId}:${post.requestId}`;
    const confirmed=navigator.locks?await navigator.locks.request(key,{ifAvailable:true},lock=>lock?close():false):await close();
    if(!confirmed||!live())return false;
    await retire(post.projectId,post.requestId);
    return live()&&localStorage.getItem(marker)===null;
  }

  // Only an explicit consultation can poll the original conversation. A
  // pending delivery never grants permission to send another request.
  const checkMarker=async(newPost=false)=>await reconcile(newPost)===true;
  const checkInspection=(id?:string)=>reconcile(false,id);
  async function reconcile(newPost:boolean,inspectId?:string):Promise<boolean|PostAttemptInspection>{
    if(closeLock.current||!current())return false;
    const ticket=++sequence.current;
    const live=()=>ticket===sequence.current&&current();
    try{
      const key=localStorage.getItem(delivery)?delivery:marker;
      const id=localStorage.getItem(key);
      if(id===null){setBlocker(null);return true;}
      const post=uuid(id)?await inspectPost(projectId,id):null;
      if(!live())return false;
      if(localStorage.getItem(key)!==id||key===delivery&&(post?.status!=='stored'||post.projectId!==projectId)){setBlocker({post:null});return false;}
      if(post?.status==='closed'){
        await retire(post.projectId,id);
        if(!live())return false;
        if(!localStorage.getItem(marker)){setBlocker(null);return true;}
        setBlocker({post:null});return false;
      }
      if(newPost&&post?.status==='unsubmitted'&&id!==pending){
        const closed=await closeEarlier(post,live);
        if(live())setBlocker(closed?null:{post:null,error:'Encerramento a confirmar. Consulte o envio anterior antes de continuar.'});
        return closed;
      }
      if(post?.status==='stored'){
        const key=storedHint(userId,post.projectId,post.pieceId,post.version);
        localStorage.setItem(key,id);
        if(localStorage.getItem(key)!==id)throw Error();
        if(post.projectId===projectId&&post.pieceId===pieceId&&controller.current){
          await controller.current.recover(post);
          if(!live())return false;
        }
        if(post.deliveryPending){
          if(post.projectId===projectId){
            setBlocker({post});
            if(id!==inspectId||post.pieceId!==pieceId||pending&&pending!==id||!controller.current)return false;
            // A completed poll can clear the global marker. Keep the project
            // receipt until a fresh SQL read confirms the delivery.
            localStorage.setItem(delivery,id);
            const result=await controller.current.inspect(id,true);
            if(live())await checkMarker();
            return result;
          }
          // A saved file ends the account-wide image hold. Only the source
          // project needs the receipt for the outstanding conversation.
          localStorage.setItem(deliveryHint(userId,post.projectId),id);
          if(localStorage.getItem(marker)===id)localStorage.removeItem(marker);
          const clear=localStorage.getItem(marker)===null;
          setBlocker(clear?null:{post:null});
          return clear;
        }
        // Keep retrieval scoped to its original version. Never re-dispatch this request.
        await retire(post.projectId,id,true);
        const clear=localStorage.getItem(marker)===null;
        setBlocker(clear?null:{post:null});
        return clear;
      }
      setBlocker({post});
    }catch{if(live())setBlocker({post:null});}
    return false;
  }

  async function closeUnsubmitted() {
    const post=blocker?.post;
    if(!current()||!post||post.status!=='unsubmitted'||closeLock.current)return;
    closeLock.current=true;setClosing(true);++sequence.current;
    try{
      if(!await closeEarlier(post,current))throw Error();
      if(current())setBlocker(null);
    }catch{
      if(current())setBlocker({post:null,error:'Encerramento a confirmar. Consulte o envio anterior antes de continuar.'});
    }finally{closeLock.current=false;setClosing(false);}
  }

  const pending=session.state?.adjustments.find(item=>!['completed','failed'].includes(item.status))?.id;
  const recoverClosure=useEffectEvent(async()=>{
    if(!pending)return;
    try{
      if(!localStorage.getItem(closedHint(userId,projectId,pending)))return;
      const post=await inspectPost(projectId,pending);
      if(current()&&post?.projectId===projectId&&(post.status==='closed'||post.status==='stored'&&!post.deliveryPending))await retire(projectId,pending,post.status==='stored');
    }catch{/* Keep the hint and receipt for the next verification. */}
  });
  const version=session.state?.selection?.baseVersion;
  const recoverStored=useEffectEvent(async()=>{
    if(!pieceId||!version)return;
    try{
      const id=localStorage.getItem(storedHint(userId,projectId,pieceId,version));
      if(!uuid(id)||id===localStorage.getItem(marker)||id===localStorage.getItem(delivery))return;
      const post=await inspectPost(projectId,id);
      if(current()&&post?.status==='stored'&&post.projectId===projectId&&post.pieceId===pieceId&&post.version===version)
        await controller.current?.recover(post);
    }catch{/* Retain the reference for the next visit. */}
  });
  useEffect(()=>{void recoverStored();},[userId,projectId,pieceId,version]);
  const recheck=useEffectEvent(checkMarker);
  useEffect(()=>{
    void recoverClosure();
    try{if(localStorage.getItem(delivery))void recheck();}catch{/* Rechecked before sending. */}
    const onChange=(event:StorageEvent)=>{
      if(pending&&event.key===closedHint(userId,projectId,pending)&&event.newValue)void recoverClosure();
      if(event.key===marker&&event.newValue===null)void recheck();
    };
    window.addEventListener('storage',onChange);
    return ()=>window.removeEventListener('storage',onChange);
  },[userId,projectId,pieceId,pending,marker,delivery]);

  const origin=blocker?.post;
  const projectTitle=projects.find(item=>item.id===origin?.projectId)?.title;
  let technical=false;
  if(origin&&origin.status!=='stored'){
    try{
      const value:unknown=JSON.parse(sessionStorage.getItem(`compor-studio-chat:${userId}:${origin.projectId}:conversation:references`)??'null');
      technical=Boolean(value&&typeof value==='object'&&'requestId' in value&&value.requestId===origin.requestId);
    }catch{/* Without a matching hint we only know the project. */}
  }
  return {blocker,closing,retired,closeUnsubmitted,checkMarker,checkInspection,projectTitle,technical,marker};
}
