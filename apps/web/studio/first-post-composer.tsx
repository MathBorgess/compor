"use client";

import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import styles from './first-post-composer.module.css';

export type FirstPostUploadRole = 'reference' | 'product';

export type FirstPostMaterial = {
  id: string;
  name: string;
  kind: 'upload' | 'pinterest' | 'proposal' | 'unknown';
  thumbnailUrl?: string;
  role?: FirstPostUploadRole;
};

export type FirstPostAction = {
  label: string;
  onClick: () => void;
  disabled?: boolean;
};

export type FirstPostComposerProps = {
  message: string;
  onMessageChange: (value: string) => void;
  offer: string;
  onOfferChange: (value: string) => void;
  audience: string;
  onAudienceChange: (value: string) => void;
  onSuggestContext?: () => void;
  details?: ReactNode;
  materials?: readonly FirstPostMaterial[];
  onRemoveMaterial?: (id: string) => void;
  onMaterialRoleChange?: (id: string, role: FirstPostUploadRole) => void;
  referencesOpen?: boolean;
  onOpenReferences: () => void;
  onCloseReferences: () => void;
  references?: ReactNode;
  primaryAction: FirstPostAction;
  secondaryActions?: ReactNode;
  notice?: { message: string; actions?: readonly FirstPostAction[] };
  previewStatus?: string;
};

const DOCK_MIN_WIDTH = 780;
const noMaterials: readonly FirstPostMaterial[] = [];
const materialKinds = [
  { kind: 'upload', singular: 'envio', plural: 'envios' },
  { kind: 'pinterest', singular: 'referência', plural: 'referências' },
  { kind: 'proposal', singular: 'proposta', plural: 'propostas' },
  { kind: 'unknown', singular: 'material sem origem', plural: 'materiais sem origem' },
] as const;

function summarizeMaterials(materials: readonly FirstPostMaterial[]) {
  return materialKinds.flatMap(({ kind, singular, plural }) => {
    const count = materials.filter(item => item.kind === kind).length;
    return count ? [`${count} ${count === 1 ? singular : plural}`] : [];
  }).join(' · ');
}

function materialLabel(item: FirstPostMaterial) {
  if (item.kind === 'upload') return item.role === 'product' ? 'Foto do produto' : 'Imagem de referência';
  if (item.kind === 'pinterest') return 'Pinterest';
  if (item.kind === 'proposal') return 'Proposta';
  return 'Origem desconhecida';
}

