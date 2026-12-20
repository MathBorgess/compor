import {explorationImageOutcomes} from './exploration-image-outcome.ts';
import * as z from './schema.ts';
import {explorationCandidateSchema,type StudioState} from './studio-domain.ts';
import {getCurrentDraft,changeStudioState,StudioStateError} from './studio-state.ts';
import {freezeCreationContext} from './studio-post-context.ts';
import type {createStudioStorage} from './studio-storage.ts';

type Candidate=z.infer<typeof explorationCandidateSchema>;
type Repository=Pick<ReturnType<typeof createStudioStorage>,'getDraftAsset'|'putDraftAsset'>;
const listing=z.object({images:z.array(z.object({id:z.uuid(),project_id:z.uuid(),state:z.enum(explorationImageOutcomes),ordinal:z.number().check(z.int()).check(z.positive())})).check(z.maxLength(100)),nextBeforeOrdinal:z.optional(z.nullable(z.number().check(z.int()).check(z.positive())))});

export async function confirmedExploration(projectId:string,imageId:string,fetcher:typeof fetch=fetch,expectedOrdinal?:number):Promise<Candidate> {
  let cursor=expectedOrdinal===undefined?undefined:expectedOrdinal+1;
  for(;;){
    const response=await fetcher(`/api/studio/explorations?${new URLSearchParams({projectId,...(cursor===undefined?{}:{beforeOrdinal:String(cursor)})})}`,{cache:'no-store'});
    if(!response.ok)throw Error('exploration_unavailable');
    const page=listing.parse(await response.json());
    if(page.images.some(item=>item.project_id!==projectId||cursor!==undefined&&item.ordinal>=cursor))throw Error('exploration_unconfirmed');
    const row=page.images.find(item=>item.id===imageId);
    if(row){if(row.state!=='completed'||expectedOrdinal!==undefined&&row.ordinal!==expectedOrdinal)throw Error('exploration_unconfirmed');return {imageId:row.id,ordinal:row.ordinal};}
    if(expectedOrdinal!==undefined||page.nextBeforeOrdinal==null)throw Error('exploration_unconfirmed');
    if(cursor!==undefined&&page.nextBeforeOrdinal>=cursor)throw Error('exploration_unconfirmed');
    cursor=page.nextBeforeOrdinal;
  }
}

function checkScope(state:StudioState,conversationId:string) {
  if(conversationId!=='references'&&(!state.drafts.some(draft=>draft.pieceId===conversationId)||state.posts[conversationId]?.deleted)){
    throw new StudioStateError('studio_draft_unavailable');
  }
}
function sameCandidate(a:Candidate|undefined,b:Candidate) {
  return a?.imageId===b.imageId&&a.ordinal===b.ordinal;
}
function candidateFor(state:StudioState,conversationId:string) {
  return state.workflow.explorationSelections?.[conversationId]?.preferred??state.workflow.latestExplorations?.[conversationId];
}

/** Keep the provenance of the three most recent completions even if the
 * highest ordinal was received first. An explicit choice survives later batches. */
export function recordCompletedExploration(state:StudioState,conversationId:string,candidate:Candidate) {
  checkScope(state,conversationId);
  const value=explorationCandidateSchema.parse(candidate);
  const latest=state.workflow.latestExplorations?.[conversationId];
  const selection=state.workflow.explorationSelections?.[conversationId];
  if(sameCandidate(latest,value)||selection?.previous.some(item=>sameCandidate(item,value)))return state;
  const newest=!latest||latest.ordinal<value.ordinal;
  const older=newest?latest:value;
  if(!newest&&!older?.creationContext)return state;
  return changeStudioState(state,next=>{
    if(newest)next.workflow.latestExplorations={...next.workflow.latestExplorations,[conversationId]:value};
    if(older?.creationContext){
      const choices=next.workflow.explorationSelections??={};
      const entry=choices[conversationId]??={previous:[]};
      entry.previous=[older,...entry.previous].sort((a,b)=>b.ordinal-a.ordinal).slice(0,2);
    }
  });
}

/** The caller has read a completed receipt. This records intent only.
 * Reconfirm the exact project, image and ordinal before copying any bytes. */
