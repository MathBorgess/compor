import {sha256Hex} from './browser-bytes.ts';
import type {PieceFrame} from './studio-domain.ts';

export function frameImage(frame: PieceFrame, blobs: Readonly<Record<string, Blob>>, unkeyedBase: Blob | null, governed?: boolean, rendered?: boolean) {
  const blob = blobs[frame.id];
  if (governed) return rendered && blob?.type === 'image/jpeg' ? blob : null;
  return blob ?? (frame.position === 1 ? unkeyedBase : null);
}

export async function unkeyedDraftBase(base: Blob, frames: readonly PieceFrame[], load: (frame: PieceFrame) => Promise<Blob | null>) {
  // Older v0 uploads also stored a copy of the frame at the unkeyed address.
  let hash: string | undefined;
  for (const frame of frames) {
    const file = await load(frame);
    if (file?.size !== base.size || file.type !== base.type) continue;
    hash ??= await sha256Hex(await base.arrayBuffer());
    if (await sha256Hex(await file.arrayBuffer()) === hash) return null;
  }
  return base;
}

export async function loadReviewFrames<Frame extends {id:string}>(
  frames: readonly Frame[],
  load: (frame:Frame)=>Promise<Blob|null>,
  onVerified?: (id:string,file:Blob)=>void,
) {
  const entries=await Promise.allSettled(frames.map(async frame=>{
    const file=await load(frame);
    if(file)onVerified?.(frame.id,file);
    return {id:frame.id,file};
  }));
  const blobs:Record<string,Blob>={};
  let failed=false;
  for(const entry of entries){
    if(entry.status==='rejected')failed=true;
    else if(entry.value.file)blobs[entry.value.id]=entry.value.file;
  }
  return {blobs,failed};
}