export default function FirstPostComposer({
  message, onMessageChange, offer, onOfferChange, audience, onAudienceChange, onSuggestContext,
  details, materials = noMaterials, onRemoveMaterial, onMaterialRoleChange,
  referencesOpen = false, onOpenReferences, onCloseReferences, references,
  primaryAction, secondaryActions, notice, previewStatus,
}: FirstPostComposerProps) {
  const headingId = useId(), messageId = useId(), contextId = useId(), dialogId = useId(), previewId = useId();
  const rootRef = useRef<HTMLDivElement>(null);
  const addRef = useRef<HTMLButtonElement>(null);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const dialogHeading = useRef<HTMLHeadingElement>(null);
  const removedMaterial = useRef<string | null>(null);
  const [editingContext, setEditingContext] = useState(false);
  const showContext = Boolean(editingContext || offer.trim() || audience.trim());
  const materialSummary = summarizeMaterials(materials);

  useEffect(() => {
    const id = removedMaterial.current;
    if (!id || materials.some(item => item.id === id)) return;
    removedMaterial.current = null;
    if (document.activeElement === document.body) addRef.current?.focus();
  }, [materials]);

  useEffect(() => {
    const root = rootRef.current, dialog = dialogRef.current, trigger = addRef.current;
    if (!referencesOpen || !root || !dialog) return;

    function displayReferences(container: HTMLDivElement, region: HTMLDialogElement) {
      const layout = container.clientWidth >= DOCK_MIN_WIDTH ? 'docked' : 'sheet';
      if (region.open && region.dataset.layout === layout) return;
      const active = document.activeElement;
      const focus = active instanceof HTMLElement && region.contains(active) ? active : dialogHeading.current;
      if (region.open) region.close();
      region.dataset.layout = layout;
      if (layout === 'docked') region.show();
      else region.showModal();
      focus?.focus({ preventScroll: true });
    }

    const syncLayout = () => displayReferences(root, dialog);
    syncLayout();
    const resize = new ResizeObserver(syncLayout);
    resize.observe(root);
    return () => {
      resize.disconnect();
      dialog.close();
      if (trigger?.isConnected) trigger.focus({ preventScroll: true });
    };
  }, [referencesOpen]);

  return (
    <div ref={rootRef} className={styles.root} data-first-post-composer>
      <div className="first-post-composer__workspace">
        <section className="first-post-composer__composer" aria-labelledby={headingId}>
          <header className="first-post-composer__heading">
            <h2 id={headingId}>Crie seu primeiro post</h2>
          </header>

          <form className="first-post-composer__form" onSubmit={event => {
            event.preventDefault();
            if (!primaryAction.disabled) primaryAction.onClick();
          }}>
            <div className="first-post-composer__field">
              <label htmlFor={messageId}>O que você quer criar?</label>
              <textarea id={messageId} value={message} onChange={event => onMessageChange(event.target.value)}
                maxLength={4000} rows={3} placeholder="Ex.: Divulgar meu curso de encadernação para iniciantes." />
            </div>

            <div className="first-post-composer__inline-actions">
              {onSuggestContext && <button type="button" className="studio-button-secondary" onClick={() => {
                setEditingContext(true);
                onSuggestContext();
              }}>Sugerir contexto</button>}
              {!showContext && <button type="button" className="studio-button-secondary studio-button-quiet"
                aria-controls={contextId} onClick={() => setEditingContext(true)}>Editar oferta e público</button>}
            </div>

            <div id={contextId} className="first-post-composer__context" hidden={!showContext}>
              <label className="first-post-composer__context-field">Oferta <input value={offer} onChange={event => onOfferChange(event.target.value)} placeholder="O que você oferece" /></label>
              <label className="first-post-composer__context-field">Público <input value={audience} onChange={event => onAudienceChange(event.target.value)} placeholder="Quem você quer alcançar" /></label>
            </div>
            {details}

            <div className="first-post-composer__materials">
              <div className="first-post-composer__materials-header">
                <button ref={addRef} type="button" className="studio-button-secondary" aria-label="Adicionar referências ao post" aria-haspopup="dialog"
                  aria-controls={dialogId} aria-expanded={referencesOpen} onClick={onOpenReferences}>
                  <span aria-hidden="true">+</span>&nbsp; Referências
                </button>
                {materialSummary && <p className="first-post-composer__count" aria-live={referencesOpen ? 'off' : 'polite'}>{materialSummary}</p>}
              </div>
              {materials.length > 0 ? (
                <ul className="first-post-composer__material-list" aria-label="Materiais escolhidos">
                  {materials.map(item => <li key={item.id} className="first-post-composer__material">
                    {item.thumbnailUrl ? <img src={item.thumbnailUrl} alt="" /> : <span className="first-post-composer__thumbnail-placeholder" aria-hidden="true" />}
                    <div className="first-post-composer__material-body">
                      <span title={item.name} className="first-post-composer__material-name">{item.name}</span>
                      {item.kind === 'upload' && onMaterialRoleChange ? (
                        <select aria-label={`Papel da imagem ${item.name}`} value={item.role ?? 'reference'}
                          onChange={event => onMaterialRoleChange(item.id, event.target.value === 'product' ? 'product' : 'reference')}>
                          <option value="reference">Imagem de referência</option>
                          <option value="product">Foto do produto</option>
                        </select>
                      ) : <span className="first-post-composer__material-kind">{materialLabel(item)}</span>}
                    </div>
                    {onRemoveMaterial && <button type="button" className="first-post-composer__remove-material" aria-label={`Retirar ${item.name}`} onClick={() => {
                      removedMaterial.current = item.id;
                      onRemoveMaterial(item.id);
                    }}>×</button>}
                  </li>)}
                </ul>
              ) : <p className="studio-hint">Adicione materiais se quiser orientar a arte.</p>}
            </div>

            {notice && <div className="first-post-composer__notice">
              <p role="status">{notice.message}</p>
              {notice.actions && <div className="first-post-composer__inline-actions">
                {notice.actions.map(action => <button key={action.label} type="button" className="studio-button-secondary" onClick={action.onClick} disabled={action.disabled}>{action.label}</button>)}
              </div>}
            </div>}

            <div className="first-post-composer__submit">
              <button type="submit" className="studio-button" disabled={primaryAction.disabled}>{primaryAction.label}</button>
              {secondaryActions && <div className="first-post-composer__inline-actions">{secondaryActions}</div>}
            </div>
          </form>
        </section>

        <div className="first-post-composer__dock">
          <section className="first-post-composer__preview" aria-labelledby={previewId}>
            <header className="first-post-composer__preview-header">
              <h2 id={previewId}>Prévia do post</h2>
            </header>
            {previewStatus && <p className="first-post-composer__preview-notice" role="status">{previewStatus}</p>}
            {!previewStatus && <div className="first-post-composer__preview-empty">
              <h3>Seu post aparece aqui</h3>
            </div>}
          </section>

          <dialog id={dialogId} ref={dialogRef} className="first-post-composer__reference-dialog" aria-label="Referências deste post"
            onCancel={event => { if (event.target === event.currentTarget) { event.preventDefault(); onCloseReferences(); } }}
            onKeyDown={event => {
              if (event.defaultPrevented || event.key !== 'Escape' || event.currentTarget.dataset.layout !== 'docked') return;
              if (event.target instanceof Element && event.target.closest('dialog') !== event.currentTarget) return;
              event.preventDefault();
              onCloseReferences();
            }}>
            <header className="first-post-composer__dialog-header">
              <h2 ref={dialogHeading} tabIndex={-1}>Referências deste post</h2>
              <button type="button" className="first-post-composer__dialog-close" aria-label="Fechar referências do post" onClick={onCloseReferences}>×</button>
            </header>
            <div className="first-post-composer__dialog-body" data-first-post-reference-scroll>{references}</div>
            <footer className="first-post-composer__dialog-footer">
              <p className="first-post-composer__count" role="status">{materials.length} {materials.length === 1 ? 'escolhida' : 'escolhidas'}</p>
              <button type="button" className="studio-button" onClick={onCloseReferences}>Voltar ao post</button>
            </footer>
          </dialog>
        </div>
      </div>
    </div>
  );
}
