import {useRef,useState} from 'react';
import type {StudioState,StudioReference,PostContext} from '../lib/studio-domain';
import {firstPostContextFingerprint,firstPostInstruction} from '../lib/first-post-intent';
import {effectiveReferences} from '../lib/studio-post-projection';

type ComposerNotice = {pieceId:string;message:string;recover?:boolean};
type ProposalPick = {imageId:string;file:File;ordinal?:number};
type ComposerScope = {
  pieceId: string;
  context: PostContext;
  expected: StudioState;
  references: StudioReference[];
  proposal: ProposalPick | null;
  productPhotoId?: string;
};

type GenerationOptions = {
  scope: ComposerScope;
  canGenerate: boolean;
  includePinterest: boolean;
  pinterestBlocked: boolean;
  getState: () => StudioState | null;
  isActive: () => boolean;
  isCurrentCredential: () => boolean;
  stopExploration: () => Promise<boolean>;
  removeReference: (id:string, pieceId:string) => Promise<boolean>;
  commitProposal: (proposal: ProposalPick, pieceId:string) => Promise<void>;
  send: (pieceId:string,instruction:string,onSettled:(sent:boolean)=>void) => void;
};

export function useFirstPostGeneration(pieceId: string | undefined) {
  const lock = useRef(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<ComposerNotice | null>(null);

  async function generate(options: GenerationOptions) {
    const {scope,includePinterest,canGenerate,pinterestBlocked,getState,isActive,isCurrentCredential} = options;
    if(lock.current||!scope.context.message.trim()||!canGenerate)return;
    const report=(message:string,recover=false)=>{
      if(isActive())setNotice({pieceId:scope.pieceId,message,recover});
    };
    if(includePinterest&&pinterestBlocked){
      report('Autorize o uso das imagens do Pinterest antes de gerar.');
      return;
    }
    const referenceIds=new Set(scope.references.map(reference=>reference.id));
    const fingerprint=firstPostContextFingerprint(scope.expected,scope.pieceId);
    function sameRequest() {
      const state=getState();
      if(!isActive()||!isCurrentCredential()||!state||state.selection?.pieceId!==scope.pieceId||
        state.workflow.view!=='compose'||fingerprint!==firstPostContextFingerprint(state,scope.pieceId))return false;
      const currentReferences=effectiveReferences(state,scope.pieceId);
      return currentReferences.length===referenceIds.size&&currentReferences.every(reference=>referenceIds.has(reference.id));
    }

    lock.current=true;
    setBusy(true);
    setNotice(null);
    function done() {
      lock.current=false;
      if(isActive())setBusy(false);
    }

    let sentToChat=false;
    try {
      if(!await options.stopExploration()){
        report('A pausa das propostas ainda não foi confirmada. Consulte a mesma tentativa antes de gerar.');
        return;
      }
      if(!sameRequest()){
        report('O pedido mudou enquanto as propostas eram pausadas. Revise o texto e gere novamente.');
        return;
      }
      if(!includePinterest){
        for(const reference of scope.references){
          if(!reference.source||!('originUrl' in reference.source))continue;
          if(!sameRequest()||!await options.removeReference(reference.id,scope.pieceId))throw Error('reference_removal_not_confirmed');
          referenceIds.delete(reference.id);
        }
      }
      if(scope.proposal){
        if(!sameRequest())throw Error('reference_selection_changed');
        const {imageId}=scope.proposal;
        await options.commitProposal(scope.proposal,scope.pieceId);
        const current=getState();
        const selected=current&&effectiveReferences(current,scope.pieceId).find(reference=>
          reference.source&&'kind' in reference.source&&reference.source.kind==='generated'&&reference.source.imageId===imageId);
        if(!selected)throw Error('proposal_selection_unconfirmed');
        referenceIds.add(selected.id);
      }
      if(!sameRequest()){
        report('O pedido mudou antes do envio. Revise o texto e gere novamente.');
        return;
      }
      const state=getState();
      const photoId=state&&scope.productPhotoId&&effectiveReferences(state,scope.pieceId)
        .some(reference=>reference.id===scope.productPhotoId)?scope.productPhotoId:undefined;
      options.send(scope.pieceId,firstPostInstruction(scope.context.message,photoId),sent=>{
        done();
        if(!sent)report('Abra a conversa para acompanhar o estado deste pedido.',true);
      });
      sentToChat=true;
    } catch {
      report('Não foi possível confirmar a seleção para o post. Confira as referências antes de continuar.');
    } finally {if(!sentToChat)done();}
  }

  return {busy,isBusy:()=>lock.current,notice:notice?.pieceId===pieceId?notice:null,setNotice,generate};
}
