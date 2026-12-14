import type { Draft, PieceContent, PieceFrame, PostFormat } from './studio-domain';
import type { PieceVersion } from './studio-piece-contract';

export function postVersionStatus(version: Draft | PieceVersion | null | undefined, hasLocalPreview: boolean) {
  if (!version || hasLocalPreview || (version.content.carouselPlan && !version.content.carouselRender)) return 'draft';
  if ('baseVersion' in version ? version.dirty || version.baseVersion < 1 : version.version < 1) return 'draft';
  const approval = 'approval' in version ? version.approval : version.metadata?.approval;
  return approval?.status === 'approved' ? 'approved' : 'saved';
}

export function frameArt(
  format: PostFormat,
  frames: readonly PieceFrame[],
  frameBlobs: Readonly<Record<string, Blob>>,
  base: Blob | null,
  content: PieceContent | undefined,
) {
  const hasFrames = frames.length > 0;
  const isCarousel = format === 'carousel' && hasFrames;
  const isMultiFrame = isCarousel || (format === 'collection' && hasFrames);
  const governed = isCarousel && content?.carouselPlan !== undefined;
  const render = governed ? content?.carouselRender : undefined;
  const reviewFrames = frames.map(frame => {
    const blob = frameBlobs[frame.id];
    return [
      frame,
      governed ? (render && blob?.type === 'image/jpeg' ? blob : null)
        : blob ?? (frame.position === 1 ? base : null),
    ] as const;
  });
  const availableFrames = reviewFrames.filter((entry): entry is readonly [PieceFrame, Blob] => entry[1] !== null);
  return [isCarousel, isMultiFrame, governed, render, reviewFrames, availableFrames] as const;
}
