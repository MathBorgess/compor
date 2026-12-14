"use client";

import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import type { PostFormatOption } from '../lib/studio-post-formats';
import styles from './first-post-composer.module.css';
import StudioIcon from './studio-icon';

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
  kind?: 'primary' | 'secondary';
  href?: string;
};

export type FirstPostComposerProps = {
  heading?: string;
  postName?: string;
  onPostNameChange?: (value: string) => void;
  format?: ReactNode;
  previewRatio: PostFormatOption['ratioLabel'];
  message: string;
  onMessageChange: (value: string) => void;
  offer: string;
  onOfferChange: (value: string) => void;
  audience: string;
  onAudienceChange: (value: string) => void;
  onSuggestContext?: () => void;
  details?: ReactNode;
  materials?: readonly FirstPostMaterial[];
  referenceSelectionPending?: boolean;
  onRemoveMaterial?: (id: string) => void;
  onMaterialRoleChange?: (id: string, role: FirstPostUploadRole) => void;
  referencesOpen?: boolean;
  onOpenReferences: () => void;
  onCloseReferences: () => void;
  references?: ReactNode;
  primaryAction?: FirstPostAction;
  secondaryActions?: ReactNode;
  status?: string;
  issue?: {title: string; description?: ReactNode; action?: FirstPostAction; inReferences?: boolean};
  question?: {prompt: string; choices: readonly FirstPostAction[]};
  chatDetails?: ReactNode;
  readOnly?: boolean;
  notice?: string;
  previewStatus?: string;
};

const DOCK_MIN_WIDTH = 700;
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

function IssueAction({action}: {action: FirstPostAction}) {
  const className = action.kind === 'secondary' ? 'studio-button-secondary' : 'studio-button';
  if (action.href) return <a href={action.href} className={className} aria-disabled={action.disabled || undefined}
    onClick={event => {
      if (action.disabled) event.preventDefault();
      else if (event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey) {
        event.preventDefault();
        action.onClick();
      }
    }}>{action.label}</a>;
  return <button type="button" className={className} disabled={action.disabled} onClick={action.onClick}>{action.label}</button>;
}

