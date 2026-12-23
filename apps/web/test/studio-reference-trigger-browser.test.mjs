import test from 'node:test';
import assert from 'node:assert/strict';
import {existsSync} from 'node:fs';
import {createServer} from 'node:http';
import {EventEmitter} from 'node:events';
import {fileURLToPath} from 'node:url';
import {build} from 'esbuild';
import {chromium} from 'playwright-core';
const browserPath=process.env.BROWSER_EXECUTABLE_PATH||'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const id=n=>`00000000-0000-4000-8000-${String(n).padStart(12,'0')}`;
const user=id(1),project=id(2),piece=id(3),first=id(4),second=id(5);
const source=`
import {useCallback,useRef,useState} from 'react';
import {createRoot} from 'react-dom/client';
import StudioChat from './studio/studio-chat.tsx';
// This isolated chat exercises the historical Pinterest contract, including its saved comments.
import {loadReadinessFeedback} from './lib/studio-readiness.ts';
import {createStudioState,createPost,addReference,removeReference,updateBrief} from './lib/studio-state.ts';
import {recordReferenceRound} from './lib/studio-reference-round.ts';
import {createParallelJournalStore} from './lib/parallel-exploration-journal.ts';
import {grantReferenceAuthorityConsent,clearReferenceAuthorityConsent} from './lib/reference-authority-consent.ts';
const params=new URLSearchParams(location.search),visualMode=params.has('visual'),authorityMode=params.has('authority');window.authorityEvents=[];window.authorityCheck=0;window.releaseAuthority=null;window.revokeVisualConsent=()=>clearReferenceAuthorityConsent();if(authorityMode&&params.has('consent')){await grantReferenceAuthorityConsent('${user}',{grant:async consentId=>({status:'granted',consentId,capability:'A'.repeat(43)})});}
window.loadVisual=async requestId=>{const journal=createParallelJournalStore();try{return await journal.loadRequestVisualSnapshot({userId:'${user}',projectId:'${project}',conversationId:'references',requestId});}finally{journal.close();}};
const canvas=document.createElement('canvas');canvas.width=4;canvas.height=4;canvas.getContext('2d').fillRect(0,0,4,4);
const file=await new Promise(resolve=>canvas.toBlob(resolve,'image/png'));window.referenceOriginal=Array.from(new Uint8Array(await file.arrayBuffer()));
const reference=id=>({id,name:'Referência',mime:'image/png',size:file.size,width:4,height:4,...(id==='${first}'&&!new URLSearchParams(location.search).has('legacy')?{source:visualMode?(params.has('external')?{originUrl:'https://www.pinterest.com/pin/123/',board:'behance/typography'}:{kind:'local-upload'}):{originUrl:'https://www.pinterest.com/pin/123/',board:'behance/typography'}}:{})});
function initial(){let state=createPost(createStudioState({userId:'${user}',projectId:'${project}'}),{pieceId:'${piece}'});return addReference(state,reference('${first}'));}
function Fixture(){const [waiting,setWaiting]=useState(false);const reportWait=useCallback((id,value)=>setWaiting(value),[]);const [key,setKey]=useState(false),[visible,setVisible]=useState(true),[state,setState]=useState(initial),current=useRef(state),tools=useRef({execute:async()=>{throw Error('unexpected tool');}});
function change(fn){const next=fn(current.current);current.current=next;setState(next);return next;}
function choose(fn){change(fn);recordReferenceRound(current.current);}
return <main><button onClick={()=>setKey(true)}>Conectar</button><button onClick={()=>setVisible(false)}>Fechar referências</button><button onClick={()=>setVisible(true)}>Abrir referências</button><button onClick={()=>choose(s=>addReference(s,reference('${second}')))}>Selecionar outra</button><button onClick={()=>{change(s=>addReference(s,reference('${second}')));setTimeout(()=>recordReferenceRound(current.current),6500);}}>Persistência lenta</button><button onClick={()=>choose(s=>addReference(s,reference('${first}')))}>Selecionar primeira</button><button onClick={()=>choose(s=>removeReference(removeReference(s,'${first}'),'${second}'))}>Limpar seleção</button><button onClick={()=>change(s=>updateBrief(s,{offer:'Uma oferta diferente'}))}>Alterar oferta</button><output id="snapshot">{JSON.stringify(state)}</output>
<output aria-label="Espera de seleção">{waiting?"estabilizando":"ociosa"}</output><div hidden={!visible}><StudioChat readFeedback={loadReadinessFeedback} {...(authorityMode?{checkReferenceAuthority:async()=>{window.authorityCheck++;if(params.has('revoked')&&window.authorityCheck===3)await new Promise(resolve=>{window.releaseAuthority=resolve;});return true;},createVisualAuthoritySnapshot:async(scope,manifest)=>{window.authorityEvents.push({op:'snapshot',scope,manifest,saved:Boolean(await window.loadVisual(scope.requestId))});},visualAuthorityHeaders:async(scope)=>{window.authorityEvents.push({op:'headers',scope});return {'x-compor-reference-consent':'A'.repeat(43)};}}:{})} onReferenceWait={reportWait} state={state} conversationId="references" selectedVisualsAvailable={visualMode} selectedVisualsRequired={location.search==='?required'} allowReferenceAnalysis={visible} getState={()=>current.current} change={change} flush={async()=>{}} tools={tools} hasApiKey={key} getApiKey={()=>key?'sk-synthetic-xxxxxxxxxxxxxxxxxxxxxxxxxxxxxx':''} loadReference={async id=>({file,metadata:reference(id)})} onUseImage={async()=>true}/></div></main>}
createRoot(document.getElementById('root')).render(<Fixture/>);`;
async function setup(t,{feedbackDelayMs=0,virtualTime=false}={}){
 const result=await build({stdin:{contents:source,loader:'jsx',resolveDir:fileURLToPath(new URL('../',import.meta.url))},alias:{'@compor/agile-deliberation/readiness':fileURLToPath(new URL('../../../packages/agile-deliberation/src/readiness.js',import.meta.url))},bundle:true,write:false,format:'esm',platform:'browser',target:'es2022',jsx:'automatic',define:{'process.env.NODE_ENV':'"test"'}});
 const server=createServer((req,res)=>{if(req.url==='/fixture.js'){res.setHeader('Content-Type','text/javascript');res.end(result.outputFiles[0].text);}else if(req.url?.endsWith('.svg')){res.setHeader('Content-Type','image/svg+xml');res.end('<svg xmlns="http://www.w3.org/2000/svg"/>');}else{res.setHeader('Content-Type','text/html');res.end('<div id="root"></div><script type="module" src="/fixture.js"></script>');}});
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));const origin=`http://127.0.0.1:${server.address().port}`;
 const browser=await chromium.launch({executablePath:browserPath,headless:true});t.after(async()=>{await browser.close();server.closeAllConnections();await new Promise(resolve=>server.close(resolve));});
 const context=await browser.newContext(),page=await context.newPage();page.setDefaultTimeout(7000);const calls=[],pinSignals=[],dispatches=new EventEmitter();let answer='completed',release,delayedFeedback=false;
 if(virtualTime)await page.clock.install();
 await context.route('**/api/studio/**/signals',async route=>{if(feedbackDelayMs&&!delayedFeedback){delayedFeedback=true;await new Promise(resolve=>setTimeout(resolve,feedbackDelayMs));}return route.fulfill({json:{signals:route.request().url().includes('/references/')?pinSignals:[]}});});
 await page.context().route('**/api/studio/reference-authority/consent',route=>route.fulfill({status:503,json:{error:'unavailable'}}));
 await page.context().route('**/api/studio/chat',async route=>{const body=route.request().postDataJSON();if(route.request().headers()['x-compor-reference-consent'])body.testAuthorityHeader=route.request().headers()['x-compor-reference-consent'];if(body.visualInput)body.snapshotBeforeDispatch=await page.evaluate(async id=>Boolean(await window.loadVisual(id)),body.requestId);calls.push(body);dispatches.emit('dispatch');if(answer==='unknown')return route.abort('failed');if(answer==='hold')await new Promise(resolve=>{release=resolve;});return route.fulfill({json:{status:'completed',text:'As referências parecem editoriais.\n\n**Recomendação:** Uma direção sóbria, porque combina com a oferta.\n\nPosso seguir pela direção sóbria?'}});});
 function waitForCalls(count,timeoutMs=7000){
  if(calls.length>=count)return Promise.resolve();
  return new Promise((resolve,reject)=>{
   const finish=error=>{clearTimeout(timer);dispatches.off('dispatch',complete);t.signal.removeEventListener('abort',aborted);if(error)reject(error);else resolve();};
   const complete=()=>{if(calls.length>=count)finish();},aborted=()=>finish(t.signal.reason);
   const timer=setTimeout(()=>finish(Error(`Nenhum dispatch ${count} em ${timeoutMs} ms; observados ${calls.length}.`)),timeoutMs);
   dispatches.on('dispatch',complete);t.signal.addEventListener('abort',aborted,{once:true});if(t.signal.aborted)aborted();else complete();
  });
 }
 const waitForAnswer=count=>page.getByText('Posso seguir pela direção sóbria?',{exact:true}).nth(count-1).waitFor();
 return {page,calls,origin,pinSignals,waitForCalls,waitForAnswer,unknown:()=>{answer='unknown';},hold:()=>{answer='hold';},release:()=>{answer='completed';release?.();}};
}

