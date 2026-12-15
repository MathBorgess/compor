'use client';

import {useEffect,useState} from 'react';
import {releaseObjectUrl} from './release-object-url.ts';

const urls=new WeakMap<Blob,{url:string;refs:number}>();

export function useObjectUrl(blob:Blob|null):string|null{
  const [current,setCurrent]=useState<{blob:Blob;url:string}|null>(null);
  useEffect(()=>{
    if(!blob){setCurrent(null);return;}
    const entry=urls.get(blob)??{url:URL.createObjectURL(blob),refs:0};
    urls.set(blob,entry);
    entry.refs++;
    setCurrent({blob,url:entry.url});
    return()=>{
      if(--entry.refs===0){
        urls.delete(blob);
        releaseObjectUrl(entry.url);
      }
    };
  },[blob]);
  return current?.blob===blob?current.url:null;
}
