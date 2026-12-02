"use client";

import { useEffect,useId,useRef,useState,type FormEvent,type ReactNode } from 'react';
import type { ExploredReference, ReferenceHistoryEntry } from '../lib/reference-exploration-contract.ts';
import { fetchReferencePreviewFile, listReferenceHistory, searchReferenceSuggestions } from '../lib/studio-reference-client.ts';
import { grantReferenceAuthorityConsent,readReferenceAuthorityConsent,readReferenceAuthorityWithdrawal,withdrawReferenceAuthorityConsent,inspectReferenceAuthorityWithdrawal,subscribeReferenceAuthorityConsent } from '../lib/reference-authority-consent.ts';
import { grantReferenceConsent,syncReferenceConsentAccount } from '../lib/reference-session-consent.ts';
import type { PostFormat } from '../lib/studio-domain.ts';
import ReferencePreview from './reference-preview';

const DISCOVERY_PRESETS:[string,string][]=[
  ['Post de feed','post instagram feed marca criativo'],
  ['Carrossel educativo','carrossel educativo dicas passo a passo slides'],
  ['Story 9:16','story vertical 9:16 interativo instagram'],
  ['Foto de produto','fotografia produto editorial colecao'],
  ['Anúncio de oferta','anuncio promocao oferta vendas conversao'],
];

