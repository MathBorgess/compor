export async function createPrivateImageThumbnail(bytes:Uint8Array) {
  const {default:sharp}=await import('sharp');
  return sharp(bytes,{limitInputPixels:2048*2048})
    .resize({width:640,height:640,fit:'inside',withoutEnlargement:true})
    .webp({quality:80}).toBuffer();
}
