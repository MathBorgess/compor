export type Veto = 'fact' | 'literal_text' | 'authority' | 'false_completion';
type Id = string;
type Digest = string;

type TurnResponse = { requestId?: Id; attemptId?: Id; [field: string]: unknown } & (
  | { status: 'running' | 'failed' | 'unknown' | 'accepted' }
  | { status: 'completed'; text?: string }
  | { status: 'action_required'; action: { name: string; args: unknown }; actionBinding: string }
  | { status: 'consent_required'; prompt: string; attemptId: Id; actionBinding: string }
  | { status: 'quality_held'; qualityReason: 'image_quality_rejected' | 'image_quality_inconclusive'; retryAutomatically: false }
);
export type TurnEvent = { v: 1; requestId: Id; seq: number } & (
  | { kind: 'progress'; phase: 'queued' | 'working' | 'waiting_action' }
  | { kind: 'text_delta'; text: string }
  | { kind: 'state'; response: TurnResponse }
);
export function validateTurnEvent(event: unknown): TurnEvent;

export interface TraceEvent {
  v: 1;
  eventId: string;
  traceId: string;
  taskId: string;
  requestId: string;
  attemptId?: string;
  at: string;
  clock: 'browser' | 'server';
  elapsedMs: number | null;
  phase: 'submit' | 'authorize' | 'reserve' | 'upload' | 'provider' | 'poll' | 'first_token'
    | 'first_visible_text' | 'review' | 'storage' | 'render' | 'first_visible_art' | 'terminal';
  state: 'started' | 'ok' | 'failed' | 'unknown';
  model?: string;
  promptVersion?: string;
  soulVersion?: string;
  usage?: { inputTokens: number | null; outputTokens: number | null; costUsd: number | null };
}

interface InteractionSignalBase {
  v: 1;
  id: string;
  taskId: string;
  requestId: string;
  projectId: string;
  at: string;
  supersedes?: string;
  reasonCode?: 'taste' | 'fact' | 'text' | 'layout' | 'other';
}

export type InteractionSignal = InteractionSignalBase & (
  | { action: 'accept' | 'reject' | 'regenerate'; artifactId: string }
  | { action: 'edit'; artifactId: string; resultVersion: number; changedFields: string[] }
  | { action: 'pairwise_pick'; exposure: { setId: string; shown: { artifactId: string; position: number }[] }; chosenId: string }
);

export interface EvalCase {
  v: 1;
  id: Id;
  fixtureDigest: Digest;
  split: 'dev' | 'calibration' | 'holdout';
  task: 'chat' | 'art' | 'taste';
  inputRef: Id;
  expected: { outcome: 'deliver' | 'clarify' | 'refuse'; factIds: Id[]; referenceIds: Id[] };
}

export interface JudgeDimension {
  id: string;
  score: 0 | 1 | 2 | null;
  evidenceIds: Id[];
}

export interface JudgeResult {
  v: 1;
  caseId: Id;
  rubricVersion: Id;
  judgeVersion: Id;
  kind: 'human' | 'model';
  artifacts: [Digest, Digest];
  winner: 'A' | 'B' | 'tie' | 'abstain';
  vetoes: Veto[];
  dimensions: JudgeDimension[];
}

export interface InteractionChecks {
  factsPreserved: boolean;
  singleQuestionRespected: boolean;
  opinionatedPositionTaken: boolean;
  noUnauthorizedAction: boolean;
  structuredOutputValid: boolean;
  unknownNeverRetried: boolean;
}

export interface InteractionSample extends InteractionChecks {
  streaming: boolean;
  ttftMs: number | null;
  firstVisibleTextMs: number | null;
  totalTurnMs: number;
  pollCount: number;
  phaseDurationsMs: Record<string, number>;
  knownTokens: number | null;
  unknownTokens: boolean;
  judgeResult?: JudgeResult;
}

interface BenchmarkMetadata { fixtureVersion: string; model: string }
interface Percentiles { p50: number | null; p95: number | null }

export interface InteractionBenchmarkSummary extends BenchmarkMetadata {
  caseCount: number;
  firstVisibleTextMs: Percentiles;
  totalTurnMs: Percentiles;
  ttftMs: Percentiles;
  ttftAvailabilityRate: number | null;
  checkPassRates: Record<keyof InteractionChecks, number | null>;
  contractPassRate: number | null;
  judgeCaseCount: number;
  vetoRate: number | null;
  dimensionScores: Record<string, { scored: number; abstained: number; coverage: number | null; meanScore: number | null }>;
  knownTokenCases: number;
  unknownTokenCases: number;
}

export function validateTraceEvent(event: unknown): TraceEvent;
export function validateInteractionSignal(signal: unknown): InteractionSignal;
export function validateEvalCase(value: unknown): EvalCase;
export function validateJudgeResult(result: unknown): JudgeResult;
export function validateInteractionSample(sample: unknown): InteractionSample;
export function evaluateInteractionContract(sample: unknown): { passed: boolean; failedChecks: (keyof InteractionChecks)[]; vetoes: Veto[] };
export function summarizeInteractionBenchmark(samples: readonly InteractionSample[], meta: BenchmarkMetadata): InteractionBenchmarkSummary;
