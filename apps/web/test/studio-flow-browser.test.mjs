import {addProjectReferences,openPostEditor,openSettings,closeSettings} from './guided-navigation.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {existsSync} from 'node:fs';
import {readFile} from 'node:fs/promises';
import {spawn} from 'node:child_process';
import {createServer} from 'node:net';
import {chromium} from 'playwright-core';
import {connectOwnOpenAiKey} from './openai-credentials.mjs';
import {waitForApp,stopApp} from './wait-for-app.mjs';
import {sessionCookie,sessionCookieHeaders} from './session-cookie.mjs';

const browserPath=process.env.BROWSER_EXECUTABLE_PATH||'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const id=n=>`00000000-0000-4000-8000-${String(n).padStart(12,'0')}`;
const alice=id(1),bob=id(2),projectId=id(3),existingPiece=id(4);
const key=`sk-synthetic-${'x'.repeat(30)}`;
const content=headline=>({headline,price:'R$ 20,00',date:'10/11/2026',caption:'Legenda sintética',captionOrigin:'user'});
async function eventually(fn,predicate,timeout=5000){const until=Date.now()+timeout;for(;;){const value=await fn();if(predicate(value))return value;if(Date.now()>until)throw Error('expected persistent state was not observed');await new Promise(resolve=>setTimeout(resolve,40));}}
async function stored(page,userId=alice){return page.evaluate(async scope=>{const db=await new Promise((resolve,reject)=>{const request=indexedDB.open('compor-studio-v1');request.onsuccess=()=>resolve(request.result);request.onerror=()=>reject(request.error);});try{return await new Promise((resolve,reject)=>{const request=db.transaction('states').objectStore('states').get(JSON.stringify([scope.userId,scope.projectId]));request.onsuccess=()=>resolve(request.result?.state??null);request.onerror=()=>reject(request.error);});}finally{db.close();}},{userId,projectId});}
async function openDrawer(page,name){return openSettings(page,name==='Bases'?'Materiais e versões':'Marca e direção');}
async function closeDrawer(page){await closeSettings(page);}
async function openEditor(page){await openPostEditor(page);}
async function chooseFiles(page,label,files){if(label==='Adicionar PNG ou JPEG'){await addProjectReferences(page,files);return;}if(label==='Imagem-base PNG ou JPEG'&&!await page.getByLabel(label,{exact:true}).isVisible())await page.getByRole('button',{name:'Imagem-base',exact:true}).click();const [chooser]=await Promise.all([page.waitForEvent('filechooser'),page.getByLabel(label,{exact:true}).click()]);await chooser.setFiles(files);}

async function app(t){
 const socket=createServer();await new Promise(resolve=>socket.listen(0,'127.0.0.1',resolve));const port=socket.address().port;await new Promise(resolve=>socket.close(resolve));
 const origin=`http://127.0.0.1:${port}`;
 const child=spawn(process.execPath,['node_modules/next/dist/bin/next','dev','-p',String(port),'-H','127.0.0.1'],{stdio:'ignore',env:{...process.env,SUPABASE_URL:'https://example.supabase.co',SUPABASE_PUBLISHABLE_KEY:'sb_publishable_publictest',APP_ORIGIN:origin}});
 let browser;t.after(async()=>{try{await browser?.close();}finally{await stopApp(child);}});
 await waitForApp({url:origin,child,signal:t.signal,headers:sessionCookieHeaders(origin),nextApp:true});
 browser=await chromium.launch({executablePath:browserPath,headless:true});
 const context=await browser.newContext({viewport:{width:1440,height:1000},acceptDownloads:true});
 await context.addCookies([sessionCookie(origin)]);
 const page=await context.newPage(),errors=[],external=[],calls=[],revokedImages=[];
 page.setDefaultTimeout(6000);
 await page.exposeFunction('reportRevokedImage',image=>revokedImages.push(image));
 await page.addInitScript(()=>{
  window.liveObjectUrls=new Set();const create=URL.createObjectURL.bind(URL);URL.createObjectURL=blob=>{const url=create(blob);window.liveObjectUrls.add(url);return url;};
  const revoke=URL.revokeObjectURL.bind(URL);
  URL.revokeObjectURL=url=>{
   for(const image of document.images)if(image.src===url)window.reportRevokedImage({url,alt:image.alt});
   window.liveObjectUrls.delete(url);
   revoke(url);
  };
 });
 page.on('pageerror',error=>errors.push(error.message));page.on('console',entry=>{if(entry.type()==='error')errors.push(`${entry.text()} (${entry.location().url})`);});
 const session={state:'connected',userId:alice,hold:null};
 const versions=[{project_id:projectId,piece_id:existingPiece,version:1,content:content('Original antigo')},{project_id:projectId,piece_id:existingPiece,version:2,content:content('Atual existente')}];
 await page.route('**/*',async route=>{
  const request=route.request(),url=new URL(request.url());if(url.origin!==origin){external.push(url.origin);return route.abort();}
  if(url.pathname==='/auth/session'){if(session.hold)await session.hold;return route.fulfill({status:session.state==='unavailable'?503:200,json:{state:session.state,userId:session.userId}});}
  if(url.pathname==='/api/ai/credential-status')return route.fulfill({json:{defaultAvailable:false}});
  if(url.pathname==='/api/agent/image/hold'&&request.method()==='POST')return route.fulfill({json:{screen:'none'}});
  if (url.pathname === '/api/studio/explorations/signals') return route.fulfill({json:{signals:[]}});
  if (url.pathname === '/api/studio/explorations/status') return route.fulfill({json:{status:'active'}});
  if (url.pathname === '/api/studio/references/signals') {
   const selection=request.postDataJSON();assert.deepEqual(selection,{projectId,scope:selection.pieceId?'project':'account',...(selection.pieceId?{pieceId:selection.pieceId}:{})});if(selection.pieceId)assert.match(selection.pieceId,/^[0-9a-f-]{36}$/);
   return route.fulfill({json:{signals:[]}});
  }
    if(url.pathname==='/api/studio/explorations'&&request.method()==='GET')return route.fulfill({json:{images:[]}});
  if(url.pathname==='/api/projects')return route.fulfill({json:{projects:[{id:projectId,title:'Projeto sintético'}]}});
  if(url.pathname==='/api/pieces'){
   if(request.method()==='GET')return route.fulfill({json:{versions}});
   const body=request.postDataJSON();calls.push({path:url.pathname,body});const version={project_id:projectId,piece_id:body.pieceId,version:body.expectedVersion+1,content:body.content};versions.push(version);return route.fulfill({json:{status:'saved',version}});
  }
  if(url.pathname==='/api/studio/chat'){
   const body=request.postDataJSON();calls.push({path:url.pathname,body});
   return route.fulfill({status:202,json:{status:'action_required',action:{name:'compor_novo_post',args:{projectId,requestId:id(80),revision:body.context.revision}},actionBinding:'synthetic-binding'}});
  }
  if(url.pathname==='/api/studio/action'){calls.push({path:url.pathname,body:request.postDataJSON()});return route.fulfill({json:{status:'completed',text:'Novo post preparado no navegador.'}});}
  if(url.pathname==='/api/image-assets'){calls.push({path:url.pathname,method:request.method()});return route.fulfill({json:{assets:[],nextCursor:null}});}
  if(url.pathname==='/api/piece-version-images'){
    calls.push({path:url.pathname,method:request.method()});
    if(request.method()==='GET')return route.fulfill({json:{assetId:null}});
    return route.fulfill({json:{status:'bound',assetId:request.postDataJSON().assetId}});
  }
  if(url.pathname==='/api/images'&&request.method()==='POST'){
    calls.push({path:url.pathname,method:'POST',query:Object.fromEntries(url.searchParams)});
    return route.fulfill({status:201,json:{status:'stored',assetId:url.searchParams.get('assetId')}});
  }
  if(url.pathname==='/api/studio/references/history')return route.fulfill({json:{references:[]}});
  if(url.pathname==='/api/studio/references/search')return route.fulfill({json:{status:'empty',references:[]}});
  if(url.pathname.startsWith('/api/')){calls.push({path:url.pathname});return route.fulfill({status:500,json:{error:'unexpected_test_operation'}});}
  return route.continue();
 });
 return{page,origin,session,errors,external,calls,revokedImages};
}

