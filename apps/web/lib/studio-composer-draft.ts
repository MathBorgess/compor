import type {StudioReference, StudioState} from './studio-domain';
import {postNameSchema, type PostRecord} from './post-catalog';
import {changeStudioState} from './studio-state';
import {createStudioPost} from './studio-post-client';
import {listStudioVersions} from './studio-piece-client';

type ComposerDraftPort = {
  getState: () => StudioState;
  change: (update: (state:StudioState) => StudioState) => StudioState | null;
  flush: () => Promise<void>;
  isActive: () => boolean;
  fetchApi: typeof fetch;
  lock: {current:boolean};
  onCreated: (post:PostRecord) => void;
};

export function stageComposerReference(state:StudioState, pieceId:string, reference?:StudioReference) {
  return changeStudioState(state,next=>{
    const composer=next.posts[pieceId]?.composer;
    if(!composer)throw Error('studio_draft_unavailable');
    if(reference)composer.pendingReference=reference;
    else delete composer.pendingReference;
  });
}

/** Check the old ID first after uncertainty. A separate explicit gesture may retry the same write. */
export async function confirmComposerDraft(port:ComposerDraftPort, pieceId:string, operation:'save'|'check'='save') {
  const {projectId,posts}=port.getState(), post=posts[pieceId];
  if(!post?.composer||post.deleted)return false;
  if(post.prepared)return true;
  const name=postNameSchema.safeParse(post.composer.pendingName??post.name);
  if(port.lock.current||!port.isActive()||!name.success)return false;
  if(operation==='save'&&post.composer.pendingName&&!post.composer.checkedMissing)return false;

  port.lock.current=true;
  try {
    if(operation==='save'){
      if(!port.change(state=>changeStudioState(state,next=>{
        const composer=next.posts[pieceId].composer!;
        composer.pendingName=name.data;
        delete composer.checkedMissing;
      })))return false;
      await port.flush();
    }
    if(!port.isActive()||port.getState().selection?.pieceId!==pieceId)return false;
    const result=operation==='check'
      ? (await listStudioVersions(projectId,port.fetchApi)).posts.find(item=>item.pieceId===pieceId)
      : await createStudioPost({projectId,pieceId,name:name.data},port.fetchApi);
    if(!port.isActive())return false;
    if(result&&(result.deleted||result.name!==name.data))return false;
    if(!port.change(state=>changeStudioState(state,next=>{
      const current=next.posts[pieceId];
      if(!current?.composer||current.deleted||current.composer.pendingName!==name.data)return;
      if(result){
        current.prepared=true;
        delete current.composer.pendingName;
        delete current.composer.checkedMissing;
      }else current.composer.checkedMissing=true;
    })))return false;
    await port.flush();
    if(!result)return false;
    port.onCreated(result);
    return port.isActive()&&port.getState().selection?.pieceId===pieceId;
  }catch{return false;}
  finally{port.lock.current=false;}
}
