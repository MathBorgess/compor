import {useEffect, useRef, useState, type ComponentProps} from 'react';
import type {createStudioStorage} from '../lib/studio-storage.ts';
import type {StudioScope} from '../lib/studio-domain.ts';
import {assertCampaignSources, campaignCredits, campaignDecisionFields, campaignDirectionFields, campaignDirectionSchema,
  campaignIntakeSchema, campaignMarkdown, campaignReviewedSchema, campaignStart,
  type CampaignDirection, type CampaignInput, type CampaignRecord, type CampaignVersion} from '../lib/campaign-direction.ts';
import {campaignFile, generateCampaign, inspectCampaign} from '../lib/campaign-direction-client.ts';
import StudioDialog from './studio-dialog';
import styles from './campaign-direction-workspace.module.css';

type Props = {
  scope: StudioScope; storage: ReturnType<typeof createStudioStorage>;
  brief: string; audience: string; canGenerate: boolean;
  getApiKey: () => string; onClose: () => void;
};
type Step = 'intake' | 'summary' | 'review';
const title = 'Direção criativa de campanha';
const copied = 'Markdown copiado.';
const errorSaving = 'Não foi possível salvar neste navegador. Reabra a direção para tentar novamente.';
const autosaveDelay = 300;
const makeReference = () => ({id: crypto.randomUUID(), note: '', url: '', file: null});

function createCampaignWriter({storage, scope, revision, onError}: Pick<Props, 'storage' | 'scope'> & {
  revision: number | null; onError: () => void;
}) {
  let queue: Promise<CampaignRecord | void> = Promise.resolve();
  let pending: CampaignRecord | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;

  function save(value: CampaignRecord) {
    const saving = queue.then(async () => {
      const nextRevision = (revision ?? 0) + 1;
      const saved = await storage.saveCampaign(scope, {...value, revision: nextRevision}, revision);
      revision = nextRevision;
      return saved;
    });
    queue = saving;
    void saving.catch(onError);
    return saving;
  }
  function flush() {
    clearTimeout(timer);
    if (pending) {
      const snapshot = pending;
      pending = null;
      return save(snapshot);
    }
    return queue;
  }
  function enqueue(value: CampaignRecord, immediate: boolean) {
    pending = value;
    if (immediate) void flush();
    else {
      clearTimeout(timer);
      timer = setTimeout(flush, autosaveDelay);
    }
  }
  return {save, flush, enqueue};
}

function TextField({label, value, onChange, required = true, rows = 2, maxLength}: {
  label: string; value: string; onChange: (value: string) => void; rows?: number; maxLength: number; required?: boolean;
}) {
  return <label>{label}<textarea rows={rows} maxLength={maxLength} required={required} aria-label={label} value={value} onChange={event => onChange(event.target.value)}/></label>;
}

function Secondary(props: ComponentProps<'button'>) {
  return <button className="studio-button-secondary" type="button" {...props}/>;
}

