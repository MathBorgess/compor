import type { PostRecord } from '../lib/post-catalog';
import type { Draft, StudioState } from '../lib/studio-domain';
import type { PieceVersion } from '../lib/studio-piece-contract';
import { postVersionStatus } from '../lib/studio-post-readiness';
import { postIds } from '../lib/studio-workflow';

export function projectPostItems(state:StudioState,versions:PieceVersion[],posts:PostRecord[],hasPreview:(pieceId:string,version:number)=>boolean) {
  const draftsById=new Map<string,Draft>();
  for(const draft of state.drafts){
    const current=draftsById.get(draft.pieceId);
    if(!current||current.baseVersion!==state.workflow.selections[draft.pieceId])draftsById.set(draft.pieceId,draft);
  }

  const savedById=new Map<string,{count:number;latest:PieceVersion}>();
  for(const version of versions){
    const saved=savedById.get(version.piece_id);
    if(!saved)savedById.set(version.piece_id,{count:1,latest:version});
    else{
      saved.count++;
      if(version.version>saved.latest.version)saved.latest=version;
    }
  }

  const namesById=new Map<string,string>();
  const deletedIds=new Set<string>();
  for(const post of posts){
    if(!namesById.has(post.pieceId))namesById.set(post.pieceId,post.name);
    if(post.deleted)deletedIds.add(post.pieceId);
  }

  const pendingIds=new Set<string>();
  for(const turn of state.adjustments){
    if(turn.status!=='completed'&&turn.status!=='failed')pendingIds.add(turn.context.pieceId);
  }

  const ids=[...new Set([...postIds(state),...savedById.keys(),...namesById.keys()])].filter(id=>!state.posts[id]?.deleted&&!deletedIds.has(id));
  return ids.map((id,index)=>{
    const current=draftsById.get(id),saved=savedById.get(id),last=saved?.latest,savedCount=saved?.count??0;
    const name=state.posts[id]?.name||namesById.get(id)||current?.content.headline||last?.content.headline||`Post ${index+1}`;
    const pending=pendingIds.has(id);
    const prepared=state.posts[id]?.prepared!==false,version=current?.baseVersion??last?.version??0;
    const status=prepared?postVersionStatus(current??last,hasPreview(id,version)):'draft';
    const statusLabel=!prepared?'Preparação em andamento':status==='approved'?'★ Pronto para postar':status==='saved'?`Salvo · v${version} (${savedCount} ${savedCount===1?'versão salva':'versões salvas'})`:!current&&!last?'Sem versão salva':'Em criação neste navegador';
    return {id,name,pending,status,statusLabel,thumbVersion:version,prepared};
  });
}