test('O editor atualiza o contador da legenda ao digitar e sinaliza o limite do Instagram', {skip:!existsSync(browserPath)}, async t => {
 const {page,origin}=await app(t);
 await page.goto(origin);
 await page.getByRole('button',{name:'Projeto sintético Abrir projeto',exact:true}).click();
 await page.getByRole('button',{name:'Criar novo post',exact:true}).click();
 await openEditor(page);

 const caption=page.getByRole('textbox',{name:'Legenda',exact:true});
 const count=page.locator('.studio-caption-count');
 assert.equal(await caption.inputValue(),'');
 assert.equal(await count.textContent(),'0 / 2200 caracteres');
 assert.equal(await count.getAttribute('data-status'),null);
 assert.equal(await caption.getAttribute('aria-describedby'),await count.getAttribute('id'));

 await caption.pressSequentially('Feira');
 assert.equal(await count.textContent(),'5 / 2200 caracteres');
 await caption.fill('x'.repeat(1999));
 assert.equal(await count.getAttribute('data-status'),null);
 await caption.press('End');
 await caption.pressSequentially('!');
 assert.equal(await count.textContent(),'2000 / 2200 caracteres · Próximo do limite do Instagram');
 assert.equal(await count.getAttribute('data-status'),'near');

 await caption.fill('x'.repeat(2200));
 assert.equal(await count.getAttribute('data-status'),'near');
 await caption.press('End');
 await caption.pressSequentially('!');
 assert.equal(await count.textContent(),'2201 / 2200 caracteres · Limite do Instagram excedido');
 assert.equal(await count.getAttribute('data-status'),'over');
 assert.equal((await caption.inputValue()).length,2201);
 await caption.press('Backspace');
 assert.equal(await count.getAttribute('data-status'),'near');
 await caption.clear();
 assert.equal(await count.textContent(),'0 / 2200 caracteres');
 assert.equal(await count.getAttribute('data-status'),null);
});

