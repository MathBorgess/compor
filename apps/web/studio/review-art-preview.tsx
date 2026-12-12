"use client";

import { useRef, useState } from "react";
import type { PostFormat } from "../lib/studio-domain";
import StudioDialog from "./studio-dialog";

type Zoom = 'fit' | 100 | 200;

function ArtViewer({ src, alt, onClose }: { src: string; alt: string; onClose: () => void }) {
  const [zoom, setZoom] = useState<Zoom>('fit');
  const [width, setWidth] = useState(0);
  const viewport = useRef<HTMLDivElement>(null);

  function selectZoom(value: Zoom) {
    if (value === zoom) return;
    viewport.current?.scrollTo(0, 0);
    setZoom(value);
  }

  return (
    <StudioDialog title="Visualizar arte" className="studio-art-viewer" closeLabel="Fechar visualização" onClose={onClose}>
      <div className="studio-art-viewer-toolbar">
        <p>Confira textos, datas e preços na imagem.</p>
        <div className="studio-art-viewer-zoom" role="group" aria-label="Ampliação">
          {(['fit', 100, 200] as const).map(value => (
            <button
              key={value}
              type="button"
              aria-pressed={zoom === value}
              disabled={value !== 'fit' && !width}
              onClick={() => selectZoom(value)}
            >
              {value === 'fit' ? 'Ajustar' : `${value}%`}
            </button>
          ))}
        </div>
      </div>
      <div ref={viewport} className="studio-art-viewer-viewport" role="region" aria-label="Área da imagem" tabIndex={0} data-zoom={zoom}>
        <img
          src={src}
          alt={alt}
          draggable={false}
          onLoad={event => setWidth(event.currentTarget.naturalWidth)}
          style={zoom === 'fit' ? undefined : { width: width * zoom / 100 }}
        />
      </div>
      <p className="studio-art-viewer-hint">Com zoom, role para explorar a imagem.</p>
    </StudioDialog>
  );
}

export default function ReviewArtPreview({ src, alt, format, frame }: { src: string; alt: string; format?: PostFormat; frame?: number }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <div className="studio-art-preview" data-format={format}>
        <img src={src} className="studio-export-preview" data-format={format} alt={alt} />
        <button type="button" className="studio-art-preview-open" aria-haspopup="dialog" aria-label={frame ? `Ampliar lâmina ${frame}` : undefined} onClick={() => setOpen(true)}>
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M8 4H4v4m12-4h4v4M4 16v4h4m12-4v4h-4" />
          </svg>
          {frame ? 'Ampliar' : 'Ampliar arte'}
        </button>
      </div>
      {open && <ArtViewer src={src} alt={alt} onClose={() => setOpen(false)} />}
    </>
  );
}