async function advanceScheduledReading(page) {
  await page.getByLabel('Espera de seleção').filter({hasText:'estabilizando'}).waitFor();
  await page.clock.runFor(5000);
}

async function finishReadingWindow(page, milliseconds = 5500) {
  await page.clock.runFor(milliseconds);
  // Aguarde a leitura que o timer possa ter iniciado, incluindo seu POST assíncrono.
  await page.evaluate(lock => navigator.locks.request(lock, () => {}), `compor-reference-review:${user}:${project}:references`);
}
test('mensagem de texto inclui o PNG selecionado com os bytes originais pequenos',{skip:!existsSync(browserPath),timeout:20000},async t=>{
 const {page,calls,origin,waitForCalls}=await setup(t);await page.goto(origin);await page.getByRole('button',{name:'Conectar'}).click();
 await page.getByLabel('Sua mensagem').fill('O que você vê nesta referência?');await page.getByLabel('Sua mensagem').press('Enter');await waitForCalls(1);
 const request=calls[0];assert.equal(request.message,'O que você vê nesta referência?');assert.equal(request.referenceImages.length,1);assert.equal(request.referenceImages[0].mime,'image/png');assert.equal(request.referenceImages[0].id,first);
 assert.deepEqual([...Buffer.from(request.referenceImages[0].data,'base64')],await page.evaluate(()=>window.referenceOriginal));
});
test('turno visual congela PNG antes do envio e informa destino e retenção',{skip:!existsSync(browserPath),timeout:20000},async t=>{
 const {page,calls,origin,waitForCalls}=await setup(t);await page.goto(`${origin}/?visual=1`);await page.getByRole('button',{name:'Conectar'}).click();
 await page.getByText(/cópias otimizadas, são enviadas à OpenAI/).waitFor();
 await page.getByLabel('Sua mensagem').fill('Crie com esta imagem');await page.getByLabel('Sua mensagem').press('Enter');await waitForCalls(1);
 const sent=calls[0];assert.equal(sent.snapshotBeforeDispatch,true);assert.equal(sent.visualInput.version,2);assert.equal(sent.visualInput.entries[0].inputOrigin,'local-upload');assert.equal(sent.referenceImages.length,0);
 assert.deepEqual([...Buffer.from(sent.visualImages[0].data,'base64')],await page.evaluate(()=>window.referenceOriginal));
 const persisted=await page.evaluate(async requestId=>{const result=await window.loadVisual(requestId);return {id:result.manifest.entries[0].id,bytes:Array.from(new Uint8Array(await result.blobs[0].arrayBuffer()))};},sent.requestId);
 assert.equal(persisted.id,first);assert.deepEqual(persisted.bytes,await page.evaluate(()=>window.referenceOriginal));
});
test('turno visual externo exige consentimento e cria snapshot antes de enviar',{skip:!existsSync(browserPath),timeout:20000},async t=>{
 const {page,calls,origin,waitForCalls}=await setup(t);await page.goto(`${origin}/?visual=1&authority=1&external=1&consent=1`);await page.getByRole('button',{name:'Conectar'}).click();
 await page.getByLabel('Sua mensagem').fill('Crie usando a referência externa escolhida');await page.getByLabel('Sua mensagem').press('Enter');await waitForCalls(1);
 const sent=calls[0],events=await page.evaluate(()=>window.authorityEvents);await page.getByText(/O agente pode escolher entre as referências externas autorizadas/).waitFor();assert.equal(events[0].op,'snapshot');assert.equal(events[0].saved,true);assert.equal(events[0].scope.requestId,sent.requestId);assert.equal(events[0].scope.purpose,'artwork');assert.equal(events[1].op,'headers');assert.equal(sent.testAuthorityHeader,'A'.repeat(43));assert.equal(sent.visualInput.entries[0].inputOrigin,'external');assert.equal(sent.visualInput.externalConsent,true);assert.equal(sent.snapshotBeforeDispatch,true);assert.equal(JSON.stringify(sent.visualInput).includes('A'.repeat(43)),false);
});
test('falha ao confirmar autorização externa pelo servidor preserva texto e não cria snapshot ou turno',{skip:!existsSync(browserPath),timeout:20000},async t=>{
 const {page,calls,origin}=await setup(t);await page.goto(`${origin}/?visual=1&authority=1&external=1`);await page.getByRole('button',{name:'Conectar'}).click();await page.getByLabel('Sua mensagem').fill('Manter este rascunho');await page.getByLabel('Sua mensagem').press('Enter');await page.getByText('Não foi possível preparar as referências do Pinterest. Confira as imagens e envie novamente.').waitFor();assert.equal(calls.length,0);assert.deepEqual(await page.evaluate(()=>window.authorityEvents),[]);assert.equal(await page.getByLabel('Sua mensagem').inputValue(),'Manter este rascunho');
});
test('revogar capability durante última leitura impede envio da tentativa visual',{skip:!existsSync(browserPath),timeout:20000},async t=>{
 const {page,calls,origin}=await setup(t);await page.goto(`${origin}/?visual=1&authority=1&external=1&consent=1&revoked=1`);await page.getByRole('button',{name:'Conectar'}).click();await page.getByLabel('Sua mensagem').fill('Solicitação segura');await page.getByLabel('Sua mensagem').press('Enter');await page.waitForFunction(()=>typeof window.releaseAuthority==='function');await page.evaluate(()=>{window.revokeVisualConsent();window.releaseAuthority();});await page.getByRole('status').filter({hasText:/consent/i}).waitFor();assert.equal(calls.length,0,'nenhum POST saiu após a revogação local');
});
test('erro na persistência visual impede envio e conserva texto',{skip:!existsSync(browserPath),timeout:20000},async t=>{
 const {page,calls,origin}=await setup(t);await page.goto(`${origin}/?visual=1`);await page.getByRole('button',{name:'Conectar'}).click();
 await page.evaluate(()=>{const original=IDBObjectStore.prototype.add;IDBObjectStore.prototype.add=function(...args){if(this.name==='visualSnapshots')throw new DOMException('quota','QuotaExceededError');return original.apply(this,args);};});
 await page.getByLabel('Sua mensagem').fill('Crie com esta imagem');await page.getByLabel('Sua mensagem').press('Enter');
 await page.waitForTimeout(800);assert.equal(calls.length,0);assert.equal(await page.getByLabel('Sua mensagem').inputValue(),'Crie com esta imagem');
});
test('origem legada desconhecida não dispara análise visual automática',{skip:!existsSync(browserPath),timeout:15000},async t=>{
 const {page,calls,origin}=await setup(t,{virtualTime:true});await page.goto(`${origin}/?visual=1&legacy=1`);await page.getByRole('button',{name:'Conectar'}).click();
 await finishReadingWindow(page,5800);assert.equal(calls.length,0);
 const snapshot=JSON.parse(await page.locator('#snapshot').textContent());assert.equal(snapshot.references.length,1);assert.equal(snapshot.references[0].source,undefined);
});
test('capacidade visual incompleta bloqueia envio e preserva rascunho',{skip:!existsSync(browserPath),timeout:15000},async t=>{
 const {page,calls,origin}=await setup(t);await page.goto(`${origin}/?required`);await page.getByRole('button',{name:'Conectar'}).click();
 await page.getByText(/envio das imagens selecionadas está indisponível/).waitFor();
 await page.getByLabel('Sua mensagem').fill('Rascunho preservado');assert.equal(await page.getByRole('button',{name:'Enviar →'}).isDisabled(),true);
 await page.getByLabel('Sua mensagem').press('Enter');await page.waitForTimeout(300);assert.equal(calls.length,0);assert.equal(await page.getByLabel('Sua mensagem').inputValue(),'Rascunho preservado');
});
test('seleção existente espera digitação, inicia uma vez e não repete em reload',{skip:!existsSync(browserPath),timeout:45000},async t=>{
 const {page,calls,origin,waitForCalls,waitForAnswer}=await setup(t,{virtualTime:true});await page.goto(origin);await page.getByRole('button',{name:'Conectar'}).click();await page.getByLabel('Sua mensagem').fill('Estou escrevendo');
 await finishReadingWindow(page);assert.equal(calls.length,0);
 await page.getByLabel('Sua mensagem').fill('');await advanceScheduledReading(page);await waitForCalls(1);await waitForAnswer(1);
 assert.equal(calls.length,1);assert.equal(calls[0].op,'reference_selection');assert.equal('message' in calls[0],false);assert.equal(calls[0].referenceImages.length,1);
 const snapshot=JSON.parse(await page.locator('#snapshot').textContent());assert.equal(snapshot.messages.filter(x=>x.role==='user').length,0);assert.equal(snapshot.messages.filter(x=>x.role==='assistant').length,1);
 await page.reload();await page.getByRole('button',{name:'Conectar'}).click();await finishReadingWindow(page);assert.equal(calls.length,1);
});
test('remover todas as referências cancela a espera e resultado incerto não é reenviado',{skip:!existsSync(browserPath),timeout:90000},async t=>{
 const {page,calls,origin,unknown,waitForCalls}=await setup(t,{feedbackDelayMs:900,virtualTime:true});await page.goto(origin);await page.getByRole('button',{name:'Conectar'}).click();await page.getByRole('button',{name:'Limpar seleção'}).click();await finishReadingWindow(page);assert.equal(calls.length,0);
 await page.reload();unknown();await page.getByRole('button',{name:'Conectar'}).click();await page.getByRole('button',{name:'Selecionar outra'}).click();await advanceScheduledReading(page);await waitForCalls(1);assert.equal(calls.length,1);assert.equal(calls[0].referenceImages.length,2);
 await page.getByRole('button',{name:'Limpar seleção'}).click();await page.getByRole('button',{name:'Selecionar primeira'}).click();await finishReadingWindow(page);assert.equal(calls.length,1,'seleção nova não contorna resultado incerto');
 await page.reload();await page.getByRole('button',{name:'Conectar'}).click();await finishReadingWindow(page);assert.equal(calls.length,1);
});