test('Marcar área usa os pixels da imagem 16:9 dentro do post 4:5', {skip:!existsSync(browserPath), timeout:90000}, async t => {
 const {page,origin}=await app(t);
 await page.goto(origin);
 await page.getByRole('button',{name:'Projeto sintético Abrir projeto',exact:true}).click();
 await page.getByRole('button',{name:'Criar novo post',exact:true}).click();
 await openEditor(page);
 const png=await page.evaluate(()=>{
  const canvas=document.createElement('canvas');
  canvas.width=320;canvas.height=180;
  const context=canvas.getContext('2d');
  context.fillStyle='#efac63';context.fillRect(0,0,320,180);
  return canvas.toDataURL('image/png').split(',')[1];
 });
 await chooseFiles(page,'Imagem-base PNG ou JPEG',{name:'paisagem.png',mimeType:'image/png',buffer:Buffer.from(png,'base64')});
 const art=page.getByRole('img',{name:'Arte integral da versão selecionada',exact:true});
 await art.evaluate(image=>image.decode());
 await page.getByRole('button',{name:'Marcar área',exact:true}).click();
 const box=await art.boundingBox();
 const imageHeight=box.width*9/16;
 const top=box.y+(box.height-imageHeight)/2;
 const marginY=(box.y+top)/2;
 assert.ok(top-box.y>10,'o post deixa uma margem acima da imagem');

 await page.mouse.move(box.x+box.width*0.25,top+imageHeight*0.5);
 await page.mouse.down();
 await page.mouse.move(box.x+box.width*0.75,Math.ceil(top));
 const yAtTop=Number(await page.getByLabel('Posição vertical',{exact:true}).inputValue());
 await page.mouse.move(box.x+box.width*0.75,marginY);
 await page.mouse.up();
 await page.getByLabel('O que deve mudar nesta área?',{exact:true}).fill('Ajustar o topo da imagem');
 await page.getByRole('button',{name:'Adicionar ao pedido',exact:true}).click();
 const {marks:[mark]}=await eventually(()=>stored(page),value=>value?.marks?.length===1);
 if(process.env.COMPOR_AREA_SCREENSHOT) await page.screenshot({path:process.env.COMPOR_AREA_SCREENSHOT});

 assert.equal(yAtTop,0,'a borda superior visível da imagem corresponde a y=0');
 assert.equal(mark.y,0,'arrastar para a margem não ultrapassa y=0');
 assert.ok(Math.abs(mark.height-0.5)<0.01,'a altura é normalizada pela imagem');
 const saved=await page.locator('.studio-area-mark.saved').boundingBox();
 assert.ok(Math.abs(saved.y-top)<1,'a marca salva começa na borda da imagem');

 await page.getByRole('button',{name:'Marcar área',exact:true,pressed:true}).click();
 await page.getByRole('button',{name:'Marcar área',exact:true}).click();
 await art.evaluate(image=>image.addEventListener('dragstart',()=>{image.dataset.nativeDrag='true';}));
 await page.mouse.move(box.x+box.width*0.2,marginY);
 await page.mouse.down();
 await page.mouse.move(box.x+box.width*0.4,marginY,{steps:4});
 await page.mouse.move(box.x+box.width*0.8,top+imageHeight*0.75);
 await page.mouse.up();
 assert.equal(await art.getAttribute('data-native-drag'),null,'um arrasto na margem não inicia o arrasto nativo da imagem');
 assert.equal(Number(await page.getByLabel('Posição vertical',{exact:true}).inputValue()),0.25,'um arrasto iniciado na margem não substitui a seleção');
});

test('Interromper o arrasto em Marcar área restaura a seleção anterior', {skip:!existsSync(browserPath), timeout:90000}, async t => {
 const {page,origin}=await app(t);
 await page.goto(origin);
 await page.getByRole('button',{name:'Projeto sintético Abrir projeto',exact:true}).click();
 await page.getByRole('button',{name:'Criar novo post',exact:true}).click();
 await openEditor(page);
 const png=await page.evaluate(()=>document.createElement('canvas').toDataURL('image/png').split(',')[1]);
 await chooseFiles(page,'Imagem-base PNG ou JPEG',{name:'post.png',mimeType:'image/png',buffer:Buffer.from(png,'base64')});
 await page.getByRole('img',{name:'Arte integral da versão selecionada',exact:true}).evaluate(image=>image.decode());
 await page.getByRole('button',{name:'Marcar área',exact:true}).click();
 const area=page.locator('.studio-area-image');
 const selection=area.locator('.studio-area-mark:not(.saved)');
 const {x,y,width,height}=await area.boundingBox();
 const move=(left,top)=>page.mouse.move(x+left*width,y+top*height);
 const beginDrag=async()=>{
  await move(0.6,0.6);
  await page.mouse.down();
  await move(0.9,0.9);
 };
 await area.evaluate(element=>{
  element.addEventListener('pointerdown',event=>{element.dataset.pointerId=event.pointerId;});
 });
 await move(0.2,0.2);
 await page.mouse.down();
 await move(0.5,0.5);
 await page.mouse.up();
 const previous=await selection.getAttribute('style');
 const note=page.getByLabel('O que deve mudar nesta área?');
 await note.fill('Manter a área escolhida');

 for(const event of ['lostpointercapture','pointercancel','touchcancel']){
  await t.test(event,async()=>{
   await beginDrag();
   try{
    assert.notEqual(await selection.getAttribute('style'),previous,'o arrasto desenha uma seleção provisória');
    await area.evaluate((element,type)=>{
     const pointerId=Number(element.dataset.pointerId);
     if(type==='lostpointercapture') element.releasePointerCapture(pointerId);
     else if(type==='pointercancel') element.dispatchEvent(new PointerEvent(type,{bubbles:true,pointerId}));
     else element.dispatchEvent(new TouchEvent(type,{bubbles:true}));
    },event);
    await move(0.8,0.8);
    assert.equal(await selection.getAttribute('style'),previous,'a seleção anterior volta sem pointerup');
    assert.equal(await note.inputValue(),'Manter a área escolhida');
   }finally{
    await page.mouse.up();
   }
  });
 }
 await page.getByRole('button',{name:'Adicionar ao pedido',exact:true}).click();
 const {marks:[mark]}=await eventually(()=>stored(page),value=>value?.marks?.length===1);
 assert.ok(Math.abs(mark.x-0.2)<0.01 && Math.abs(mark.y-0.2)<0.01,'o pedido registra a área original, não a provisória');
 await beginDrag();
 await area.evaluate(element=>element.releasePointerCapture(Number(element.dataset.pointerId)));
 await move(0.8,0.8);
 assert.equal(await selection.count(),0,'sem seleção anterior, a área provisória desaparece');
 assert.equal(await page.getByRole('button',{name:'Adicionar ao pedido',exact:true}).count(),0);
 await page.mouse.up();
});

