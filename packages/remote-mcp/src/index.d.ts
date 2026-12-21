import type { CampaignStore } from './campaign-direction.js';

export interface Principal { userId: string }
export type Authenticate = (token: string) => Promise<Principal | null>;
export function createSupabaseAuthenticator(options: { url: string; anonKey: string; fetchImpl?: typeof fetch }): Authenticate;
export interface Project { id: string; title: string; created_at: string }
export interface ProjectContext { actor: Principal; token: string }
export interface ProjectStore {
  create(context: ProjectContext, title: string): Promise<Project>;
  list(context: ProjectContext): Promise<Project[]>;
}
export function createSupabaseProjectStore(options: { url: string; anonKey: string; fetchImpl?: typeof fetch }): ProjectStore;
export interface CreativeField { id: string; label: string; value: string; origin: 'user' | 'agent' }
export interface PieceContent { headline: string; price: string; date: string; caption: string; captionOrigin: 'user' | 'agent'; fields?: CreativeField[] }
export interface PieceVersion { project_id: string; piece_id: string; version: number; content: PieceContent; created_at: string }
type CarouselDiagramShape = 'flow' | 'balance' | 'steps' | 'focus';
type CarouselDiagram = CarouselDiagramShape
  | { type: CarouselDiagramShape; labels: string[] }
  | { type: 'contrast' | 'type_scale' | 'orientation'; labels: string[]; sample: string }
  | { type: 'hierarchy' | 'category_split'; labels: string[]; items: string[] }
  | { type: 'readability_matrix' | 'spacing' | 'shape_scale' | 'shape_grouping' };
interface CarouselSlide {
  frameId: string;
  layout: 'hero_bleed' | 'split_horizontal' | 'split_vertical' | 'framed_plate' | 'stat_monument' | 'svg_diagram'
    | 'comparison_dual' | 'bento_grid' | 'artifact_proof' | 'typo_breather' | 'native_serial' | 'cta_closing';
  alt: string; polarity?: 'base' | 'inverted'; diagram?: CarouselDiagram; kicker?: string; listItems?: string[];
  source?: string; accentPhrase?: string; figure?: string; bridge?: 'hairline_thread' | 'color_band_echo'; artSha256?: string;
}
export interface PieceReadMetadata {
  format?: 'single' | 'carousel' | 'collection' | 'story';
  visualInvariants?: string;
  frames?: { id: string; position: number; role: string; headline: string; body: string; visualCue: string; assetId: string | null }[];
  carouselPlan?: { mode: 'editorial_art' | 'native_serial'; tokens?: { light?: string; dark?: string; accent?: string }; slides: CarouselSlide[] };
  carouselRender?: { planSha256: string; frames: { frameId: string; sha256: string; alt: string }[] };
}
export interface ReadablePieceVersion extends PieceVersion { content: PieceContent & PieceReadMetadata }
export interface PieceIdentity { projectId: string; pieceId: string }
export interface PieceSummary extends PieceReadMetadata { pieceId: string; latestVersion: number; headline: string; createdAt: string }
export interface PieceStore {
  listPieces?(context: ProjectContext, input: { projectId: string; after?: string }): Promise<{ pieces: PieceSummary[]; nextCursor: string | null }>;
  save(context: ProjectContext, input: PieceIdentity & { expectedVersion: number; content: PieceContent }): Promise<{ status: 'saved'; version: PieceVersion } | { status: 'conflict'; currentVersion: number; reason?: 'carousel_fields_required' } | { status: 'not_found' }>;
  list(context: ProjectContext, input: PieceIdentity): Promise<ReadablePieceVersion[]>;
}
export function createSupabasePieceStore(options: { url: string; anonKey: string; fetchImpl?: typeof fetch }): PieceStore;
export type ExplorationInput = {projectId:string;requestId:string;prompt:string};
export type ExplorationResult = {status:'completed';requestId:string;imageId:string} | {status:'running'|'unknown'|'busy'|'blocked'|'awaiting_feedback'|'rejected'|'not_started';requestId:string;retryAutomatically:false} | {status:'failed';requestId:string;closureReason:'provider_rejected_400'|'provider_rejected_429'|'result_unknown';providerOutcome:'failure'|'retryable'|'unconfirmed';retryAutomatically:false} | {status:'quality_held';requestId:string;qualityReason?:'image_quality_rejected'|'image_quality_inconclusive';retryAutomatically:false};
export type OnboardingSummary = {needsOnboarding:boolean;nextStep:'connect_provider'|'approve_collections'|'start_soul'|'review_soul_draft'|'ready';connectUrl:string;soulDraft:{version:string;status:'draft'}|null};
export function createRemoteMcpHandler(options?: { authenticate?: Authenticate; projectStore?: ProjectStore; pieceStore?: PieceStore; campaignStore?: CampaignStore; onboarding?:{getStatus(context:ProjectContext):Promise<OnboardingSummary>;startDraft(context:ProjectContext):Promise<OnboardingSummary>}; exploration?:(context:ProjectContext,input:ExplorationInput,key:string)=>Promise<ExplorationResult>; explorationRead?:(context:ProjectContext,input:{projectId:string;imageId:string})=>Promise<Uint8Array>; explorationResume?:(context:ProjectContext,input:{projectId:string})=>Promise<'resumed'|'not_paused'|'blocked'> }): (request: Request) => Promise<Response>;
