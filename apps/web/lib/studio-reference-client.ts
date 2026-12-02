import * as z from './schema.ts';
import {explorationImageOutcomes} from './exploration-image-outcome.ts';
import {
  referenceHistoryResponseSchema,
  referenceSearchResponseSchema,
  referenceSignalSchema,
  type ExploredReference,
} from './reference-exploration-contract.ts';
import type { PostFormat } from './studio-domain.ts';

type SearchInput = {
  projectId: string;
  query: string;
  postFormat?: PostFormat;
  consentExternalSearch: true;
};
type PreviewInput = {
  projectId: string;
  referenceId: string;
  previewUrl: string;
  consent: true;
};
type Selection = { id: string; projectId: string; pieceId?: string };
type ExternalSelection = Selection & Pick<ExploredReference, 'originUrl' | 'board'>;
type SelectionWithReference = ExternalSelection & { reference: ExploredReference };

const selectionReceiptSchema = z.object({ signal: referenceSignalSchema });

function postJson(path: string, body: object, fetchApi: typeof fetch, signal?: AbortSignal) {
  return fetchApi(path, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
    ...(signal ? { signal } : {}),
  });
}

export async function listReferenceHistory(projectId: string, signal: AbortSignal) {
  const response = await postJson('/api/studio/references/history', { projectId }, fetch, signal);
  if (!response.ok) throw Error('unavailable');
  return referenceHistoryResponseSchema.parse(await response.json()).references;
}

export async function searchReferenceSuggestions(
  { projectId, query, postFormat, consentExternalSearch }: SearchInput,
  signal: AbortSignal,
) {
  const response = await postJson('/api/studio/references/search', {
    projectId, query: query.trim(), consentExternalSearch, discoveryOnly: true, ...(postFormat ? { postFormat } : {}),
  }, fetch, signal);
  if (!response.ok) throw Error('unavailable');
  return referenceSearchResponseSchema.parse(await response.json());
}

export async function fetchReferencePreviewFile({ projectId, referenceId, previewUrl, consent }: PreviewInput) {
  const response = await postJson('/api/studio/references/preview', { projectId, previewUrl, consent }, fetch);
  if (!response.ok) throw Error('unavailable');
  const blob = await response.blob();
  if (!['image/png', 'image/jpeg'].includes(blob.type) || blob.size > 2 * 1024 * 1024) throw Error('invalid');
  const extension = blob.type === 'image/png' ? 'png' : 'jpg';
  return new File([blob], `referencia-pinterest-${referenceId}.${extension}`, { type: blob.type });
}

async function postSelection(path: string, selection: object, fetchApi: typeof fetch) {
  const response = await postJson(path, { ...selection, action: 'selected', comment: '', supersedes: null }, fetchApi);
  if (!response.ok) throw Error('selection_unconfirmed');
  return response;
}

export async function recordGeneratedReferenceSelection(input: Selection & { imageId: string }) {
  await postSelection('/api/studio/explorations/signals', input, fetch);
}

function sendExternalSelection(input: ExternalSelection | SelectionWithReference, fetchApi: typeof fetch) {
  return postSelection('/api/studio/references/signals', input, fetchApi);
}

export async function recordExternalReferenceSelection(input: ExternalSelection) {
  await sendExternalSelection(input, fetch);
}

export async function confirmExternalReferenceSelection(input: SelectionWithReference, fetchApi: typeof fetch = fetch) {
  const response = await sendExternalSelection(input, fetchApi);
  return selectionReceiptSchema.parse(await response.json()).signal;
}

const imagesSchema = z.object({
  images: z.array(z.object({
    id: z.string().check(z.uuid()),
    project_id: z.string().check(z.uuid()),
    state: z.enum(explorationImageOutcomes),
    created_at: z.string(),
    ordinal: z.optional(z.number().check(z.int()).check(z.positive())),
    batch_id: z.optional(z.nullable(z.string().check(z.uuid()))),
    batch_position: z.optional(z.nullable(z.number().check(z.int()).check(z.minimum(1)).check(z.maximum(3)))),
  })).check(z.maxLength(100)),
  nextBeforeOrdinal: z.optional(z.nullable(z.number().check(z.int()).check(z.positive()))),
});
export type ExplorationImageRecord = z.infer<typeof imagesSchema>["images"][number];


export async function listExplorationImages(projectId: string, beforeOrdinal?: number) {
  const query = new URLSearchParams({ projectId });
  if (beforeOrdinal !== undefined) query.set('beforeOrdinal', String(beforeOrdinal));
  const response = await fetch(`/api/studio/explorations?${query}`, { cache:'no-store' });
  if (!response.ok) throw Error('unavailable');
  const result = imagesSchema.parse(await response.json());
  if (result.images.some(item => item.project_id !== projectId)) throw Error('scope');
  if (beforeOrdinal !== undefined && (result.images.some(item => item.ordinal !== undefined && item.ordinal >= beforeOrdinal) ||
    result.nextBeforeOrdinal && result.nextBeforeOrdinal >= beforeOrdinal)) throw Error('invalid page');
  return result;
}

export function explorationImageUrl(projectId: string, imageId: string) {
  return `/api/studio/explorations/image?${new URLSearchParams({ projectId, imageId })}`;
}

export async function fetchExplorationImageFile(projectId: string, imageId: string) {
  const response = await fetch(explorationImageUrl(projectId,imageId), { cache:'no-store' });
  if (!response.ok) throw Error('unavailable');
  const blob = await response.blob();
  if (blob.type !== 'image/png' || !blob.size || blob.size > 8 * 1024 * 1024) throw Error('invalid image');
  return new File([blob],`exploracao-${imageId}.png`,{type:'image/png'});
}
