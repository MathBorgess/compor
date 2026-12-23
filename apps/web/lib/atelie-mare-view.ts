import {campaignTitles, type CampaignContract, type CampaignProof, type CampaignStore,
  type CampaignTitle, type CampaignWorkspace} from '@compor/remote-mcp/campaign-direction';
import {atelieMareInteractions} from './atelie-mare-interactions.ts';
import {atelieMareStyles} from './atelie-mare-styles.ts';
import {escapeMarkup as esc, type reopenAtelieSvg, routeNames} from './atelie-mare-proof.ts';

export type ProofRevision = { imageId?:string; version:number; choice:'A'|'B'; title:CampaignTitle };
export type Soul = { text:string; active:boolean };
export const endpoint='/api/studio/campaign-direction-state';
export const facts={brand:'Ateliê Maré',offer:'Oficina para iniciantes',price:'R$ 180'} as const;
export const defaultWorkspace:CampaignWorkspace={choice:'C',font:'suggested',title:campaignTitles[0],undoTitle:null};
export const headers={'Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'same-origin'};
export function html(body:string,status=200,revision?:number){
  const nonce=revision===undefined?'':crypto.randomUUID();
  const controls=nonce?`<div id="mare-feedback" role="status"><span></span> <button type="button" id="mare-recover" hidden>Consultar versão</button></div><script nonce="${nonce}">${atelieMareInteractions}</script>`:'';
  return new Response(`<!doctype html><html lang="pt-BR"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Ateliê Maré · Compor</title><style>${atelieMareStyles}</style><main${nonce?` data-mare-version="${revision}"`:''}>${body}</main>${controls}</html>`,{
    status,headers:{...headers,'Content-Type':'text/html; charset=utf-8','Content-Security-Policy':"default-src 'none'; style-src 'unsafe-inline'; font-src 'self'; img-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'"+(nonce?`; script-src 'nonce-${nonce}'; connect-src 'self'`:'')},
  });
}
const hint=(name:string,value:string)=>`<input type="hidden" name="${name}" value="${esc(value)}">`;
const button=(value:string,label:string)=>`<button name="task" value="${value}">${label}</button>`;
const proofNames={poster1:'Cartaz 01',poster2:'Cartaz 02',banner:'Banner'} as const;
const titleOptions=(current:CampaignTitle,selected?:CampaignTitle)=>campaignTitles.filter(value=>value!==current)
  .map(value=>`<option${value===selected?' selected':''}>${esc(value)}</option>`).join('');
function titlePreview(before:CampaignTitle,after:CampaignTitle,choice:'A'|'B',asset:(id:string,title?:CampaignTitle)=>string){
  return `<h3>Antes e depois · somente o título</h3><div class="grid">${[[before,'Antes'],[after,'Depois']].map(([title,label])=>
    `<figure><img alt="${label}: ${esc(title)}" src="${asset('poster1',title as CampaignTitle)}"><figcaption>${label} · ${esc(title)}</figcaption></figure>`).join('')}</div>
    <p>Marca, R$ 180, textura e imagem permanecem. Rota: ${routeNames[choice]}.</p>`;
}
const routeOptions=[
  {key:'A',label:'A · Acolhimento frontal',title:'Mesa Aberta · recomendada',detail:'O convite abre o cartaz no topo, antes da peça.'},
  {key:'B',label:'B · Ofício frontal',title:'Matéria em Foco · alternativa',detail:'A peça e a textura abrem o cartaz; o convite vai para a base.'},
  {key:'C',label:'C · Rejeitar premissa',title:'Sem fixar rota',detail:'Reabre a decisão e suspende as provas, sem alterar o contrato.'},
] as const;
type Revisions=Extract<Awaited<ReturnType<CampaignStore['execute']>>,{status:'history'}>['revisions'];
export function documentView({images=[],projectId,revision,contract,revisions,proofVersion,approvals,soul,notice,preview,reopened}:{
  images?:{id:string;ordinal:number}[]|null;projectId:string;revision:number;contract?:CampaignContract;revisions:Revisions;proofVersion?:ProofRevision; approvals:CampaignProof[];
  soul:Soul|null;notice:string;preview?:CampaignTitle;reopened?:NonNullable<Awaited<ReturnType<typeof reopenAtelieSvg>>>;
}) {
  const link=`${endpoint}?projectId=${projectId}`;
  const asset=(id:string,title?:CampaignTitle,version=proofVersion?.version)=>`${link}&amp;asset=${id}${version&&!id.startsWith('example')?`&amp;version=${version}`:''}${title?`&amp;title=${encodeURIComponent(title)}`:''}`;
  const ws=contract?.workspace??defaultWorkspace;
  const choice=ws.choice==='C'?null:ws.choice, approved=contract?.review==='approved';
  const actionFor=(section:string)=>`<form method="post" action="${link}#${section}">${hint('version',String(revision))}${hint('commandId',crypto.randomUUID())}`;
  const routeCards=routeOptions.map(option=>{
    const selected=contract?.workspace?.choice===option.key;
    return `<article class="card"${selected?' data-selected':''}><h3>${option.title}</h3><p id="route-${option.key}">${option.detail}</p>
    ${contract?`${actionFor('rotas')}<button name="task" value="${option.key}" aria-label="${option.label}" aria-describedby="route-${option.key}" aria-pressed="${selected}">${option.label}${selected?' <span class="badge">Selecionada</span>':''}</button></form>`:''}</article>`;
  }).join('');
  const routeHistory=revisions.map(({version,contract:past})=>{
    const old=routeOptions.find(option=>option.key===past.workspace?.choice);
    const label=old?.key==='A'||old?.key==='B'?routeNames[old.key]:'Sem rota';
    return `<li>v${version} · ${past.review==='approved'?'Aprovado':'Rascunho'} · ${label} · ${esc(past.workspace?.title??facts.offer)}
    ${old&&old.key!==ws.choice?`${actionFor('rotas')}${button(old.key,old.key==='C'?'Reabrir sem fixar':'Retomar '+label)}</form>`:''}</li>`;
  }).join('');
  const picker=images===null?'<p>Não foi possível listar as imagens da Exploração.</p>':
    images.length&&approved?`<details><summary>Escolher imagem da Exploração</summary>
    <p>Escolha uma imagem sem texto, com o aro inteiro. A escolha cria uma nova versão e as peças voltam a ficar pendentes.</p>
    <div class="grid">${images.map(({id,ordinal})=>`<figure>
    <img loading="lazy" alt="Exploração ${ordinal}" src="/api/studio/explorations/image?projectId=${projectId}&amp;imageId=${id}">
    <figcaption>${actionFor('provas')}${hint('imageId',id)}
    <button name="task" value="image"${id===ws.imageId?' disabled':''}>${id===ws.imageId?'Selecionada':'Usar imagem'} · ${ordinal}</button></form></figcaption>
    </figure>`).join('')}</div></details>`:'';
  const proofCards=proofVersion?(['poster1','poster2','banner'] as const).map((proof,i)=>{
    const accepted=approvals.includes(proof);
    const label=proofNames[proof];
    return `<figure><img data-mare-proof loading="lazy" src="${asset(proof)}" alt="${['Cartaz terracota com aro inteiro','Cartaz verde com o mesmo aro inteiro','Banner com recorte lateral de fundo'][i]}">
    <figcaption><strong>${label} · ${['terracota','verde mineral','revisão horizontal'][i]} · v${proofVersion.version}</strong><br>
    <span class="variant-status">${accepted?'Peça aprovada':'Aprovação pendente'}</span>
    ${actionFor('provas')}${hint('proof',proof)}
    <button name="task" value="approve_variant" aria-pressed="${accepted}"${accepted||proofVersion.version!==revision?' disabled':''}>Aprovar ${label.toLowerCase()}</button></form>
    <a data-mare-export href="${asset(proof+'-png')}">PNG plano</a> · <a data-mare-export href="${asset(proof+'-svg')}">SVG editável</a></figcaption></figure>`;
  }).join(''):'';
  return html(`<header><a class="brand" href="/">Compor</a><p class="eyebrow">Direção criativa · Caso simulado</p><h1>Ateliê Maré</h1><p>Uma oficina de cerâmica. Duas maneiras de convidar.</p>
    <nav aria-label="Etapas"><a href="#referencias">Curadoria</a><a href="#soul">SOUL</a><a href="#contrato">Contrato</a><a href="#rotas">Rotas</a><a href="#provas">Provas</a><a href="#editar">Edição e exportação</a></nav></header>
    ${notice?`<p data-mare-notice>${esc(notice)}</p>`:''}
    <section id="referencias"><p class="eyebrow">01 / Curadoria</p><h2>Referências comentadas</h2><p>Acervo sintético próprio, criado para esta simulação. Os papéis abaixo descrevem o uso neste projeto, não alteram o manifesto do estúdio.</p>
    <div class="grid"><article class="card" data-role="direction"><div class="ref" aria-hidden="true"></div><h3>Ref 1 · Direção</h3><p>Argila e papel texturizado sob luz natural lateral. Usar textura tátil e topo limpo; evitar vinheta pesada e objetos competindo com o preço.</p></article>
    <article class="card" data-role="hierarchy"><div class="hierarchy" aria-hidden="true"></div><h3>Ref 2 · Hierarquia</h3><p>Cabeçalho direto e base com Para iniciantes · R$ 180. Não trazer a data da peça antiga nem tarjas promocionais.</p></article>
    <article class="card" data-role="counterexample"><h3>Ref 3 · Contraexemplo</h3><p><strong>Nunca cortar o aro.</strong> O close original cortava o aro na borda superior. Bloqueado para reprodução e orientação de pixels; só a regra textual é usada.</p></article></div>
    <p><a href="${asset('example')}">Exemplo próprio autorizado · 1080 × 1350</a> · <a href="${asset('example-txt')}">Legenda TXT limpa</a></p>
    <p>Fonte DM Sans · <strong>${{suggested:'Sugerida',selected:'Selecionada',cleared:'Liberada'}[ws.font]}</strong> · <a href="/studio/DM-Sans-OFL.txt">Licença OFL</a></p>
    ${contract&&ws.font!=='cleared'?`${actionFor('referencias')}${ws.font==='suggested'?button('font-selected','Selecionar DM Sans'):button('font-cleared','Conferi a OFL · liberar para uso')}</form>`:contract?'':'<small>Salve o contrato para registrar a decisão sobre a fonte.</small>'}</section>
    <section id="soul"><p class="eyebrow">02 / Opcional e pessoal</p><h2>SOUL pessoal · ${soul?.active?'ativo':'inativo'}</h2><p>Notas desta conta neste navegador. Não entram no contrato da marca, nas rotas, no MCP ou nas exportações. Sem fornecedor, ativação ou promoção automáticas.</p>
    ${actionFor('soul')}${soul?`<label for="soul-text">Preferências pessoais</label><textarea id="soul-text" name="soul" maxlength="500" rows="3">${esc(soul.text)}</textarea>
    ${button('soul-save','Salvar edição manual')}${soul.active?button('soul-disable','Desativar SOUL'):button('soul-enable','Ativar SOUL')}`:button('soul-start','Começar manualmente') }</form></section>
    <section id="contrato"><p class="eyebrow">03 / Revisão humana</p><h2>Contrato criativo · ${!contract?'não salvo':approved?'aprovado':'rascunho'}</h2>
    <div class="grid"><div><b>Fatos imutáveis</b><p>Ateliê Maré · Oficina para iniciantes · R$ 180</p></div><div><b>Omissões intencionais</b><p>Sem data, horário, local ou vagas. Não inventar.</p></div><div><b>O contrato prevalece</b><p>Omitir a data da Ref 2. Preservar o aro inteiro; o corte da Ref 3 é contraexemplo.</p></div></div>
    ${actionFor('contrato')}${!contract||approved?button('draft',!contract?'Salvar rascunho':'Reabrir como rascunho'):button('approve','Aprovar contrato')}</form></section>
    <section id="rotas"><p class="eyebrow">04 / Escolha que muda a rota</p><h2>O que abre a leitura do cartaz?</h2><p>O convite para iniciantes abre no topo, ou a textura e a peça abrem o olhar e o convite fica na base?</p>
    <div class="grid" id="route-choices">${routeCards}</div>
    <p>${choice?`Rota atual: <b>${routeNames[choice]}</b>`:'Sem rota ativa · C rejeita a premissa e suspende as provas.'}</p>
    <p>${proofVersion?'<a href="#provas">Avançar para provas (05)</a> · <a href="#editar">Editar e exportar (06)</a>':!approved?'<a href="#contrato">Revisar o contrato (03)</a>':'Escolha A ou B para avançar às provas.'}</p>
    <details id="rota-historico"><summary>Histórico · últimas 30 revisões</summary><p>Retomar registra só a rota em uma nova versão. O título e a aprovação atuais são mantidos.</p><ol>${routeHistory}</ol></details></section>
    <section id="provas"><p class="eyebrow">05 / Provas simuladas</p><h2>Guia visual e assinatura em estudo</h2>
    <p>Textura tátil e luz lateral · zona de leitura limpa · aro inteiro em toda aplicação.</p>
    <div class="samples"><span class="swatch" style="background:#a1442f">Terracota</span><span class="swatch" style="background:#375c54">Verde mineral</span></div>
    <p><strong style="letter-spacing:.15em">ATELIÊ MARÉ</strong> · assinatura tipográfica em estudo; não é uma marca final.</p>
    ${proofVersion?`<p>Contrato aprovado · ${routeNames[proofVersion.choice]} · v${proofVersion.version}</p>
    <p>${proofVersion.imageId?'Imagem escolhida na Exploração.':'Ilustração de exemplo. Para substituir, escolha uma imagem gerada na Exploração deste projeto.'}</p>
    ${picker}
    <p>Você pode baixar os protótipos para revisar. A aprovação de cada peça vale só para esta versão e não publica nada.</p>
    ${proofVersion.version!==revision?'<p>Provas do contrato anterior. Aprove o rascunho para revisar novas peças.</p>':''}
    <div class="grid">${proofCards}</div><p>Os cartazes compartilham a mesma mídia e composição; só muda a cor de destaque. No banner, o recorte só pode tirar fundo das laterais; não corta o aro nem altera os cartazes.</p><p><a href="#editar">Editar e exportar (06)</a></p>`:'<p>Aprove o contrato e escolha A ou B para abrir os protótipos.</p>'}</section>
    <section id="editar"><p class="eyebrow">06 / Editar e levar</p><h2>Mude só o título</h2><p>Projeto atual · v${revision}</p>
    ${choice&&approved?`
    ${actionFor('editar')}<label>Proposta de título <select name="title">${titleOptions(ws.title,preview)}</select></label>${button('preview','Prévia do agente simulado')}</form>
    ${preview?`${titlePreview(ws.title,preview,choice,asset)}${actionFor('editar')}${hint('title',preview)}${button('apply','Aplicar só o título')}</form>`:''}
    ${ws.undoTitle?`${actionFor('editar')}${button('undo','Desfazer só o título')}</form>`:''}
    `:'<p>Para editar o título no contrato atual, aprove a versão e escolha uma rota ativa.</p>'}
    ${proofVersion?`
    <p>Exportações do contrato aprovado · v${proofVersion.version}.</p>
    <p><a data-mare-export href="${asset('markdown')}">Baixar contrato Markdown</a></p>
    <h3>Reabrir SVG portátil</h3><p>Guarde o SVG original. O Compor não reabre cópias editadas em outro programa.</p><form method="post" enctype="multipart/form-data" action="${link}#editar"><label>SVG exportado pelo Ateliê <input type="file" name="svg" accept=".svg,image/svg+xml" required></label>${button('reopen','Reabrir e conferir')}</form>
    <p id="mare-reopen-error" role="alert" hidden></p>
    ${reopened?`<h3><span data-mare-previous="Prévia anterior">SVG reaberto</span> · ${proofNames[reopened.proof]} · ${routeNames[reopened.choice]} · ${reopened.version?'v'+reopened.version:'sem versão registrada'}</h3><p>Título original: ${esc(reopened.title)}</p><figure style="max-width:400px"><img alt="Prova portátil reaberta" src="${asset(reopened.proof+'-reopen-'+reopened.choice,reopened.title,reopened.version)}${reopened.version?'':'&amp;original=example'}"></figure>
      <form method="post" action="${link}#editar">${reopened.version?hint('reopenedVersion',String(reopened.version)):''}${hint('reopenedChoice',reopened.choice)}${hint('reopenedProof',reopened.proof)}${hint('before',reopened.title)}<label>Novo título portátil <select name="title">${titleOptions(reopened.title)}</select></label>
        <button name="task" value="portable" data-mare-previous="Baixar SVG da prévia anterior${reopened.version?' (v'+reopened.version+')':''} com título editado">${reopened.version?'Baixar cópia da v'+reopened.version+' com novo título':'Baixar SVG com título editado'}</button></form><p>A cópia não altera o projeto nem herda a aprovação da peça.</p>`:''}
    `:'<p>A exportação exige contrato aprovado e rota ativa.</p>'}
    <div class="grid"><article class="card"><b>PNG plano</b><p>Prova rasterizada, sem camadas editáveis.</p></article>
    <article class="card"><b>Portátil editável · SVG</b><p>Texto nativo e imagem-base sem texto, incorporada. Artefato separado do editor do post.</p></article>
    <article class="card"><b>Canva / Figma · não comprovado</b><p>Não foi validada edição nem interoperabilidade nesses serviços.</p></article></div></section>`,200,revision);
}
