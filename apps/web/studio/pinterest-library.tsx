"use client";

import {useEffect, useRef, useState} from 'react';
import * as z from '../lib/schema';
import {pinOriginSchema, pinPreviewSchema} from '../lib/reference-exploration-contract';
import ReferencePreview from './reference-preview';

const statusSchema = z.union([
  z.strictObject({available:z.boolean(), connected:z.literal(false)}),
  z.strictObject({available:z.literal(true), connected:z.literal(true), sessionId:z.uuid(), expiresAt:z.int().check(z.positive()), curation:z.optional(z.literal(true))}),
]);
const id = z.string().check(z.regex(/^[0-9]{1,32}$/));
const title = z.string().check(z.minLength(1), z.maxLength(300));
const board = z.strictObject({id:z.string().check(z.minLength(1), z.maxLength(80)), name:title});
const pin = z.strictObject({id, title, originUrl:pinOriginSchema, previewUrl:pinPreviewSchema, cue:z.optional(title)})
  .check(z.refine(item => item.originUrl === 'https://www.pinterest.com/pin/' + item.id + '/'));
const bookmark = z.optional(z.string().check(z.regex(/^[!-~]{1,2048}$/)));
const boards = z.strictObject({boards:z.array(board).check(z.maxLength(12)), bookmark});
const pins = z.strictObject({references:z.array(pin).check(z.maxLength(12)), bookmark});
const results = z.strictObject({references:z.array(pin).check(z.maxLength(6)), checked:z.int().check(z.minimum(0),z.maximum(32)), partial:z.boolean()});
const accessDenied = z.strictObject({error:z.literal('pinner_data_access_denied')});

type Connection = z.infer<typeof statusSchema>;
type Board = z.infer<typeof board>;
type Pin = z.infer<typeof pin>;
type Request = {action:'status'|'pins'|'boards'|'disconnect'|'curate'; folder?:Board; cursor?:string; query?:string; anchors?:string[]};
type List = {boards?:Board[]; references?:Pin[]; folder?:Board; bookmark?:string; checked?:number; partial?:boolean};
const path = '/api/studio/pinterest/';

function append<T extends {id:string}>(before:T[] = [], next:T[]) {
  return [...new Map([...before, ...next].map(item => [item.id, item])).values()];
}

function normalizeTitle(text:string) {
  return text.trim().toLocaleLowerCase('pt-BR').normalize('NFD').replace(/\p{M}/gu, '');
}