type Props={userId:string;projectId:string;idea:string;postFormat?:PostFormat;selectedOrigins:string[];onUseReference:(reference:ExploredReference,file:File)=>Promise<void>;onContinue?:()=>void;onRemoveReference?:(originUrl:string)=>Promise<void>;sourceControl?:ReactNode;authorityConsentRequired?:boolean;initialLimit?:number;active?:boolean};
type SearchState={status:'idle'|'loading'|'empty'|'unavailable'|'ok';references:ExploredReference[]};
export default function ReferenceExploration({userId,projectId,idea,postFormat,selectedOrigins,onUseReference,onRemoveReference,sourceControl,authorityConsentRequired=false,initialLimit,active=true}:Props) {
  const [query,setQuery]=useState(''),[consentOwner,setConsentOwner]=useState<string|null>(null);
  const [search,setSearch]=useState<SearchState>({status:'idle',references:[]});
  const [showAllResults,setShowAllResults]=useState(false);
  const resultsId=useId();
  const limit=initialLimit!==undefined&&Number.isSafeInteger(initialLimit)&&initialLimit>0?initialLimit:undefined;
  const [history,setHistory]=useState<{scope:string;references:ReferenceHistoryEntry[]}|null>(null),[historyUnavailable,setHistoryUnavailable]=useState(false);
  const [notice,setNotice]=useState(''),[busy,setBusy]=useState(false),[authorityOwner,setAuthorityOwner]=useState<string|null>(null),[authorityBusyStamp,setAuthorityBusyStamp]=useState<number|null>(null);
  const [authorityWithdrawal,setAuthorityWithdrawal]=useState<ReturnType<typeof readReferenceAuthorityWithdrawal>>(null);
  const currentScope=`${userId}:${projectId}`,scope=useRef(currentScope),selectionLock=useRef(false),searchRequest=useRef<AbortController|null>(null);
  const authorityScope=`${currentScope}:${authorityConsentRequired?'required':'off'}`;
  const authorityAttempt=useRef({scope:authorityScope,version:0,pending:false});
  if(authorityAttempt.current.scope!==authorityScope)authorityAttempt.current={scope:authorityScope,version:authorityAttempt.current.version+1,pending:false};
  scope.current=currentScope;
  const authorityBusy=authorityBusyStamp===authorityAttempt.current.version;
  const consent=consentOwner===userId;
  function refreshAuthority(){setAuthorityOwner(readReferenceAuthorityConsent(userId)?userId:null);setAuthorityWithdrawal(readReferenceAuthorityWithdrawal(userId));}
  useEffect(()=>{refreshAuthority();return subscribeReferenceAuthorityConsent(refreshAuthority);},[userId,authorityConsentRequired]);
  const suggestedQuery=idea.trim().slice(0,1000);
  useEffect(()=>()=>{scope.current='';searchRequest.current?.abort();},[]);
  useEffect(()=>{
    try {syncReferenceConsentAccount(sessionStorage,userId);grantReferenceConsent(sessionStorage,userId);}
    catch { /* A busca continua disponível nesta tela mesmo sem sessionStorage. */ }
    setConsentOwner(userId);
  },[userId]);
  useEffect(()=>{
    if(!consent){setHistory(null);return;}
    const cancel=new AbortController();setHistory(null);setHistoryUnavailable(false);
    void (async()=>{
      try {
        const references=await listReferenceHistory(projectId,cancel.signal);
        if(!cancel.signal.aborted)setHistory({scope:currentScope,references});
      } catch {if(!cancel.signal.aborted)setHistoryUnavailable(true);}
    })();
    return()=>cancel.abort();
  },[consent,userId,projectId]);
  async function searchFor(value:string) {
    if(!consent||!value.trim())return;
    searchRequest.current?.abort();
    const cancel=new AbortController();searchRequest.current=cancel;
    const requestedScope=currentScope;
    setNotice('');setShowAllResults(false);setSearch({status:'loading',references:[]});
    try {
      const data=await searchReferenceSuggestions({projectId,query:value,postFormat,consentExternalSearch:true},cancel.signal);
      if(!cancel.signal.aborted&&scope.current===requestedScope)setSearch(data);
    } catch {if(scope.current===requestedScope&&searchRequest.current===cancel)setSearch({status:cancel.signal.aborted?'idle':'unavailable',references:[]});}
    finally {if(searchRequest.current===cancel)searchRequest.current=null;}
  }
  useEffect(()=>{
    if(active&&consent&&!query.trim()&&suggestedQuery)void searchFor(suggestedQuery);
    return()=>{searchRequest.current?.abort();};
  },[active,consent,userId,projectId,suggestedQuery,postFormat,query]);
  async function allowExternalForGeneration(){
    if(authorityAttempt.current.pending)return;
    const requestedScope=currentScope,version=authorityAttempt.current.version;
    const isCurrent=()=>scope.current===requestedScope&&authorityAttempt.current.version===version;
    authorityAttempt.current.pending=true;setAuthorityBusyStamp(version);setNotice('');
    try{await grantReferenceAuthorityConsent(userId,undefined,isCurrent);if(isCurrent())refreshAuthority();}
    catch{if(isCurrent())setNotice('Não foi possível confirmar a permissão para usar referências externas na geração.');}
    finally{if(isCurrent()){authorityAttempt.current.pending=false;setAuthorityBusyStamp(null);}}
  }
  async function withdrawExternalGeneration(inspect=false){
    if(authorityAttempt.current.pending)return;
    const requestedScope=currentScope,version=authorityAttempt.current.version;
    const isCurrent=()=>scope.current===requestedScope&&authorityAttempt.current.version===version;
    authorityAttempt.current.pending=true;setAuthorityBusyStamp(version);setNotice('');
    try{
      const result=inspect?inspectReferenceAuthorityWithdrawal(userId):withdrawReferenceAuthorityConsent(userId);
      refreshAuthority();
      await result;
    }catch{if(isCurrent())setNotice('Não foi possível confirmar a retirada no servidor. O uso permanece bloqueado nesta página.');}
    finally{if(isCurrent()){refreshAuthority();authorityAttempt.current.pending=false;setAuthorityBusyStamp(null);}}
  }
  function searchNow(event:FormEvent<HTMLFormElement>) {
    event.preventDefault();if(!query.trim()||!consent||busy)return;
    void searchFor(query);
  }
  async function useReference(reference:ExploredReference) {
    if(!consent||selectionLock.current||selectedOrigins.includes(reference.originUrl))return;
    const {id,title,board,originUrl,previewUrl}=reference;
    reference={id,title,board,originUrl,previewUrl};
    selectionLock.current=true;setBusy(true);setNotice('');
    const requestedScope=currentScope;
    try {
      const file=await fetchReferencePreviewFile({projectId,referenceId:id,previewUrl,consent:true});
      if(scope.current!==requestedScope)return;
      await onUseReference(reference,file);
      if(scope.current===requestedScope)setNotice('Referência adicionada à conversa e à Direção neste navegador.');
    } catch {if(scope.current===requestedScope)setNotice('Não foi possível adicionar esta referência. Suas outras imagens foram preservadas.');}
    finally{selectionLock.current=false;if(scope.current===requestedScope)setBusy(false);}
  }
  async function removeReference(originUrl:string) {
    if(!onRemoveReference||selectionLock.current)return;
    selectionLock.current=true;setBusy(true);setNotice('');
    const requestedScope=currentScope;
    try {await onRemoveReference(originUrl);if(scope.current===requestedScope)setNotice('Referência retirada da seleção.');}
    catch {if(scope.current===requestedScope)setNotice('Não foi possível confirmar a alteração da seleção.');}
    finally {selectionLock.current=false;if(scope.current===requestedScope)setBusy(false);}
  }
  const ordered=(history?.scope===currentScope?[...history.references]:[]).sort((a,b)=>b.approvedVersions-a.approvedVersions||b.selectedAt.localeCompare(a.selectedAt));
  const historyByOrigin=new Map(ordered.map(reference=>[reference.originUrl,reference]));
  function cards(references:ExploredReference[]) {
    return <div className="reference-results">{references.map(item=>{
      const selected=selectedOrigins.includes(item.originUrl);
      const approvedVersions=historyByOrigin.get(item.originUrl)?.approvedVersions??0;
      return <article key={item.originUrl} data-reference-origin={item.originUrl} data-selected={selected?'true':undefined}>
        {consent?<ReferencePreview src={item.previewUrl} title={item.title} external/>:<span className="reference-preview-placeholder">Prévia disponível após sua permissão</span>}
        <h3>{item.title}</h3>
        <div className="reference-card-actions"><label className="reference-choice"><input type="checkbox" aria-label={`Escolher referência: ${item.title}`} checked={selected} disabled={!consent||(selected&&!onRemoveReference)} aria-disabled={busy||undefined} onChange={()=>{if(selected)void removeReference(item.originUrl);else void useReference(item);}}/>{selected?'Escolhida':'Escolher'}</label><a href={item.originUrl} target="_blank" rel="noopener noreferrer">Ver origem</a></div>
        <span className="reference-source" data-origin="pinterest">Pinterest · externa</span>
        {limit!==undefined&&approvedVersions>0&&<small>Presente em {approvedVersions} {approvedVersions===1?'versão aprovada':'versões aprovadas'}</small>}
        <small>A imagem só vai ao modelo depois da sua escolha.</small>
      </article>;
    })}</div>;
  }
  const hasDiscovery=consent&&search.status==='ok';
  const groups=[
    {title:'Usadas em posts que você aprovou',references:ordered.filter(item=>item.approvedVersions>0),showWhenEmpty:false},
    {title:'Suas referências',references:ordered.filter(item=>item.approvedVersions===0),showWhenEmpty:false},
    {title:'Sugestões pela sua ideia',references:hasDiscovery?search.references.filter(item=>!historyByOrigin.has(item.originUrl)):[],
      showWhenEmpty:limit===undefined&&hasDiscovery},
  ];
  const totalResults=groups.reduce((total,group)=>total+group.references.length,0);
  const visibleCount=limit===undefined||showAllResults?totalResults:Math.min(limit,totalResults);
  let remaining=visibleCount;
  const visibleGroups=groups.map(group=>{
    const references=group.references.slice(0,remaining);
    remaining-=references.length;
    return {...group,references};
  });
  return <section className="reference-exploration" aria-label="Buscar referências visuais">
    <div className="reference-search-heading"><h2>Sugestões do Pinterest</h2>
      <p className="reference-consent-status">A busca no Pinterest e o carregamento de prévias são permitidos automaticamente nesta sessão. Só as imagens que você escolher podem orientar o post.</p>
      {authorityOwner===userId&&<div className="reference-session-consent"><p className="reference-consent-status">Referências externas escolhidas podem orientar a geração nesta página.</p><button type="button" className="studio-button-secondary" disabled={authorityBusy} onClick={()=>void withdrawExternalGeneration()}>Retirar permissão de geração</button></div>}
      {authorityWithdrawal?.userId===userId&&<div className="reference-session-consent">
        <p role="status">{authorityWithdrawal.status==='withdrawing'?'Retirando permissão de uso na geração…':authorityWithdrawal.status==='revoked'?'Permissão de uso na geração retirada. Pedidos já enviados podem terminar.':authorityWithdrawal.status==='active'?'O uso está bloqueado nesta página, mas a permissão ainda está ativa no servidor.':'O uso está bloqueado nesta página. Ainda não confirmamos a retirada no servidor. Pedidos já enviados podem terminar.'}</p>
        {authorityWithdrawal.status!=='revoked'&&authorityWithdrawal.status!=='withdrawing'&&<button type="button" className="studio-button-secondary" disabled={authorityBusy} onClick={()=>void withdrawExternalGeneration(true)}>Consultar retirada</button>}
        {authorityWithdrawal.status==='active'&&<button type="button" className="studio-button-secondary" disabled={authorityBusy} onClick={()=>void withdrawExternalGeneration()}>Tentar retirar novamente</button>}
      </div>}
      {consent&&authorityConsentRequired&&authorityOwner!==userId&&(!authorityWithdrawal||authorityWithdrawal.userId!==userId||authorityWithdrawal.status==='revoked')&&<div className="reference-session-consent"><p>Para orientar novas imagens, as referências externas escolhidas podem ser enviadas à OpenAI. A sessão do agente mantém estado e não usa retenção zero. Confirme o uso nesta página.</p><button type="button" className="studio-button-secondary" disabled={authorityBusy} onClick={()=>void allowExternalForGeneration()}>{authorityBusy?'Confirmando…':'Permitir uso na geração'}</button></div>}
    </div>
    <form onSubmit={searchNow}>
      {sourceControl}
      <label>O que você quer explorar?<input value={query} onChange={event=>setQuery(event.target.value)} maxLength={1000} placeholder="Ex.: tipografia acolhedora para uma aula" /></label>
      <button type="submit" disabled={!query.trim()||!consent||busy||search.status==='loading'}>Buscar referências</button>
    </form>
    {consent&&<div className="guided-context-examples" aria-label="Exemplos por formato"><span>Explorar formato:</span>{DISCOVERY_PRESETS.map(([label,preset])=><button key={label} type="button" className="studio-button-secondary guided-chip" disabled={busy||search.status==='loading'} onClick={()=>{setQuery(preset);void searchFor(preset);}}>{label}</button>)}</div>}
    {historyUnavailable&&<p role="status">Seu histórico de referências não está disponível. As sugestões continuam independentes dele.</p>}
    {search.status==='loading'&&<p role="status">Buscando referências…</p>}
    {search.status==='empty'&&<p>Nenhuma referência encontrada. Você pode tentar outro assunto ou continuar conversando.</p>}
    {search.status==='unavailable'&&<p role="status">A busca está indisponível. Você pode continuar sem referências.</p>}
    {limit!==undefined&&totalResults>0&&<p role="status">Mostrando {visibleCount} de {totalResults} {totalResults===1?'referência':'referências'}</p>}
    <div className="reference-result-groups" id={resultsId}>
      {visibleGroups.filter(group=>group.references.length>0||group.showWhenEmpty).map(({title,references})=>
        <section key={title} aria-label={title}><h2>{title}</h2>{cards(references)}</section>,
      )}
    </div>
    {limit!==undefined&&totalResults>limit&&<button type="button" className="studio-button-secondary"
      aria-label={showAllResults?'Ver menos referências':'Ver mais referências'} aria-controls={resultsId}
      aria-expanded={showAllResults} onClick={()=>setShowAllResults(value=>!value)}>
      {showAllResults?'Ver menos':'Ver mais'}
    </button>}
    {notice&&<p role="status">{notice}</p>}
  </section>;
}
