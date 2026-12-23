// Historical disconnected selections. The studio uses the connected Pinterest library.
import * as z from './schema.ts';
import {postJson,postSelection} from './studio-reference-client.ts';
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
