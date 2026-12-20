import {campaignRequestSchema,campaignTitles,type CampaignContract,type CampaignStore,type CampaignTitle,type CampaignWorkspace} from '@compor/remote-mcp/campaign-direction';
import type {Actor} from './agent-auth.ts';
import {atelieMareInteractions} from './atelie-mare-interactions.ts';
import {ateliePng,atelieSvg,escapeMarkup as esc,reopenAtelieSvg,routeNames,type Proof} from './atelie-mare-proof.ts';

const endpoint='/api/studio/campaign-direction-state';
const facts={brand:'Ateliê Maré',offer:'Oficina para iniciantes',price:'R$ 180'} as const;
const defaultWorkspace:CampaignWorkspace={choice:'C',font:'suggested',title:campaignTitles[0],undoTitle:null};
const headers={'Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'same-origin'};
const css=`
@font-face{font-family:DM;src:url('/studio/dm-sans-regular.ttf')}@font-face{font-family:DM;src:url('/studio/dm-sans-bold.ttf');font-weight:700}
*{box-sizing:border-box}body{margin:0;background:#f7f3ec;color:#30231e;font:17px/1.55 DM,system-ui}main{max-width:1120px;margin:auto;padding:26px}
header{padding:36px 30px;background:#2e2922;color:#fff4e4;border-radius:16px}h1,h2,h3,p{margin:0 0 12px}h1{font-size:clamp(2rem,7vw,4.8rem);line-height:1.05}
.eyebrow{font-size:.78rem;text-transform:uppercase;letter-spacing:.16em;font-weight:700}.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(225px,100%),1fr));gap:14px}
section{padding:24px;margin-top:18px;background:#fffbf4;border:1px solid #d9cbbb;border-radius:16px}.card{padding:16px;background:#efe3d1;border-radius:12px}
button,input,select,textarea{font:inherit}button{background:#663625;color:white;border:0;border-radius:7px;padding:8px 13px;margin:4px 5px 4px 0;cursor:pointer}
textarea{display:block;width:100%;max-width:620px}input,textarea,select{padding:7px}a{color:#733323;text-underline-offset:.18em}nav a{color:#fff4e4;margin-right:12px}
img{display:block;width:100%;border-radius:8px}figure{margin:0}figcaption{margin-top:8px}.samples{display:flex;gap:10px}.swatch{padding:10px;color:white;border-radius:8px}
.ref{height:82px;margin-bottom:12px;border-radius:8px;background:radial-gradient(ellipse at 58% 51%,#e9a984 21%,#854e3d 23%,#dfa481 30%,transparent 32%),linear-gradient(130deg,#e6caac,#98705a)}.hierarchy{height:82px;margin-bottom:12px;border-radius:8px;background:linear-gradient(#77412e,#77412e) 14px 14px/57% 10px,linear-gradient(#a47458,#a47458) 14px 60px/40% 8px,#f8efe1;background-repeat:no-repeat}
[role=status]{padding:12px;background:#f3dfae;border-radius:8px;margin-top:18px}small{display:block}details{margin:12px 0}
#mare-feedback{position:sticky;bottom:8px;margin:0 auto;max-width:min(1068px,calc(100% - 32px));z-index:1}#mare-feedback:has(span:empty){padding:0}
#route-choices .card{border:2px solid transparent}#route-choices .card[data-selected]{border-color:#663625}
#route-choices button{border:1px solid #766a60;background:#fffbf4;color:#30231e;text-align:left}
#route-choices button[aria-pressed=true]{background:#663625;border-color:#663625;color:white}
#route-choices .badge{display:inline-block;margin-left:6px;padding:0 7px;border-radius:10px;background:#fff4e4;color:#542d20;font-size:.78rem;font-weight:700}
#rota-historico form{display:inline}
`;

type Soul={text:string;active:boolean};
type AccountSoul={read(actor:Actor):Promise<Soul|null>;write(actor:Actor,soul:Soul):Promise<void>};
type Options={appOrigin:string;resolveActor:()=>Promise<Actor|null>;store:CampaignStore;soul:AccountSoul};
function html(body:string,status=200,revision?:number){
  const nonce=revision===undefined?'':crypto.randomUUID();
  const controls=nonce?`<div id="mare-feedback" role="status"><span></span> <button type="button" id="mare-recover" hidden>Consultar versão</button></div><script nonce="${nonce}">${atelieMareInteractions}</script>`:'';
  return new Response(`<!doctype html><html lang="pt-BR"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Ateliê Maré · Compor</title><style>${css}</style><main${nonce?` data-mare-version="${revision}"`:''}>${body}</main>${controls}</html>`,{
    status,headers:{...headers,'Content-Type':'text/html; charset=utf-8','Content-Security-Policy':"default-src 'none'; style-src 'unsafe-inline'; font-src 'self'; img-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'"+(nonce?`; script-src 'nonce-${nonce}'; connect-src 'self'`:'')},
  });
}
const hint=(name:string,value:string)=>`<input type="hidden" name="${name}" value="${esc(value)}">`;
const button=(value:string,label:string)=>`<button name="task" value="${value}">${label}</button>`;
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
function approvedProof(revisions:Revisions){
  for(const {version,contract} of revisions){
    const ws=contract.workspace;
    if(contract.review==='approved'&&(ws?.choice==='A'||ws?.choice==='B'))
      return {version,choice:ws.choice,title:ws.title};
  }
}
function documentView({projectId,revision,contract,revisions,proofVersion,soul,notice,preview,reopened}:{
  projectId:string;revision:number;contract?:CampaignContract;revisions:Revisions;proofVersion:ReturnType<typeof approvedProof>;
  soul:Soul|null;notice:string;preview?:CampaignTitle;reopened?:NonNullable<Awaited<ReturnType<typeof reopenAtelieSvg>>>;
}) {
  const link=`${endpoint}?projectId=${projectId}`;
  const asset=(id:string,title?:CampaignTitle)=>`${link}&amp;asset=${id}${title?`&amp;title=${encodeURIComponent(title)}`:''}`;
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
  const proofCards=proofVersion?(['poster1','poster2','banner'] as const).map((proof,i)=>
    `<figure><img data-mare-proof loading="lazy" src="${asset(proof+'-reopen-'+proofVersion.choice,proofVersion.title)}" alt="${['Cartaz terracota com aro inteiro','Cartaz verde com o mesmo aro inteiro','Banner com recorte lateral de fundo'][i]}">
    <figcaption><strong>${['Cartaz 01 · terracota','Cartaz 02 · verde mineral','Banner · revisão horizontal'][i]}</strong><br>
    <a data-mare-export href="${asset(proof+'-png')}">PNG plano</a> · <a data-mare-export href="${asset(proof+'-svg')}">SVG editável</a></figcaption></figure>`).join(''):'';
  return html(`<header><p class="eyebrow">Compor / Direção criativa · Caso simulado</p><h1>Ateliê Maré</h1><p>Uma oficina de cerâmica. Duas maneiras de convidar.</p>
    <nav aria-label="Etapas"><a href="#referencias">Curadoria</a><a href="#soul">SOUL</a><a href="#contrato">Contrato</a><a href="#rotas">Rotas</a><a href="#provas">Provas</a><a href="#editar">Edição e exportação</a></nav></header>
    ${notice?`<p data-mare-notice>${esc(notice)}</p>`:''}
    <section id="referencias"><p class="eyebrow">01 / Curadoria</p><h2>Referências comentadas</h2><p>Acervo sintético próprio, criado para esta simulação. Os papéis abaixo descrevem o uso neste projeto, não alteram o manifesto do estúdio.</p>
    <div class="grid"><article class="card" data-role="direction"><div class="ref" aria-hidden="true"></div><h3>Ref 1 · Direção</h3><p>Argila e papel texturizado sob luz natural lateral. Usar textura tátil e topo limpo; evitar vinheta pesada e objetos competindo com o preço.</p></article>
    <article class="card" data-role="hierarchy"><div class="hierarchy" aria-hidden="true"></div><h3>Ref 2 · Hierarquia</h3><p>Cabeçalho direto e base com Para iniciantes · R$ 180. Não trazer a data da peça antiga nem tarjas promocionais.</p></article>
    <article class="card" data-role="counterexample"><h3>Ref 3 · Contraexemplo</h3><p><strong>Nunca cortar o aro.</strong> O close original cortava o aro na borda superior. Bloqueado para reprodução e orientação de pixels; só a regra textual é usada.</p></article></div>
    <p><a href="${asset('example')}">Exemplo próprio autorizado · 1080 × 1350</a> · <a href="${asset('example-txt')}">Legenda TXT limpa</a></p>
    <p>Fonte DM Sans · <strong>${{suggested:'Sugerida',selected:'Selecionada',cleared:'Liberada'}[ws.font]}</strong> · <a href="/studio/DM-Sans-OFL.txt">Licença OFL</a></p>
    ${contract&&ws.font!=='cleared'?`${actionFor('referencias')}${ws.font==='suggested'?button('font-selected','Selecionar DM Sans'):button('font-cleared','Conferi a OFL · liberar para uso')}</form>`:'<small>Salve o contrato para registrar a decisão sobre a fonte.</small>'}</section>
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
    ${proofVersion?`<p>Rota em prova: ${routeNames[proofVersion.choice]} · versão aprovada v${proofVersion.version}</p><div class="grid">${proofCards}</div><p>Os cartazes compartilham a mesma mídia e composição; só muda a cor de destaque. No banner, o recorte só pode tirar fundo das laterais; não corta o aro nem altera os cartazes.</p><p><a href="#editar">Editar e exportar (06)</a></p>`:'<p>Aprove o contrato e escolha A ou B para abrir os protótipos.</p>'}</section>
    <section id="editar"><p class="eyebrow">06 / Editar e levar</p><h2>Mude só o título</h2>
    ${choice&&approved?`
    ${actionFor('editar')}<label>Proposta de título <select name="title">${titleOptions(ws.title,preview)}</select></label>${button('preview','Prévia do agente simulado')}</form>
    ${preview?`${titlePreview(ws.title,preview,choice,asset)}${actionFor('editar')}${hint('title',preview)}${button('apply','Aplicar só o título')}</form>`:''}
    ${ws.undoTitle?`${actionFor('editar')}${button('undo','Desfazer só o título')}</form>`:''}
    `:'<p>Para editar o título no contrato atual, aprove a versão e escolha uma rota ativa.</p>'}
    ${proofVersion?`
    <p>Exportações da versão aprovada v${proofVersion.version}.</p>
    <p><a data-mare-export href="${asset('markdown')}">Baixar contrato Markdown</a></p>
    <h3>Reabrir SVG portátil</h3><form method="post" enctype="multipart/form-data" action="${link}#editar"><label>SVG exportado pelo Ateliê <input type="file" name="svg" accept=".svg,image/svg+xml" required></label>${button('reopen','Reabrir e conferir')}</form>
    ${reopened?`<p>Arte reaberta: ${routeNames[reopened.choice]} · ${esc(reopened.title)}</p><figure style="max-width:400px"><img alt="Prova portátil reaberta" src="${asset(reopened.proof+'-reopen-'+reopened.choice,reopened.title)}"></figure>
      <form method="post" action="${link}#editar">${hint('reopenedChoice',reopened.choice)}${hint('reopenedProof',reopened.proof)}${hint('before',reopened.title)}<label>Novo título portátil <select name="title">${titleOptions(reopened.title)}</select></label>${button('portable','Baixar SVG com título editado')}</form>`:''}
    `:'<p>A exportação exige contrato aprovado e rota ativa.</p>'}
    <div class="grid"><article class="card"><b>Simulação</b><p>Provedor simulado e prova PNG plana, sem camadas editáveis.</p></article>
    <article class="card"><b>Portátil editável · SVG</b><p>Texto nativo e imagem-base sem texto, incorporada. Artefato separado do editor do post.</p></article>
    <article class="card"><b>Canva / Figma · não comprovado</b><p>Não foi validada edição nem interoperabilidade nesses serviços.</p></article></div></section>`,200,revision);
}

async function readForm(request:Request) {
  const media=request.headers.get('content-type')??'';
  const limit=media.startsWith('multipart/form-data;')?700_000:media.startsWith('application/x-www-form-urlencoded')?4096:0;
  if(!limit||!request.body)throw Error('invalid_form');
  const chunks:Uint8Array[]=[];
  const reader=request.body.getReader();
  let size=0;
  try{
    for(;;){
      const item=await reader.read();
      if(item.done)break;
      size+=item.value.length;
      if(size>limit)throw Error('invalid_form');
      chunks.push(item.value);
    }
    return await new Response(Buffer.concat(chunks),{headers:{'content-type':media}}).formData();
  }finally{await reader.cancel().catch(()=>{});}
}
const attachment=(value:BodyInit,type:string,filename?:string)=>new Response(value,{headers:{...headers,'Content-Type':type,
  ...(filename?{'Content-Disposition':`attachment; filename="${filename}"`}:{}),
  ...(type==='image/svg+xml'?{'Content-Security-Policy':"default-src 'none'; style-src 'unsafe-inline'; font-src data:; img-src data:; sandbox"}:{}),
}});
async function portableSvg(choice:'A'|'B',title:CampaignTitle,proof:Proof,filename:string){
  const started=performance.now();
  const response=attachment(await atelieSvg(choice,title,proof),'image/svg+xml',filename);
  response.headers.set('Server-Timing',`svg;dur=${(performance.now()-started).toFixed(1)}`);
  return response;
}

export function atelieMareWorkspace(options:Options){
  async function handle(request:Request){
    const url=new URL(request.url);
    const scope=campaignRequestSchema.safeParse({op:'read',projectId:url.searchParams.get('projectId')});
    if(!scope.success||request.method==='POST'&&request.headers.get('origin')!==options.appOrigin)return html('<h1>Pedido inválido</h1>',403);
    const {projectId}=scope.data;
    try{
      const actor=await options.resolveActor();
      if(!actor)return html('<h1>Abra uma sessão no Compor para continuar</h1>',401);
      const run=(input:Parameters<CampaignStore['execute']>[1])=>options.store.execute({actor,token:actor.token},input);
      const read=await run({op:'read',projectId});
      if(read.status!=='found'&&read.status!=='absent')return html('<h1>Projeto indisponível</h1>',read.status==='not_found'?404:403);
      const contract=read.status==='found'?read.contract:undefined,revision=read.status==='found'?read.version:0;
      const ws=contract?.workspace??defaultWorkspace,choice=ws.choice==='C'?null:ws.choice,approved=contract?.review==='approved';
      const history=()=>run({op:'history',projectId});
      const asset=url.searchParams.get('asset');
      if(asset&&request.method==='GET'){
        if(asset==='example-txt')return attachment('Ateliê Maré\nOficina para iniciantes · R$ 180\n','text/plain; charset=utf-8','exemplo-atelie-mare.txt');
        if(asset==='example')return attachment(new Uint8Array(await ateliePng('A',campaignTitles[0],'poster1')),'image/png');
      }
      const historyResult=approved&&asset&&request.method==='GET'?undefined:await history();
      if(historyResult&&historyResult.status!=='history')return html('<h1>Histórico indisponível</h1>',503);
      const revisions=historyResult?.revisions??[];
      const proofVersion=approved?(choice?{version:revision,choice,title:ws.title}:undefined):approvedProof(revisions);
      if(asset&&request.method==='GET'){
        if(!proofVersion)return html('<h1>Prova indisponível</h1>',404);
        const {choice,title:approvedTitle,version}=proofVersion;
        if(asset==='markdown')return attachment(`# Ateliê Maré\n\nContrato criativo aprovado · v${version}\n\n- Oficina para iniciantes\n- R$ 180\n- Sem data, horário, local ou vagas. Não inventar.\n- Ref 2: omitir data. Ref 3: manter o aro inteiro. O contrato prevalece.\n- Rota: ${routeNames[choice]}\n- Título da prova: ${approvedTitle}\n`,'text/markdown; charset=utf-8','atelie-mare.md');
        const selected=/^(poster1|poster2|banner)(?:-(png|svg|reopen-(A|B)))?$/.exec(asset);
        if(!selected)return html('<h1>Prova indisponível</h1>',404);
        const proof=selected[1] as Proof,requestedTitle=url.searchParams.get('title');
        const title=selected[2]==='png'?approvedTitle:campaignTitles.find(title=>title===requestedTitle)??approvedTitle;
        if(selected[2]==='svg')return portableSvg(choice,approvedTitle,proof,`atelie-mare-${proof}.svg`);
        return attachment(new Uint8Array(await ateliePng(selected[3]==='A'||selected[3]==='B'?selected[3]:choice,title,proof)),'image/png',
          selected[2]==='png'?`atelie-mare-${proof}.png`:undefined);
      }
      let soul=await options.soul.read(actor),notice='',preview:CampaignTitle|undefined,reopened:NonNullable<Awaited<ReturnType<typeof reopenAtelieSvg>>>|undefined;
      if(request.method==='POST'){
        const input=await readForm(request).catch(()=>null);
        if(!input)return html('<h1>Formulário inválido</h1>',400);
        const task=input.get('task'),selectedTitle=campaignTitles.find(title=>title===input.get('title'));
        if(task==='soul-start'||task==='soul-save'||task==='soul-enable'||task==='soul-disable'){
          const text=input.get('soul');
          if(task==='soul-start'&&!soul)soul={text:'',active:false};
          else if(soul&&typeof text==='string'&&text.length<=500&&(task!=='soul-enable'||text.trim()))soul={text,active:task==='soul-enable'||task==='soul-save'&&soul.active};
          else return html('<h1>Escreva uma preferência para ativar o SOUL.</h1>',400);
          await options.soul.write(actor,soul);
          notice='SOUL atualizado apenas neste navegador.';
        }else if(task==='reopen'&&proofVersion){
          const svg=input.get('svg');
          reopened=svg instanceof File?await reopenAtelieSvg(await svg.text())??undefined:undefined;
          notice=reopened?'Arquivo portátil reconhecido. Você pode mudar só o título.':'SVG não reconhecido. Nenhum arquivo ou contrato foi alterado.';
        }else if(task==='portable'&&proofVersion&&selectedTitle){
          const oldChoice=input.get('reopenedChoice'),proof=input.get('reopenedProof');
          if((oldChoice==='A'||oldChoice==='B')&&(proof==='poster1'||proof==='poster2'||proof==='banner'))
            return portableSvg(oldChoice,selectedTitle,proof,`atelie-mare-${proof}-editado.svg`);
          return html('<h1>Prova portátil inválida</h1>',400);
        }else if(task==='preview'&&approved&&choice&&selectedTitle){preview=selectedTitle;}
        else{
          const action=task==='A'||task==='B'||task==='C'?{kind:'choose',choice:task}:
            task==='font-selected'||task==='font-cleared'?{kind:'font',status:task==='font-selected'?'selected':'cleared'}:
            task==='apply'?{kind:'title',title:selectedTitle}:task==='undo'?{kind:'undo'}:undefined;
          if(!action&&task!=='draft'&&task!=='approve')return html('<h1>Comando inválido</h1>',400);
          const version=input.get('version');
          const expectedVersion=typeof version==='string'&&/^(0|[1-9][0-9]{0,9})$/.test(version)?Number(version):NaN;
          const command=campaignRequestSchema.safeParse({op:'review_contract',projectId,commandId:input.get('commandId'),expectedVersion,
            facts,review:task==='approve'?'approved':task==='draft'?'draft':contract?.review,action});
          if(!command.success)return html('<h1>Comando inválido</h1>',400);
          const result=await run(command.data);
          if(result.status==='applied')return new Response(null,{status:303,headers:{...headers,Location:`${endpoint}?projectId=${projectId}#${task==='apply'||task==='undo'?'editar':action?.kind==='choose'?'rotas':action?.kind==='font'?'referencias':'contrato'}`}});
          notice=result.status==='conflict'?'Outra aba alterou o projeto. Confira a versão atual antes de reaplicar.':'Comando recusado; nenhuma alteração foi gravada.';
        }
      }
      return documentView({projectId,revision,contract,revisions,proofVersion,soul,notice,preview,reopened});
    }catch{return html('<h1>Não foi possível verificar o resultado</h1><p>Reabra o workspace para consultar o estado. Não reenvie a alteração automaticamente.</p>',503);}
  }
  return async(request:Request)=>{
    const start=performance.now();
    const response=await handle(request);
    response.headers.append('Server-Timing',`workspace;dur=${(performance.now()-start).toFixed(1)}`);
    return response;
  };
}