for (const [action, label] of [['toggle', 'Marcar área'], ['cancel', 'Cancelar']]) {
 test(`Seleção de área descarta o rascunho via ${label}, sem remover marcações salvas`, {skip:!existsSync(browserPath), timeout:90000}, async t => {
  const {page,origin}=await app(t);
  await page.goto(origin);
  await page.getByRole('button',{name:'Projeto sintético Abrir projeto',exact:true}).click();
  await page.getByRole('button',{name:'Criar novo post',exact:true}).click();
  await openEditor(page);
  const png=await page.evaluate(()=>{
   const canvas=document.createElement('canvas');
   canvas.width=320;canvas.height=400;
   return canvas.toDataURL('image/png').split(',')[1];
  });
  await chooseFiles(page,'Imagem-base PNG ou JPEG',{name:'post.png',mimeType:'image/png',buffer:Buffer.from(png,'base64')});
  await page.getByRole('img',{name:'Arte integral da versão selecionada',exact:true}).evaluate(image=>image.decode());
  const toggle=page.getByRole('button',{name:'Marcar área',exact:true});
  const note=page.getByLabel('O que deve mudar nesta área?',{exact:true});
  const submit=page.getByRole('button',{name:'Adicionar ao pedido',exact:true});
  const pending=page.locator('.studio-area-mark:not(.saved)');
  const saved=page.locator('.studio-area-mark.saved');
  await toggle.click();
  await note.fill('Observação salva');
  await submit.click();
  await saved.waitFor();

  const viewport=await page.locator('.studio-area-image').boundingBox();
  const draw=async()=>{
   await page.mouse.move(viewport.x+viewport.width*0.1,viewport.y+viewport.height*0.2);
   await page.mouse.down();
   await page.mouse.move(viewport.x+viewport.width*0.4,viewport.y+viewport.height*0.6);
   await page.mouse.up();
  };
  await draw();
  await pending.waitFor();
  await note.fill('Observação descartada');
  assert.equal(await toggle.getAttribute('aria-pressed'),'true');

  if(action==='toggle') await toggle.click();
  else await page.locator('.studio-adjustment-note').getByRole('button',{name:label,exact:true}).click();
  assert.equal(await toggle.getAttribute('aria-pressed'),'false');
  assert.equal(await page.getByRole('button',{name:'Ver arte',exact:true}).getAttribute('aria-pressed'),'true');
  assert.equal(await toggle.evaluate(button=>button===document.activeElement),true);
  assert.equal(await note.count(),0);
  assert.equal(await pending.count(),0);
  assert.deepEqual(await saved.evaluateAll(marks=>marks.map(mark=>mark.title)),['Observação salva']);
  await draw();
  assert.equal(await pending.count(),0,'arrastar fora do modo não desenha uma seleção');

  await toggle.click();
  await pending.waitFor();
  assert.equal(await note.inputValue(),'');
  assert.equal(await submit.isEnabled(),false);
  assert.equal(Number(await page.getByLabel('Posição horizontal',{exact:true}).inputValue()),0.25);
 });
}

test('Remover marcações pelo teclado preserva o foco no editor', {skip:!existsSync(browserPath),timeout:90000},async t=>{
 const {page,origin}=await app(t);
 await page.goto(origin);
 await page.getByRole('button',{name:'Projeto sintético Abrir projeto',exact:true}).click();
 await page.getByRole('button',{name:'Criar novo post',exact:true}).click();
 await openEditor(page);
 const png=await page.evaluate(()=>{
  const canvas=document.createElement('canvas');
  canvas.width=canvas.height=128;
  const context=canvas.getContext('2d');
  context.fillStyle='#2244aa';context.fillRect(0,0,128,128);
  return canvas.toDataURL().split(',')[1];
 });
 await chooseFiles(page,'Imagem-base PNG ou JPEG',{name:'artwork.png',mimeType:'image/png',buffer:Buffer.from(png,'base64')});
 await page.getByRole('img',{name:'Arte integral da versão selecionada',exact:true}).waitFor();
 const frame=page.getByLabel('Arte integral do post',{exact:true});
 await page.getByRole('button',{name:'Marcar área',exact:true}).click();
 for(const note of ['Primeira área','Área vizinha','Última área','Área extra']){
  await frame.scrollIntoViewIfNeeded();
  const rect=await frame.boundingBox();
  await page.mouse.move(rect.x+40,rect.y+rect.height*0.2);
  await page.mouse.down();
  await page.mouse.move(rect.x+140,rect.y+150,{steps:4});
  await page.mouse.up();
  await page.getByLabel('O que deve mudar nesta área?',{exact:true}).fill(note);
  await page.getByRole('button',{name:'Adicionar ao pedido',exact:true}).click();
 }
 const markList=page.getByRole('region',{name:'Marcações deste post',exact:true});
 const remove=note=>markList.getByRole('listitem').filter({hasText:note}).getByRole('button');
 const texts=page.getByRole('button',{name:'Textos',exact:true});

 await texts.focus();
 await remove('Área extra').evaluate(button=>button.click());
 await markList.getByText('Área extra',{exact:true}).waitFor({state:'detached'});
 assert.equal(await texts.evaluate(button=>button===document.activeElement),true,'uma remoção sem foco não rouba o foco');

 const focused=[];
 for(const note of ['Primeira área','Última área','Área vizinha']){
  const button=remove(note);
  await button.focus();
  await page.keyboard.press('Enter');
  await button.waitFor({state:'detached'});
  focused.push(await page.evaluate(()=>{
   const active=document.activeElement;
   return {tag:active.tagName,label:active.getAttribute('aria-label')??(active.tagName==='BUTTON'?active.textContent.trim():null),note:active.closest('li')?.querySelector('p')?.textContent??null};
  }));
 }
 assert.deepEqual(focused,[
  {tag:'BUTTON',label:'Remover marcação 1',note:'Área vizinha'},
  {tag:'BUTTON',label:'Remover marcação 1',note:'Área vizinha'},
  {tag:'BUTTON',label:'Textos',note:null},
 ],'a primeira e a última marcação focam a vizinha, e a lista vazia foca Textos');
});

