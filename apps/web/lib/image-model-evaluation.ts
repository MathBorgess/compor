import {createHash} from 'node:crypto';
import {z} from 'zod';
import {parseSelectedVisualInput,visualInputDigest} from '@compor/agents-api/visual-input';
import {validateVisualInputManifest,visualInputMatchesProject} from '@compor/agents-api/visual-input-contract';
import {validateExplorationInput,validateCompletedExplorationPlan} from '@compor/agents-api/exploration-plan-contract';
import {
  imageEvaluationSpec,validateImageEvaluationInput,evaluateImage,
  type ImageEvaluationResult,type ImageEvaluationProfile,
} from '@compor/images-api/evaluation';
import {resolveImageEvaluationCredential,type ImageEvaluationDeps,type ImageEvaluationScope} from './image-evaluation-credential.ts';
import type {Actor} from './agent-auth.ts';

const trial=z.strictObject({
  projectId:z.uuid(),requestId:z.uuid(),position:z.int().min(1).max(3),
  profile:z.enum(['muse','flux','gemini','seedream']),
  context:z.unknown(),plan:z.unknown(),visualInput:z.unknown(),referenceImages:z.unknown(),
});
export type EvaluationReceipt=ImageEvaluationScope&Readonly<{
  profile:ImageEvaluationProfile;model:string;position:number;digest:string;controlDigest:string;
}>;
type Dependencies=Omit<ImageEvaluationDeps,'authorizeEvaluation'>&{
  /** A trusted server checks a confirmed Flare control, exact consent and the
   * cost ceiling, then atomically claims this digest once. No browser grants. */
  reserveTrial:(actor:Actor,receipt:EvaluationReceipt)=>Promise<boolean>;
  finishTrial:(receipt:EvaluationReceipt,outcome:ImageEvaluationResult)=>Promise<void>;
  providerFetch?:typeof fetch;
};
function prepareTrial(raw:unknown){
  const parsed=trial.safeParse(raw);
  if(!parsed.success)return null;
  const {profile,projectId,position,requestId,context,plan,visualInput,referenceImages}=parsed.data;
  if(!validateVisualInputManifest(visualInput)||!validateExplorationInput(context,visualInput)||!context.visualChoice||
    !validateCompletedExplorationPlan(plan,context,visualInput)||plan.version!==2||
    !visualInputMatchesProject(visualInput,projectId)||visualInput.entries.some(entry=>entry.inputOrigin==='generated'))return null;
  const {referenceImages:references}=parseSelectedVisualInput(visualInput,referenceImages,plan.referenceIds);
  const spec=imageEvaluationSpec(profile);
  const input={
    profile,aspectRatio:context.postFormat==='story'?'9:16':'4:5',
    prompt:plan.items[position-1].prompt,authorizeGeneration:true,
    images:references.map(({mime,data})=>({mime,data})),
  };
  const describedOnly=!visualInput.entries.length&&context.visualChoice.sources.some(source=>source.description);
  if((!references.length&&!describedOnly)||!validateImageEvaluationInput(input))return null;
  const {model,provider}=spec;
  const controlDigest=createHash('sha256').update(JSON.stringify({
    version:1,projectId,position,context,plan,manifest:visualInputDigest(visualInput),
  })).digest('hex');
  const digest=createHash('sha256').update(JSON.stringify({controlDigest,profile,provider,model})).digest('hex');
  return {input,receipt:Object.freeze({projectId,requestId,profile,provider,position,digest,controlDigest,model})};
}

/** Server-side dry run for consent and pricing. The digest is not an authorization. */
export function describeImageTrial(raw:unknown):EvaluationReceipt|null{
  try{return prepareTrial(raw)?.receipt??null;}catch{return null;}
}

/** Internal, single-position experiment. No public endpoint, no production
 * routing, and no automatic resubmission after a missing provider receipt. */
export async function runImageModelEvaluation(request:Request,raw:unknown,deps:Dependencies):Promise<ImageEvaluationResult>{
  const invalid={status:'invalid_request',retryAutomatically:false} as const;
  const unknown={status:'unknown',retryAutomatically:false} as const;
  let prepared:ReturnType<typeof prepareTrial>;
  try{prepared=prepareTrial(raw);}catch{return invalid;}
  if(!prepared)return invalid;
  const {input,receipt}=prepared;
  let claimed=false;
  const apiKey=await resolveImageEvaluationCredential(request,receipt,{
    ...deps,authorizeEvaluation:async actor=>{
      claimed=await deps.reserveTrial(actor,receipt)===true;
      return claimed;
    },
  });
  if(!claimed)return invalid;
  let result:ImageEvaluationResult=unknown;
  try{
    if(apiKey&&!request.signal.aborted){
      result=await evaluateImage(input,{
        credential:{provider:receipt.provider,apiKey},fetch:deps.providerFetch,signal:request.signal,
      });
    }else result=invalid;
  }catch{result=unknown;}
  try{await deps.finishTrial(receipt,result);}catch{return unknown;}
  return result;
}
