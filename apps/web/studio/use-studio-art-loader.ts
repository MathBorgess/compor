import {useEffect,useRef,useState} from 'react';
import type {PieceContent,PieceFrame,StudioDraft} from '../lib/studio-domain';
import {loadReviewFrames} from '../lib/studio-review-frames.ts';
import type {useStudioState} from './use-studio-state';

type ArtLoaderOptions = {
  draft:StudioDraft|null;
  storage:ReturnType<typeof useStudioState>['storage'];
  inPostCatalog:boolean;
  workingImage:(pieceId:string,baseVersion:number)=>Promise<Blob|null>;
  canonicalImage:(pieceId:string,version:number)=>Promise<Blob|null>;
  workingFrameImage:(pieceId:string,baseVersion:number,frame:PieceFrame,content:PieceContent)=>Promise<Blob|null>;
  setBase:(file:Blob|null)=>void;
  setNotice:(message:string)=>void;
};

export function useStudioArtLoader({
  draft,storage,inPostCatalog,workingImage,canonicalImage,workingFrameImage,setBase,setNotice,
}:ArtLoaderOptions) {
  const [activeFrameId,setActiveFrameId]=useState<string|null>(null);
  const [frameBlobs,setFrameBlobs]=useState<Record<string,Blob>>({});
  const [carouselFrames,setCarouselFrames]=useState<{receiptKey:string;blobs:Record<string,Blob>}|null>(null);
  const baseLoadGeneration=useRef(0);
  const draftFrameIds = (draft?.content.frames ?? []).map(frame => frame.id).join(',');
  const draftFrameAssets = (draft?.content.frames ?? []).map(frame => frame.assetId ?? '').join(',');
  const receiptKey=draft?.content.carouselRender
    ? [draft.pieceId,draft.baseVersion,draftFrameIds,draftFrameAssets,draft.content.carouselRender.planSha256,
        ...draft.content.carouselRender.frames.map(frame=>frame.sha256)].join(':')
    : null;
  const visibleFrameBlobs=draft?.content.carouselPlan
    ? carouselFrames?.receiptKey===receiptKey ? carouselFrames.blobs : {}
    : frameBlobs;

  useEffect(() => {
    const frames = draft?.content.frames ?? [];
    if (!frames.length) {
      setActiveFrameId(null);
      setFrameBlobs({});
      return;
    }
    setActiveFrameId(current => current && frames.some(frame => frame.id === current) ? current : frames[0].id);
  }, [draft?.pieceId, draft?.baseVersion, draftFrameIds]);
  useEffect(() => {
    if (inPostCatalog) return;
    setBase(null);
    setFrameBlobs({});
    setCarouselFrames(null);
    const loadGeneration=++baseLoadGeneration.current;
    if (!draft || !storage.current) return;
    let live = true;
    const pieceId=draft.pieceId, baseVersion=draft.baseVersion;
    if(!draft.content.carouselPlan) workingImage(pieceId, baseVersion)
      .then(async file=>{
        if(!live||loadGeneration!==baseLoadGeneration.current)return;
        if(file){setBase(file);return;}
        if(baseVersion<1)return;
        const remote=await canonicalImage(pieceId, baseVersion);
        if(live&&loadGeneration===baseLoadGeneration.current&&remote)setBase(remote);
      })
      .catch(() => {
        if (live&&loadGeneration===baseLoadGeneration.current)
          setNotice("Não foi possível recuperar a imagem desta versão.");
      });
    const frames = draft.content.frames ?? [];
    if (frames.length) {
      const publishFrame=receiptKey ? (id:string,file:Blob) => {
        if(!live)return;
        setCarouselFrames(current=>({
          receiptKey,
          blobs:{...(current?.receiptKey===receiptKey ? current.blobs : {}),[id]:file},
        }));
      } : undefined;
      loadReviewFrames(frames, frame=>workingFrameImage(pieceId,baseVersion,frame,draft.content), publishFrame).then(({blobs,failed}) => {
        if(!live)return;
        if(draft.content.carouselPlan){
          const cover=frames.find(frame=>frame.position===1);
          if(cover)setBase(blobs[cover.id]??null);
        }else setFrameBlobs(current=>({...blobs,...current}));
        if(failed)setNotice('Não foi possível verificar todas as lâminas desta versão.');
      });
    }
    return () => {
      live = false;
    };
  }, [draft?.pieceId, draft?.baseVersion, draftFrameIds, draftFrameAssets, draft?.content.carouselPlan!==undefined, receiptKey, inPostCatalog]);

  function invalidateBaseLoad() {
    baseLoadGeneration.current++;
  }

  return {activeFrameId,setActiveFrameId,frameBlobs,setFrameBlobs,visibleFrameBlobs,invalidateBaseLoad};
}