function CampaignIntake({input, onChange, onCommit, onInspect, onFile}: {
  input: CampaignInput; onChange: (patch: Partial<CampaignInput>) => void; onCommit: (patch: Partial<CampaignInput>) => void;
  onInspect: () => void; onFile: (id: string, file: File) => void;
}) {
  function updateReference(id: string, patch: Partial<CampaignInput['references'][number]>) {
    onChange({references: input.references.map(ref => ref.id === id ? {...ref, ...patch} : ref)});
  }
  return <form className={styles.flow} onSubmit={event => {event.preventDefault(); onInspect();}}>
    <TextField label="Briefing da campanha" maxLength={8000} rows={5} value={input.brief} onChange={brief => onChange({brief})}/>
    <TextField label="Público da campanha (se já estiver definido)" maxLength={1000} required={false} value={input.audience} onChange={audience => onChange({audience})}/>
    <section className={styles.flow}>
      <h3>Referências (3 a 5)</h3>
      <p>Adicione um link público HTTPS ou um arquivo PNG, JPEG, TXT ou Markdown de até 256 KB. Anote o que observar ou evitar em cada referência.</p>
      {input.references.map((ref, index) => <fieldset className={styles.reference} key={ref.id}>
        <legend>Referência {index + 1}</legend>
        <label>Link da referência {index + 1}<input id={`campaign-link-${ref.id}`} type="url" placeholder="https://…" value={ref.url} maxLength={2048}
          onChange={event => updateReference(ref.id, {url: event.target.value, file: null})}/></label>
        <label>Arquivo da referência {index + 1}<input type="file" accept="image/png,image/jpeg,.txt,.md" onChange={event => {
          const field = event.currentTarget, file = field.files?.[0];
          if (!file) return;
          field.value = '';
          onFile(ref.id, file);
        }}/></label>
        {ref.file && <p>Arquivo: {ref.file.name}</p>}
        <TextField label={`Nota da referência ${index + 1}`} maxLength={1200} value={ref.note} onChange={note => updateReference(ref.id, {note})}/>
        <Secondary onClick={() => onCommit({references: input.references.filter(item => item.id !== ref.id)})}>Remover referência {index + 1}</Secondary>
      </fieldset>)}
      <Secondary disabled={input.references.length === 5}
        onClick={() => onCommit({references: [...input.references, makeReference()]})}>Adicionar referência</Secondary>
    </section>
    <TextField label="Exemplo de entrega" maxLength={6000} rows={4} value={input.example} onChange={example => onChange({example})}/>
    <label className={styles.check}><input type="checkbox" checked={input.exampleAuthorized} onChange={event => onCommit({exampleAuthorized: event.target.checked})}/> O exemplo é meu ou tenho autorização para usá-lo.</label>
    <p>O exemplo orienta formato e tom, não fornece fatos da campanha.</p>
    <button type="submit" className="studio-button" disabled={!campaignIntakeSchema.safeParse(input).success}>Conferir resumo</button>
  </form>;
}

function DirectionFields({version, edit, onChange}: {
  version: CampaignVersion; edit: CampaignDirection | null; onChange: (direction: CampaignDirection) => void;
}) {
  const direction = edit ?? version.direction;
  return <div className={styles.flow}>
    {campaignDirectionFields.map(([key, label, max]) => edit
      ? <TextField key={key} label={label} maxLength={max} rows={3} value={direction[key]} onChange={value => onChange({...direction, [key]: value})}/>
      : <section key={key}><h4>{label}</h4><p className={styles.prose}>{direction[key]}</p></section>)}
    {campaignDecisionFields.map(([key, label]) => <fieldset className={styles.reference} key={key}>
      <legend>{label}</legend>
      {direction[key].map((decision, index) => {
        const label = `Decisão ${index + 1}`;
        const update = (patch: Partial<typeof decision>) => onChange({...direction, [key]: direction[key].map((item, i) => i === index ? {...item, ...patch} : item)});
        return edit ? <div key={index} className={styles.flow}>
          <TextField label={label} maxLength={1200} value={decision.text} onChange={text => update({text})}/>
          <label>Fonte — {label}<select aria-label={`Fonte — ${label}`} value={decision.sourceId ?? ''} onChange={event => update({sourceId: event.target.value || null})}>
            <option value="">Briefing da campanha</option>
            {version.sources.map(source => <option key={source.id} value={source.id}>{source.label}</option>)}
          </select></label>
          {direction[key].length > 1 && <Secondary onClick={() => onChange({...direction, [key]: direction[key].filter((_, i) => i !== index)})}>Remover {label.toLowerCase()}</Secondary>}
        </div> : <p className={styles.prose} key={index}>{decision.text} — <small>{version.sources.find(source => source.id === decision.sourceId)?.label ?? 'Briefing da campanha'}</small></p>;
      })}
      {edit && direction[key].length < 5 && <Secondary onClick={() => onChange({...direction, [key]: [...direction[key], {text: '', sourceId: null}]})}>Adicionar decisão</Secondary>}
    </fieldset>)}
  </div>;
}

