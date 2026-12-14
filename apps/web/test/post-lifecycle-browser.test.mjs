import test,{before,after} from 'node:test';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {createServer} from 'node:net';
import {chromium} from 'playwright-core';
import {waitForApp,stopApp} from './wait-for-app.mjs';
import {sessionCookie} from './session-cookie.mjs';
const id=n=>`00000000-0000-4000-8000-${String(n).padStart(12,'0')}`;
const alice=id(1),bob=id(2),project=id(3);
let origin,child,browser;const stopping=new AbortController();
before(async()=>{
 const socket=createServer();await new Promise(resolve=>socket.listen(0,'127.0.0.1',resolve));const port=socket.address().port;await new Promise(resolve=>socket.close(resolve));origin=`http://127.0.0.1:${port}`;
 let logs='';child=spawn(process.execPath,['node_modules/next/dist/bin/next','dev','-p',String(port),'-H','127.0.0.1'],{stdio:['ignore','pipe','pipe'],env:{...process.env,SUPABASE_URL:'https://example.supabase.co',SUPABASE_PUBLISHABLE_KEY:'sb_publishable_test',APP_ORIGIN:origin}});
 for(const stream of [child.stdout,child.stderr])stream.on('data',value=>{logs=(logs+value).slice(-6000);});
 await waitForApp({url:origin,child,signal:stopping.signal,diagnostics:()=>logs,timeoutMs:60000});
 browser=await chromium.launch({executablePath:process.env.BROWSER_EXECUTABLE_PATH,headless:true});
});
after(async()=>{stopping.abort();try{await browser?.close();}finally{await stopApp(child);}});



