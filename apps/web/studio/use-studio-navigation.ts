import { useCallback, useEffect, useEffectEvent, useRef, useState } from 'react';
import type {StudioWorkflow} from '../lib/studio-domain';
import type { StudioDrawer, StudioStage } from './studio-shell';

type SettingsTab = 'context' | 'ai' | 'references' | 'direction' | 'materials' | 'history' | null;
type ReferenceSurface = 'project' | 'post' | 'composer' | null;

export function useStudioNavigation(userId: string, projectId: string, phase: StudioWorkflow['phase'] | undefined, clearNotice: () => void) {
  const [stage, setStage] = useState<StudioStage>('studio');
  const [stageRestored, setStageRestored] = useState(false);
  const [drawer, setDrawer] = useState<StudioDrawer>(null);
  const [artPreview, setArtPreview] = useState<Blob | null>(null);
  const [settings, setSettingsTab] = useState<SettingsTab>(null);
  const [referenceSurface, setReferenceSurface] = useState<ReferenceSurface>(null);
  const loaded = phase !== undefined;
  const storageKey = `compor-studio-stage:${userId}:${projectId}`;
  const restoreStage = useEffectEvent(() => {
    try {
      const saved = sessionStorage.getItem(storageKey);
      if (phase === 'ready' && (saved === 'studio' || saved === 'review' || saved === 'export')) setStage(saved);
    } catch { /* navigation still works without session storage */ }
    setStageRestored(true);
  });

  useEffect(() => { if (loaded) restoreStage(); }, [loaded, storageKey]);
  useEffect(() => {
    if (!stageRestored) return;
    try { sessionStorage.setItem(storageKey, stage); } catch { /* optional preference */ }
  }, [stage, stageRestored, storageKey]);

  function nextStage(value: StudioStage) {
    setStage(value);
    clearNotice();
    if (value !== 'studio') setArtPreview(null);
  }
  const setSettings = useCallback((value: SettingsTab, surface: ReferenceSurface = null) => {
    if (value === 'references') setStage('studio');
    setReferenceSurface(value === 'references' ? surface : null);
    setSettingsTab(value);
  }, []);
  const closeSettings = useCallback(() => { setSettings(null); setDrawer(null); }, [setSettings]);
  return { stage, stageRestored, setStage, nextStage, drawer, setDrawer, artPreview, setArtPreview,
    settings: settings ?? (drawer === 'marca' ? 'direction' : drawer === 'bases' ? 'materials' : null),
    referenceSurface, setSettings, closeSettings };
}

type AddressOptions = {
  loaded: boolean;
  prepared: boolean;
  catalogLoaded: boolean;
  openPieceId: string | null;
  routePieceId: string | null;
  targetKnown: boolean;
  targetRemoved: boolean;
  openedFromUrl: boolean;
  openPost: (id: string) => void;
  showPosts: () => void;
  onRoutePiece: (id: string | null, replace: boolean) => void;
};

/** The URL addresses the post, while settings and drafts remain part of its workspace. */
export function useStudioPostAddress(options: AddressOptions) {
  const { loaded, prepared, catalogLoaded, openPieceId, routePieceId, targetKnown, targetRemoved } = options;
  const sync = useRef<{ target: string | null | undefined; tried: boolean; done: boolean; resume: boolean }>({
    target: undefined, tried: false, done: false, resume: !options.openedFromUrl,
  });
  const openPost = useEffectEvent(options.openPost);
  const showPosts = useEffectEvent(options.showPosts);
  const writeRoute = useEffectEvent(options.onRoutePiece);

  useEffect(() => {
    const state = sync.current;
    if (state.target !== routePieceId) {
      const resume = state.target === undefined && state.resume && routePieceId === null;
      Object.assign(state, { target: routePieceId, tried: false, done: resume });
    }
    if (loaded && state.resume && openPieceId === routePieceId) state.resume = false;
    if (state.done || !loaded) return;
    if (openPieceId === routePieceId) { state.done = true; return; }
    if (state.tried || !prepared) { state.done = true; writeRoute(openPieceId, true); return; }
    if (routePieceId === null) { state.tried = true; showPosts(); return; }
    if (!targetKnown && !catalogLoaded) return;
    state.tried = true;
    if (!targetKnown || targetRemoved) { showPosts(); writeRoute(null, true); return; }
    openPost(routePieceId);
  }, [loaded, prepared, openPieceId, routePieceId, catalogLoaded, targetKnown, targetRemoved]);

  useEffect(() => {
    const state = sync.current;
    if (loaded && state.done && openPieceId !== routePieceId) {
      writeRoute(openPieceId, state.resume);
      state.resume = false;
    }
  }, [loaded, openPieceId, routePieceId]);
}

/** Only an explicitly requested post can advance automatically to review. */
export function useFirstPostReview(
  pieceId: string | undefined,
  ready: boolean,
  canNavigate: boolean,
  openReview: () => void,
) {
  const [requestedPiece, setRequestedPiece] = useState<string | null>(null);
  const review = useEffectEvent(openReview);
  useEffect(() => {
    if (!requestedPiece) return;
    if (requestedPiece !== pieceId) { setRequestedPiece(null); return; }
    if (!ready || !canNavigate) return;
    setRequestedPiece(null);
    review();
  }, [requestedPiece, pieceId, ready, canNavigate]);
  return setRequestedPiece;
}
