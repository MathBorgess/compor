"use client";

import { useId, useLayoutEffect, useRef, useState } from "react";
import type { PieceFrame, PostFormat, StudioDraft } from "../lib/studio-domain";
import { createStudioZip } from '../lib/studio-zip';
import { composeStudioPng } from "../lib/studio-compose";
import { postFormatOption } from "../lib/studio-post-formats";
import { frameArt } from "../lib/studio-post-readiness";
import ReviewArtPreview from "./review-art-preview";
import StudioCaptionCount from './studio-caption-count';
import { errorMessage } from "./studio-ui-types";
import { useObjectUrl } from './use-object-url.ts';

const EMPTY_LIST: readonly never[] = [];
const EMPTY_FRAME_BLOBS: Readonly<Record<string, Blob>> = {};

function sanitizeFileBase(title: string) {
  return title.trim().replace(/[\\/<>:"|?*\u0000-\u001f]/g, "-") || "post";
}

function frameFilename(fileBase: string, position: number, extension = 'png') {
  return `${fileBase}-${String(position).padStart(2, '0')}.${extension}`;
}

function FrameReviewCard({
  frame,
  blob,
  alt,
  busy,
  onDownload,
}: {
  frame: PieceFrame;
  blob: Blob | null;
  alt?: string;
  busy: boolean;
  onDownload: (frame: PieceFrame, blob: Blob) => void;
}) {
  const url = useObjectUrl(blob);
  return (
    <article className="studio-review-frame-card" aria-label={`Lâmina ${frame.position}`}>
      <header>
        <strong>{frame.position}. {frame.role || `Lâmina ${frame.position}`}</strong>
      </header>
      {url ? (
        <ReviewArtPreview
          key={url}
          src={url}
          alt={alt ?? `Prévia da lâmina ${frame.position}`}
          frame={frame.position}
        />
      ) : (
        <p className="studio-hint">Imagem desta lâmina ainda não disponível.</p>
      )}
      {frame.headline && <p className="studio-review-frame-copy">{frame.headline}</p>}
      <button
        type="button"
        className="studio-button-secondary"
        disabled={busy || !blob}
        onClick={() => { if (blob) onDownload(frame, blob); }}
      >
        Baixar lâmina {frame.position}
      </button>
    </article>
  );
}

export type ConfirmedFactItem = { id: string; label: string; value: string };

export default function StudioReview({
  title,
  downloadTitle = title,
  postUrl,
  confirmedFacts = EMPTY_LIST,
  draft,
  base,
  format = 'single',
  frames = EMPTY_LIST,
  frameBlobs = EMPTY_FRAME_BLOBS,
  saving = false,
  composing = false,
  uploadingArt = false,
  hasLocalPreview = false,
  onCompose,
  onCaptionChange,
  onSave,
  onApprove,
}: {
  title: string;
  downloadTitle?: string;
  postUrl?: string;
  confirmedFacts?: readonly ConfirmedFactItem[];
  draft: StudioDraft | null;
  base: Blob | null;
  format?: PostFormat;
  frames?: readonly PieceFrame[];
  frameBlobs?: Readonly<Record<string, Blob>>;
  saving?: boolean;
  composing?: boolean;
  uploadingArt?: boolean;
  hasLocalPreview?: boolean;
  onCompose?: () => void;
  onCaptionChange?: (value:string) => void;
  onSave?: () => void;
  onApprove?: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [downloaded, setDownloaded] = useState(false);
  const [copied, setCopied] = useState(false);
  const [linkCopyStatus, setLinkCopyStatus] = useState<'copied' | 'manual' | null>(null);
  const [postedLocal, setPostedLocal] = useState(false);
  const [editingCaption,setEditingCaption]=useState(false);
  const controlsBusy=busy||saving||composing||uploadingArt;
  const [notice, setNotice] = useState("");
  const generation = useRef(0);
  const locked = useRef(false);
  const url = useObjectUrl(base);
  const availabilityId = useId();
  const orderedFrames = [...frames].sort((a, b) => a.position - b.position);
  const frameExportKey = JSON.stringify(orderedFrames.map(({id, position, assetId}) => [id, position, assetId]));
  const exportFrameBlobs = Object.keys(frameBlobs).length > 0 ? frameBlobs : EMPTY_FRAME_BLOBS;
  const [isCarousel, isMultiFrame, governed, render, reviewFrames, availableFrames] = frameArt(format, orderedFrames, frameBlobs, base, draft?.content);
  const extension = governed ? 'jpg' : 'png';
  const completeCarousel = isCarousel && availableFrames.length === orderedFrames.length;
  const coverUrl = useObjectUrl(isCarousel ? reviewFrames.find(([frame]) => frame.position === 1)?.[1] ?? null : null);
  const formatOption = postFormatOption(format);
  const fileBase = `${sanitizeFileBase(downloadTitle)}-v${draft?.baseVersion}`;
  const caption = draft?.content.caption ?? '';
  const paragraphCount = caption ? caption.split(/\n\s*\n/).map(block => block.trim()).filter(Boolean).length : 0;
  const isSaved = Boolean(draft && !draft.dirty && !hasLocalPreview && draft.baseVersion >= 1);
  const isApproved = Boolean(isSaved && draft?.approval?.status === 'approved');
  const canNativeShare = typeof navigator !== 'undefined' && typeof navigator.share === 'function';
  const showNativeShare = canNativeShare && !isMultiFrame && Boolean(base);

  useLayoutEffect(() => {
    setPostedLocal(false);
    setEditingCaption(false);
  }, [draft?.pieceId, draft?.baseVersion]);

  useLayoutEffect(() => {
    generation.current++;
    locked.current = false;
    setBusy(false);
    setDownloaded(false);
    setCopied(false);
    setLinkCopyStatus(null);
    setNotice("");
    return () => { generation.current++; };
  }, [base, draft?.pieceId, draft?.baseVersion, downloadTitle, format, frameExportKey, exportFrameBlobs, extension, render?.planSha256, postUrl]);

  function triggerDownload(file: Blob, filename: string, current: number) {
    if (current !== generation.current) return false;
    const object = URL.createObjectURL(file);
    const anchor = document.createElement("a");
    anchor.href = object;
    anchor.download = filename;
    anchor.click();
    setTimeout(() => URL.revokeObjectURL(object), 1000);
    return true;
  }

  async function triggerPngDownload(blob: Blob, filename: string, current: number) {
    return triggerDownload(await composeStudioPng({ base: blob }), filename, current);
  }

  async function exportArt(prepare: (current: number, isCurrent: () => boolean) => Promise<void>, progress = "") {
    if (locked.current) return;
    const current = generation.current;
    const isCurrent = () => current === generation.current;
    locked.current = true;
    setBusy(true);
    setNotice(progress);
    try {
      await prepare(current, isCurrent);
    } catch (error) {
      if (isCurrent()) setNotice(errorMessage(error));
    } finally {
      if (isCurrent()) { locked.current = false; setBusy(false); }
    }
  }

  async function downloadFrame(frame: PieceFrame, blob: Blob) {
    if (!draft) return;
    await exportArt(async current => {
      const file = governed ? blob : await composeStudioPng({ base: blob });
      triggerDownload(file, frameFilename(fileBase, frame.position, extension), current);
    });
  }

  async function download() {
    if (!draft || (isMultiFrame ? !availableFrames.length : !base)) return;
    await exportArt(async (current, isCurrent) => {
      if (isMultiFrame) {
        for (const [frame, blob] of availableFrames) {
          if (!await triggerPngDownload(blob, frameFilename(fileBase, frame.position), current)) return;
        }
      } else if (base && !await triggerPngDownload(base, `${fileBase}.png`, current)) {
        return;
      }
      if (isCurrent()) {
        setDownloaded(true);
        setNotice(isMultiFrame
          ? `${availableFrames.length} ${availableFrames.length === 1 ? 'lâmina preparada' : 'lâminas preparadas'} para download em ordem.`
          : "Arte baixada.");
      }
    });
  }

  async function downloadCarousel() {
    if (!draft || !completeCarousel || saving) return;
    await exportArt(async (current, isCurrent) => {
      const entries = [];
      for (const [frame, blob] of availableFrames) {
        if (!isCurrent()) return;
        entries.push({name: frameFilename(fileBase, frame.position, extension), file: governed ? blob : await composeStudioPng({base: blob})});
      }
      entries.push({name: 'legenda.txt', file: new Blob([caption], {type: 'text/plain;charset=utf-8'})});
      if (render) {
        const alt = render.frames.map(({alt},index)=>({index:index+1,alt}));
        entries.push({name:'alt-text.json',file:new Blob([JSON.stringify(alt,null,2)+'\n'],{type:'application/json'})});
      }
      const archive = await createStudioZip(entries, isCurrent);
      if (archive && triggerDownload(archive, `${fileBase}.zip`, current)) {
        setDownloaded(true);
        setNotice('Download do ZIP iniciado.');
      }
    }, 'Preparando ZIP…');
  }

  async function copyText(text: string, link = false) {
    const current = generation.current;
    let success = true;
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      success = false;
    }
    if (current !== generation.current) return;
    if (link) setLinkCopyStatus(success ? 'copied' : 'manual');
    else if (success) setCopied(true);
    setNotice(link
      ? success ? "Link do post copiado." : "Selecione e copie o link do post manualmente."
      : success ? "Legenda copiada." : "Selecione e copie a legenda manualmente.");
  }

  async function shareNative() {
    if (!base || !draft || !canNativeShare) return;
    let fallback = false;
    await exportArt(async (_, isCurrent) => {
      try {
        const png = await composeStudioPng({ base });
        if (!isCurrent()) return;
        const file = new File([png], `${fileBase}.png`, { type: 'image/png' });
        if (navigator.canShare?.({ files: [file] })) {
          await navigator.share({ files: [file], title: downloadTitle, text: caption });
          if (!isCurrent()) return;
          setDownloaded(true);
          if (caption) setCopied(true);
          setNotice("Arte compartilhada.");
          return;
        }
      } catch (error) {
        if (error instanceof DOMException && error.name === 'AbortError') return;
      }
      fallback = isCurrent();
    });
    if (fallback) await download();
  }

  const statusBadge = postedLocal
    ? 'Postado ✓'
    : isApproved
      ? `★ Pronto para postar · v${draft?.baseVersion}`
      : isSaved
        ? `Salvo · v${draft?.baseVersion}`
        : 'Em criação';
  const downloadDisabled = isCarousel ? controlsBusy || !completeCarousel
    : busy || (isMultiFrame ? !availableFrames.length : !base);
  const downloadLabel = isCarousel ? "Baixar carrossel em ZIP" : busy ? "Preparando…"
    : isMultiFrame ? `Baixar todas (${availableFrames.length} PNGs)` : "Baixar PNG";
  const missingPositions = isCarousel && !completeCarousel
    ? reviewFrames.flatMap(([frame, blob]) => blob ? [] : [frame.position]) : [];

  return (
    <section className="studio-review-kit" aria-label="Arte e legenda do projeto">
      <div className="studio-review-head">
        <div>
          <h3>{title}</h3>
          <p className="studio-hint">
            {downloadTitle !== title ? `${downloadTitle} · ` : ''}
            {formatOption.label} · {formatOption.ratioLabel}
            {isMultiFrame ? ` · ${orderedFrames.length} lâminas` : ''}
          </p>
        </div>
        <span className="studio-badge" data-status={postedLocal ? 'posted' : isApproved ? 'approved' : isSaved ? 'saved' : 'draft'}>
          {statusBadge}
        </span>
      </div>
      <ol className="studio-review-checklist" aria-label="Passos do kit para postar">
        {([
          [isSaved, `Salvo na nuvem · v${draft?.baseVersion} ✓`, hasLocalPreview ? 'Nova imagem local ainda não salva' : 'Rascunho local'],
          [downloaded, 'Arte baixada ✓', 'Baixar arte'],
          [copied, 'Legenda copiada ✓', 'Copiar legenda'],
        ] as const).map(([done, complete, pending], index) => (
          <li key={pending} data-done={String(done)}>{index + 1}. {done ? complete : pending}</li>
        ))}
      </ol>
      {hasLocalPreview && (
        <p className="studio-hint" role="status">
          Você trocou a imagem neste navegador. Salve como nova versão antes de marcar como pronto para postar.
        </p>
      )}
      {confirmedFacts.length > 0 && (
        <div key={draft ? `${draft.pieceId}:${draft.baseVersion}` : undefined} className="studio-review-facts" role="group" aria-label="Conferência de fatos confirmados">
          <p className="studio-hint">Confira estes dados na arte antes de postar:</p>
          <ul className="studio-review-facts-list">
            {confirmedFacts.map(fact => (
              <li key={fact.id}>
                <label className="studio-review-fact-item">
                  <input type="checkbox" />
                  <span><strong>{fact.label}:</strong> {fact.value}</span>
                </label>
              </li>
            ))}
          </ul>
        </div>
      )}
      {isCarousel && !completeCarousel && (
        <p id={availabilityId} className="studio-hint" role="status">
          {governed && !render
            ? (composing ? 'Compondo e verificando as lâminas…' : 'Componha as lâminas deste plano para revisar as imagens.')
            : `Carrossel incompleto. ${availableFrames.length} de ${orderedFrames.length} lâminas disponíveis. ${missingPositions.length === 1 ? 'Falta' : 'Faltam'} ${missingPositions.join(', ')}.`}
        </p>
      )}
      {coverUrl && (
        <details className="studio-carousel-profile">
          <summary>Prévia da capa no perfil</summary>
          <img src={coverUrl} alt="Capa do carrossel com recorte central de perfil em 3:4" />
        </details>
      )}
      {isMultiFrame ? (
        <div className="studio-review-frames-grid">
          {reviewFrames.map(([frame, blob]) => (
            <FrameReviewCard
              key={frame.id}
              frame={frame}
              blob={blob}
              alt={render?.frames.find(item=>item.frameId===frame.id)?.alt}
              busy={busy}
              onDownload={downloadFrame}
            />
          ))}
        </div>
      ) : url ? (
        <ReviewArtPreview
          key={url}
          src={url}
          format={format}
          alt="Prévia da arte integral, sem textos adicionados pelo aplicativo"
        />
      ) : (
        <p>A imagem deste post ainda não está disponível. Volte ao estúdio para escolher ou recuperar a arte.</p>
      )}
      {(caption||onCaptionChange) && (
        <div className="studio-review-caption-block">
          <p>
            <StudioCaptionCount length={caption.length} prefix={`${paragraphCount} ${paragraphCount === 1 ? 'parágrafo' : 'parágrafos'} · `} />
          </p>
          {onCaptionChange&&editingCaption
            ? <label>Legenda<textarea autoFocus rows={5} maxLength={4000} value={caption} onChange={event=>onCaptionChange(event.target.value)} /></label>
            : caption && <p className="studio-review-caption">{caption}</p>}
          {onCaptionChange&&<button type="button" className="studio-button-secondary" onClick={()=>setEditingCaption(value=>!value)}>{editingCaption?'Concluir edição':'Editar legenda'}</button>}
        </div>
      )}
      <div className="studio-review-actions">
        {governed && !completeCarousel && onCompose && (
          <button type="button" className="studio-button" disabled={controlsBusy} onClick={onCompose}>
            {composing ? 'Compondo…' : 'Compor lâminas'}
          </button>
        )}
        {(isCarousel || hasLocalPreview || onCaptionChange&&draft?.dirty) && draft && onSave && (
          <button type="button" className="studio-button-secondary" disabled={controlsBusy || (governed && !completeCarousel)} onClick={onSave}>
            {saving ? "Salvando…" : "Salvar versão"}
          </button>
        )}
        <button
          type="button"
          className="studio-button"
          data-downloaded={downloaded ? 'true' : undefined}
          disabled={downloadDisabled || !draft}
          aria-describedby={isCarousel && !completeCarousel ? availabilityId : undefined}
          onClick={isCarousel ? downloadCarousel : download}
        >
          {downloadLabel}
        </button>
        {showNativeShare && (
          <button type="button" className="studio-button-secondary" disabled={busy || !base || !draft} onClick={() => { void shareNative(); }}>
            Compartilhar / Salvar nas Fotos
          </button>
        )}
        <button
          type="button"
          className="studio-button-secondary"
          data-copied={copied ? 'true' : undefined}
          disabled={!draft?.content.caption}
          onClick={() => { void copyText(caption); }}
        >
          Copiar legenda
        </button>
        {onApprove && isSaved && !isApproved && (
          <button type="button" className="studio-button-secondary" disabled={controlsBusy} onClick={onApprove}>
            ★ Marcar como pronto para postar
          </button>
        )}
        {draft && (
          <button
            type="button"
            className="studio-button-quiet"
            aria-pressed={postedLocal}
            onClick={() => setPostedLocal(value => !value)}
          >
            {postedLocal ? 'Postado ✓' : 'Marcar como postado'}
          </button>
        )}
      </div>
      {!showNativeShare && postUrl && (
        <details className="studio-review-handoff">
          <summary>Vai postar pelo celular? Abra este post no telefone</summary>
          <div className="studio-review-handoff-body">
            <p className="studio-hint">Copie o link deste post e abra no celular para salvar a arte nas Fotos e colar a legenda no Instagram.</p>
            <button
              type="button"
              className="studio-button-secondary"
              onClick={() => { void copyText(postUrl, true); }}
            >
              {linkCopyStatus === 'copied' ? 'Link copiado ✓' : 'Copiar link deste post'}
            </button>
            {linkCopyStatus === 'manual' && (
              <input className="studio-review-caption" type="text" aria-label="Link deste post" value={postUrl} readOnly />
            )}
          </div>
        </details>
      )}
      {notice && <p role="status">{notice}</p>}
    </section>
  );
}
