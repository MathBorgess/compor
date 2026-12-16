import * as z from './schema.ts';
import {imageBase64} from './browser-bytes.ts';
import {byokJsonHeaders} from './openai-byok-transport.ts';
import {campaignContentSchema, campaignDirectionSchema, campaignFileLimit, campaignIntakeSchema, campaignReadResponseSchema,
  type CampaignFile, type CampaignInput, type CampaignReviewed, type CampaignSource} from './campaign-direction.ts';

export async function campaignFile(file: File): Promise<CampaignFile> {
  if (!file.size || file.size > campaignFileLimit || file.name.length > 255) throw Error('campaign_invalid_file');
  const bytes = new Uint8Array(await file.arrayBuffer());
  let value: unknown;
  if (file.type === 'image/png' && [137,80,78,71,13,10,26,10].every((byte, index) => bytes[index] === byte) ||
      file.type === 'image/jpeg' && [255,216,255].every((byte, index) => bytes[index] === byte)) {
    value = {kind: 'image', image: {mime: file.type, data: await imageBase64(file)}};
  } else if (/\.(txt|md)$/i.test(file.name)) {
    value = {kind: 'text', text: new TextDecoder('utf-8', {fatal: true}).decode(bytes).slice(0, 8000)};
  }
  return {name: file.name, content: campaignContentSchema.parse(value)};
}

const endpoint = '/api/studio/campaign-direction';
async function campaignJson(method: string, body: object, signal: AbortSignal, key = ''): Promise<unknown> {
  const response = await fetch(endpoint, {
    method, headers: key ? byokJsonHeaders(key) : {'Content-Type': 'application/json'}, body: JSON.stringify(body), signal,
  });
  if (!response.ok) throw Error('campaign_request_failed');
  return response.json();
}

export async function inspectCampaign(projectId: string, intake: CampaignInput, signal: AbortSignal): Promise<CampaignSource[]> {
  const {references} = campaignIntakeSchema.parse(intake);
  const links = references.filter(ref => !ref.file).map(({id, url}) => ({id, url}));
  const results = links.length ? campaignReadResponseSchema.parse(await campaignJson('PUT', {projectId, links}, signal)) : [];
  if (results.length !== links.length || links.some(link => !results.some(item => item.id === link.id))) throw Error('campaign_read_mismatch');
  return references.map(({id, url, note, file}) => ({
    id, note: note.trim(), label: file?.name ?? url, url: file ? null : url,
    content: file?.content ?? results.find(result => result.id === id)?.content ?? null,
  }));
}

const generation = z.strictObject({requestId: z.uuid(), direction: campaignDirectionSchema});
export async function generateCampaign(projectId: string, requestId: string, reviewed: CampaignReviewed, key: string, signal: AbortSignal) {
  const result = generation.parse(await campaignJson('POST', {projectId, requestId, reviewed}, signal, key));
  if (result.requestId !== requestId) throw Error('campaign_attempt_mismatch');
  return result.direction;
}
