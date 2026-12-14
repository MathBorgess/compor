"use client";
import {useState} from 'react';
import type {PostFormat} from '../lib/studio-domain';
import {confirmFrameCount,frameCountInRange,postFormatOption} from '../lib/studio-post-formats';

/** Applies in-range counts as they are typed and settles anything else on blur or Enter, so erasing never snaps the field back. */
export default function FrameCountField({format,value,onChange}:{format:PostFormat;value:number;onChange:(count:number)=>void}) {
  const option=postFormatOption(format);
  const [typed,setTyped]=useState<string|null>(null);
  const commit=(count:number)=>{
    setTyped(null);
    if(count!==value)onChange(count);
  };
  const confirm=()=>{if(typed!==null)commit(confirmFrameCount(format,typed,value));};
  return (
    <label>
      {format==='carousel'?'Quantas lâminas no carrossel?':'Quantas fotos na coleção?'}
      <input
        type="number"
        inputMode="numeric"
        min={option.minFrames}
        max={option.maxFrames}
        step={1}
        value={typed??value}
        onChange={event=>{
          const text=event.target.value;
          const count=Number(text);
          if(text!==''&&frameCountInRange(format,count))commit(count);else setTyped(text);
        }}
        onBlur={confirm}
        onKeyDown={event=>{
          if(event.key!=='Enter')return;
          event.preventDefault();
          confirm();
        }}
      />
    </label>
  );
}
