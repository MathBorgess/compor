import * as z from './schema.ts';

const id = z.uuidSchema;
const identity = { projectId: id, requestId: id };
const post = z.union([
  z.strictObject({ ...identity, status: z.enum(['unsubmitted', 'active', 'uncertain', 'closed', 'unverified']) }),
  z.strictObject({ ...identity, status: z.literal('stored'), pieceId: id, version: z.int().check(z.positive()), assetId: id,
    deliveryPending: z.optional(z.literal(true)) }),
]);
const references = z.strictObject({
  projectId: id, batchId: id, intentId: id, conversationId: z.union([id, z.literal('references')]),
  status: z.enum(['archivable', 'active', 'uncertain', 'completed', 'unverified']),
});
const snapshot = z.strictObject({ post: z.nullable(post), references: z.nullable(references) });
const closure = z.strictObject({ requestId: id, status: z.enum(['closed', 'unverified']) });

type Query = { projectId: string; requestId?: string; batchId?: string; intentId?: string };
export type StudioAttemptSnapshot = z.infer<typeof snapshot>;

export function parseAttemptSnapshot(input: Query, value: unknown) {
  const result = snapshot.parse(value);
  if ((result.post && result.post.requestId !== input.requestId) ||
      (result.references && (result.references.intentId !== input.intentId || result.references.batchId !== input.batchId))) {
    throw Error('Unrelated attempt');
  }
  return result;
}

export function parseAttemptClosure(requestId: string, value: unknown) {
  const result = closure.parse(value);
  if (result.requestId !== requestId) throw Error('Unrelated closure');
  return result;
}

async function requestAttempts(body: unknown, signal?: AbortSignal): Promise<unknown> {
  const deadline = AbortSignal.timeout(5000);
  const response = await fetch('/api/studio/attempts', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    signal: signal ? AbortSignal.any([signal, deadline]) : deadline, redirect: 'error', cache: 'no-store',
  });
  if (!response.ok) throw Error('Attempts unavailable');
  return response.json();
}

export async function inspectStudioAttempts(input: Query, signal?: AbortSignal) {
  try {
    return parseAttemptSnapshot(input, await requestAttempts({ ...input, op: 'inspect' }, signal));
  } catch { return null; }
}

export async function closeUnsubmittedStudioAttempt(input: {projectId: string; requestId: string}, signal?: AbortSignal) {
  try {
    return parseAttemptClosure(input.requestId, await requestAttempts({ ...input, op: 'close_unsubmitted' }, signal)).status === 'closed';
  } catch { return false; }
}
