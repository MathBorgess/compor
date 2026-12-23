import * as z from './schema.ts';

function pinUrl(maxLength:number,hostname:string,pathname:RegExp) {
  return z.string().check(z.maxLength(maxLength)).check(z.refine(value=>{
    try {const url=new URL(value);return url.protocol==='https:'&&url.hostname===hostname&&!url.port&&!url.username&&!url.password&&!url.search&&!url.hash&&pathname.test(url.pathname);}catch{return false;}
  }));
}
export const pinOriginSchema = pinUrl(300,'www.pinterest.com',/^\/pin\/[A-Za-z0-9_-]{1,160}\/$/);
export const pinPreviewSchema = pinUrl(1000,'i.pinimg.com',/^\/[a-zA-Z0-9_./%-]+\.(?:jpe?g|png)$/i);
