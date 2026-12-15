import {useEffect,useState,type RefObject} from 'react';

export function useOnceVisible(target:RefObject<Element|null>):boolean {
  const [visible,setVisible]=useState(false);
  useEffect(()=>{
    if(!target.current)return;
    if(typeof IntersectionObserver==='undefined'){setVisible(true);return;}
    const observer=new IntersectionObserver(entries=>{
      if(entries.some(entry=>entry.isIntersecting)){observer.disconnect();setVisible(true);}
    });
    observer.observe(target.current);
    return()=>observer.disconnect();
  },[target]);
  return visible;
}
