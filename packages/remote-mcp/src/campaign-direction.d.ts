import type { z } from 'zod';
import type { ProjectContext } from './index.js';

export type CampaignFacts = { brand: 'Ateliê Maré'; offer: 'Oficina para iniciantes'; price: 'R$ 180' };
export const campaignTitles: readonly ['Oficina para iniciantes', 'Sua primeira peça em argila', 'Um primeiro encontro com a argila', 'Comece pela argila'];
export type CampaignTitle = typeof campaignTitles[number];
export type CampaignWorkspace = { imageId?: string; choice: 'A' | 'B' | 'C'; font: 'suggested' | 'selected' | 'cleared'; title: CampaignTitle; undoTitle: CampaignTitle | null };
export type CampaignAction = { kind: 'choose'; choice: CampaignWorkspace['choice'] } |
  { kind: 'font'; status: 'selected' | 'cleared' } | { kind: 'title'; title: CampaignTitle } | { kind: 'undo' };
export type CampaignContract = {
  facts: CampaignFacts;
  review: 'approved' | 'draft';
  omissions: ['date', 'time', 'location', 'spots'];
  conflicts: { hierarchyDate: 'omit_date'; counterexampleCrop: 'preserve_rim' };
  workspace?: CampaignWorkspace;
};
export type CampaignProof = 'poster1' | 'poster2' | 'banner';
export type CampaignMcpRequest = { projectId: string } & (
  { op: 'read' } | { op: 'history' } | { op: 'receipt'; commandId: string } |
  { op: 'proof'; version?: number } | { op: 'approvals'; version: number } |
  { op: 'review_contract'; commandId: string; expectedVersion: number; facts: CampaignFacts; review: CampaignContract['review']; action?: CampaignAction }
);
export type CampaignRequest = CampaignMcpRequest |
  (Omit<Extract<CampaignMcpRequest, {op: 'review_contract'}>, 'action'> & {action: {kind: 'image'; imageId: string}}) |
  { projectId: string; op: 'approve_variant'; expectedVersion: number; proof: CampaignProof };
export type CampaignResult =
  | { status: 'approvals'; projectId: string; version: number; proofs: CampaignProof[] }
  | { status: 'approved_variant'; projectId: string; version: number; proof: CampaignProof }
  | { status: 'found'; projectId: string; version: number; contract: CampaignContract }
  | { status: 'history'; projectId: string; revisions: {version: number; contract: CampaignContract}[] }
  | { status: 'applied'; projectId: string; commandId: string; version: number; contract: CampaignContract }
  | { status: 'conflict'; currentVersion: number }
  | { status: 'absent' | 'command_conflict' | 'invalid' | 'not_found' | 'revoked' };
export const campaignMcpRequestSchema: z.ZodType<CampaignMcpRequest>;
export const campaignRequestSchema: z.ZodType<CampaignRequest>;
export interface CampaignStore { execute(context: ProjectContext, input: CampaignRequest): Promise<CampaignResult> }
export function createSupabaseCampaignStore(options: { url: string; anonKey: string; fetchImpl?: typeof fetch }): CampaignStore;
