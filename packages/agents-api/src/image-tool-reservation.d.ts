import type {Actor,AttemptScope,VersionScope,StoreOptions} from './contracts.js';
export type CallScope=AttemptScope & VersionScope & {sessionId:string;turnId:string;callId:string};
export type ImageWaitStatus='ready'|'waiting_priority'|'waiting_planning'|'waiting_exploration'|'waiting_image'|'blocked'|'unverified';
export type ImageQualityReason='image_quality_rejected'|'image_quality_inconclusive';
export type ActiveImageAccountHold = {
  screen: 'running_with_lease' | 'result_unknown';
  projectId: string;
  projectTitle: string;
  sameProject: boolean;
  pieceId?: string;
  postTitle?: string;
  requestId?: string;
  startedAt?: string;
  kind?: 'post' | 'references';
};
export type ImageAccountHold = { screen: 'none' } | ActiveImageAccountHold;
export function isImageQualityReason(value:unknown):value is ImageQualityReason;
export interface ImageReservationStore {
 reserve(input:CallScope):Promise<{id:string;state:'reserved'|'unknown';isNew:boolean}>;
 markUnknown(input:Pick<CallScope,'actor'|'projectId'|'sessionId'|'turnId'|'callId'>):Promise<void>;
 fenceUnsubmitted(input:CallScope):Promise<{status:'fenced'|'unverified'}>;
 getWaitStatus(input:CallScope):Promise<{status:ImageWaitStatus}>;
 confirmClosedAttempt(input:{actor:Actor;projectId:string;requestId:string}):Promise<{status:'confirmed';outcome?:'failed_without_dispatch'|'failed_image_attempt'}|{status:'confirmed';outcome:'quality_held';qualityReason:ImageQualityReason}|{status:'unverified'}>;
 declareConsent(input:{actor:Actor;reservationId:string;confirmed:true}):Promise<{id:string;isNew:boolean}>;
 claimExecution(input:{actor:Actor;reservationId:string;qualityDigest?:string;visualAuthority?:{requestId:string;manifestDigest:string;consentSecret:string|null}}):Promise<{state:'busy'|'blocked'} | {id:string;assetId:string;state:'running'|'unknown'|'completed'|'quality_held'|'failed';isNew:boolean}>;
 holdExecution(input:{actor:Actor;executionId:string;qualitySecret:string;qualityReason:ImageQualityReason}):Promise<void>;
 failExecution?(input:{actor:Actor;executionId:string;executionSecret:string;closureReason:'provider_rejected_400'|'provider_rejected_429'|'result_unknown';providerOutcome:'failure'|'retryable'}):Promise<void>;
 readExecutionClosure?(input:{actor:Actor;executionId:string}):Promise<{closureReason:'provider_rejected_400'|'provider_rejected_429'|'result_unknown';providerOutcome:'failure'|'retryable'|'unconfirmed'}>;
 closeUnconfirmed?(input:{actor:Actor;projectId:string}):Promise<{status:'closed'|'already_closed'}>;
 getAccountHold?(input:{actor:Actor;projectId:string}):Promise<ImageAccountHold>;
 markExecutionUnknown(input:{actor:Actor;executionId:string;executionSecret?:string}):Promise<void>;
 completeExecution(input:{actor:Actor;executionId:string}):Promise<void>;
 claimResultSubmission(input:CallScope & {executionId:string}):Promise<{id:string;assetId:string;state:'sending'|'unknown'|'sent';isNew:boolean}>;
 finishResultSubmission(input:{actor:Actor;submissionId:string;state:'sent'|'unknown'}):Promise<void>;
}
export function createImageToolReservationStore(options:StoreOptions):ImageReservationStore;
