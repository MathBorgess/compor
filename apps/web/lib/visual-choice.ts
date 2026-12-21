import {visualChoiceSchema,visualHistoryLimit,type StudioState,type VisualChoice} from './studio-domain.ts';
import {changeStudioState,StudioStateError} from './studio-state.ts';
import {postContext,visualSourceIds} from './studio-post-projection.ts';

export type {VisualChoice} from './studio-domain.ts';

export function visualChoiceOf(state:StudioState,conversationId:string):VisualChoice|undefined {
  return state.workflow.visualChoices?.[conversationId]?.at(-1)??undefined;
}

export function setVisualChoice(state:StudioState,conversationId:string,choice:VisualChoice|undefined):StudioState {
  if(conversationId!=='references'&&(!state.drafts.some(draft=>draft.pieceId===conversationId)||
    state.posts[conversationId]?.deleted||state.workflow.referencePieceId===conversationId)){
    throw new StudioStateError('studio_draft_unavailable');
  }
  let current:VisualChoice|null=null;
  if(choice!==undefined){
    const parsed=visualChoiceSchema.safeParse(choice);
    const ids=visualSourceIds(state,conversationId);
    if(!parsed.success||parsed.data.sources.length!==ids.length||
      parsed.data.sources.some((item,index)=>item.id.toLowerCase()!==ids[index])||
      (parsed.data.textMode==='approved'&&parsed.data.approvedText!==postContext(state,conversationId).message.trim())){
      throw new StudioStateError();
    }
    current=parsed.data;
  }
  if(JSON.stringify(visualChoiceOf(state,conversationId)??null)===JSON.stringify(current))return state;
  return changeStudioState(state,next=>{
    const choices=next.workflow.visualChoices??={};
    choices[conversationId]=[...(choices[conversationId]??[null]),current].slice(-visualHistoryLimit);
  });
}

export function canUndoVisualChoice(state:StudioState,conversationId:string):boolean {
  return (state.workflow.visualChoices?.[conversationId]?.length??0)>1;
}

export function undoVisualChoice(state:StudioState,conversationId:string):StudioState {
  if(!canUndoVisualChoice(state,conversationId))return state;
  return changeStudioState(state,next=>{next.workflow.visualChoices?.[conversationId].pop();});
}
