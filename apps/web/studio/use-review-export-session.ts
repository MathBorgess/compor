import { useEffectEvent, useLayoutEffect, useRef, useState } from "react";
import type { PostFormat } from "../lib/studio-domain";

type ExportScope = {
  base: Blob | null;
  pieceId: string | undefined;
  baseVersion: number | undefined;
  downloadTitle: string;
  format: PostFormat;
  frameExportKey: string;
  exportFrameBlobs: Readonly<Record<string, Blob>>;
  extension: string;
  planSha256: string | undefined;
  postUrl: string | undefined;
};

export function useReviewExportSession({
  base, pieceId, baseVersion, downloadTitle, format, frameExportKey, exportFrameBlobs, extension, planSha256, postUrl,
}: ExportScope, onInvalidate: () => void) {
  const [busy, setBusy] = useState(false);
  const generation = useRef(0);
  const locked = useRef(false);
  const reset = useEffectEvent(onInvalidate);

  useLayoutEffect(() => {
    generation.current++;
    locked.current = false;
    setBusy(false);
    reset();
    return () => { generation.current++; };
  }, [base, pieceId, baseVersion, downloadTitle, format, frameExportKey, exportFrameBlobs, extension, planSha256, postUrl]);

  function capture() {
    const current = generation.current;
    return () => current === generation.current;
  }

  function tryStart() {
    if (locked.current) return;
    const isCurrent = capture();
    locked.current = true;
    setBusy(true);
    return {
      isCurrent,
      release() {
        if (!isCurrent()) return;
        locked.current = false;
        setBusy(false);
      },
    };
  }

  return { busy, capture, tryStart };
}
