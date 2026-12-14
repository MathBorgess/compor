import {useEffect,useRef,useState,type RefObject} from 'react';
import {sha256Hex} from '../lib/browser-bytes.ts';
import {carouselArtId,carouselCompositionNotice,carouselPreviewId,carouselPlanFor,composeCarousel} from '../lib/studio-carousel-client';
import type {StudioDraft,StudioState} from '../lib/studio-domain';
import {getCurrentDraft,samePieceContent,setDraftCarouselArt,setDraftCarouselRender} from '../lib/studio-state.ts';
import {StudioStorageError} from '../lib/studio-storage.ts';
import type {useStudioState} from './use-studio-state';

type CarouselCompositionOptions = {
  userId:string;
  projectId:string;
  draft:StudioDraft|null;
  local:Pick<ReturnType<typeof useStudioState>,'storage'|'change'|'flush'> & {get:()=>StudioState};
  carouselRenderAvailable?:boolean;
  active:RefObject<boolean>;
  saveLock:RefObject<boolean>;
  isAuthenticated:()=>boolean;
  awaitConfirmedIdentity?:()=>Promise<boolean>;
  isStudioActive:()=>boolean;
  authenticatedFetch:typeof fetch;
  setNotice:(message:string)=>void;
};

async function carouselArtAddress(pieceId:string,frameId:string,sha256:string) {
  return {pieceId,baseVersion:0,kind:'art-layer' as const,frameId:await carouselArtId(frameId,sha256)};
}

export function useCarouselComposition({
  userId,projectId,draft,local,carouselRenderAvailable,active,saveLock,
  isAuthenticated,awaitConfirmedIdentity,isStudioActive,authenticatedFetch,setNotice,
}:CarouselCompositionOptions) {
  const carouselRequest=useRef<AbortController|null>(null);
  const carouselArtBusy=useRef(false);
  const [uploadingCarouselArt,setUploadingCarouselArt]=useState(false);
  const [composingCarousel,setComposingCarousel]=useState(false);
  const isCarouselBusy=()=>Boolean(carouselRequest.current||carouselArtBusy.current);

  async function changeCarouselArt(source:StudioDraft,frameId:string,file?:File) {
    const storage=local.storage.current;
    if (!storage||isCarouselBusy()||saveLock.current)return;
    carouselArtBusy.current=true;
    setUploadingCarouselArt(true);
    const sameSource=()=>{
      if(!isStudioActive())return false;
      const selected=getCurrentDraft(local.get());
      return selected?.pieceId===source.pieceId&&selected.baseVersion===source.baseVersion&&
        selected.expectedLatestVersion===source.expectedLatestVersion&&samePieceContent(selected.content,source.content);
    };
    const showNotice=(message:string)=>{
      if(isStudioActive()&&local.get().selection?.pieceId===source.pieceId)setNotice(message);
    };
    try {
      if (!isAuthenticated()) await awaitConfirmedIdentity?.();
      if (!sameSource()) throw Error('studio_scope_changed');
      let artSha256:string|null=null;
      if (file) {
        if (!file.size||file.size>4*1024*1024)throw Error('carousel_art_too_large');
        artSha256=await sha256Hex(await file.arrayBuffer());
        const scope={userId,projectId};
        const address=await carouselArtAddress(source.pieceId,frameId,artSha256);
        if (!sameSource())throw Error('studio_scope_changed');
        try {
          await storage.putDraftAsset({...scope,...address,file,ifAbsent:true});
        } catch (error) {
          if (!(error instanceof StudioStorageError)||error.code!=='studio_draft_asset_exists')throw error;
          const known=await storage.getDraftAsset(scope,address);
          if (!known||await sha256Hex(await known.file.arrayBuffer())!==artSha256)throw error;
        }
      }
      if (!sameSource()||saveLock.current)throw Error('studio_scope_changed');
      local.change(value=>setDraftCarouselArt(value,{pieceId:source.pieceId,baseVersion:source.baseVersion,frameId,artSha256}));
      await local.flush();
      showNotice('');
    }catch {
      showNotice('Confira a seleção e escolha um PNG ou JPEG de até 4 MiB.');
    }finally{
      carouselArtBusy.current=false;
      if(active.current)setUploadingCarouselArt(false);
    }
  }
  async function requestCarouselComposition(source:StudioDraft) {
    const storage=local.storage.current;
    if(!carouselRenderAvailable||!storage||isCarouselBusy()||saveLock.current||!isStudioActive())return;
    const controller=new AbortController();
    const checkAccess=()=>{
      controller.signal.throwIfAborted();
      if(!isStudioActive())throw Error('studio_scope_changed');
    };
    carouselRequest.current=controller;
    setComposingCarousel(true);setNotice('');
    try{
      const plan=carouselPlanFor(source.content);
      if(!plan)throw Error('carousel_plan_invalid');
      const {receipt,images}=await composeCarousel(projectId,plan,controller.signal,async(frameId,sha256)=>{
        const address=await carouselArtAddress(source.pieceId,frameId,sha256);
        const art=await storage.getDraftAsset({userId,projectId},address);
        checkAccess();
        return art?.file??null;
      },authenticatedFetch);
      checkAccess();
      for(const image of images){
        const frameId=await carouselPreviewId(image.frameId,image.sha256);
        checkAccess();
        await storage.putDraftAsset({userId,projectId,pieceId:source.pieceId,baseVersion:source.baseVersion,
          kind:'preview',frameId,file:image.file});
      }
      checkAccess();
      local.change(value=>setDraftCarouselRender(value,source,receipt));
      await local.flush();
    }catch(error){
      if(isStudioActive()&&!controller.signal.aborted){
        setNotice(carouselCompositionNotice(error));
      }
    }finally{
      if(carouselRequest.current===controller)carouselRequest.current=null;
      if(active.current)setComposingCarousel(false);
    }
  }
  useEffect(()=>()=>carouselRequest.current?.abort(),[draft?.pieceId,draft?.baseVersion]);

  return {changeCarouselArt,requestCarouselComposition,isCarouselBusy,uploadingCarouselArt,composingCarousel};
}
