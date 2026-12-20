import {fetchPrivateImage} from '../lib/private-image-fetch';
import {studioImageDimensions} from '../lib/studio-image';
import {inspectPost,type PostEvidence} from './use-post-recovery';

export async function readStoredPng(projectId:string,pieceId:string,version:number,assetId:string) {
  const file=await fetchPrivateImage(new URLSearchParams({projectId,pieceId,version:String(version),assetId}),{signal:AbortSignal.timeout(15000)});
  const dimensions=await studioImageDimensions(file);
  const decoded=await createImageBitmap(file);
  try{
    if(decoded.width!==dimensions.width||decoded.height!==dimensions.height)throw Error('Imagem inválida.');
    return file;
  }finally{decoded.close();}
}

/** This only follows the first live image POST. Losing observation never retries it. */
export function observePostImage(projectId:string,requestId:string,signal:AbortSignal,observe:(post:PostEvidence)=>Promise<void>) {
  const delays=[5000,5000,8000,10000,12000,15000];
  const end=Date.now()+90000;
  let count=0;
  let timer:ReturnType<typeof setTimeout>;
  const schedule=()=>{
    if(count>=delays.length||signal.aborted||Date.now()>=end)return;
    timer=setTimeout(()=>void read(),delays[count++]);
  };
  async function read(){
    if(signal.aborted||Date.now()>=end)return;
    try{
      const post=await inspectPost(projectId,requestId,signal);
      if(signal.aborted||!post||post.projectId!==projectId)return;
      if(post.status==='active'||post.status==='stored')await observe(post);
      if(post.status==='active')schedule();
    }catch{/* The original HTTP request remains authoritative. */}
  }
  signal.addEventListener('abort',()=>clearTimeout(timer),{once:true});
  schedule();
}