export function preferExploration(state:StudioState,conversationId:string,imageId:string,ordinal:number):StudioState {
  checkScope(state,conversationId);
  const chosen=explorationCandidateSchema.parse({imageId,ordinal});
  const selection=state.workflow.explorationSelections?.[conversationId];
  if(sameCandidate(selection?.preferred,chosen))return state;
  const latest=state.workflow.latestExplorations?.[conversationId];
  const known=[latest,...selection?.previous??[]].find(item=>sameCandidate(item,chosen));
  return changeStudioState(state,next=>{
    const choices=next.workflow.explorationSelections??={};
    const entry=choices[conversationId]??={previous:[]};
    entry.preferred=known??chosen;
    // A confirmed image can be chosen in the gallery after local history loss.
    if(!latest)next.workflow.latestExplorations={...next.workflow.latestExplorations,[conversationId]:chosen};
  });
}
function eligible(state:StudioState,conversationId:string) {
  const draft=getCurrentDraft(state);
  if(!draft||draft.pieceId===state.workflow.referencePieceId||draft.baseVersion!==0||
    draft.expectedLatestVersion!==0||draft.approval.status!=='unapproved'||draft.creationContext||
    (conversationId!=='references'&&conversationId!==draft.pieceId))return false;
  const content=draft.content;
  const formatOnly=state.workflow.explorationSelections?.[conversationId]?.preferred&&
    (content.format==='single'||content.format==='story');
  return (!draft.dirty||formatOnly)&&(!content.format||formatOnly)&&
    !state.drafts.some(item=>item.pieceId===draft.pieceId&&item.baseVersion>0)&&
    !state.marks.some(item=>item.pieceId===draft.pieceId)&&
    !content.fields?.length&&!content.frames&&!content.carouselPlan&&!content.carouselRender&&
    ![content.headline,content.price,content.date,content.caption,content.visualInvariants].some(value=>value?.trim());
}
/** Reads completed bytes only. The conditional IDB insert preserves an upload from another tab. */
export async function prepareExplorationDraft({conversationId,getState,change,flush,storage,fetcher=fetch}:{conversationId:string;getState:()=>StudioState;change:(reducer:(state:StudioState)=>StudioState)=>StudioState|null;flush:()=>Promise<void>;storage:Repository;fetcher?:typeof fetch}):Promise<'retained'|'preserved'|'none'> {
  const initial=getState(),draft=getCurrentDraft(initial),candidate=candidateFor(initial,conversationId);
  if(!candidate)return 'none';
  if(!draft||!eligible(initial,conversationId))return 'preserved';
  const scope={userId:initial.userId,projectId:initial.projectId},address={pieceId:draft.pieceId,baseVersion:0,kind:'base' as const};
  if(await storage.getDraftAsset(scope,address))return 'preserved';
  await confirmedExploration(scope.projectId,candidate.imageId,fetcher,candidate.ordinal);
  const image=await fetcher(`/api/studio/explorations/image?${new URLSearchParams({projectId:scope.projectId,imageId:candidate.imageId})}`,{cache:'no-store'});
  if(!image.ok)throw Error('exploration_image_unavailable');
  const file=await image.blob();
  if(file.type!=='image/png'||!file.size||file.size>8*1024*1024)throw Error('exploration_image_invalid');
  const current=getState();
  if(current.userId!==scope.userId||current.projectId!==scope.projectId||current.selection?.pieceId!==draft.pieceId||!eligible(current,conversationId))return 'preserved';
  if(!sameCandidate(candidateFor(current,conversationId),candidate))throw Error('exploration_changed');
  await flush();
  const saved=getState();
  if(saved.revision!==current.revision||saved.userId!==scope.userId||saved.projectId!==scope.projectId||saved.selection?.pieceId!==draft.pieceId)throw Error('exploration_changed');
  try {await storage.putDraftAsset({...scope,...address,file,ifAbsent:true,expectedRevision:current.revision});}
  catch(error) {if(error instanceof Error&&'code' in error&&error.code==='studio_draft_asset_exists')return 'preserved';throw error;}
  // Attribute only inputs from the chosen candidate's frozen request.
  // Keep the legacy latest-image handoff independent of reference selection.
  const context=candidate.creationContext;
  const chosen=initial.workflow.explorationSelections?.[conversationId]?.preferred;
  const after=getState();
  if(after.userId===scope.userId&&after.projectId===scope.projectId&&after.selection?.pieceId===draft.pieceId){
    change(state=>freezeCreationContext(state,draft.pieceId,0,{
      postContext:context?.postContext??{objective:'',message:'',action:''},
      references:chosen ? context?.references.filter(reference=>reference.source)??[] : [],
      explorationSource:{imageId:candidate.imageId,ordinal:candidate.ordinal,projectId:scope.projectId,conversationId},
    }));
  }
  await flush();
  return 'retained';
}
