type Signal = {id:string;supersedes:string|null;createdAt:string;action:string};

export function currentExplorationFeedback<T extends Signal>(signals:T[],key:(signal:T)=>string,includeComment?:(signal:T)=>boolean) {
  const superseded=new Set(signals.map(item=>item.supersedes).filter(value=>value!==null));
  const seen=new Set<string>();
  return [...signals].sort((a,b)=>b.createdAt.localeCompare(a.createdAt)||b.id.localeCompare(a.id)).filter(item=>{
    if(superseded.has(item.id))return false;
    if(item.action==='comment')return includeComment?.(item)??true;
    const id=key(item);
    if(seen.has(id))return false;
    seen.add(id);return true;
  }).slice(0,4);
}

export function compactFeedbackText(text:string,limit:number) {
  return text.replace(/\s+/g,' ').slice(0,limit);
}