test('abas concorrentes enviam uma única iniciativa para o mesmo conjunto',{skip:!existsSync(browserPath),timeout:30000},async t=>{
 const {page,calls,origin,waitForCalls}=await setup(t);const other=await page.context().newPage();await Promise.all([page.goto(origin),other.goto(origin)]);
 await Promise.all([page.getByRole('button',{name:'Conectar'}).click(),other.getByRole('button',{name:'Conectar'}).click()]);
 await waitForCalls(1);
 await page.waitForTimeout(2000);assert.equal(calls.length,1);
});
test('resposta de seleção alterada durante o turno não aparece como atual',{skip:!existsSync(browserPath),timeout:25000},async t=>{
 const {page,calls,origin,hold,release,waitForCalls}=await setup(t);hold();await page.goto(origin);await page.getByRole('button',{name:'Conectar'}).click();
 await waitForCalls(1);assert.equal(calls.length,1);await page.getByRole('button',{name:'Selecionar outra'}).click();release();
 await page.waitForTimeout(500);const snapshot=JSON.parse(await page.locator('#snapshot').textContent());assert.equal(snapshot.messages.filter(x=>x.role==='assistant').length,0);
 await waitForCalls(2);assert.equal(calls.length,2);assert.equal(calls[1].referenceImages.length,2);
});