export default function PinterestLibrary({projectId,intent=''}:{projectId:string;intent?:string}) {
  const revoked = useRef<string>(undefined);
  const [connection, setConnection] = useState<Connection>();
  const [request, load] = useState<Request | null>({action:'status'});
  const [list, setList] = useState<List>({});
  const [query, setQuery] = useState('');
  const [brief, edit] = useState('');
  const [error, setError] = useState('');
  const busy = request !== null;
  const searching = request?.action === 'curate';
  const checking = request?.action === 'status';
  const [selected, select] = useState<Pin[]>([]);
  const [selectedOnly, showSelection] = useState(false);
  const sessionId = connection?.connected ? connection.sessionId : undefined;

  function resetSession(status?:Connection) {
    setConnection(status);
    setList({});
    setQuery('');
    edit('');
    select([]);
    showSelection(false);
  }

  useEffect(() => {
    if (!connection?.available) return;
    const refresh = () => load({action:'status'});
    // A different tab can replace the grant while a list or ranking is in flight.
    if (request?.action !== 'disconnect') window.addEventListener('focus', refresh);
    const timer = connection.connected ? window.setTimeout(() => {
      resetSession();
      refresh();
    }, Math.max(0, connection.expiresAt - Date.now())) : undefined;
    return () => {
      window.removeEventListener('focus', refresh);
      window.clearTimeout(timer);
    };
  }, [connection, request?.action]);

  useEffect(() => {
    if (!request) return;
    const controller = new AbortController();
    const {signal} = controller;
    const {action, folder, cursor} = request;
    if (action !== 'status') {
      setError('');
      showSelection(false);
      if (!cursor && action !== 'curate') {
        setList({folder});
        setQuery('');
      }
    }
    if (action === 'disconnect') select([]);
    void (async () => {
      try {
        const response = await fetch(path + action, {
          method:'POST', cache:'no-store', signal, headers:{'content-type':'application/json'},
          body:JSON.stringify({projectId, sessionId:action === 'status' ? undefined : sessionId, boardId:folder?.id, bookmark:cursor,
            query:request.query, anchors:request.anchors}),
        });
        if (response.status === 403 && action !== 'status' && action !== 'disconnect') {
          const result = accessDenied.safeParse(await response.json());
          if (signal.aborted) return;
          setList({});
          select([]);
          setQuery('');
          setError(result.success ? 'O Pinterest ainda não liberou a leitura desta conta para o Compor.'
            : 'O Pinterest negou a leitura com as permissões atuais.');
          return;
        }
        if (!response.ok) throw response.status;
        const value:unknown = await response.json();
        if (signal.aborted) return;
        if (action === 'boards') {
          const page = boards.parse(value);
          setList(previous => ({...page, boards:append(cursor ? previous.boards : [], page.boards)}));
        } else if (action === 'curate') {
          setQuery('');
          setList({...results.parse(value),folder});
        } else if (action === 'pins') {
          const page = pins.parse(value);
          setList(previous => ({...page, folder, references:append(cursor ? previous.references : [], page.references)}));
        } else {
          const status = statusSchema.parse(value);
          if (status.connected && (status.expiresAt <= Date.now() || status.sessionId === revoked.current)) throw 401;
          if (!status.connected || status.sessionId !== sessionId || (connection?.connected && status.curation !== connection.curation)) {
            setError('');
            resetSession(status);
            if (status.connected) {
              edit(intent.trim().slice(0,320));
              if (!status.curation) load({action:'pins'});
            }
          }
        }
      } catch (reason) {
        if (signal.aborted) return;
        if (action === 'curate') setList({folder});
        if (reason === 401 || reason === 409) {
          if (sessionId) revoked.current = sessionId;
          resetSession({available:true, connected:false});
          setError('A conexão mudou ou expirou. Atualize o acesso.');
        } else if (action === 'status' || action === 'disconnect') {
          resetSession();
          setError('Não foi possível confirmar o estado da conexão.');
        } else if (reason === 429) setError('Limite de consultas do Pinterest atingido. Tente mais tarde.');
        else if (reason === 422) setError('Há pins fora da amostra. Abra a pasta dos pins e refine com os que estão nela.');
        else if (action === 'curate') setError(reason === 400 ? 'Descreva uma ideia visual.' : 'Busca visual indisponível. Você pode abrir as pastas.');
        else setError('Não foi possível carregar os resultados do Pinterest.');
      } finally {
        if (!signal.aborted) load(current => current === request ? null : current);
      }
    })();
    return () => controller.abort();
  }, [projectId, request]);

  function navigation(label:string, next:Request, key?:string) {
    return <button key={key} className="studio-button-secondary" type="button" disabled={busy && !(searching && (next.action==='status'||next.action==='disconnect'))}
      onClick={() => load({...next})}>{label}</button>;
  }

  const ids = new Set(selected.map(item => item.id));
  const curated = list.checked !== undefined;
  const search = (refine=false) => load({action:'curate',folder:list.folder,query:brief.trim(),anchors:refine?[...ids]:undefined});
  const term = normalizeTitle(query);
  const items = selectedOnly ? selected : list.references?.filter(item => normalizeTitle(item.title).includes(term));
  return <section className="pinterest-library" aria-label="Pinterest" aria-busy={busy}>
    {busy && <p role="status">{searching?'Comparando imagens…':'Consultando o Pinterest…'}</p>}
    {error && <p role="alert">{error}</p>}
    {checking ? null : connection?.connected ? <>
      {connection.curation ? <>
        <form onSubmit={event=>{event.preventDefault();if(!busy && brief.trim())search();}}>
          <label>Buscar nos salvos{list.folder?' · '+list.folder.name:''}
            <input type="search" placeholder="Nike, luz suave, cartaz…" autoComplete="off" maxLength={320}
              value={brief} disabled={busy} onChange={event=>edit(event.target.value)}/>
          </label>
          <button className="studio-button" disabled={busy||!brief.trim()}>Buscar por imagem</button>
        </form>
        <small>O Compor compara até 32 prévias em memória e as descarta após a triagem. A seleção fica neste painel, fora do post e da OpenAI.</small>
      </> : <p>Busca visual indisponível. Em Pastas você encontra os pins salvos de outros criadores. A seleção fica só neste painel, fora do pedido e da IA.</p>}
      <div className="reference-workbench-actions">
        {navigation('Pastas', {action:'boards'})}
        {navigation('Pins que criei', {action:'pins'})}
        <button className="studio-button-secondary" type="button" disabled={busy} aria-pressed={selectedOnly}
          onClick={() => showSelection(!selectedOnly)}>Selecionados ({selected.length})</button>
        {connection.curation && ids.size>0 && (ids.size<=6
          ? <button type="button" className="studio-button-secondary" disabled={busy||!brief.trim()} onClick={()=>search(true)}>Mais como estes</button>
          : <small>Escolha até 6 pins para refinar.</small>)}
        {searching && navigation('Cancelar busca', {action:'status'})}
        {navigation('Encerrar acesso', {action:'disconnect'})}
      </div>
      <small>Encerrar desconecta este navegador. Para revogar a autorização do aplicativo, use as configurações do Pinterest.</small>
      {!searching && <>
      {!selectedOnly && list.folder && navigation('Todas as pastas', {action:'boards'})}
      {!selectedOnly && list.folder && !connection.curation && <h3>{list.folder.name}</h3>}
      {!selectedOnly && curated && <p role="status">{list.checked} imagens analisadas{list.partial?' · Amostra parcial':''}</p>}
      {!selectedOnly && !curated && Boolean(list.references?.length) && <label>
        Filtrar pelos títulos já carregados nesta lista
        <input type="search" maxLength={100} autoComplete="off" value={query}
          onChange={event => setQuery(event.target.value)}/>
      </label>}
      {!selectedOnly && list.boards && <div className="reference-workbench-actions">
        {list.boards.map(folder => navigation(folder.name, {action:'pins', folder}, folder.id))}
      </div>}
      {items && <div className="reference-results">{items.map(item => {
        const checked = ids.has(item.id);
        return <article key={item.id} data-selected={checked || undefined}>
          <ReferencePreview src={item.previewUrl} title={item.title} external/>
          <div className="reference-card-copy">
            {item.cue && <strong>{item.cue}</strong>}
            <h3>{item.title}</h3>
            <a href={item.originUrl} target="_blank" rel="noopener noreferrer">Ver no Pinterest</a>
          </div>
          <label className="reference-choice">
            <input type="checkbox" aria-label={'Selecionar pin: ' + item.title} checked={checked} disabled={busy}
              onChange={() => select(checked ? selected.filter(p => p.id !== item.id) : [...selected, item])}/>
            {checked ? 'Selecionado' : 'Selecionar'}
          </label>
        </article>;
      })}</div>}
      {(items ?? list.boards)?.length === 0 && <p role="status">
        {selectedOnly ? 'Nenhum pin selecionado.' : curated ? 'Nenhuma correspondência nesta amostra.' : term ? 'Nenhum título carregado corresponde ao filtro.'
          : list.boards ? 'Nenhuma pasta pública disponível nesta página.' : 'Nenhum pin com prévia compatível nesta página.'}
      </p>}
      {!selectedOnly && list.bookmark && navigation('Carregar mais', {
        action:list.boards ? 'boards' : 'pins', folder:list.folder, cursor:list.bookmark,
      })}
      </>}
    </> : <>
      {connection?.available && <>
        <p>Autorize a leitura de pins e pastas públicos em outra aba. Suas pastas secretas ficam de fora.</p>
        <form method="post" action={path + 'start'} target="_blank" rel="noopener">
          <input type="hidden" name="projectId" value={projectId}/>
          <button className="studio-button" type="submit" disabled={busy}>Conectar Pinterest</button>
        </form>
      </>}
      {connection && !connection.available && <p role="status">Conexão com o Pinterest indisponível. Você pode continuar com seus envios.</p>}
      {!busy && navigation('Atualizar conexão', {action:'status'})}
    </>}
  </section>;
}
