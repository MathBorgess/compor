import {useState} from 'react';
import type {StudioReference} from '../lib/studio-domain';
import type {FirstPostMaterial} from './first-post-composer';
import {useObjectUrl} from './use-object-url';

type PickedProposal = {pieceId: string; imageId: string; file: File; ordinal?: number};

export function useComposerReferences(pieceId: string | undefined) {
  const [proposal, setProposal] = useState<PickedProposal | null>(null);
  const picked = proposal?.pieceId === pieceId ? proposal : null;
  const thumbnailUrl = useObjectUrl(picked?.file ?? null);
  const material: FirstPostMaterial | null = picked && {
    id: picked.imageId, kind: 'proposal',
    name: picked.ordinal === undefined ? 'Proposta do Compor' : `Proposta ${picked.ordinal}`,
    ...(thumbnailUrl ? {thumbnailUrl} : {}),
  };
  return {picked, material, pick: setProposal, clear: () => setProposal(null)};
}

export function composerMaterial(reference: StudioReference, thumbnailUrl?: string, photoId?: string): FirstPostMaterial {
  const {id, source} = reference;
  if (!source) return {id, name: reference.name, kind: 'unknown', thumbnailUrl};
  if ('originUrl' in source) return {id, name: source.title ?? reference.name, kind: 'pinterest', thumbnailUrl};
  if (source.kind === 'generated') {
    return {id, name: source.ordinal ? `Proposta ${source.ordinal}` : 'Proposta do Compor', kind: 'proposal', thumbnailUrl};
  }
  return {id, name: reference.name, kind: 'upload', thumbnailUrl, role: photoId === id ? 'product' : 'reference'};
}
