import { z } from 'zod';

const id = z.uuid().transform(value => value.toLowerCase());
const version = z.number().int().min(0).max(2147483647);
const revision = version.min(1);
const proof = z.enum(['poster1', 'poster2', 'banner']);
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
  choice, imageId: id.optional(), font: z.enum(['suggested', 'selected', 'cleared']), title, undoTitle: title.nullable(),
});
const action = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('choose'), choice }),
  z.strictObject({ kind: z.literal('font'), status: z.enum(['selected', 'cleared']) }),
  z.strictObject({ kind: z.literal('title'), title }),
  z.strictObject({ kind: z.literal('undo') }),
]);
const sharedCommands = [
  z.strictObject({ ...scope, op: z.literal('read') }),
  z.strictObject({ ...scope, op: z.literal('history') }),
  z.strictObject({ ...scope, op: z.literal('proof'), version: revision.optional() }),
  z.strictObject({ ...scope, op: z.literal('approvals'), version: revision }),
  z.strictObject({ ...scope, op: z.literal('receipt'), commandId: id }),
];

const reviewCommand = z.strictObject({
  ...scope, op: z.literal('review_contract'), commandId: id, expectedVersion: version.max(2147483646),
  facts, review, action: action.optional(),
});
const selectImage = z.strictObject({ kind: z.literal('image'), imageId: id });

// Variant acceptance is a human action. MCP can read it but cannot submit it.
export const campaignMcpRequestSchema = z.discriminatedUnion('op', [...sharedCommands, reviewCommand]);
export const campaignRequestSchema = z.discriminatedUnion('op', [
  ...sharedCommands,
  reviewCommand.extend({ action: z.union([action, selectImage]).optional() }),
  z.strictObject({ ...scope, op: z.literal('approve_variant'), expectedVersion: revision, proof }),
]);

const contract = z.strictObject({
  facts, review, workspace: workspace.optional(),
  omissions: z.tuple([z.literal('date'), z.literal('time'), z.literal('location'), z.literal('spots')]),
  conflicts: z.strictObject({ hierarchyDate: z.literal('omit_date'), counterexampleCrop: z.literal('preserve_rim') }),
});
const resultSchema = z.discriminatedUnion('status', [
  z.strictObject({ status: z.literal('found'), ...scope, version: revision, contract }),
  z.strictObject({ status: z.literal('approvals'), ...scope, version: revision,
    proofs: z.array(proof).max(3).refine(values => new Set(values).size === values.length) }),
  z.strictObject({ status: z.literal('approved_variant'), ...scope, version: revision, proof }),
  z.strictObject({ status: z.literal('history'), ...scope, revisions: z.array(z.strictObject({ version: revision, contract })).max(30) }),
  z.strictObject({ status: z.literal('applied'), ...scope, commandId: id, version: revision, contract }),
  z.strictObject({ status: z.literal('conflict'), currentVersion: version }),
  ...['absent', 'command_conflict', 'invalid', 'not_found', 'revoked'].map(status => z.strictObject({ status: z.literal(status) })),
]);

function matchesRevision(request, { version, contract }) {
  if (request.op === 'read') return true;
  return request.op === 'proof' && (request.version === undefined || version === request.version) &&
    contract.review === 'approved' && ['A', 'B'].includes(contract.workspace?.choice);
}

function matchesReceipt(request, result) {
  if (result.commandId !== request.commandId) return false;
  if (request.op === 'receipt') return true;
  return request.op === 'review_contract' && result.version === request.expectedVersion + 1 &&
    result.contract.review === request.review;
}

function matchesRequest(request, result) {
  if ('projectId' in result && result.projectId !== request.projectId) return false;
  switch (result.status) {
    case 'found':
      return matchesRevision(request, result);
    case 'approvals':
      return request.op === 'approvals' && result.version === request.version;
    case 'approved_variant':
      return request.op === 'approve_variant' && result.version === request.expectedVersion && result.proof === request.proof;
    case 'history':
      return request.op === 'history';
    case 'applied':
      return matchesReceipt(request, result);
    case 'absent':
      return ['read', 'receipt', 'proof', 'approvals'].includes(request.op);
    case 'command_conflict':
      return request.op === 'review_contract';
    case 'conflict':
      return request.op === 'review_contract' || request.op === 'approve_variant';
    default:
      return ['invalid', 'not_found', 'revoked'].includes(result.status);
  }
}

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
      if (!matchesRequest(request, result)) throw Error('campaign_unavailable');
      return result;
    },
  };
}
