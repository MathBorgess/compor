"use client";

import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import type { PostFormatOption } from '../lib/studio-post-formats';
import styles from './first-post-composer.module.css';
import StudioIcon from './studio-icon';
import { useFirstPostReferencePanel } from './use-first-post-reference-panel';
import { useObjectUrl } from './use-object-url';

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
  issue?: {title: string; description?: ReactNode; action?: FirstPostAction; inReferences?: boolean; informational?: boolean};
  question?: {prompt: string; choices: readonly FirstPostAction[]};
  chatDetails?: ReactNode;
  chatOpen?: boolean;
  onChatClose:()=>void;
  chatKey: string;
  plan?: readonly {id:string; position:number; headline:string; role:string}[];
  cover?: Blob|null;
  readOnly?: boolean;
  notice?: string;
  previewStatus?: string;
};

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
  referencesOpen, onOpenReferences, onCloseReferences, references,
  primaryAction, secondaryActions, status, issue, question, chatDetails, readOnly = false,
  notice, previewRatio, previewStatus, plan, cover, chatOpen, chatKey, onChatClose,
}: FirstPostComposerProps) {
  const [expanded,setExpanded]=useState(()=>{
    try{return sessionStorage.getItem(chatKey)==='1';}catch{return false;}
  });
  const coverUrl = useObjectUrl(cover ?? null);
  const headingId = useId(), messageId = useId(), nameId = useId(), contextId = useId(), dialogId = useId(), previewId = useId();
  const contextHeadingId = useId(), contextDescriptionId = useId();
  const addRef = useRef<HTMLButtonElement>(null);
  const removedMaterial = useRef<string | null>(null);
  const [editingContext, setEditingContext] = useState(false);
  const locked = readOnly;
  const showContext = !locked && editingContext;
  const waiting = referenceSelectionPending && materials.length > 0;
  const materialSummary = waiting
    ? materials.length === 1 ? '1 referência aguardando vínculo' : materials.length + ' referências aguardando vínculo'
    : summarizeMaterials(materials);
  const selectionCount = waiting ? materialSummary : materials.length + ' no post';
  const action = issue || question ? undefined : primaryAction;
  useEffect(() => {
    const id = removedMaterial.current;
    if (!id || materials.some(item => item.id === id)) return;
    removedMaterial.current = null;
    if (document.activeElement === document.body) addRef.current?.focus();
  }, [materials]);

  const panel = useFirstPostReferencePanel({ open: referencesOpen, onClose: onCloseReferences, triggerRef: addRef });
  const panelAction = panel.open && issue?.inReferences ? issue.action : undefined;

  return (
    <div ref={panel.rootRef} className={styles.root} data-first-post-composer>
      <div className="first-post-composer__workspace">
        <section className="first-post-composer__composer" aria-labelledby={headingId}>
          <header className="first-post-composer__heading">
            <h2 id={headingId}>{heading}</h2>
            {status && <p className="first-post-composer__count" role="status">{status}</p>}
          </header>

          <form className="first-post-composer__form" onSubmit={event => event.preventDefault()}>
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
                  aria-controls={dialogId} aria-expanded={panel.open} onClick={onOpenReferences}>
                  <span aria-hidden="true">+</span>&nbsp; Referências
                </button>}
                {materialSummary && <p className="first-post-composer__count" aria-live={panel.materialSummaryLive}>{materialSummary}</p>}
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

            {issue && <section className="first-post-composer__notice" data-tone={previewStatus||issue.informational?undefined:'attention'} aria-label={issue.title}>
              <p role="status"><strong>{issue.title}</strong></p>
              {previewStatus && <div className="studio-thinking-track" role="progressbar" aria-label="Acompanhamento da tentativa"><span /></div>}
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
            {(action||secondaryActions)&&<div className="first-post-composer__submit">
              {action&&<button type="button" className="studio-button" disabled={action.disabled} onClick={action.onClick}>{action.label}</button>}
              {secondaryActions&&<div className="first-post-composer__inline-actions">{secondaryActions}</div>}
            </div>}
          </form>
          {chatDetails && <details className="first-post-composer__chat-details" open={chatOpen||expanded} onToggle={event=>{
            const open=event.currentTarget.open;
            setExpanded(open);
            if(!open)onChatClose();
            try{if(open)sessionStorage.setItem(chatKey,'1');else sessionStorage.removeItem(chatKey);}catch{/* Keep the choice in this view. */}
          }}>
            <summary>Ver conversa</summary>
            {chatDetails}
          </details>}
        </section>

        <div className="first-post-composer__dock">
          <section className="first-post-composer__preview" aria-labelledby={previewId}>
            <header className="first-post-composer__preview-header">
              <h2 id={previewId}>Prévia do post</h2>
            </header>
            {previewStatus && <p className="first-post-composer__preview-notice" role="status">{previewStatus}</p>}
            {plan && !coverUrl ? (
              <ol className={styles.plan} aria-label="Plano do carrossel">
                {[...plan].sort((a,b)=>a.position-b.position).map(frame =>
                  <li key={frame.id}><span>{frame.position}</span>{frame.headline || frame.role}</li>
                )}
              </ol>
            ) : <div className="first-post-composer__preview-frame" data-ratio={previewRatio}>
              {coverUrl ? <img className={styles.cover} src={coverUrl} alt={plan?'Capa do carrossel':'Arte do post'} />
                : <h3>{previewStatus?'A arte vai aparecer aqui':'Seu post aparece aqui'}</h3>}
            </div>}
          </section>

          <dialog id={dialogId} ref={panel.dialogRef} className="first-post-composer__reference-dialog" aria-label="Referências deste post"
            onCancel={panel.onCancel} onKeyDown={panel.onKeyDown}>
            <header className="first-post-composer__dialog-header">
              <h2 ref={panel.dialogHeadingRef} tabIndex={-1}>Referências deste post</h2>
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
