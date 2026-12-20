import * as z from './schema.ts';
import { ownsSupabaseProject, type Actor } from './agent-auth.ts';
import type { AuthConfig } from './supabase.ts';
import { parseAttemptClosure, parseAttemptSnapshot } from './studio-attempts.ts';

const id = z.uuidSchema;
const optionalId = z.optional(id);
const query = z.union([
  z.strictObject({ op: z.literal('inspect'), projectId: id, requestId: optionalId, batchId: optionalId, intentId: optionalId })
    .check(z.refine(q => Boolean(q.requestId || q.batchId) && Boolean(q.batchId) === Boolean(q.intentId))),
  z.strictObject({ op: z.literal('close_unsubmitted'), projectId: id, requestId: id }),
]);

async function readQuery(request: Request) {
  if (!request.body) throw Error('Missing body');
  const reader = request.body.getReader();
  const chunks = [];
  let size = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > 1024) throw Error('Invalid size');
      chunks.push(value);
    }
    return query.parse(JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks))));
  } finally {
    void reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}

const reply = (value: unknown, status = 200) =>
  Response.json(value, { status, headers: { 'Cache-Control': 'no-store' } });

export async function studioAttemptsRoute(request: Request, config: AuthConfig | null,
  resolveActor: (config: AuthConfig) => Promise<Actor | null>, fetchApi = fetch) {
  if (request.method !== 'POST') return reply(null, 405);
  if (!config || request.headers.get('origin') !== config.app) return reply(null, 403);
  if (!/^application\/json(?:\s*;|$)/i.test(request.headers.get('content-type') ?? '')) return reply(null, 400);
  const data = await readQuery(request).catch(() => null);
  if (!data) return reply(null, 400);
  try {
    const actor = await resolveActor(config);
    if (!actor || !await ownsSupabaseProject({ config, actor, projectId: data.projectId, fetch: fetchApi })) return reply(null, 404);
    const inspect = data.op === 'inspect';
    const rpc = inspect ? 'inspect_studio_attempts' : 'close_unsubmitted_studio_attempt';
    const params = { p_project_id: data.projectId, p_request_id: data.requestId ?? null,
      ...(inspect && { p_batch_id: data.batchId ?? null, p_intent_id: data.intentId ?? null }) };
    const result = await fetchApi(new URL('/rest/v1/rpc/' + rpc, config.service), {
      method: 'POST', redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(5000),
      headers: { apikey: config.key, authorization: 'Bearer ' + actor.token, 'Content-Type': 'application/json' },
      body: JSON.stringify(params),
    });
    if (!result.ok) return reply(null, 503);
    const value: unknown = await result.json();
    return reply(inspect ? parseAttemptSnapshot(data, value) : parseAttemptClosure(data.requestId, value));
  } catch { return reply(null, 503); }
}
