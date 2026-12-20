import type { z } from 'zod';
import type { ProjectContext } from './index.js';

export type CampaignFacts = { brand: 'Ateliê Maré'; offer: 'Oficina para iniciantes'; price: 'R$ 180' };
export type CampaignContract = {
  facts: CampaignFacts;
  review: 'approved' | 'draft';
  omissions: ['date', 'time', 'location', 'spots'];
  conflicts: { hierarchyDate: 'omit_date'; counterexampleCrop: 'preserve_rim' };
};
export type CampaignRequest = { projectId: string } & (
  { op: 'read' } | { op: 'receipt'; commandId: string } |
  { op: 'review_contract'; commandId: string; expectedVersion: number; facts: CampaignFacts; review: CampaignContract['review'] }
);
export type CampaignResult =
  | { status: 'found'; projectId: string; version: number; contract: CampaignContract }
  | { status: 'applied'; projectId: string; commandId: string; version: number; contract: CampaignContract }
  | { status: 'conflict'; currentVersion: number }
  | { status: 'absent' | 'command_conflict' | 'invalid' | 'not_found' | 'revoked' };
export const campaignRequestSchema: z.ZodType<CampaignRequest>;
export interface CampaignStore { execute(context: ProjectContext, input: CampaignRequest): Promise<CampaignResult> }
export function createSupabaseCampaignStore(options: { url: string; anonKey: string; fetchImpl?: typeof fetch }): CampaignStore;
