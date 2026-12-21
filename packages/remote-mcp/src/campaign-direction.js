import { z } from 'zod';

const id = z.uuid().transform(value => value.toLowerCase());
const version = z.number().int().min(0).max(2147483647);
const scope = { projectId: id };
const review = z.enum(['approved', 'draft']);
const facts = z.strictObject({
  brand: z.literal('Ateliê Maré'),
  offer: z.literal('Oficina para iniciantes'),
  price: z.literal('R$ 180'),
});
export const campaignTitles = ['Oficina para iniciantes', 'Sua primeira peça em argila', 'Um primeiro encontro com a argila', 'Comece pela argila'];
const title = z.enum(campaignTitles);
const choice = z.enum(['A', 'B', 'C']);
const workspace = z.strictObject({
  choice, font: z.enum(['suggested', 'selected', 'cleared']), title, undoTitle: title.nullable(),
});
const action = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('choose'), choice }),
  z.strictObject({ kind: z.literal('font'), status: z.enum(['selected', 'cleared']) }),
  z.strictObject({ kind: z.literal('title'), title }),
  z.strictObject({ kind: z.literal('undo') }),
]);
export const campaignRequestSchema = z.discriminatedUnion('op', [
  z.strictObject({ ...scope, op: z.literal('read') }),
  z.strictObject({ ...scope, op: z.literal('history') }),
  z.strictObject({ ...scope, op: z.literal('receipt'), commandId: id }),
  z.strictObject({
    ...scope, op: z.literal('review_contract'), commandId: id, expectedVersion: version.max(2147483646),
    facts, review, action: action.optional(),
  }),
]);

const contract = z.strictObject({
  facts, review, workspace: workspace.optional(),
  omissions: z.tuple([z.literal('date'), z.literal('time'), z.literal('location'), z.literal('spots')]),
  conflicts: z.strictObject({ hierarchyDate: z.literal('omit_date'), counterexampleCrop: z.literal('preserve_rim') }),
});
const resultSchema = z.discriminatedUnion('status', [
  z.strictObject({ status: z.literal('found'), ...scope, version: version.min(1), contract }),
  z.strictObject({ status: z.literal('history'), ...scope, revisions: z.array(z.strictObject({ version: version.min(1), contract })).max(30) }),
  z.strictObject({ status: z.literal('applied'), ...scope, commandId: id, version: version.min(1), contract }),
  z.strictObject({ status: z.literal('conflict'), currentVersion: version }),
  ...['absent', 'command_conflict', 'invalid', 'not_found', 'revoked'].map(status => z.strictObject({ status: z.literal(status) })),
]);

export function createSupabaseCampaignStore({ url, anonKey, fetchImpl = fetch }) {
  const base = new URL(url);
  if (base.protocol !== 'https:' || base.origin + '/' !== base.href || !anonKey?.trim()) throw Error('campaign_unavailable');
  const endpoint = new URL('/rest/v1/rpc/execute_campaign_direction', base);
  return {
    async execute(context, input) {
      const request = campaignRequestSchema.parse(input);
      const { projectId, ...operation } = request;
      const response = await fetchImpl(endpoint, {
        method: 'POST', headers: { apikey: anonKey, authorization: `Bearer ${context.token}`, 'content-type': 'application/json' },
        body: JSON.stringify({ p_project_id: projectId, p_operation: operation }),
        redirect: 'error', signal: AbortSignal.timeout(5000),
      });
      if (!response.ok) throw Error('campaign_unavailable');
      const result = resultSchema.parse(await response.json());
      if (('projectId' in result && result.projectId !== projectId) ||
          (result.status === 'found' && request.op !== 'read') ||
          (result.status === 'history' && request.op !== 'history') ||
          (result.status === 'applied' && (request.op === 'read' || request.op === 'history' || result.commandId !== request.commandId ||
            (request.op === 'review_contract' && (result.version !== request.expectedVersion + 1 || result.contract.review !== request.review)))))
        throw Error('campaign_unavailable');
      return result;
    },
  };
}