test('comentário já registrado acompanha nova análise e não provoca repetição após reload',{skip:!existsSync(browserPath),timeout:20000},async t=>{
 const {page,calls,origin,pinSignals,waitForCalls,waitForAnswer}=await setup(t,{virtualTime:true});pinSignals.push({id:id(7),projectId:project,originUrl:'https://www.pinterest.com/pin/123/',board:'behance/typography',action:'comment',comment:'Prefiro essa tipografia editorial',supersedes:null,createdAt:'2026-11-06T12:00:00.000Z'});
 await page.goto(origin);await page.getByRole('button',{name:'Conectar'}).click();await advanceScheduledReading(page);await waitForCalls(1);await waitForAnswer(1);assert.equal(calls.length,1);assert.equal(calls[0].context.referenceFeedback[0].text,'Prefiro essa tipografia editorial');await page.reload();await page.getByRole('button',{name:'Conectar'}).click();await finishReadingWindow(page);assert.equal(calls.length,1);
});

test('nova oferta ou limpar e remarcar a mesma imagem iniciam nova rodada',{skip:!existsSync(browserPath),timeout:35000},async t=>{
 const {page,calls,origin,waitForCalls,waitForAnswer}=await setup(t,{virtualTime:true});await page.goto(origin);await page.getByRole('button',{name:'Conectar'}).click();await advanceScheduledReading(page);await waitForCalls(1);await waitForAnswer(1);assert.equal(calls.length,1);
 await page.getByRole('button',{name:'Alterar oferta'}).click();await advanceScheduledReading(page);await waitForCalls(2);await waitForAnswer(2);assert.equal(calls.length,2);assert.equal(calls[1].context.brief.offer,'Uma oferta diferente');
 await page.getByRole('button',{name:'Limpar seleção'}).click();await page.getByRole('button',{name:'Selecionar primeira'}).click();await advanceScheduledReading(page);await waitForCalls(3);assert.equal(calls.length,3);assert.equal(calls[2].context.references[0].id,first);
});
test('pedido explícito é enviado sem recomendação interna contraditória',{skip:!existsSync(browserPath),timeout:15000},async t=>{
 const {page,calls,origin}=await setup(t);await page.goto(origin);await page.getByLabel('Sua mensagem').fill('Gere uma peça agora');await page.getByRole('button',{name:'Conectar'}).click();
 const response=page.waitForResponse(result=>new URL(result.url()).pathname==='/api/studio/chat'&&result.request().method()==='POST');
 await page.getByRole('button',{name:'Enviar →',exact:true}).click();await response;
 assert.equal(calls.length,1);assert.equal(calls[0].message,'Gere uma peça agora');assert.equal('next' in calls[0].context.readiness,false);
});

