import {readVersionImage} from './piece-version-image.ts';
import {fetchPrivateImage} from './private-image-fetch.ts';

export async function readPostThumbnail(projectId:string,pieceId:string,version:number,signal:AbortSignal) {
  if(version<1||signal.aborted)return null;
  const assetId=await readVersionImage({projectId,pieceId,version,signal});
  if(!assetId||signal.aborted)return null;
  return fetchPrivateImage(new URLSearchParams({projectId,pieceId,version:String(version),assetId,thumbnail:'1'}),{signal});
}
