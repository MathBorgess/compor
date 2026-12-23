import * as z from './schema.ts';
import {explorationImageOutcomes} from './exploration-image-outcome.ts';

type Selection = { id: string; projectId: string; pieceId?: string };

export function postJson(path: string, body: object, fetchApi: typeof fetch, signal?: AbortSignal) {
  return fetchApi(path, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
    ...(signal ? { signal } : {}),
  });
}

export async function postSelection(path: string, selection: object, fetchApi: typeof fetch) {
  const response = await postJson(path, { ...selection, action: 'selected', comment: '', supersedes: null }, fetchApi);
  if (!response.ok) throw Error('selection_unconfirmed');
  return response;
}

export async function recordGeneratedReferenceSelection(input: Selection & { imageId: string }) {
  await postSelection('/api/studio/explorations/signals', input, fetch);
}

// Both the draft and comments require a confirmed ordinal, unlike
// legacy gallery rows, where the ordinal can be missing.
const ordinal=z.number().check(z.int()).check(z.positive());
const receipts=z.object({
  images:z.array(z.object({id:z.uuidSchema,project_id:z.uuidSchema,state:z.enum(explorationImageOutcomes),ordinal})).check(z.maxLength(100)),
  nextBeforeOrdinal:z.optional(z.nullable(ordinal)),
});
async function fetchExplorationPage(fetcher:typeof fetch,projectId:string,cursor?:number,signal?:AbortSignal):Promise<unknown>{
  const query=new URLSearchParams({projectId});
  if(cursor!==undefined)query.set('beforeOrdinal',String(cursor));
  const response=await fetcher(`/api/studio/explorations?${query}`,{cache:'no-store',signal});
  if(!response.ok)throw Error('unavailable');
  return response.json();
}

export async function readExplorationReceipts(fetcher:typeof fetch,projectId:string,cursor?:number,signal?:AbortSignal){
  return receipts.parse(await fetchExplorationPage(fetcher,projectId,cursor,signal));
}

const imagesSchema = z.object({
  images: z.array(z.object({
    id: z.uuidSchema,
    project_id: z.uuidSchema,
    state: z.enum(explorationImageOutcomes),
    created_at: z.string(),
    ordinal: z.optional(ordinal),
    batch_id: z.optional(z.nullable(z.uuidSchema)),
    batch_position: z.optional(z.nullable(z.number().check(z.int()).check(z.minimum(1)).check(z.maximum(3)))),
  })).check(z.maxLength(100)),
  nextBeforeOrdinal: z.optional(z.nullable(ordinal)),
});
export type ExplorationImageRecord = z.infer<typeof imagesSchema>["images"][number];


export async function listExplorationImages(projectId: string, beforeOrdinal?: number) {
  const result = imagesSchema.parse(await fetchExplorationPage(fetch,projectId,beforeOrdinal));
  if (result.images.some(item => item.project_id !== projectId)) throw Error('scope');
  if (beforeOrdinal !== undefined && (result.images.some(item => item.ordinal !== undefined && item.ordinal >= beforeOrdinal) ||
    result.nextBeforeOrdinal && result.nextBeforeOrdinal >= beforeOrdinal)) throw Error('invalid page');
  return result;
}

export function explorationImageUrl(projectId: string, imageId: string) {
  return `/api/studio/explorations/image?${new URLSearchParams({ projectId, imageId })}`;
}

export async function fetchExplorationPng(projectId: string, imageId: string, fetcher: typeof fetch) {
  const response = await fetcher(explorationImageUrl(projectId,imageId), { cache:'no-store' });
  if (!response.ok) throw Error('unavailable');
  const blob = await response.blob();
  if (blob.type !== 'image/png' || !blob.size || blob.size > 8 * 1024 * 1024) throw Error('invalid image');
  return blob;
}

export async function fetchExplorationImageFile(projectId: string, imageId: string) {
  const blob = await fetchExplorationPng(projectId,imageId,fetch);
  return new File([blob],`exploracao-${imageId}.png`,{type:'image/png'});
}
