import {validateExplorationContext} from '@compor/agents-api/exploration-plan-contract';
import {currentExplorationFeedback} from './current-exploration-feedback.ts';
import type {GeneratedSignal} from './generated-feedback-contract.ts';
import {visualChoiceOf} from './visual-choice.ts';
import {referenceDiscoverySubject} from './studio-project-idea.ts';
import {audienceResolution} from './studio-context.ts';
import type {StudioReference,StudioState} from './studio-domain.ts';
import {postFormatOf} from './studio-post-context.ts';
import {readExplorationSignals,planningCriteria,planningFeedback} from './exploration-feedback.ts';

// Generated images stay in the local selection and never occupy a file slot.
export function parallelVisualReferences(references:StudioReference[]) {
  return references.filter(({source})=>source&&('originUrl' in source||source.kind==='local-upload'));
}

function describeSelection(signals:GeneratedSignal[],projectId:string,pieceId:string|undefined,imageId:string){
  const matches=signals.filter(item=>item.projectId===projectId&&item.pieceId===pieceId&&item.imageId===imageId);
  const [selection]=currentExplorationFeedback(matches,item=>item.imageId,()=>false);
  if(selection?.action!=='selected'||!selection.plan)throw Error('generated_plan_unavailable');
  const description=[selection.plan.composition,selection.plan.contrast].join(' · ').replace(/\s+/g,' ').trim();
  // The shared contract also rejects UUIDs, byte strings and locators.
  if(/\b(?:proposta|imagem|referência|opção|direção|foto)\s*#?\s*[a-z]?\d+\b|\bwww\.|:\/\//iu.test(description)||
    /\b(?:[Pp]roposta|[Ii]magem|[Rr]eferência|[Oo]pção|[Dd]ireção|[Ff]oto)\s+[A-Z]\b|\b[A-Z]\d{2,}\b/u.test(description))throw Error('generated_plan_unavailable');
  return description;
}

function choiceWithPlans(state:StudioState,projectId:string,conversationId:string,signals:GeneratedSignal[]){
  const choice=visualChoiceOf(state,conversationId);
  const references=state.references.filter(ref=>ref.source);
  const described=new Set<string>();
  if(!choice){
    if(references.some(({source})=>source&&'kind' in source&&source.kind==='generated'))throw Error('generated_choice_required');
    return {visualChoice:undefined,described};
  }
  if(choice.sources.length!==references.length)throw Error('generated_choice_required');
  const sources=references.map(({id,source},index)=>{
    const role=choice.sources[index];
    if(!role||role.id!==id.toLowerCase())throw Error('generated_choice_required');
    if(!source||!('kind' in source)||source.kind!=='generated')return role;
    if(state.projectId!==projectId||source.projectId!==projectId)throw Error('generated_plan_unavailable');
    // Account signals can describe an inherited project choice only.
    const pieceId=conversationId==='references'||state.projectReferenceIds.includes(id)?undefined:conversationId;
    const description=describeSelection(signals,projectId,pieceId,source.imageId);
    described.add(source.imageId);
    return {...role,description};
  });
  return {visualChoice:{...choice,sources},described};
}

/** Rebuild the same local and authorized feedback snapshot for planning or explicit replacement. */
export async function parallelExplorationContext(state:StudioState,projectId:string,conversationId:string,idea:string,fetchApi:typeof fetch=fetch,signal?:AbortSignal){
  const {generatedSignals,referenceSignals}=await readExplorationSignals(projectId,conversationId,fetchApi,signal);
  const audience=audienceResolution(state);if(audience.status==='conflict')throw Error('audience_conflict');
  const {visualChoice,described}=choiceWithPlans(state,projectId,conversationId,generatedSignals);
  // Preserve explicit comments without also sending truncated duplicates of the plans.
  const feedback=generatedSignals.filter(item=>!described.has(item.imageId)||item.action==='comment')
    .map(item=>described.has(item.imageId)?{...item,plan:null}:item);
  const format=conversationId!=='references'?postFormatOf(state,conversationId):'single';
  const hasVoice=Boolean(state.brandVoice && (state.brandVoice.tone.trim() || state.brandVoice.examples.trim() || state.brandVoice.avoid.trim()));
  const context={
    idea:referenceDiscoverySubject(state,idea),
    ...(visualChoice?{visualChoice}:{}),
    offer:state.brief.offer,
    audience:audience.value,
    goal:state.brief.action,
    direction:state.brief.direction,
    offerFacts:state.offerFacts??[],
    ...planningCriteria(state.direction),
    feedback:planningFeedback(feedback,referenceSignals),
    ...(format!=='single'?{postFormat:format}:{}),
    ...(hasVoice&&state.brandVoice?{brandVoice:state.brandVoice}:{}),
  };
  if(described.size&&!validateExplorationContext(context))throw Error('generated_plan_unavailable');
  return context;
}