export default function FirstPostComposer({
  heading = 'Crie seu primeiro post', postName, onPostNameChange, format,
  message, onMessageChange, offer, onOfferChange, audience, onAudienceChange, onSuggestContext,
  details, materials = noMaterials, referenceSelectionPending = false, onRemoveMaterial, onMaterialRoleChange,
  referencesOpen = false, onOpenReferences, onCloseReferences, references,
  primaryAction, secondaryActions, status, issue, question, chatDetails, readOnly = false,
  notice, previewRatio, previewStatus,
}: FirstPostComposerProps) {
  const headingId = useId(), messageId = useId(), nameId = useId(), contextId = useId(), dialogId = useId(), previewId = useId();
  const contextHeadingId = useId(), contextDescriptionId = useId();
  const rootRef = useRef<HTMLDivElement>(null);
  const addRef = useRef<HTMLButtonElement>(null);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const dialogHeading = useRef<HTMLHeadingElement>(null);
  const removedMaterial = useRef<string | null>(null);
  const [editingContext, setEditingContext] = useState(false);
  const locked = readOnly;
  const showContext = !locked && editingContext;
  const waiting = referenceSelectionPending && materials.length > 0;
  const materialSummary = waiting
    ? materials.length === 1 ? '1 referência aguardando vínculo' : materials.length + ' referências aguardando vínculo'
    : summarizeMaterials(materials);
  const selectionCount = waiting ? materialSummary : materials.length + (materials.length === 1 ? ' escolhida' : ' escolhidas');
  const submit = issue || question ? undefined : primaryAction;
  const panelAction = referencesOpen && issue?.inReferences ? issue.action : undefined;


  useEffect(() => {
    const id = removedMaterial.current;
    if (!id || materials.some(item => item.id === id)) return;
    removedMaterial.current = null;
    if (document.activeElement === document.body) addRef.current?.focus();
  }, [materials]);

  useEffect(() => {
    const root = rootRef.current, dialog = dialogRef.current, trigger = addRef.current;
    if (!referencesOpen || !root || !dialog) return;
    const main = root.closest('#studio-main');
    const originalScroll = main?.scrollTop;
    const windowScroll = window.scrollY;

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
      if (!trigger?.isConnected) return;
      trigger.focus({ preventScroll: true });
      if (dialog.dataset.layout === 'sheet') {
        if (main && originalScroll !== undefined) main.scrollTop = originalScroll;
        window.scrollTo({ top: windowScroll, behavior: 'instant' });
      }
    };
  }, [referencesOpen]);

  return (
    <div ref={rootRef} className={styles.root} data-first-post-composer>
      <div className="first-post-composer__workspace">
        <section className="first-post-composer__composer" aria-labelledby={headingId}>
          <header className="first-post-composer__heading">
            <h2 id={headingId}>{heading}</h2>
            {status && <p className="first-post-composer__count" role="status">{status}</p>}
          </header>

          <form className="first-post-composer__form" onSubmit={event => {
            event.preventDefault();
            if (!submit?.disabled) submit?.onClick();
          }}>
            {!locked && (postName !== undefined || format) && <div className="first-post-composer__post-fields">
              {postName !== undefined && <div className="first-post-composer__field">
                <label htmlFor={nameId}>Nome do post</label>
                <input id={nameId} value={postName} maxLength={200} readOnly={!onPostNameChange}
                  onChange={event => onPostNameChange?.(event.target.value)} />
              </div>}
              {format && <div className="first-post-composer__field first-post-composer__format">{format}</div>}
            </div>}
            {locked && postName && heading !== postName && <p>{postName}</p>}
            {locked ? <p className="first-post-composer__request">{message}</p> : <div className="first-post-composer__field">
              <label htmlFor={messageId}>O que você quer criar?</label>
              <textarea id={messageId} value={message} onChange={event => onMessageChange(event.target.value)}
                maxLength={4000} rows={3} placeholder="Ex.: Divulgar meu curso de encadernação para iniciantes." />
            </div>}

            {!locked && <div className="first-post-composer__project-context">
              <div className="first-post-composer__project-context-header">
                <div className="first-post-composer__project-context-copy">
                  <h3 id={contextHeadingId}><StudioIcon name="project" size={18} /> Contexto do projeto</h3>
                  <p id={contextDescriptionId}>Oferta e público valem para todos os posts deste projeto.</p>
                </div>
                <div className="first-post-composer__inline-actions">
                  {onSuggestContext && <button type="button" className="studio-button-secondary" onClick={() => {
                    setEditingContext(true);
                    onSuggestContext();
                  }}>Sugerir contexto</button>}
                  <button type="button" className="studio-button-secondary studio-button-quiet"
                    aria-controls={contextId} aria-expanded={showContext} onClick={() => setEditingContext(value => !value)}>
                    {showContext ? 'Fechar oferta e público' : 'Editar oferta e público'}
                  </button>
                </div>
              </div>
              <div id={contextId} className="first-post-composer__context" role="group"
                aria-labelledby={contextHeadingId} aria-describedby={contextDescriptionId} hidden={!showContext}>
                <label className="first-post-composer__context-field">Oferta <input value={offer} onChange={event => onOfferChange(event.target.value)} placeholder="O que você oferece" /></label>
                <label className="first-post-composer__context-field">Público <input value={audience} onChange={event => onAudienceChange(event.target.value)} placeholder="Quem você quer alcançar" /></label>
              </div>
            </div>}
            {details}

            {(!locked || materials.length > 0) && <div className="first-post-composer__materials">
              <div className="first-post-composer__materials-header">
                {!locked && <button ref={addRef} type="button" className="studio-button-secondary" aria-label="Adicionar referências ao post" aria-haspopup="dialog"
                  aria-controls={dialogId} aria-expanded={referencesOpen} onClick={onOpenReferences}>
                  <span aria-hidden="true">+</span>&nbsp; Referências
                </button>}
                {materialSummary && <p className="first-post-composer__count" aria-live={referencesOpen ? 'off' : 'polite'}>{materialSummary}</p>}
              </div>
              {materials.length > 0 ? (
                <ul className="first-post-composer__material-list" aria-label="Materiais escolhidos">
                  {materials.map(item => <li key={item.id} className="first-post-composer__material">
                    {item.thumbnailUrl ? <img src={item.thumbnailUrl} alt="" /> : <span className="first-post-composer__thumbnail-placeholder" aria-hidden="true" />}
                    <div className="first-post-composer__material-body">
                      <span title={item.name} className="first-post-composer__material-name">{item.name}</span>
                      {!locked && item.kind === 'upload' && onMaterialRoleChange ? (
                        <select aria-label={`Papel da imagem ${item.name}`} value={item.role ?? 'reference'}
                          onChange={event => onMaterialRoleChange(item.id, event.target.value === 'product' ? 'product' : 'reference')}>
                          <option value="reference">Imagem de referência</option>
                          <option value="product">Foto do produto</option>
                        </select>
                      ) : <span className="first-post-composer__material-kind">{materialLabel(item)}</span>}
                    </div>
                    {!locked && onRemoveMaterial && <button type="button" className="first-post-composer__remove-material" aria-label={`Retirar ${item.name}`} onClick={() => {
                      removedMaterial.current = item.id;
                      onRemoveMaterial(item.id);
                    }}>×</button>}
                  </li>)}
                </ul>
              ) : <p className="studio-hint">Adicione materiais se quiser orientar a arte.</p>}
            </div>}

            {notice && <div className="first-post-composer__notice">
              <p role="status">{notice}</p>
            </div>}

            {issue && <section className="first-post-composer__notice" data-tone="attention" aria-label={issue.title}>
              <p role="status"><strong>{issue.title}</strong></p>
              {issue.description}
              {issue.action && !panelAction && <IssueAction action={issue.action}/>}
            </section>}
            {!issue && question && <fieldset className="first-post-composer__question">
              <legend>{question.prompt}</legend>
              <div className="first-post-composer__inline-actions">
                {question.choices.map(choice => <button key={choice.label} type="button" className="studio-button-secondary"
                  disabled={choice.disabled} onClick={choice.onClick}>{choice.label}</button>)}
              </div>
            </fieldset>}
            {(submit||secondaryActions)&&<div className="first-post-composer__submit">
              {submit&&<button type="submit" className="studio-button" disabled={submit.disabled}>{submit.label}</button>}
              {secondaryActions&&<div className="first-post-composer__inline-actions">{secondaryActions}</div>}
            </div>}
          </form>
          {chatDetails && <details className="first-post-composer__chat-details">
            <summary>Ver conversa</summary>
            {chatDetails}
          </details>}
        </section>

        <div className="first-post-composer__dock">
          <section className="first-post-composer__preview" aria-labelledby={previewId}>
            <header className="first-post-composer__preview-header">
              <h2 id={previewId}>Prévia do post</h2>
            </header>
            <div className="first-post-composer__preview-frame" data-ratio={previewRatio}>
              {previewStatus
                ? <p className="first-post-composer__preview-notice" role="status">{previewStatus}</p>
                : <h3>Seu post aparece aqui</h3>}
            </div>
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
            <footer className="first-post-composer__dialog-footer" data-has-action={Boolean(panelAction) || undefined}>
              <p className="first-post-composer__count" role="status">{selectionCount}</p>
              {panelAction && <IssueAction action={panelAction}/>}
              <button type="button" className="studio-button-secondary first-post-composer__return" onClick={onCloseReferences}>Voltar ao post</button>
            </footer>
          </dialog>
        </div>
      </div>
    </div>
  );
}
