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
