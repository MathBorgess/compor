import type {GeneratedSignal} from './generated-feedback-contract.ts';
import {referenceSignalsResponseSchema, type ReferenceSignal} from './reference-exploration-contract.ts';
import type {StudioReference} from './studio-domain.ts';
import {generatedComments,loadStudioFeedback,newest,readGenerated,readSignals,type Feedback,type Hint,type FeedbackResult} from './studio-feedback.ts';

/** Match only explicit, unsuperseded comments to their selected source. */
export function matchReadinessFeedback(projectId:string,references:StudioReference[],generated:GeneratedSignal[],pins:ReferenceSignal[]) {
  const generatedFor=generatedComments(projectId,generated);
  const pinActive=newest(pins);
  const referenceFeedback:Feedback[]=[],accountHints:Hint[]=[];
  for(const reference of references) {
    const source=reference.source;
    if(!source||'kind' in source)referenceFeedback.push(...generatedFor(reference));
    else {
      const matching=pinActive.filter(item=>item.originUrl===source.originUrl&&item.board===source.board&&item.comment.trim());
      const local=matching.find(item=>item.projectId===projectId);
      if(local)referenceFeedback.push({referenceId:reference.id,text:local.comment});
      const other=matching.find(item=>item.projectId!==projectId);
      if(other)accountHints.push({referenceId:reference.id,text:other.comment,projectId:other.projectId,scope:'other_project'});
    }
  }
  return {referenceFeedback:referenceFeedback.slice(0,20),accountHints:accountHints.slice(0,10)};
}

/** Compatibility reader for historical selections. */
export async function loadReadinessFeedback(projectId:string,references:StudioReference[],fetchApi:typeof fetch=fetch,pieceId?:string):Promise<FeedbackResult> {
  if(!references.some(ref=>ref.source&&'originUrl' in ref.source))return loadStudioFeedback(projectId,references,fetchApi,pieceId);
  const [generated,pins]=await Promise.allSettled([
    readGenerated(projectId,pieceId,fetchApi),
    readSignals(projectId,pieceId,fetchApi,'/api/studio/references/signals','account',value=>referenceSignalsResponseSchema.parse(value).signals),
  ]);
  const values=matchReadinessFeedback(projectId,references,generated.status==='fulfilled'?generated.value:[],pins.status==='fulfilled'?pins.value:[]);
  const success=Number(generated.status==='fulfilled')+Number(pins.status==='fulfilled');
  return {...values,availability:success===2?'available':success===1?'partial':'unavailable'};
}
