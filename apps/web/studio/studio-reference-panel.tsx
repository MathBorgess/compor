"use client";
import {useEffect,useId,useRef,useState,type ReactNode} from 'react';
import type {ExplorationProgress} from './use-exploration-loop';
import styles from './first-post-references.module.css';
type Props={
  projectWide:boolean;onScope?:(projectWide:boolean)=>void;
  embedded?:boolean;visualReady?:boolean;
  entry?:'preparation'|'project'|'post';projectTitle?:string;selectionCount?:number;selectionWaiting?:boolean;needsResponse?:boolean;
  selection:ReactNode;search:ReactNode|((sourceControl:ReactNode)=>ReactNode);proposals:ReactNode;conversation:ReactNode;
  onUpload:(files:File[])=>void;uploadDisabled?:boolean;uploadStatus?:string;
  onAddLink?:(url:string)=>boolean;
  onBack?:()=>void;onContinue?:()=>void;continueLabel?:string;continueDisabled?:boolean;
  onRequestProposals?:()=>void;proposalsDisabled?:boolean;proposalsRunning?:boolean;proposalsLocked?:boolean;
  selectionStatus?:ReactNode;recovery?:ReactNode;proposalDisclosure?:ReactNode;proposalBlock?:{message:string;action?:{label:string;run:()=>void}};
  onPauseProposals?:()=>void;proposalStatus?:string;proposalPhase?:'idle'|'generating'|'waiting'|'blocked';
  proposalProgress?:ExplorationProgress|null;
};
type Source='search'|'upload'|'compor';
function ProposalProgress({progress}:{progress:ExplorationProgress}) {
  const elapsed=()=>Math.max(0,Math.floor((Date.now()-progress.startedAt)/1000));
  const [seconds,setSeconds]=useState(elapsed);
  useEffect(()=>{const timer=setInterval(()=>setSeconds(Math.max(0,Math.floor((Date.now()-progress.startedAt)/1000))),1000);return ()=>clearInterval(timer);},[progress.startedAt]);
  const duration=seconds<60?`${seconds}s`:`${Math.floor(seconds/60)}min ${seconds%60}s`;
  return <div className="reference-proposal-progress">
    <p className="reference-workbench-status" role="status">Aguardando imagem {progress.position} de {progress.total}.</p>
    <p role="status">{seconds>=60?'A espera está longa. Ainda não recebemos o resultado; o pedido não foi repetido.':'Pedido enviado. Cada imagem aparece assim que o resultado é confirmado.'}</p>
    <p role="timer" aria-live="off" aria-label="Tempo de espera da imagem">Tempo de espera: {duration}</p>
  </div>;
}
export default function ReferencePanel({projectWide,onScope,embedded=false,visualReady,entry='post',projectTitle,selectionCount=0,selectionWaiting=false,needsResponse=false,selection,search,proposals,conversation,onUpload,uploadDisabled=false,uploadStatus,onAddLink,onBack,onContinue,continueLabel,continueDisabled=false,onRequestProposals,proposalsDisabled=false,proposalsRunning=false,proposalsLocked=false,selectionStatus,recovery,proposalDisclosure,proposalBlock,onPauseProposals,proposalStatus,proposalPhase='idle',proposalProgress}:Props) {
  const [source,setSource]=useState<Source|'menu'>(()=>embedded?'menu':'search'),[surface,setSurface]=useState<'gallery'|'conversation'>('gallery'),[selectionOpen,setSelectionOpen]=useState(false);
  const [searchOpened,setSearchOpened]=useState(!embedded);
  const [proposalsOpened,setProposalsOpened]=useState(!embedded);
  const sourceId=useId(),conversationId=useId(),headingId=useId(),uploadHelpId=useId(),proposalHelpId=useId();
  const heading=useRef<HTMLHeadingElement>(null),conversationSection=useRef<HTMLElement>(null),conversationTrigger=useRef<HTMLButtonElement>(null),gallery=useRef<HTMLDivElement>(null);
  const filePicker=useRef<HTMLInputElement>(null);
  const [pastedLink,setPastedLink]=useState('');
  const [pasteStatus,setPasteStatus]=useState('');
  const galleryScroll=useRef(0),switching=useRef(false);
  const scrollContainer=()=>gallery.current?.closest<HTMLElement>('[data-first-post-reference-scroll]');
  useEffect(()=>{if(!embedded)heading.current?.focus();},[embedded]);
  useEffect(()=>{
    if(!switching.current)return;
    if(surface==='conversation')conversationSection.current?.focus();
    else {
      const container=gallery.current?.closest<HTMLElement>('[data-first-post-reference-scroll]');
      (container??window).scrollTo({top:galleryScroll.current});
      conversationTrigger.current?.focus({preventScroll:true});
    }
  },[surface]);
  function openConversation(){galleryScroll.current=scrollContainer()?.scrollTop??window.scrollY;switching.current=true;setSurface('conversation');}
  function closeConversation(){switching.current=true;setSurface('gallery');}
  function openSource(next:Source) {
    setSource(next);
    if(next==='search')setSearchOpened(true);
    if(next==='compor')setProposalsOpened(true);
  }
  const selectionLocked=embedded&&proposalsLocked;
  const cannotUpload=uploadDisabled||selectionLocked;
  const visibleProposalStatus=proposalStatus||(proposalsLocked?'Preparando três propostas…':undefined);
  const sourceControl=embedded?null:<label className="reference-source-control">Fonte<select aria-label="Fonte" name="source" aria-controls={sourceId} value={source} onChange={event=>openSource(event.target.value as Source)}><option value="search">Pinterest</option><option value="upload">Seus envios</option><option value="compor">Propostas do Compor</option></select></label>;
  const requestProposals=<button type="button" className="studio-button-secondary" disabled={proposalsDisabled||selectionLocked} aria-describedby={proposalBlock||proposalDisclosure?proposalHelpId:undefined} onClick={()=>{openSource('compor');onRequestProposals?.();}}>Pedir 3 propostas</button>;
  const showProposalHelp=!embedded||source==='compor'||visualReady;
  return <section className={embedded?`reference-workbench ${styles.embedded}`:'reference-workbench reference-step'} data-source={source} data-surface={surface} data-phase={proposalPhase} data-selection-phase={selectionWaiting?'stabilizing':'idle'} aria-busy={continueDisabled} aria-labelledby={embedded?undefined:headingId} aria-label={embedded?'Explorar referências':undefined}>
    {!embedded&&entry==='preparation'&&<nav className="reference-preparation-steps" aria-label="Preparação do projeto"><ol><li>Contexto concluído</li><li>IA revisada</li><li aria-current="step">Referências opcionais</li><li>Pedido</li></ol></nav>}
    {!embedded&&<header className="reference-workbench-heading">
      {projectTitle&&<p className="reference-project-name">{projectTitle}</p>}
      <h1 id={headingId} ref={heading} tabIndex={-1}>Escolha o que inspira este post</h1>
      <p>Referências são opcionais. Escolha imagens ou continue sem elas.</p>
    </header>}
    {selectionWaiting&&<p className="reference-workbench-status" role="status">Aguardando 5 segundos sem alterações ou digitação para verificar esta seleção.</p>}
    {(visibleProposalStatus||proposalsRunning)&&<div className="reference-exploration-status">{proposalsLocked&&<progress aria-label="Carregando propostas" className="reference-proposal-loading"/>}{proposalPhase==='generating'&&proposalProgress?<ProposalProgress key={proposalProgress.requestId} progress={proposalProgress}/>:visibleProposalStatus&&<p className="reference-workbench-status" role={proposalPhase==='waiting'?'timer':'status'} aria-live={proposalPhase==='waiting'?'off':'polite'}>{visibleProposalStatus}</p>}{(proposalsRunning||proposalsLocked)&&onPauseProposals&&<button type="button" className="studio-button-secondary" onClick={onPauseProposals}>Pausar exploração</button>}</div>}
    <div ref={gallery} className="reference-gallery-surface" inert={!embedded&&proposalsLocked} hidden={surface!=='gallery'}>
      <section className="reference-workbench-explore" aria-label="Explorar caminhos visuais">
        <div className="reference-workbench-actions" role={embedded?'group':undefined} aria-label={embedded?'Fontes de referência':undefined}>
          <button type="button" className="studio-button-secondary" disabled={cannotUpload} aria-describedby={embedded&&source!=='upload'?undefined:uploadHelpId} aria-pressed={embedded?source==='upload':undefined} onClick={()=>{if(embedded)openSource('upload');filePicker.current?.click();}}>Enviar imagem</button>
          {embedded?<>
            <button type="button" className="studio-button-secondary" disabled={selectionLocked} aria-pressed={source==='search'} onClick={()=>openSource('search')}>Pinterest</button>
            <button type="button" className="studio-button-secondary" aria-pressed={source==='compor'} onClick={()=>openSource('compor')}>Propostas do Compor</button>
          </>:requestProposals}
          <input ref={filePicker} type="file" accept="image/png,image/jpeg" multiple hidden disabled={cannotUpload} aria-label="Escolher arquivos de referência" onChange={event=>{
            const files=Array.from(event.currentTarget.files??[]);
            event.currentTarget.value='';
            if(files.length&&!cannotUpload){openSource('upload');onUpload(files);}
          }}/>
        </div>
        {(!embedded||source==='upload')&&<p id={uploadHelpId} className="reference-upload-help">PNG ou JPEG, até 8 MB por arquivo e 20 imagens por projeto.</p>}
        {onAddLink&&<div className="reference-workbench-actions">
          <label>Colar link ou imagem
            <input type="text" value={pastedLink} disabled={cannotUpload} maxLength={2048}
              placeholder="https://… ou cole uma imagem PNG/JPEG"
              onChange={event=>{setPastedLink(event.target.value);setPasteStatus('');}}
              onPaste={event=>{
                const files=Array.from(event.clipboardData.files);
                if(!files.length)return;
                event.preventDefault();
                if(cannotUpload)return;
                setPasteStatus('');
                openSource('upload');
                onUpload(files);
              }}/>
          </label>
          <button type="button" className="studio-button-secondary" disabled={cannotUpload||!pastedLink.trim()} onClick={()=>{
            if(onAddLink(pastedLink)){setPastedLink('');setPasteStatus('Link guardado no pedido. Sem prévia automática.');}
            else setPasteStatus('Use um link público com HTTP ou HTTPS e confira o espaço disponível no pedido.');
          }}>Adicionar link</button>
          {pasteStatus&&<p role="status">{pasteStatus}</p>}
        </div>}
        {embedded?<div inert={selectionLocked}>{selectionStatus}</div>:selectionStatus}
        {embedded&&visualReady&&requestProposals}
        {showProposalHelp&&proposalBlock&&<div className="reference-workbench-block"><p id={proposalHelpId} role="status">{proposalBlock.message}</p>{proposalBlock.action&&<button type="button" className="studio-button-secondary" onClick={proposalBlock.action.run}>{proposalBlock.action.label}</button>}</div>}
        {showProposalHelp&&!proposalBlock&&proposalDisclosure&&<div id={proposalHelpId} className="reference-upload-help">{proposalDisclosure}</div>}
        {uploadStatus&&<p role="status" className="reference-upload-feedback">{uploadStatus}</p>}
        {recovery}
        <div className="guided-reference-source reference-workbench-source" id={sourceId}>
          <div hidden={source!=='search'} inert={selectionLocked}>{searchOpened&&(typeof search==='function'?search(sourceControl):<>{sourceControl}{search}</>)}</div>
          <div hidden={source!=='upload'} inert={selectionLocked}>
            {sourceControl}
            <p>Suas imagens enviadas já estão na seleção abaixo. Você também pode ajustar o alcance em “Revisar seleção e alcance”.</p>
            {source==='upload'&&!selectionOpen&&selection}
          </div>
          <div hidden={source!=='compor'} aria-busy={!embedded&&proposalPhase==='generating'}>
            {sourceControl}
            {embedded&&!visualReady&&requestProposals}
            {proposalsOpened&&proposals}
          </div>
        </div>
      </section>
      {needsResponse&&<p className="reference-pending-question">Há uma pergunta sobre suas referências. <button type="button" className="studio-button-quiet" onClick={openConversation}>Responder</button></p>}
      <footer className="reference-step-actions">
        <div className="reference-selection-summary">{!embedded&&<div><p role="status" aria-atomic="true">{selectionCount} {selectionCount===1?'referência escolhida':'referências escolhidas'}</p><p className="reference-scope-summary">{projectWide?'Referências do projeto':'Referências deste post'}</p></div>}
          <button ref={conversationTrigger} type="button" className="studio-button-quiet" disabled={selectionLocked} aria-controls={conversationId} onClick={openConversation}>Comentar seleção</button></div>
        {!embedded&&<div className="reference-workbench-return">{onBack&&<button type="button" className="studio-button-secondary" disabled={continueDisabled} onClick={onBack}>Voltar</button>}{onContinue&&<div><button type="button" className="studio-button" disabled={continueDisabled} onClick={onContinue}>{continueLabel}</button>{entry==='preparation'&&<p>Você revisa o pedido antes de gerar.</p>}</div>}</div>}
      </footer>
      <details className="reference-workbench-selection" open={selectionOpen} inert={selectionLocked} onToggle={event=>setSelectionOpen(event.currentTarget.open)}><summary>Revisar seleção e alcance</summary>{onScope&&<label className="guided-reference-scope">Aplicar referências a<select value={projectWide?'project':'post'} disabled={continueDisabled} onChange={event=>onScope(event.target.value==='project')}><option value="post">Só neste post</option><option value="project">Todo o projeto</option></select></label>}{(source!=='upload'||selectionOpen)&&selection}</details>
    </div>
    <section ref={conversationSection} id={conversationId} tabIndex={-1} className="reference-workbench-conversation" aria-label="Conversa sobre estas referências" inert={proposalsLocked} hidden={surface!=='conversation'}>
      <button type="button" className="studio-button-secondary reference-back-to-images" onClick={closeConversation}>Voltar às imagens</button>
      {conversation}
    </section>
  </section>;
}