import {mockPostCatalog} from './mock-post-catalog.mjs';
import {openPostEditor,openSettings,closeSettings} from './guided-navigation.mjs';
async function harness(t,width,{records,versions=[]}={}){
 const page=await browser.newPage({viewport:{width,height:950}});t.after(()=>page.context().close());await page.context().addCookies([sessionCookie(origin)]);
 const catalog=await mockPostCatalog(page);if(records)catalog.records=records;const errors=[];page.on('pageerror',error=>errors.push(error.message));
 await page.route('**/auth/session',route=>route.fulfill({json:{state:'connected',userId:alice}}));
 await page.route('**/api/**',route=>{const path=new URL(route.request().url()).pathname;
  if(path==='/api/posts')return route.fallback();
  if(path==='/api/projects')return route.fulfill({json:{projects:[{id:project,title:'Mentoria ENEM',revision:1}]}});
  if(path==='/api/pieces')return route.fulfill({json:{versions,posts:[...catalog.records.values()]}});
  if(path==='/api/ai/credential-status')return route.fulfill({json:{defaultAvailable:false}});
  return route.fulfill({status:503,json:{error:'unexpected'}});
 });
 const button=name=>page.getByRole('button',{name,exact:true});
 await page.goto(origin);await button('Mentoria ENEM Abrir projeto').click();await button('Criar novo post').waitFor();
 const stored=()=>page.evaluate(()=>new Promise(resolve=>{const q=indexedDB.open('compor-studio-v1');q.onsuccess=()=>{const db=q.result,r=db.transaction('states').objectStore('states').getAll();r.onsuccess=()=>{db.close();resolve(r.result[0]?.state);};};}));
 return {page,catalog,errors,button,stored};
}
async function attachImage(page){
 const add=page.getByRole('button',{name:'Adicionar referências ao post',exact:true});
 await add.click();
 const panel=page.getByRole('dialog',{name:'Referências deste post',exact:true});
 const png=await page.evaluate(()=>document.createElement('canvas').toDataURL('image/png').split(',')[1]);
 const [picker]=await Promise.all([page.waitForEvent('filechooser'),panel.getByRole('button',{name:'Enviar imagem',exact:true}).click()]);
 await picker.setFiles({name:'Material.png',mimeType:'image/png',buffer:Buffer.from(png,'base64')});
 return panel;
}
for(const width of [1440,390])test(`nome, confirmação e exclusão de posts em ${width}px`,{timeout:90000},async t=>{
 const {page,catalog,errors,button,stored}=await harness(t,width);
 const name=page.getByRole('textbox',{name:'Nome do post',exact:true});
 await button('Criar novo post').click();await name.fill('Live gratuita — Matemática no ENEM');
 const path=await page.waitForURL(url=>url.pathname.includes('/posts/')).then(()=>new URL(page.url()).pathname);
 assert.equal(catalog.calls.length,0);
 await page.reload();await name.waitFor();assert.equal(await name.inputValue(),'Live gratuita — Matemática no ENEM');
 assert.equal(new URL(page.url()).pathname,path);
 let release;catalog.createGate=new Promise(resolve=>{release=resolve;});
 const posted=page.waitForRequest(request=>new URL(request.url()).pathname==='/api/posts');
 const panel=await attachImage(page);await posted;
 assert.equal((await stored()).drafts.length,1);
 release();catalog.createGate=null;
 await panel.getByText('Imagem adicionada à seleção.',{exact:true}).waitFor();
 await panel.getByRole('button',{name:'Voltar ao post',exact:true}).click();
 assert.equal(catalog.calls.filter(call=>call.method==='POST').length,1);
 await openPostEditor(page);
 assert.equal(await page.locator('.studio-post-identity h2').textContent(),'Live gratuita — Matemática no ENEM');
 for(const [label,title] of [['Textos','Editar textos, legenda e aprovação'],['Versões','Versões e variantes deste post'],['Imagem-base','Usar uma imagem-base própria']]){
  const toggle=button(label);if(await toggle.getAttribute('aria-expanded')!=='true')await toggle.click();
  const close=button(`Fechar ${title}`);await close.focus();await page.keyboard.press('Enter');
  assert.equal(await toggle.getAttribute('aria-expanded'),'false');assert.equal(await toggle.evaluate(el=>document.activeElement===el),true,`o foco retorna ao botão ${label}`);
 }
 await button('Textos').click();await page.getByLabel('Título',{exact:true}).fill('Texto que vai na arte');assert.equal(await page.locator('.studio-post-identity h2').textContent(),'Live gratuita — Matemática no ENEM');
 await button('Posts do projeto').click();await page.getByRole('button',{name:/^Live gratuita — Matemática no ENEM .*Abrir post e conversa$/}).waitFor();
 await button('Criar novo post').click();await name.fill('Dica de porcentagem');
 const secondPanel=await attachImage(page);await secondPanel.getByText('Imagem adicionada à seleção.',{exact:true}).waitFor();
 await secondPanel.getByRole('button',{name:'Voltar ao post',exact:true}).click();
 await button('Posts do projeto').click();const card=page.locator('.studio-project-entry').filter({hasText:'Live gratuita — Matemática no ENEM'});
 await card.getByRole('button',{name:'Excluir post',exact:true}).click();const dialog=page.getByRole('dialog',{name:'Excluir post?',exact:true});await dialog.getByRole('button',{name:'Cancelar',exact:true}).click();assert.equal(catalog.calls.filter(call=>call.method==='DELETE').length,0);
 await card.getByRole('button',{name:'Excluir post',exact:true}).click();await dialog.getByRole('button',{name:'Excluir post',exact:true}).click();await dialog.waitFor({state:'hidden'});assert.equal(await page.locator('.studio-project-entry').count(),1);
 const saved=await stored();assert.equal(saved.drafts.length,2,'histórico local preservado');assert.ok(Object.values(saved.posts).some(post=>post.deleted));
 await page.goto(new URL('/',page.url()).href);await button('Mentoria ENEM Abrir projeto').click();await button('Criar novo post').waitFor();assert.equal(await page.locator('.studio-project-entry').count(),1);assert.equal(await page.getByText('Live gratuita — Matemática no ENEM',{exact:true}).count(),0);
 const other=await harness(t,width,{records:catalog.records});assert.equal(await other.page.locator('.studio-project-entry').count(),1);await other.page.getByRole('button',{name:/^Dica de porcentagem .*Abrir post e conversa$/}).click();await openPostEditor(other.page);assert.equal(await other.page.locator('.studio-post-identity h2').textContent(),'Dica de porcentagem');
 const remaining=[...catalog.records.values()].find(post=>!post.deleted);remaining.deleted=true;await other.page.goto(new URL('/',other.page.url()).href);await other.page.getByRole('button',{name:'Mentoria ENEM Abrir projeto',exact:true}).click();await other.page.getByRole('button',{name:'Criar novo post',exact:true}).waitFor();assert.equal(await other.page.locator('.guided-workspace:visible').count(),0);
 assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));assert.deepEqual(errors,[]);assert.deepEqual(other.errors,[]);
});
test('falhas não criam ou removem posts e a repetição usa a mesma identidade',{timeout:90000},async t=>{
 const {page,catalog,button,stored,errors}=await harness(t,1440);await button('Criar novo post').click();await page.getByLabel('Nome do post',{exact:true}).fill('Convite para a live');catalog.failCreate=true;
 const failing=page.waitForResponse(response=>new URL(response.url()).pathname==='/api/posts'&&!response.ok());
 const panel=await attachImage(page);await failing;
 await panel.getByRole('button',{name:'Verificar salvamento',exact:true}).click();
 assert.equal((await stored()).drafts.length,1);assert.equal(catalog.calls.length,1);
 catalog.failCreate=false;
 const retry=page.waitForResponse(response=>new URL(response.url()).pathname==='/api/posts'&&response.ok());
 await panel.getByRole('button',{name:'Confirmar salvamento',exact:true}).click();await retry;
 await panel.getByRole('button',{name:'Voltar ao post',exact:true}).click();
 await page.getByRole('textbox',{name:'O que você quer criar?',exact:true}).waitFor();assert.equal(catalog.calls[0].body.pieceId,catalog.calls[1].body.pieceId);
 await button('Posts do projeto').click();catalog.failDelete=true;await button('Excluir post').click();const dialog=page.getByRole('dialog',{name:'Excluir post?',exact:true});await dialog.getByRole('button',{name:'Excluir post',exact:true}).click();await dialog.getByRole('alert').waitFor();assert.equal(await page.locator('.studio-project-entry').count(),1);assert.equal(catalog.calls.length,3);
 catalog.failDelete=false;
 const rejectPending=route=>route.fulfill({status:409,json:{status:'pending'}});
 await page.route('**/api/posts',rejectPending);
 await dialog.getByRole('button',{name:'Excluir post',exact:true}).click();
 await dialog.getByText('Conclua ou verifique o pedido pendente antes de excluir este post.',{exact:true}).waitFor();
 assert.equal(await page.locator('.studio-project-entry').count(),1);
 assert.equal((await stored()).posts[catalog.calls[2].body.pieceId].deleted,false);
 await page.unroute('**/api/posts',rejectPending);
 await dialog.getByRole('button',{name:'Excluir post',exact:true}).click();await dialog.waitFor({state:'hidden'});assert.equal(await page.locator('.studio-project-entry').count(),0);assert.equal(catalog.calls[2].body.pieceId,catalog.calls[3].body.pieceId);assert.deepEqual(errors,[]);
});
test('catálogo deixa de contar um post aprovado após uma edição não salva',{timeout:90000},async t=>{
 const versions=[{project_id:project,piece_id:id(8),version:1,
  content:{headline:'Arte aprovada',price:'',date:'',caption:'Legenda original',captionOrigin:'user'},
  metadata:{revision:1,baseVersion:null,approval:{status:'approved',kind:'explicit',sourceVersion:1,at:'2026-01-01T00:00:00.000Z'}}}];
 const {page,button}=await harness(t,1440,{versions});
 const card=page.getByRole('button',{name:/^Arte aprovada .*Abrir post e conversa$/});
 const cardStatus=card.locator('[data-status]');
 const summary=page.locator('.guided-posts-summary');
 await card.waitFor();
 assert.equal(await cardStatus.textContent(),'★ Pronto para postar');
 assert.equal(await summary.textContent(),'1 pronto para postar · 0 em criação');

 await card.click();await openPostEditor(page);
 const postStatus=page.locator('.studio-post-identity [data-status]');
 assert.equal(await postStatus.textContent(),'★ Pronto para postar');
 await page.getByLabel(/^Legenda/).fill('Legenda editada sem salvar');
 assert.equal(await postStatus.textContent(),'Em criação');

 await button('Posts do projeto').click();await card.waitFor();
 assert.deepEqual([await cardStatus.textContent(),await cardStatus.getAttribute('data-status'),await summary.textContent()],
  ['Em criação neste navegador','draft','0 prontos para postar · 1 em criação']);
});

