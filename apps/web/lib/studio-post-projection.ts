import {parseDirection} from './studio-direction.ts';
import type {CreativeCriterion,CreativeDecision,PostContext,PostFormat,StudioReference,StudioState} from './studio-domain.ts';
import {clampFrameCount} from './studio-post-formats.ts';

export const emptyPostSettings=()=>({name:'',deleted:false,prepared:true,format:'single' as PostFormat,targetFrameCount:1,direction:{criteria:[] as CreativeCriterion[],decisions:[] as CreativeDecision[]},objective:'',message:'',action:'',referenceIds:[] as string[],excludedReferenceIds:[] as string[]});
export function postContext(state:StudioState,pieceId:string):PostContext {
  const post=state.posts[pieceId]??emptyPostSettings();
  return {objective:post.objective,message:post.message,action:post.action};
}
export function postFormatOf(state:StudioState,pieceId?:string|null):PostFormat {
  if(!pieceId)return 'single';
  const post=state.posts[pieceId];
  if(post?.format)return post.format;
  const draft=state.drafts.find(item=>item.pieceId===pieceId);
  return draft?.content.format??'single';
}
export function postTargetFrameCountOf(state:StudioState,pieceId?:string|null):number {
  const format=postFormatOf(state,pieceId);
  const stored=pieceId?state.posts[pieceId]?.targetFrameCount:undefined;
  return clampFrameCount(format,stored);
}
export function effectiveReferences(state:StudioState,scope?:string):StudioReference[] {
  if(scope===undefined)return state.references;
  const post=state.posts[scope];
  const ids=new Set(scope==='references'?state.projectReferenceIds:[...state.projectReferenceIds.filter(id=>!post?.excludedReferenceIds.includes(id)),...post?.referenceIds??[]]);
  return state.references.filter(reference=>ids.has(reference.id));
}
/** Read-only projection. Reducers and persistence always receive the canonical state. */
export function conversationDirection(state:StudioState,scope?:string) {
  const local=scope&&scope!=='references'?state.posts[scope]?.direction:undefined;
  if(!local)return state.direction;
  const localIds=new Set(local.criteria.map(item=>item.id));
  return {criteria:[...state.direction.criteria.filter(item=>!localIds.has(item.id)),...local.criteria],decisions:[...state.direction.decisions.filter(item=>!localIds.has(item.criterionId)),...local.decisions]};
}
export function conversationContext(state:StudioState,scope?:string) {
  return {...state,direction:conversationDirection(state,scope),referenceScope:scope,references:effectiveReferences(state,scope),brief:{...state.brief,action:scope&&scope!=='references'?postContext(state,scope).action:''}};
}
export function validatePostSettings(state:StudioState) {
  const ids=new Set(state.references.map(reference=>reference.id));
  const validIds=(values:string[])=>new Set(values).size===values.length&&values.every(id=>ids.has(id));
  return validIds(state.projectReferenceIds)&&Object.entries(state.posts).every(([id,post])=>state.drafts.some(draft=>draft.pieceId===id)&&Boolean(parseDirection(post.direction))&&Boolean(parseDirection(conversationDirection(state,id)))&&validIds(post.referenceIds)&&validIds(post.excludedReferenceIds)&&[post.objective,post.message,post.action].every(value=>!/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]|sk-[^\s]+/i.test(value)));
}

/** Same selection and ordering as prepareSelectedVisualCandidates. A legacy
 * attachment without provenance isn't an eligible visual input. */
export function visualSourceIds(state:StudioState,scope:string) {
  return effectiveReferences(state,scope).filter(item=>item.source).map(item=>item.id.toLowerCase());
}

/** Called on a freshly parsed copy only. Apply changes to every undo entry so
 * reattaching a source or restoring old copy cannot revive a prior instruction. */
export function reconcileVisualChoices(state:StudioState) {
  const choices=state.workflow.visualChoices;
  if(!choices)return;
  for(const [scope,history] of Object.entries(choices)){
    const ids=visualSourceIds(state,scope);
    if(!ids.length||state.posts[scope]?.deleted){
      delete choices[scope];
      continue;
    }
    const message=postContext(state,scope).message.trim();
    const next:typeof history=[];
    for(const entry of history){
      if(entry){
        // A correction belongs to the selected anchors, including in undo history.
        if(entry.sources.some(source=>source.aspect!=='inspiration'&&!ids.includes(source.id.toLowerCase())))delete entry.repair;
        const aspects=new Map(entry.sources.map(source=>[source.id.toLowerCase(),source.aspect]));
        entry.sources=ids.map(id=>({id,aspect:aspects.get(id)??'inspiration'}));
        if(entry.sources.every(source=>source.aspect==='inspiration'))entry.vary='explore';
        if(entry.textMode==='approved'&&entry.approvedText!==message){
          entry.textMode='none';
          delete entry.approvedText;
        }
      }
      if(!next.length||JSON.stringify(next.at(-1))!==JSON.stringify(entry))next.push(entry);
    }
    if(next.length===1&&next[0]===null)delete choices[scope];
    else choices[scope]=next;
  }
  if(!Object.keys(choices).length)delete state.workflow.visualChoices;
}