test('Workspace preserva conversa, marcações e referências e exporta a arte integral sem chamada paga', {skip:!existsSync(browserPath),timeout:90000},async t=>{
 const {page,origin,session,errors,external,calls,revokedImages}=await app(t);
 await page.goto(origin);await page.getByRole('button',{name:'Projeto sintético Abrir projeto',exact:true}).click();await page.getByRole('button',{name:'Criar novo post',exact:true}).click();await openEditor(page);
 await openSettings(page,'Contexto');
 const publicField=page.getByRole('region',{name:'Contexto do projeto',exact:true}).locator('summary').nth(1);await publicField.click();
 await page.getByLabel('Público do projeto',{exact:true}).fill('Pessoas interessadas em aprender');await publicField.click();
 await openDrawer(page,'Marca');assert.equal(await page.getByLabel('Quem você quer alcançar?',{exact:true}).count(),0);
 await page.getByRole('button',{name:'Continuar com o que sei',exact:true}).click();

 await connectOwnOpenAiKey(page,key);
 await closeSettings(page);
 const files=await page.evaluate(()=>{const c=document.createElement('canvas');c.width=128;c.height=128;const ctx=c.getContext('2d');ctx.fillStyle='#2244aa';ctx.fillRect(0,0,128,128);return{png:c.toDataURL('image/png').split(',')[1],jpeg:c.toDataURL('image/jpeg').split(',')[1]};});
 await page.getByRole('button',{name:'Revisar post',exact:true}).click();
 assert.equal(await page.getByRole('button',{name:'Baixar PNG',exact:true}).isDisabled(),true,'an empty draft cannot export placeholder artwork');
 await page.getByRole('button',{name:'Pedir ajuste no estúdio',exact:true}).click();await openEditor(page);
 await chooseFiles(page,'Imagem-base PNG ou JPEG',{name:'artwork.png',mimeType:'image/png',buffer:Buffer.from(files.png,'base64')});
 await page.getByRole('img',{name:'Arte integral da versão selecionada',exact:true}).waitFor();
 assert.equal(await page.getByRole('button',{name:'Aprovar esta versão',exact:true}).isDisabled(),true,'an unsaved post cannot be approved');
 await page.getByLabel('Título',{exact:true}).fill('Meu primeiro post sintético');
 await page.getByLabel('Legenda',{exact:true}).fill('Somente uma legenda de teste');
 await page.getByRole('button',{name:'Salvar versão',exact:true}).click();
 await page.getByText('Nova versão salva.',{exact:true}).waitFor();
 assert.deepEqual(revokedImages,[],'saving preserves a live URL for every rendered image');
 assert.equal(await page.getByRole('button',{name:'Aprovar esta versão',exact:true}).isEnabled(),true,'a saved clean version can be approved');
 assert.equal(await page.getByRole('button',{name:'Marcar elemento título',exact:true}).count(),0,'literal text is an instruction for the engine, without a local title overlay');
 const frame=page.getByLabel('Arte integral do post',{exact:true});
 await page.getByRole('button',{name:'Marcar área',exact:true}).click();
 for(const [index,instruction] of ['Destacar esta região','Ajustar esta região'].entries()){
  await frame.scrollIntoViewIfNeeded();const rect=await frame.boundingBox();
  await page.mouse.move(rect.x+40+index*10,rect.y+rect.height*0.2);await page.mouse.down();await page.mouse.move(rect.x+140,rect.y+150,{steps:4});await page.mouse.up();
  await page.getByLabel('O que deve mudar nesta área?',{exact:true}).fill(instruction);
  await page.getByRole('button',{name:'Adicionar ao pedido',exact:true}).click();
 }
 await eventually(()=>stored(page),value=>value?.marks?.length===2);
 const markList=page.getByRole('region',{name:'Marcações deste post',exact:true});
 await markList.getByText('Destacar esta região',{exact:true}).waitFor();
 await markList.getByText('Ajustar esta região',{exact:true}).waitFor();
 await markList.getByRole('button',{name:'Remover marcação 1',exact:true}).click();
 await eventually(()=>stored(page),value=>value?.marks?.length===1&&value.marks[0].kind==='area');
 assert.equal(await markList.getByText('Destacar esta região',{exact:true}).count(),0);
 await page.screenshot({path:'/tmp/compor-studio-visual-marks.png',fullPage:true});
 await openDrawer(page,'Bases');
 await chooseFiles(page,'Adicionar PNG ou JPEG',[{name:'reference.png',mimeType:'image/png',buffer:Buffer.from(files.png,'base64')},{name:'reference.jpg',mimeType:'image/jpeg',buffer:Buffer.from(files.jpeg,'base64')}]);
 await page.getByText('Revisar seleção e alcance',{exact:true}).click();
 await page.getByText('reference.png',{exact:true}).waitFor();await page.getByText('reference.jpg',{exact:true}).waitFor();
 await eventually(()=>stored(page),value=>value?.references?.length===2);
 const storedPng=await page.evaluate(async()=>{const db=await new Promise((resolve,reject)=>{const request=indexedDB.open('compor-studio-v1');request.onsuccess=()=>resolve(request.result);request.onerror=()=>reject(request.error);});try{const records=await new Promise((resolve,reject)=>{const request=db.transaction('references').objectStore('references').getAll();request.onsuccess=()=>resolve(request.result);request.onerror=()=>reject(request.error);});const png=records.find(record=>record.metadata.name==='reference.png');return png?Array.from(new Uint8Array(await png.file.arrayBuffer())):null;}finally{db.close();}});
 assert.deepEqual(Buffer.from(storedPng),Buffer.from(files.png,'base64'),'PNG selecionado na interface mantém todos os bytes no IndexedDB');
 await page.getByRole('button',{name:'Remover da seleção: reference.png',exact:true}).click();
 await eventually(()=>stored(page),value=>value?.references?.length===1);
 await openDrawer(page,'Bases');
 await page.getByRole('button',{name:'Abrir posts do projeto',exact:true}).click();
 await page.getByRole('button',{name:/Atual existente.*Abrir post e conversa/}).click();
 await openDrawer(page,'Bases');
 await page.getByRole('button',{name:'Ver versões deste post',exact:true}).click();
 await page.getByLabel('Versões da variante 1',{exact:true}).selectOption('1');
 await openEditor(page);
 await page.getByLabel('Título',{exact:true}).fill('Alteração local da base antiga');
 assert.equal(await page.getByRole('button',{name:'Aprovar esta versão',exact:true}).isDisabled(),true,'editing a saved version requires saving before approval');
 await page.getByLabel('Versões da variante 1',{exact:true}).selectOption('2');
 assert.equal(await page.getByLabel('Título',{exact:true}).inputValue(),'Atual existente');
 await page.getByLabel('Versões da variante 1',{exact:true}).selectOption('1');
 assert.equal(await page.getByLabel('Título',{exact:true}).inputValue(),'Alteração local da base antiga');
 await page.locator('.guided-conversation:not([hidden])').getByRole('textbox',{name:'Sua mensagem',exact:true}).fill('Inicie um novo post para outra ideia');
 await page.getByRole('button',{name:'Enviar →',exact:true}).click();
 await page.getByText('Novo post preparado no navegador.',{exact:true}).waitFor({state:'attached'});await openEditor(page);
 assert.equal(await page.getByLabel('Título',{exact:true}).inputValue(),'');
 await page.getByLabel('Título',{exact:true}).fill('Rascunho que permanece local');
 await page.getByText('Adicionar outras informações',{exact:true}).click();await page.getByRole('button',{name:'Adicionar preço',exact:true}).click();await page.getByRole('button',{name:'Adicionar data',exact:true}).click();await page.getByLabel('Preço',{exact:true}).fill('R$ 15');await page.getByLabel('Data',{exact:true}).fill('20/11');
 await eventually(()=>stored(page),value=>value?.drafts?.some(d=>d.content.headline==='Rascunho que permanece local'));
 let release;session.hold=new Promise(resolve=>{release=resolve;});
 await page.evaluate(()=>window.dispatchEvent(new Event('focus')));
 await page.getByText('Verificando sua conta…',{exact:true}).waitFor();
 assert.equal(await page.getByTestId('studio-auth-boundary').isVisible(),false);
 release();session.hold=null;
 await openEditor(page);
 assert.equal(await page.getByLabel('Título',{exact:true}).inputValue(),'Rascunho que permanece local','same-account check keeps the active project mounted');
 await page.locator('.guided-conversation:not([hidden])').getByRole('textbox',{name:'Sua mensagem',exact:true}).fill('A chave ainda está nesta sessão');assert.equal(await page.getByRole('button',{name:'Enviar →',exact:true}).isEnabled(),true);await page.locator('.guided-conversation:not([hidden])').getByRole('textbox',{name:'Sua mensagem',exact:true}).fill('');
 const persisted=await stored(page);assert.equal(persisted.persona.audience,'Pessoas interessadas em aprender');assert.equal(persisted.messages.length,2);assert.equal(persisted.references[0].mime,'image/jpeg');
 const storageText=await page.evaluate(async()=>{const db=await new Promise(resolve=>{const r=indexedDB.open('compor-studio-v1');r.onsuccess=()=>resolve(r.result);});const records=await new Promise(resolve=>{const r=db.transaction('states').objectStore('states').getAll();r.onsuccess=()=>resolve(r.result);});db.close();return JSON.stringify([records,Object.entries(localStorage),Object.entries(sessionStorage)]);});
 assert.equal(storageText.includes(key),false);
 const conversation=page.getByRole('region',{name:'Conversa do post',exact:true});
 // Reopening the conversation replays its 180 ms expand animation; measure the settled layout, not two frames of it.
 await conversation.evaluate(element=>Promise.all(element.getAnimations().map(animation=>animation.finished)));
 const chatBounds=await conversation.boundingBox(),composerBounds=await page.locator('.guided-conversation:not([hidden]) form.studio-chat-composer').boundingBox();
 assert.ok(Math.abs(chatBounds.y+chatBounds.height-composerBounds.y-composerBounds.height)<=2,'the composer stays at the conversation bottom');
 const connectionButton=page.getByRole('button',{name:'Configurações do projeto',exact:true});assert.ok((await connectionButton.boundingBox()).height>=40,'the connection action has the same minimum target size as other header actions');
 assert.equal(await page.locator('.guided-conversation:not([hidden]) .studio-chat-header img').evaluate(element=>element.complete&&element.naturalWidth>0),true,'the Compor avatar asset is visible');
 await page.screenshot({path:'/tmp/compor-studio-visual-desktop.png',fullPage:true});
 await page.setViewportSize({width:390,height:844});await openEditor(page);
 assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=document.documentElement.clientWidth),true,'page itself must not overflow; board may scroll internally');
 for(const name of ['Posts do projeto','Configurações do projeto']){const control=await page.getByRole('button',{name,exact:true}).boundingBox();assert.ok(control.x>=0&&control.x+control.width<=390,'the mobile navigation controls remain visible');}
 await page.screenshot({path:'/tmp/compor-studio-visual-mobile.png',fullPage:true});
 await page.getByLabel('Título',{exact:true}).scrollIntoViewIfNeeded();
 const mobileField=await page.getByLabel('Título',{exact:true}).boundingBox();assert.ok(mobileField.x>=0&&mobileField.x+mobileField.width<=390,'the mobile inspector remains readable within the screen');
 await page.screenshot({path:'/tmp/compor-studio-visual-mobile-inspector.png',fullPage:true});
 await page.setViewportSize({width:1440,height:1000});
 await page.reload();await page.getByRole('button',{name:'Configurações do projeto',exact:true}).waitFor();
 await openEditor(page);
 assert.equal(await page.getByLabel('Título',{exact:true}).inputValue(),'Rascunho que permanece local');
 assert.equal(await page.getByRole('button',{name:'Enviar →',exact:true}).isDisabled(),true,'key does not survive reload');
 await openDrawer(page,'Bases');await page.getByRole('button',{name:'Referências',exact:true}).click();await page.getByText('Revisar seleção e alcance',{exact:true}).click();await page.getByText('reference.jpg',{exact:true}).waitFor();
 await closeDrawer(page);
 await chooseFiles(page,'Imagem-base PNG ou JPEG',{name:'artwork.png',mimeType:'image/png',buffer:Buffer.from(files.png,'base64')});
 await page.getByRole('img',{name:'Arte integral da versão selecionada',exact:true}).waitFor();
 const texts=page.getByRole('button',{name:'Textos',exact:true});if(await texts.getAttribute('aria-expanded')!=='true')await texts.click();
 await page.getByLabel('Legenda',{exact:true}).fill('Legenda pronta para copiar.');
 await page.getByRole('button',{name:'Revisar post',exact:true}).click();
 await page.getByRole('img',{name:'Prévia da arte integral, sem textos adicionados pelo aplicativo',exact:true}).waitFor();
 await page.getByRole('region',{name:'Arte e legenda do projeto',exact:true}).getByRole('heading',{name:/Projeto sintético/}).waitFor();
 assert.equal(await page.getByLabel('Título',{exact:true}).count(),0);
 assert.equal(await page.getByLabel('Imagem-base PNG ou JPEG',{exact:true}).count(),0);
 for(const name of ['Preparar PNG','Salvar PNG final no projeto','Aprovar esta versão','Baixar'])assert.equal(await page.getByRole('button',{name,exact:true}).count(),0,`${name} is outside the review`);
 await page.context().grantPermissions(['clipboard-read','clipboard-write'],{origin});
 await page.getByRole('button',{name:'Copiar legenda',exact:true}).click();
 await page.getByText('Legenda copiada.',{exact:true}).waitFor();
 assert.equal(await page.evaluate(()=>navigator.clipboard.readText()),'Legenda pronta para copiar.');
 const download=page.waitForEvent('download');await page.getByRole('button',{name:'Baixar PNG',exact:true}).click();const result=await download;const bytes=await readFile(await result.path());
 assert.equal(result.suggestedFilename(),'Post 3-v0.png');
 assert.deepEqual(bytes,Buffer.from(files.png,'base64'),'export preserves every pixel and PNG byte despite title, price and date instructions');
 await page.getByRole('button',{name:'Pedir ajuste no estúdio',exact:true}).click();await openEditor(page);
 await chooseFiles(page,'Imagem-base PNG ou JPEG',{name:'base.jpg',mimeType:'image/jpeg',buffer:Buffer.from(files.jpeg,'base64')});
 await page.getByRole('button',{name:'Revisar post',exact:true}).click();
 const converted=page.waitForEvent('download');await page.getByRole('button',{name:'Baixar PNG',exact:true}).click();
 assert.deepEqual([...(await readFile(await(await converted).path())).subarray(0,8)],[137,80,78,71,13,10,26,10],'a replacement JPEG is composed at download time');
 assert.equal(calls.filter(call=>call.path==='/api/studio/chat').length,1);assert.equal(calls.filter(call=>call.path==='/api/studio/action').length,1);
 assert.equal(calls.some(call=>call.path==='/api/studio/explorations'),false,'novo post explicitamente pedido abre o editor sem iniciar exploração');
 assert.equal(calls.some(call=>call.path==='/api/agent/image'),false,'exportar e revisar não geram imagem');
 assert.equal(calls.filter(call=>call.path==='/api/images'&&call.method==='POST').length,1,'salvar a versão envia o PNG uma vez');
 assert.equal(calls.filter(call=>call.path==='/api/piece-version-images'&&call.method==='POST').length,1,'salvar grava o vínculo da versão');
 assert.deepEqual(external,[]);assert.deepEqual(errors,[]);
 assert.deepEqual(revokedImages,[],'switching versions, references and previews never revokes a URL still rendered by an image');
 await page.getByRole('button',{name:'Todos os projetos',exact:true}).click();await page.waitForFunction(()=>window.liveObjectUrls.size===0);
});