test('seleção com persistência lenta rearma iniciativa após o salvamento',{skip:!existsSync(browserPath),timeout:35000},async t=>{
 const {page,calls,origin,waitForCalls}=await setup(t);await page.goto(origin);await page.getByRole('button',{name:'Conectar'}).click();await page.getByRole('button',{name:'Persistência lenta'}).click();
 await waitForCalls(1,12000);assert.equal(calls.length,1);assert.equal(calls[0].context.references.length,2);
});


test('controlador preservado cancela leitura ao fechar e rearma ao reabrir a mesma seleção',{skip:!existsSync(browserPath),timeout:30000},async t=>{
 const {page,calls,origin,waitForCalls,waitForAnswer}=await setup(t);await page.goto(origin);await page.getByRole('button',{name:'Conectar'}).click();
 await page.waitForTimeout(500);await page.getByRole('button',{name:'Fechar referências'}).click();
 await page.waitForTimeout(5500);assert.equal(calls.length,0,'sair antes da espera não inicia leitura em um controlador oculto');
 await page.getByRole('button',{name:'Abrir referências'}).click();await waitForCalls(1);await waitForAnswer(1);
 assert.equal(calls.length,1);assert.equal(calls[0].op,'reference_selection');assert.deepEqual(calls[0].context.references.map(reference=>reference.id),[first]);
});

