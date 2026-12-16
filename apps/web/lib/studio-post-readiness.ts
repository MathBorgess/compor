import type { Draft } from './studio-domain';
import type { PieceVersion } from './studio-piece-contract';

export function postVersionStatus(version: Draft | PieceVersion | null | undefined, hasLocalPreview: boolean) {
  if (!version || hasLocalPreview || (version.content.carouselPlan && !version.content.carouselRender)) return 'draft';
  if ('baseVersion' in version ? version.dirty || version.baseVersion < 1 : version.version < 1) return 'draft';
  const approval = 'approval' in version ? version.approval : version.metadata?.approval;
  return approval?.status === 'approved' ? 'approved' : 'saved';
}