test('Remover lâmina descarta as marcações dessa lâmina do pedido e do contador', {skip:!existsSync(browserPath),timeout:90000},async t=>{
 const {page,origin,errors,external}=await app(t);
 await page.goto(origin);await page.getByRole('button',{name:'Projeto sintético Abrir projeto',exact:true}).click();await page.getByRole('button',{name:'Criar novo post',exact:true}).click();await openEditor(page);
 await page.getByRole('button',{name:'Configurações do Post',exact:true}).click();
 const settings=page.getByRole('dialog',{name:'Configurações do Post',exact:true});
 await settings.getByRole('button',{name:/^Carrossel/}).click();
 await settings.getByRole('button',{name:'Fechar configurações do post',exact:true}).click();
 const strip=page.getByLabel('Lâminas deste post',{exact:true});
 await strip.getByRole('button',{name:/^2\. /}).click();
 await page.getByLabel('Arte da lâmina 2 de 5',{exact:true}).waitFor();
 const png=await page.evaluate(()=>{const c=document.createElement('canvas');c.width=128;c.height=160;const ctx=c.getContext('2d');ctx.fillStyle='#2244aa';ctx.fillRect(0,0,128,160);return c.toDataURL('image/png').split(',')[1];});
 await chooseFiles(page,'Imagem-base PNG ou JPEG',{name:'lamina-2.png',mimeType:'image/png',buffer:Buffer.from(png,'base64')});
 const frame=page.getByLabel('Arte da lâmina 2 de 5',{exact:true});
 await frame.locator('img').waitFor();
 await page.getByRole('button',{name:'Marcar área',exact:true}).click();
 const rect=await frame.boundingBox();
 await page.mouse.move(rect.x+rect.width*0.2,rect.y+rect.height*0.2);await page.mouse.down();await page.mouse.move(rect.x+rect.width*0.6,rect.y+rect.height*0.5,{steps:4});await page.mouse.up();
 await page.getByLabel('O que deve mudar nesta área?',{exact:true}).fill('Clarear o fundo da lâmina 2');
 await page.getByRole('button',{name:'Adicionar ao pedido',exact:true}).click();
 const counter=page.getByRole('region',{name:'Conversa deste post',exact:true}).getByText(/marcações no post$/);
 const removed=await eventually(()=>stored(page),value=>value?.marks?.length===1);
 assert.match(await counter.textContent(),/· 1 marcações no post$/);

 await page.getByRole('button',{name:'Ver grade (5)',exact:true}).click();
 await page.getByRole('button',{name:'Remover lâmina 2',exact:true}).click();
 await page.getByRole('button',{name:'Ver grade (4)',exact:true}).waitFor();
 const state=await eventually(()=>stored(page),value=>value?.drafts?.[0]?.content.frames?.length===4);
 assert.equal(state.drafts[0].content.frames.some(item=>item.id===removed.marks[0].frameId),false);
 assert.deepEqual(state.marks,[],'a marcação da lâmina removida não fica órfã no estado enviado ao modelo');
 assert.match(await counter.textContent(),/· 0 marcações no post$/);
 assert.deepEqual(errors,[]);assert.deepEqual(external,[]);
});

