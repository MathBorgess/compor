import type {Actor} from './contracts.js';
import type {VisualInputManifest,VisualReferenceImage} from './visual-input-contract.js';
import type {PostFormat} from './creative-skills/index.js';
export type PlannerFact={id:string;label:string;value:string;status:'confirmed'|'pending'|'omitted'};
export type ExplorationVisualChoice={
  version:3;
  intent:'show'|'process'|'invite';
  textMode:'none'|'approved';
  approvedText?:string;
  vary:'explore'|'distance'|'light'|'angle'|'gesture';
  repair?:'hands';
  /** A description binds a text-only choice, never an attachment. */
  sources:Array<{id:string;description?:string;aspect:'subject'|'gesture'|'colors'|'composition'|'light'|'inspiration'}>;
};
export type ExplorationPlannerContext={visualChoice?:ExplorationVisualChoice;idea:string;offer:string;audience:string;goal:string;direction:string;offerFacts:PlannerFact[];accepted:string[];rejected:string[];feedback:Array<{action:'selected'|'rejected'|'comment';comment:string;composition:string;contrast:string}>;postFormat?:PostFormat;brandVoice?:{tone:string;examples:string;avoid:string}};
export type ExplorationPlannerInput={actor:Actor;projectId:string;conversationId:string;batchId:string;requestId:string;context:ExplorationPlannerContext;visualInput?:VisualInputManifest;referenceImages?:readonly VisualReferenceImage[]};
export type VisualAuthorizationInput=Pick<ExplorationPlannerInput,'actor'|'projectId'|'conversationId'> & {visualInput:VisualInputManifest;batchId?:string;requestId?:string;intentId?:string};
export type ExplorationPlanItem={position:number;creativePrompt:string;composition:string;contrast:string;differenceFromOthers:string;prompt:string};
export type ExplorationPlan={version:1;items:ExplorationPlanItem[]}|{version:2;items:ExplorationPlanItem[];referenceIds:string[]};
export type PlannerBindings={digest(value:unknown):string;issue(value:Record<string,unknown>):string;verify(token:unknown):unknown};
export type PlannerRecord={userId:string;projectId:string;conversationId:string;batchId:string;requestId:string;attemptId:string;inputDigest:string;state:'starting'|'running'|'completed'|'failed'|'unknown';binding:string|null};
type DbScope=Pick<ExplorationPlannerInput,'actor'|'projectId'|'conversationId'|'batchId'|'requestId'>;
export interface PlannerStore {
 reserve(input:DbScope & {userId:string;inputDigest:string;completionDigest:string}):Promise<{status:'reserved'|'existing';record:PlannerRecord}|{status:'busy'|'conflict'|'not_found'}>;
 get(input:DbScope):Promise<PlannerRecord|null>;
 bind(input:DbScope & {binding:string;completionSecret:string}):Promise<void>;
 finish(input:DbScope & {state:'completed'|'failed';completionSecret:string}):Promise<void>;
}
export interface PlannerProvider {
 create(input:{scope:{userId:string;projectId:string;conversationId:string;batchId:string;requestId:string};context:ExplorationPlannerContext;visualInput?:VisualInputManifest;referenceImages?:readonly VisualReferenceImage[]}):Promise<{sessionId:string}>;
 get(input:{sessionId:string}):Promise<{status:'running'|'failed'}|{status:'completed';turnId:string;plan:unknown}>;
}
export type PlannerResult={status:'running'|'failed'|'unknown'|'unavailable'|'busy'|'conflict';retryAutomatically:false;requestId?:string}|{status:'completed';retryAutomatically:false;requestId:string;batchId:string;plan:ExplorationPlan;planBinding:string};
export function createExplorationPlannerBindings(options:{secret:Buffer;source:'byok'|'default';apiKey:string}):Readonly<PlannerBindings>;
export function validateExplorationContext(value:unknown):value is ExplorationPlannerContext;
export function validateExplorationInput(context:unknown,visualInput?:unknown):context is ExplorationPlannerContext;
export function validateExplorationPlan(value:unknown,context:ExplorationPlannerContext,visualInput?:VisualInputManifest):ExplorationPlan|null;
export function validateCompletedExplorationPlan(value:unknown,context:ExplorationPlannerContext,visualInput?:VisualInputManifest):value is ExplorationPlan;
export function verifyExplorationPlan(input:{bindings:PlannerBindings;input:ExplorationPlannerInput;plan:ExplorationPlan;token:string}):boolean;
export function createExplorationPlanner(options:{store:PlannerStore;bindings:PlannerBindings;provider:PlannerProvider;authorize:(input:Pick<ExplorationPlannerInput,'actor'|'projectId'|'conversationId'>)=>Promise<boolean>;authorizeVisualInput?:(input:VisualAuthorizationInput)=>Promise<boolean>}):Readonly<{submit(input:ExplorationPlannerInput):Promise<PlannerResult>;poll(input:ExplorationPlannerInput):Promise<PlannerResult>}>;