test('post legado com versões salvas também pode ser excluído sem apagar a versão',{timeout:90000},async t=>{
 const versions=[{project_id:project,piece_id:id(8),version:1,content:{headline:'Arte anterior',price:'',date:'',caption:'Legenda',captionOrigin:'user'}}];
 const {page,catalog,button,errors}=await harness(t,1440,{versions});await page.getByRole('button',{name:/^Arte anterior .*Abrir post e conversa$/}).waitFor();await button('Excluir post').click();await page.getByRole('dialog',{name:'Excluir post?',exact:true}).getByRole('button',{name:'Excluir post',exact:true}).click();await page.getByRole('dialog',{name:'Excluir post?',exact:true}).waitFor({state:'hidden'});
 await page.goto(new URL('/',page.url()).href);await button('Mentoria ENEM Abrir projeto').click();await button('Criar novo post').waitFor();assert.equal(await page.locator('.studio-project-entry').count(),0);assert.equal(versions.length,1);
 await openSettings(page,'Materiais e versões');assert.equal(await page.getByRole('button',{name:/^Arte anterior/}).count(),0);await closeSettings(page);assert.equal([...catalog.records.values()][0].deleted,true);assert.deepEqual(errors,[]);
});

test('recarregar catálogo com post selecionado não baixa sua arte integral até reabrir o post',{timeout:90000},async t=>{
 const piece=id(8),versions=[{project_id:project,piece_id:piece,version:1,content:{headline:'Arte anterior',price:'',date:'',caption:'Legenda',captionOrigin:'user'}}];
 const {page,button,stored,errors}=await harness(t,1440,{versions});
 const card=page.getByRole('button',{name:/^Arte anterior .*Abrir post e conversa$/});
 const initialLookup=page.waitForResponse(response=>new URL(response.url()).pathname==='/api/piece-version-images');
 await card.click();await openPostEditor(page);await initialLookup;
 await button('Posts do projeto').click();await card.waitFor();await page.waitForURL(url=>!url.pathname.includes('/posts/'));
 const saved=await page.waitForFunction(()=>new Promise(resolve=>{
  const q=indexedDB.open('compor-studio-v1');q.onsuccess=()=>{const db=q.result,r=db.transaction('states').objectStore('states').getAll();
   r.onsuccess=()=>{db.close();const state=r.result[0]?.state;resolve(state?.workflow.view==='posts'&&state.selection);};
  };
 }));
 assert.equal((await saved.jsonValue()).pieceId,piece);
 assert.equal((await stored()).workflow.view,'posts');
 const images=await page.evaluate(()=>Object.fromEntries(['png','webp'].map(type=>[type,document.createElement('canvas').toDataURL(`image/${type}`).split(',')[1]])));
 await page.route('**/api/piece-version-images?*',route=>route.fulfill({json:{assetId:id(9)}}));
 const downloads=[];
 await page.route('**/api/images?*',route=>{
  const thumb=new URL(route.request().url()).searchParams.get('thumbnail')==='1';
  const type=thumb?'webp':'png';downloads.push(type);
  return route.fulfill({contentType:`image/${type}`,body:Buffer.from(images[type],'base64')});
 });
 await page.reload();
 await card.locator('img').waitFor();
 await page.waitForLoadState('networkidle');
 assert.deepEqual(downloads,['webp']);
 await card.click();await openPostEditor(page);
 await page.getByRole('img',{name:'Arte integral da versão selecionada',exact:true}).waitFor();
 assert.deepEqual(downloads,['webp','png']);
 assert.deepEqual(errors,[]);
});