test('Revisão mostra o link para cópia manual quando o navegador bloqueia a área de transferência', {skip:!existsSync(browserPath),timeout:60000},async t=>{
 const {page,origin,errors,external}=await app(t);
 const postUrl=`${origin}/projetos/${projectId}/posts/${existingPiece}`;
 await page.context().grantPermissions(['clipboard-read'],{origin});
 await page.goto(postUrl);
 await openEditor(page);
 await page.getByRole('button',{name:'Revisar post',exact:true}).click();
 await page.getByText('Vai postar pelo celular? Abra este post no telefone',{exact:true}).click();
 const link=page.getByRole('textbox',{name:'Link deste post',exact:true});
 assert.equal(await link.count(),0);
 assert.equal(await page.evaluate(async()=>(await navigator.permissions.query({name:'clipboard-write'})).state),'denied');
 await page.getByRole('button',{name:'Copiar link deste post',exact:true}).click();
 await page.getByText('Selecione e copie o link do post manualmente.',{exact:true}).waitFor();
 assert.equal(await link.inputValue(),postUrl);
 assert.equal(await link.getAttribute('readonly'),'');
 await link.selectText();
 assert.equal(await link.evaluate(input=>input.value.slice(input.selectionStart,input.selectionEnd)),postUrl);
 await page.context().grantPermissions(['clipboard-read','clipboard-write'],{origin});
 await page.getByRole('button',{name:'Copiar link deste post',exact:true}).click();
 await page.getByRole('button',{name:'Link copiado ✓',exact:true}).waitFor();
 assert.equal(await link.count(),0);
 assert.equal(await page.evaluate(()=>navigator.clipboard.readText()),postUrl);
 assert.deepEqual(external,[]);assert.deepEqual(errors,[]);
});

