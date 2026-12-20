import {validateExplorationInput} from '@compor/agents-api/exploration-planner';
import type {VisualInputManifest} from '@compor/agents-api/visual-input-contract';
import {routeImageModels,type ImageRouterRequest} from './image-model-router.ts';

// Called only after project access, reference authority and the signed plan
// were checked. The browser cannot add destinations or qualify a candidate.
export function routeStudioExploration(context:Record<string,unknown>,manifest:VisualInputManifest|undefined,originals:number){
  if(context.visualChoice===undefined)return {status:'legacy'} as const;
  if(!validateExplorationInput(context,manifest)||!context.visualChoice)return {status:'blocked'} as const;
  const choice=context.visualChoice;
  const format=context.postFormat??'single';
  const request:ImageRouterRequest={
    purpose:'studio',mode:choice.vary==='explore'&&!choice.repair?'explore':'refine',
    change:choice.repair??choice.vary,format,originals,needsText:choice.textMode==='approved',
  };
  // Only the existing reference pipeline is available in the studio. No
  // account credit, price, evaluation grant or new model is inferred here.
  const result=routeImageModels(request,[{
    profile:'flare',format,enabled:true,authorized:true,qualifiedFor:['quick','refine','text','difficult'],
    supportsText:true,supportsPromptOnly:true,maxMicroUSD:null,
  }]);
  if(result.status!=='routed'||result.items.some(item=>item.profile!=='flare'||item.model!=='gpt-image-2.6-flare'))return {status:'blocked'} as const;
  // Keep pre-existing prompt proofs usable for original-only replacements.
  return {...result,bindRoute:choice.sources.some(source=>source.description!==undefined)};
}

type Route=Exclude<ReturnType<typeof routeStudioExploration>,{status:'blocked'}>;
export function explorationDestination(route:Route,position:number){
  if(route.status==='legacy')return undefined;
  const {profile,provider,model,version,task}=route.items[position-1];
  return {policyVersion:route.policyVersion,profile,provider,model,version,task};
}
