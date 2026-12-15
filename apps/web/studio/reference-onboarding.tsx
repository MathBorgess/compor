import {useEffect,useState} from 'react';
import {onboardingStatus,type OnboardingStatus,type OnboardingProvider} from '../lib/reference-onboarding-contract.ts';

export default function ReferenceOnboarding({automatic=false,active=true,onClose}:{automatic?:boolean;active?:boolean;onClose?:()=>void}) {
  const [status,setStatus] = useState<OnboardingStatus|null>(null);
  const [error,setError] = useState('');
  const [dismissed,setDismissed] = useState(false);
  const [pending,setPending] = useState(false);
  const [revision,setRevision] = useState(0);
  useEffect(()=>{
    if (!active || dismissed) return;
    const controller = new AbortController();
    void (async()=>{
      try {
        const response = await fetch('/api/reference-onboarding',{cache:'no-store',signal:controller.signal});
        if (!response.ok) throw Error();
        const value = onboardingStatus.parse(await response.json());
        if (!controller.signal.aborted) {setStatus(value);setError('');}
      } catch {
        if (!controller.signal.aborted) {setStatus(null);setError('Não foi possível verificar suas fontes e seu SOUL.');}
      }
    })();
    return ()=>controller.abort();
  },[active,dismissed,revision]);
  async function act(input:{action:'connect_provider';provider:OnboardingProvider}|{action:'start_soul_draft'}) {
    setPending(true);
    setError('');
    try {
      const response = await fetch('/api/reference-onboarding',{
        method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(input),cache:'no-store',
      });
      if (!response.ok) throw Error();
      setStatus(onboardingStatus.parse(await response.json()));
    } catch {
      setError(input.action==='connect_provider'?'Esta conexão ainda não está disponível. Nenhuma fonte foi conectada.':'Não foi possível iniciar o rascunho. Atualize o estado para verificar.');
    } finally {setPending(false);}
  }
  if (dismissed || !active || (automatic && !error && !status?.needsOnboarding)) return null;
  return <section className="reference-onboarding" aria-label="Fontes e SOUL">
    <h2>Suas fontes e seu SOUL</h2>
    <p>Escolha as referências que a Compor poderá analisar. Nenhuma escolha alimenta a geração de imagens automaticamente.</p>
    {error&&<p role="alert">{error}</p>}
    {!status&&!error&&<p role="status">Verificando suas fontes…</p>}
    {status?.nextStep==='connect_provider'&&<>
      <p>Conecte uma fonte para começar a escolher referências.</p>
      <button className="reference-onboarding-primary" type="button" disabled={pending} onClick={()=>void act({action:'connect_provider',provider:'pinterest_oauth'})}>Conectar Pinterest Business</button>
      <button type="button" disabled={pending} onClick={()=>void act({action:'connect_provider',provider:'browser_clipper'})}>Conectar extensão (Behance e Pinterest pessoal)</button>
    </>}
    {status?.nextStep==='approve_collections'&&<p>Na sua fonte conectada, aprove uma coleção e selecione referências com atributos para análise.</p>}
    {status?.nextStep==='start_soul'&&<button className="reference-onboarding-primary" type="button" disabled={pending} onClick={()=>void act({action:'start_soul_draft'})}>Criar rascunho do SOUL</button>}
    {status?.nextStep==='review_soul_draft'&&<details><summary>Revisar rascunho do SOUL</summary><p>As hipóteses ainda não foram aprovadas.</p><pre>{status.soulDraft?.markdown}</pre></details>}
    {status?.nextStep==='ready'&&<p>Você já tem uma fonte conectada e um SOUL ativo.</p>}
    {(error||status?.nextStep==='approve_collections')&&<button type="button" disabled={pending} onClick={()=>setRevision(n=>n+1)}>Atualizar estado</button>}
    <button type="button" onClick={onClose??(()=>setDismissed(true))}>{automatic?'Continuar para o estúdio':'Fechar fontes e SOUL'}</button>
  </section>;
}