test('revalidação de identidade oculta a conta anterior e troca de conta limpa a chave', {skip:!existsSync(browserPath),timeout:60000},async t=>{
 const {page,origin,session,errors}=await app(t);await page.goto(origin);await page.getByRole('button',{name:'Projeto sintético Abrir projeto',exact:true}).click();
 await openEditor(page);await page.getByLabel('Título',{exact:true}).fill('Somente de Alice');await connectOwnOpenAiKey(page,key);
 let release;session.hold=new Promise(resolve=>{release=resolve;});await page.evaluate(()=>window.dispatchEvent(new Event('focus')));await page.getByText('Verificando sua conta…',{exact:true}).waitFor();
 assert.equal(await page.getByTestId('studio-auth-boundary').isVisible(),false);session.userId=bob;release();session.hold=null;
 await page.getByRole('button',{name:'Projeto sintético Abrir projeto',exact:true}).waitFor();assert.equal(new URL(page.url()).pathname,'/','outra conta retorna à lista de projetos');
 await page.getByRole('button',{name:'Projeto sintético Abrir projeto',exact:true}).click();await page.getByRole('button',{name:'Criar novo post',exact:true}).click();await openEditor(page);assert.equal(await page.getByLabel('Título',{exact:true}).inputValue(),'');
 await openSettings(page,'IA');await page.getByRole('button',{name:/^Usar minha chave Conectar/}).click();assert.equal(await page.getByLabel('Chave OpenAI',{exact:true}).inputValue(),'');
 await connectOwnOpenAiKey(page,key);session.state='signed-out';await page.evaluate(()=>window.dispatchEvent(new Event('focus')));await page.getByRole('button',{name:'Entrar com Google',exact:true}).waitFor();assert.equal(await page.getByLabel('Chave OpenAI',{exact:true}).count(),0);
 session.state='connected';await page.evaluate(()=>window.dispatchEvent(new Event('focus')));await page.getByRole('button',{name:'Configurações do projeto',exact:true}).waitFor();await openSettings(page,'IA');await page.getByRole('button',{name:/^Usar minha chave Conectar/}).click();await page.getByLabel('Chave OpenAI',{exact:true}).waitFor();await openSettings(page,'IA');await page.getByRole('button',{name:/^Usar minha chave Conectar/}).click();assert.equal(await page.getByLabel('Chave OpenAI',{exact:true}).inputValue(),'');
 await connectOwnOpenAiKey(page,key);session.state='unavailable';await page.evaluate(()=>window.dispatchEvent(new Event('focus')));await page.getByText('Login temporariamente indisponível.',{exact:true}).waitFor();assert.equal(await page.getByLabel('Chave OpenAI',{exact:true}).count(),0);
 assert.deepEqual(errors,[`Failed to load resource: the server responded with a status of 503 (Service Unavailable) (${origin}/auth/session)`]);
});