test('fechar durante a preparação cancela a leitura e reabrir exige uma espera nova',{skip:!existsSync(browserPath),timeout:35000},async t=>{
 const {page,calls,origin,waitForCalls,waitForAnswer}=await setup(t,{feedbackDelayMs:2000});await page.goto(origin);
 const feedback=page.waitForRequest(request=>new URL(request.url()).pathname.endsWith('/signals'));
 await page.getByRole('button',{name:'Conectar'}).click();await feedback;
 await page.getByRole('button',{name:'Fechar referências'}).click();await page.getByRole('button',{name:'Abrir referências'}).click();
 await page.waitForTimeout(3000);assert.equal(calls.length,0,'a preparação antiga não aproveita a reabertura para enviar antes da nova espera');
 await waitForCalls(1);await waitForAnswer(1);assert.equal(calls.length,1);
});


test('espera de seleção informa o timer real e desaparece ao digitar ou sair das referências',{skip:!existsSync(browserPath),timeout:25000},async t=>{
 const {page,calls,origin,waitForCalls}=await setup(t);await page.goto(origin);
 const wait=page.getByLabel('Espera de seleção');assert.equal(await wait.textContent(),'ociosa');
 await page.getByRole('button',{name:'Conectar'}).click();await wait.filter({hasText:'estabilizando'}).waitFor();
 await page.getByLabel('Sua mensagem').fill('Ainda estou escolhendo');await wait.filter({hasText:'ociosa'}).waitFor();
 await page.waitForTimeout(5200);assert.equal(calls.length,0);
 await page.getByLabel('Sua mensagem').fill('');await wait.filter({hasText:'estabilizando'}).waitFor();
 await page.getByRole('button',{name:'Fechar referências'}).click();await wait.filter({hasText:'ociosa'}).waitFor();
 await page.waitForTimeout(5200);assert.equal(calls.length,0);
 await page.getByRole('button',{name:'Abrir referências'}).click();await wait.filter({hasText:'estabilizando'}).waitFor();
 await waitForCalls(1);await wait.filter({hasText:'ociosa'}).waitFor();assert.equal(calls.length,1);assert.equal(calls[0].op,'reference_selection');
});