export default function CampaignDirectionWorkspace({scope, storage, brief, audience, getApiKey, canGenerate, onClose}: Props) {
  const [record, setRecord] = useState<CampaignRecord | null>(null), current = useRef(record);
  const writer = useRef<ReturnType<typeof createCampaignWriter> | null>(null);
  const [step, setStep] = useState<Step>('intake');
  const [selectedId, setSelectedId] = useState('');
  const [edit, setEdit] = useState<CampaignDirection | null>(null);
  const [busy, setBusy] = useState(false), running = useRef(false);
  const [notice, setNotice] = useState(''), [error, setError] = useState('');
  const [storageFailed, setStorageFailed] = useState(false);
  const replaceId = useRef('');
  const controller = useRef<AbortController | null>(null);
  const initial = useRef({brief, audience});
  const {userId, projectId} = scope;
  useEffect(() => {
    const lifecycle = new AbortController();
    controller.current = lifecycle;
    const address = {userId, projectId};
    void storage.loadCampaign(address).then(existing => {
      if (lifecycle.signal.aborted) return;
      const next = existing ?? campaignStart(initial.current.brief, initial.current.audience);
      writer.current = createCampaignWriter({storage, scope: address, revision: existing?.revision ?? null, onError: () => {
        if (!lifecycle.signal.aborted) {setStorageFailed(true); setError(errorSaving);}
      }});
      current.current = next; setRecord(next);
      setSelectedId(next.versions.at(-1)?.id ?? '');
      setStep(next.attemptId && next.summary ? 'summary' : next.versions.length ? 'review' : next.summary ? 'summary' : 'intake');
    }).catch(() => {if (!lifecycle.signal.aborted) setError(errorSaving);});
    return () => {
      lifecycle.abort();
      void writer.current?.flush();
      writer.current = null;
    };
  }, [storage, userId, projectId]);
  useEffect(() => {
    if (step === 'intake' && replaceId.current) document.getElementById(`campaign-link-${replaceId.current}`)?.focus();
  }, [step]);

  async function persist(change: (record: CampaignRecord) => CampaignRecord) {
    const previous = current.current, activeWriter = writer.current;
    if (!previous || !activeWriter) throw Error('campaign_not_loaded');
    const next = await activeWriter.save(change(previous));
    if (writer.current === activeWriter) {current.current = next; setRecord(next);}
  }
  function updateInputs(patch: Partial<CampaignInput>, {keepSummary = false, immediate = false} = {}) {
    const previous = current.current, activeWriter = writer.current;
    if (!previous || !activeWriter || running.current) return;
    const next = {...previous, input: {...previous.input, ...patch}, summary: keepSummary ? previous.summary : null, attemptId: null};
    current.current = next;
    setRecord(next);
    activeWriter.enqueue(next, immediate);
  }
  async function run(operation: (signal: AbortSignal) => Promise<void>, failure: string) {
    const signal = controller.current?.signal;
    const activeWriter = writer.current;
    if (!signal || !activeWriter || running.current) return;
    running.current = true; setBusy(true); setError(''); setNotice('');
    try { await activeWriter.flush(); if (!signal.aborted) await operation(signal); } catch {
      if (!signal.aborted) setError(previous => previous || failure);
    } finally {
      running.current = false;
      if (!signal.aborted) setBusy(false);
    }
  }
  function inspect() {
    void run(async signal => {
      const value = current.current!;
      const summary = await inspectCampaign(projectId, value.input, signal);
      if (signal.aborted) return;
      await persist(previous => ({...previous, summary, attemptId: null}));
      setStep('summary');
    }, 'Não foi possível conferir os links. Seu trabalho foi mantido; tente novamente.');
  }
  function loadFile(id: string, file: File) {
    void run(async signal => {
      const value = await campaignFile(file);
      if (signal.aborted) return;
      const references = current.current!.input.references.map(ref => ref.id === id ? {...ref, file: value, url: ''} : ref);
      await persist(record => ({...record, input: {...record.input, references}, summary: null, attemptId: null}));
    }, 'Não foi possível usar o arquivo. Confira o formato e o tamanho.');
  }
  function generate() {
    void run(async signal => {
      const value = current.current!;
      const reviewed = campaignReviewedSchema.parse({
        brief: value.input.brief, audience: value.input.audience, example: value.input.example, sources: value.summary,
      });
      const requestId = value.attemptId ?? crypto.randomUUID();
      if (!value.attemptId) await persist(previous => ({...previous, attemptId: requestId}));
      const direction = await generateCampaign(projectId, requestId, reviewed, getApiKey(), signal);
      assertCampaignSources(direction, reviewed.sources);
      if (signal.aborted) return;
      await persist(previous => ({
        ...previous, attemptId: null, versions: previous.versions.some(version => version.id === requestId)
          ? previous.versions : [...previous.versions, {id: requestId, direction, sources: campaignCredits(reviewed.sources)}],
      }));
      setSelectedId(requestId); setStep('review');
    }, 'Não foi possível gerar uma direção que respeite o resumo. Seu trabalho foi mantido.');
  }
  const selected = record?.versions.find(version => version.id === selectedId);
  const approved = record?.versions.find(version => version.id === record.approvedIds.at(-1));
  const refused = Boolean(selected && record?.refusedIds.includes(selected.id));
  const markdown = approved ? campaignMarkdown(approved) : '';
  const saveRevision = () => {
    const direction = campaignDirectionSchema.safeParse(edit);
    if (!direction.success || !selected) return;
    const id = crypto.randomUUID();
    void run(async () => {
      await persist(value => ({...value, versions: [...value.versions, {id, direction: direction.data, sources: selected.sources}]}));
      setSelectedId(id); setEdit(null); setNotice('Revisão salva como rascunho.');
    }, errorSaving);
  };
  function close() {
    if (running.current) return;
    const activeWriter = writer.current;
    if (!activeWriter) {onClose(); return;}
    running.current = true;
    setBusy(true);
    void activeWriter.flush().then(onClose, onClose);
  }

  async function copyApprovedMarkdown() {
    try {
      await navigator.clipboard.writeText(markdown);
      setNotice(copied);
    } catch {
      setError('Não foi possível copiar automaticamente. Selecione o Markdown e copie manualmente.');
    }
  }

  return <StudioDialog title={title} className={styles.workspace} closeLabel="Fechar direção de campanha" closeDisabled={busy} onClose={close}>
    <a href={`/api/studio/campaign-direction-state?projectId=${projectId}`} target="_blank" rel="noopener">Abrir caso Ateliê Maré</a>
    {notice && notice !== copied && <p role="status">{notice}</p>}
    {error && <p role="alert">{error}</p>}
    {!record && !error && <p role="status">Carregando histórico…</p>}
    {record && <fieldset className={styles.flow} disabled={busy || storageFailed}>
      <nav className="guided-actions" aria-label="Etapas da direção">
        <Secondary aria-current={step === 'intake' ? 'step' : undefined} onClick={() => {setStep('intake'); setEdit(null);}}>Entradas</Secondary>
        {record.summary && <Secondary aria-current={step === 'summary' ? 'step' : undefined} onClick={() => {setStep('summary'); setEdit(null);}}>Resumo</Secondary>}
        {selected && <Secondary aria-current={step === 'review' ? 'step' : undefined} onClick={() => setStep('review')}>Direção e histórico</Secondary>}
      </nav>
      {step === 'intake' && <CampaignIntake input={record.input} onChange={updateInputs}
        onCommit={patch => updateInputs(patch, {immediate: true})} onInspect={inspect} onFile={loadFile}/>}
      {step === 'summary' && record.summary && <section className={styles.flow} aria-label="Resumo antes de gerar">
        <h3>Resumo antes de gerar</h3>
        <h4>Briefing</h4><p className={styles.prose}>{record.input.brief}</p>
        {!record.input.audience.trim() && <p>Para quem é esta campanha?</p>}
        <TextField label="Público da campanha" maxLength={1000} value={record.input.audience} onChange={audience => updateInputs({audience}, {keepSummary: true})}/>
        <h4>Referências</h4>
        <ul>{record.summary.map(source => <li key={source.id}>
          <strong title={source.url ?? undefined}>{source.label}</strong> — {source.note} — {source.content ? 'Será usada na leitura' : 'Não lido'}
          {!source.content && <Secondary onClick={() => {replaceId.current = source.id; setStep('intake');}}>Substituir link</Secondary>}
        </li>)}</ul>
        <h4>Exemplo autorizado de formato e tom</h4><p className={styles.prose}>{record.input.example}</p>
        <p><strong>Formato:</strong> página editável com conceito, justificativa para marca e público, decisões com fontes, esboço de composição, abertura e exemplos de tom. Após aprovar, copie a versão em Markdown.</p>
        <p><strong>Salvo neste navegador:</strong> briefing, arquivos e notas, resumo e histórico de rascunhos, recusas e aprovações deste projeto. Não publica nem muda preferências da conta.</p>
        <p>Ao gerar, o briefing, exemplo e referências lidas serão enviados à OpenAI. Links não lidos não serão usados nem atribuídos.</p>
        {!canGenerate && <p>Conecte sua chave ou ative a IA do Compor nas configurações do projeto antes de gerar.</p>}
        <button className="studio-button" type="button" disabled={!record.input.audience.trim() || !canGenerate} onClick={generate}>
          {record.attemptId ? 'Tentar gerar novamente' : 'Gerar direção'}
        </button>
      </section>}
      {step === 'review' && selected && <section aria-label="Direção e histórico" className={styles.flow}>
        <label>Histórico de versões<select aria-label="Histórico de versões" value={selected.id} onChange={event => {setSelectedId(event.target.value); setEdit(null);}}>
          {record.versions.map((version, index) => <option key={version.id} value={version.id}>Versão {index + 1} — {version.id === approved?.id ? 'Aprovada' : record.approvedIds.includes(version.id) ? 'Aprovada anteriormente' : record.refusedIds.includes(version.id) ? 'Recusada' : 'Rascunho'}</option>)}
        </select></label>
        <h3>{edit ? 'Editar direção' : record.approvedIds.includes(selected.id) ? 'Direção aprovada' : refused ? 'Direção recusada' : 'Rascunho de direção'}</h3>
        <DirectionFields version={selected} edit={edit} onChange={setEdit}/>
        <div className="guided-actions">
          {edit ? <>
            <button type="button" className="studio-button" disabled={!campaignDirectionSchema.safeParse(edit).success} onClick={saveRevision}>Salvar revisão</button>
            <Secondary onClick={() => setEdit(null)}>Cancelar edição</Secondary>
          </> : <>
            <Secondary onClick={() => setEdit(selected.direction)}>Editar direção</Secondary>
            {selected.id !== approved?.id && !refused && <>
              <button type="button" className="studio-button" onClick={() => void run(async () => {
                await persist(value => ({...value, approvedIds: [...value.approvedIds.filter(id => id !== selected.id), selected.id]}));
                setNotice('Versão aprovada. Nada foi publicado.');
              }, errorSaving)}>Aprovar esta versão</button>
              {!record.approvedIds.includes(selected.id) && <Secondary onClick={() => void run(async () => {
                await persist(value => ({...value, refusedIds: [...value.refusedIds, selected.id]}));
                setNotice('Versão recusada e mantida no histórico.');
              }, errorSaving)}>Recusar esta versão</Secondary>}
            </>}
          </>}
        </div>
      </section>}
      {approved && <section className={styles.flow} aria-label="Exportação aprovada">
        <h3>Exportar versão aprovada</h3>
        <label>Markdown aprovado<textarea aria-label="Markdown aprovado" readOnly rows={8} value={markdown} onFocus={event => event.target.select()}/></label>
        <Secondary onClick={copyApprovedMarkdown}>Copiar Markdown aprovado</Secondary>
        <p role="status">{notice === copied ? copied : ''}</p>
      </section>}
    </fieldset>}
    {busy && <p role="status">Processando a direção…</p>}
  </StudioDialog>;
}
