import type {Actor} from './agent-auth.ts';
import * as z from './schema.ts';
import {campaignLinkSchema, campaignReviewedSchema, uniqueCampaignIds, validateCampaignDirection,
  type CampaignContent, type CampaignReviewed} from './campaign-direction.ts';

const campaignReadRequestSchema = z.strictObject({
  projectId: z.uuid(), links: z.array(z.strictObject({id: z.uuid(), url: campaignLinkSchema})).check(z.minLength(1), z.maxLength(5), uniqueCampaignIds),
});
const campaignGenerationRequestSchema = z.strictObject({
  projectId: z.uuid(), requestId: z.uuid(), reviewed: campaignReviewedSchema,
});

type Access = {
  appOrigin: string;
  actor: () => Promise<Actor | null>;
  ownsProject: (actor: Actor, projectId: string) => Promise<boolean>;
};
const reply = (value: unknown, status = 200) => Response.json(value, {status, headers: {'Cache-Control': 'no-store'}});

async function readJson(request: Request, limit: number): Promise<unknown> {
  if (!request.body) throw Error('campaign_body_missing');
  const reader = request.body.getReader(), parts: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const {done, value} = await reader.read();
      if (done) break;
      size += value.length;
      if (size > limit) throw Error('campaign_body_limit');
      parts.push(value);
    }
    return JSON.parse(new TextDecoder('utf-8', {fatal: true}).decode(Buffer.concat(parts)));
  } finally { await reader.cancel().catch(() => {}); }
}

export function campaignDirectionHandlers(access: Access, {
  readReference, generate,
}: {
  readReference: (url: string) => Promise<CampaignContent | null>;
  generate: (key: string, reviewed: CampaignReviewed) => Promise<unknown>;
}) {
  async function allowed(projectId: string, actor?: Actor) {
    const identity = actor ?? await access.actor();
    return identity ? await access.ownsProject(identity, projectId) ? 200 : 404 : 401;
  }
  return {
    async read(request: Request) {
      if (request.headers.get('origin') !== access.appOrigin) return reply({error: 'invalid_origin'}, 403);
      if (!/^application\/json(?:\s*;|$)/i.test(request.headers.get('content-type') ?? '')) return reply({error: 'invalid_request'}, 400);
      const input = campaignReadRequestSchema.safeParse(await readJson(request, 16 * 1024).catch(() => null));
      if (!input.success) return reply({error: 'invalid_request'}, 400);
      try {
        const status = await allowed(input.data.projectId);
        if (status !== 200) return reply({error: 'project_unavailable'}, status);
        return reply(await Promise.all(input.data.links.map(async ({id, url}) =>
          ({id, content: await readReference(url).catch(() => null)}))));
      } catch { return reply({error: 'campaign_unavailable'}, 503); }
    },
    async generate(request: Request, key?: string, actor?: Actor) {
      if (request.headers.get('origin') !== access.appOrigin) return reply({error: 'invalid_origin'}, 403);
      const input = campaignGenerationRequestSchema.safeParse(await readJson(request, 2 * 1024 * 1024).catch(() => null));
      if (!input.success) return reply({error: 'invalid_request'}, 400);
      const {projectId, requestId, reviewed} = input.data;
      try {
        const status = await allowed(projectId, actor);
        if (status !== 200) return reply({error: 'project_unavailable'}, status);
        if (!key) return reply({error: 'credential_required'}, 401);
        const value = await generate(key, reviewed);
        return reply({requestId, direction: validateCampaignDirection(value, reviewed)});
      } catch { return reply({error: 'campaign_generation_failed'}, 503); }
    },
  };
}
