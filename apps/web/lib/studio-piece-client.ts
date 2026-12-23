import * as z from './schema.ts';
import { versionSchema, versionsSchema } from './studio-piece-contract.ts';
import type { ApprovePieceInput } from './web-contracts.ts';

const approvedVersionSchema = z.object({ status: z.literal('approved'), version: versionSchema });

export async function listStudioVersions(projectId: string, fetchApi:typeof fetch = fetch) {
  const response = await fetchApi(`/api/pieces?projectId=${encodeURIComponent(projectId)}`, { cache: 'no-store', signal: AbortSignal.timeout(20000) });
  if (!response.ok) throw Error('Não foi possível carregar as versões.');
  const data = versionsSchema.parse(await response.json());
  if (data.posts.some(post => post.projectId !== projectId)) throw Error('invalid posts');
  return data;
}

export async function approveStudioVersion(input: ApprovePieceInput) {
  const response = await fetch('/api/pieces', {
    method: 'PATCH',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ operation: 'approve', ...input }),
  });
  const data = approvedVersionSchema.parse(await response.json());
  if (!response.ok) throw Error();
  return data.version;
}
