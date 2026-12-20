import type {usePostRecovery} from './use-post-recovery';
import type {StudioAttemptOrigin} from '../lib/studio-image-hold';

export default function PostRecoveryNotice({recovery,open}:{recovery:ReturnType<typeof usePostRecovery>;open:(origin:StudioAttemptOrigin)=>void}) {
  const {blocker,closing,projectTitle,technical}=recovery;
  if(!blocker)return null;
  const post=blocker.post;
  return <div className="studio-hint">
    {post&&post.status!=='unverified'&&<p>{projectTitle??'Projeto de origem'}{technical?' · Referências do projeto':''}{post.status==='stored'?` · versão ${post.version}`:''}</p>}
    <p role="status">{blocker.error??(
      post?.status==='unsubmitted'?'A imagem anterior ainda não foi enviada. Encerrar impede o envio dessa tentativa e preserva a versão. O chat pode ter gerado custos.':
      post?.status==='stored'?'Imagem salva. A conversa ainda não terminou ou não teve o fim confirmado. Consulte o envio antes de gerar neste projeto.':
      post?.status==='active'?'Há uma imagem em processamento na sua conta.':
      'Não foi possível confirmar o envio da imagem anterior. A tentativa continua preservada.'
    )}</p>
    {post?.status==='unsubmitted'&&<button className="studio-button" type="button" disabled={closing} onClick={()=>void recovery.closeUnsubmitted()}>{closing?'Encerrando…':'Encerrar sem gerar'}</button>}
    <button className="studio-button-secondary" type="button" disabled={closing} onClick={()=>void recovery.checkInspection(post?.requestId)}>Consultar envio anterior</button>
    {post&&post.status!=='unverified'&&<button className="studio-button-secondary" type="button" disabled={closing} onClick={()=>open({projectId:post.projectId,pieceId:post.status==='stored'?post.pieceId:null})}>{post.status==='stored'?'Abrir post de origem':'Abrir projeto de origem'}</button>}
  </div>;
}
