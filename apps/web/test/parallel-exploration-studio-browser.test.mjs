import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {visualInputDigest} from '@compor/agents-api/visual-input';
import {existsSync} from 'node:fs';
import {mkdtemp,writeFile,rm} from 'node:fs/promises';
import {basename} from 'node:path';
import {spawn} from 'node:child_process';
import {createServer} from 'node:net';
import {chromium} from 'playwright-core';
import {waitForApp,stopApp} from './wait-for-app.mjs';
import {openSettings} from './guided-navigation.mjs';
import {mockPostCatalog} from './mock-post-catalog.mjs';
import {validateExplorationPlan} from '../../../packages/agents-api/src/exploration-plan-contract.mjs';

const browserPath=process.env.BROWSER_EXECUTABLE_PATH||'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const id=n=>`00000000-0000-4000-8000-${String(n).padStart(12,'0')}`,userId=id(1),projectId=id(2);
test('o estúdio recupera um plano revogado e executa o mesmo lote por gesto com IA padrão',{skip:!existsSync(browserPath),timeout:90000},async t=>{
 const fixture=await mkdtemp(new URL('../pages/parallel-studio-test-',import.meta.url));let child,browser;
 t.after(async()=>{try{await browser?.close();}finally{try{await stopApp(child);}finally{await rm(fixture,{recursive:true,force:true});}}});
 await writeFile(new URL('index.jsx',`file://${fixture}/`),`'use client';import {useEffect,useState} from 'react';import StudioApp from '../../studio/studio-app';export default function Fixture(){const [serial,setSerial]=useState(false);useEffect(()=>setSerial(location.search==='?serial'),[]);return <StudioApp userId="${userId}" hasApiKey={true} canUseAI={true} credentialSource="default" credentialEpoch={0} defaultAvailable={true} parallelAvailable={!serial} selectedVisualsRequired={serial} selectedVisualsAvailable={serial} getApiKey={()=>''} keyInput={<span>Conectada</span>} onRemoveKey={()=>{}} initialObjective="Oficina de cerâmica" isAuthenticated={()=>true}/>;}`);
 const socket=createServer();await new Promise(resolve=>socket.listen(0,'127.0.0.1',resolve));const port=socket.address().port;await new Promise(resolve=>socket.close(resolve));const origin=`http://127.0.0.1:${port}`;
 let startup='';child=spawn(process.execPath,['node_modules/next/dist/bin/next','dev','-p',String(port),'-H','127.0.0.1'],{stdio:['ignore','pipe','pipe'],env:{...process.env,APP_ORIGIN:origin}});for(const stream of [child.stdout,child.stderr])stream.on('data',chunk=>{startup=(startup+chunk).slice(-6000);});
 await waitForApp({url:`${origin}/${basename(fixture)}`,child,signal:t.signal,diagnostics:()=>startup});
 browser=await chromium.launch({executablePath:browserPath,headless:true});const page=await browser.newPage({viewport:{width:1440,height:1000}});page.setDefaultTimeout(10000);
 const calls=[],batches=new Map(),errors=[];
 const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4z8AAAAMBAQDJ/pLvAAAAAElFTkSuQmCC','base64');
 let imagesReady=false;
 let confirmRevocation;
 const revocation=new Promise(resolve=>{confirmRevocation=resolve;});
 t.after(()=>confirmRevocation());page.on('pageerror',error=>errors.push(error.message));
 await page.route('**/api/**',async route=>{
  const request=route.request(),path=new URL(request.url()).pathname,body=request.method()==='POST'?request.postDataJSON():null;calls.push({path,body,method:request.method()});
  if(path==='/api/projects')return route.fulfill({json:{projects:[{id:projectId,title:'Projeto paralelo',revision:1,created_at:'2026-11-17T12:00:00Z'}]}});
  if(path==='/api/pieces')return route.fulfill({json:{versions:[]}});
  if(path==='/api/studio/explorations/image')return route.fulfill({contentType:'image/png',body:png});
  if(path==='/api/studio/explorations'&&request.method()==='GET'){
   const images=imagesReady?[...batches.values()].flatMap(batch=>batch.imageIds.map((imageId,index)=>({id:imageId,project_id:projectId,state:'completed',created_at:new Date().toISOString(),ordinal:index+1,batch_id:batch.batchId,batch_position:index+1}))):[];
   return route.fulfill({json:{images}});
  }
  if(path.endsWith('/signals'))return route.fulfill({json:{signals:[]}});
  if(path==='/api/studio/explorations/status')return route.fulfill({json:{status:'active'}});
  if(path.endsWith('/intent/epoch'))return route.fulfill({json:{epoch:0}});
  if(path.endsWith('/intent'))return route.fulfill({json:{status:'created',epoch:body.expectedEpoch+1}});
  if(path.endsWith('/intent/state'))return route.fulfill({json:{state:'revoked',epoch:2,revocationEpoch:2}});
  if(path.endsWith('/plan')){
   if(body.op==='submit')return route.fulfill({status:202,json:{status:'running',retryAutomatically:false,requestId:body.requestId}});
   const plan=validateExplorationPlan({version:1,items:[1,2,3].map(position=>({position,creativePrompt:`caminho ${position}`,composition:`composição ${position}`,contrast:`contraste ${position}`,differenceFromOthers:`diferença ${position}`}))},body.context);return route.fulfill({json:{status:'completed',retryAutomatically:false,requestId:body.requestId,batchId:body.batchId,plan,planBinding:'synthetic-proof'}});}
  if(path.endsWith('/execute')){batches.set(body.batchId,body);return route.fulfill({json:{status:'running',batchId:body.batchId,retryAutomatically:false}});}
  if(path==='/api/studio/exploration-batches/status'){const batch=batches.get(body.batchId);if(!batch)return route.fulfill({json:{status:'absent',projectId,batchId:body.batchId}});return route.fulfill({json:{projectId,batchId:body.batchId,pieceId:null,state:imagesReady?'completed':'running',completedAt:imagesReady?new Date().toISOString():null,nextAt:imagesReady?new Date(Date.now()+15000).toISOString():null,closedAt:null,images:batch.imageIds.map((requestId,index)=>({requestId,position:index+1,ordinal:index+1,status:imagesReady?'completed':'running',revision:imagesReady?2:1,replacesImageId:null}))}});}
  if(path.endsWith('/intent/revoke')){
   await revocation;
   return route.fulfill({json:{status:'revoked',epoch:2,revocationEpoch:2}});
  }
  return route.fulfill({status:503,json:{error:'unavailable'}});
 });
 await page.goto(`${origin}/${basename(fixture)}`);await page.getByRole('button',{name:/Projeto paralelo/}).click();
 const contextPanel=await openSettings(page,'Contexto');await contextPanel.locator('summary').filter({hasText:'Oferta'}).first().click();await contextPanel.getByLabel('Oferta',{exact:true}).fill('Oficina de cerâmica');
 await openSettings(page,'Referências');
 await page.getByRole('combobox',{name:'Fonte',exact:true}).selectOption('compor');
 assert.equal(calls.filter(call=>call.path.endsWith('/plan')||call.path.endsWith('/execute')).length,0,'abrir referências não inicia efeitos');
 const button=page.getByRole('button',{name:'Pedir 3 propostas',exact:true});await button.waitFor();await page.waitForFunction(()=>[...document.querySelectorAll('button')].some(button=>button.textContent==='Pedir 3 propostas'&&!button.disabled));
 const submitted=page.waitForResponse(response=>response.url().endsWith('/plan')&&response.request().postDataJSON().op==='submit'&&response.status()===202);
 await button.click();await submitted;
 await page.getByRole('progressbar',{name:'Carregando propostas'}).waitFor();
 const modal=page.getByRole('dialog',{name:'Configurações do projeto'});
 assert.equal(await modal.getByRole('button',{name:'Fechar configurações'}).isDisabled(),true);
 await page.keyboard.press('Escape');
 assert.equal(await modal.isVisible(),true,'Escape não encerra a exploração sem pausar');
 assert.equal(calls.filter(call=>call.path.endsWith('/intent/revoke')).length,0);
 await page.getByRole('button',{name:'Pausar exploração'}).click();
 const inspect=page.getByRole('button',{name:'Consultar tentativa anterior'});
 await inspect.waitFor();
 confirmRevocation();
 await page.waitForFunction(async userId=>{
  const db=await new Promise((resolve,reject)=>{const request=indexedDB.open('compor-parallel-exploration-v1');request.onsuccess=()=>resolve(request.result);request.onerror=()=>reject(request.error);});
  try{return await new Promise((resolve,reject)=>{const request=db.transaction('preparations','readonly').objectStore('preparations').get(userId);request.onsuccess=()=>resolve(request.result?.revocationEpoch===2);request.onerror=()=>reject(request.error);});}
  finally{db.close();}
 },userId);
 await inspect.click();
 await page.getByText('Plano recuperado. A execução permanece pausada.',{exact:true}).waitFor();
 assert.equal(calls.filter(call=>call.path.endsWith('/execute')).length,0,'consultar o plano não inicia imagens');
 const executed=page.waitForResponse(response=>response.ok()&&response.url().endsWith('/execute'));
 await page.getByRole('button',{name:'Continuar mesmo plano'}).click();
 try{await executed;await page.waitForFunction(()=>document.body.textContent.includes('Aguardando confirmação das propostas'));}catch(error){throw Error(`Estado: ${JSON.stringify({statuses:await page.getByRole('status').allTextContents(),calls:calls.map(({path,body})=>({path,op:body?.op})),errors})}`,{cause:error});}
 const submits=calls.filter(call=>call.path.endsWith('/plan')&&call.body.op==='submit');
 const executions=calls.filter(call=>call.path.endsWith('/execute'));
 const intents=calls.filter(call=>call.path.endsWith('/intent'));
 assert.equal(submits.length,1,'o plano original não é solicitado outra vez');
 assert.equal(executions.length,1);
 assert.equal(intents.length,2);
 assert.notEqual(intents[0].body.intentId,intents[1].body.intentId);
 assert.equal(intents[1].body.expectedEpoch,2);
 assert.equal(executions[0].body.intentId,intents[1].body.intentId);
 assert.equal(executions[0].body.planRequestId,submits[0].body.requestId);
 assert.equal(Object.hasOwn(submits[0].body,'apiKey'),false,'IA padrão é resolvida no servidor');
 imagesReady=true;
 for(const ordinal of [1,2,3]){
  const choice=page.getByRole('checkbox',{name:`Escolher imagem ${ordinal}`,exact:true});
  await choice.waitFor();
  assert.equal(await choice.isEnabled(),true,'a escolha é liberada após o lote');
 }
 await page.waitForFunction(()=>[...document.querySelectorAll('.studio-exploration-grid img')].filter(image=>image.complete&&image.naturalWidth>0).length===3);
 assert.equal(await modal.getByRole('button',{name:'Fechar configurações'}).isEnabled(),true);
 await page.getByRole('button',{name:'Pausar exploração'}).click();
 const before=calls.length,marker=JSON.stringify({projectId,requestId:id(77),sequence:0,conversationId:'references'});
 await page.evaluate(({userId,marker})=>localStorage.setItem('compor-exploration-pending:'+userId,marker),{userId,marker});
 await page.goto(`${origin}/${basename(fixture)}?serial`);await page.getByRole('button',{name:/Projeto paralelo/}).click();await openSettings(page,'Referências');await page.getByRole('combobox',{name:'Fonte',exact:true}).selectOption('compor');
 try{await page.getByRole('button',{name:'Consultar tentativa sequencial'}).click();}catch(error){throw Error(`Estado serial: ${JSON.stringify({body:(await page.locator('body').innerText()).slice(-4500),errors})}`,{cause:error});}await page.getByText(/tentativa anterior ainda não foi confirmada/i).waitFor();
 assert.equal(await page.evaluate(userId=>localStorage.getItem('compor-exploration-pending:'+userId),userId),marker);
 assert.equal((await page.getByRole('button',{name:'Pedir 3 propostas',exact:true}).isDisabled()),true);
 assert.equal(calls.slice(before).filter(call=>call.method==='POST'&&(call.path==='/api/studio/explorations'||call.path.endsWith('/plan')||call.path.endsWith('/execute')||call.path.endsWith('/intent'))).length,0);
 assert.deepEqual(errors,[]);
});

test('um único lote abre seleção fora de inert, pausa no timer sem segunda rodada e recupera resultado incerto pelo mesmo recibo',{skip:!existsSync(browserPath),timeout:90000},async t=>{
 const fixture=await mkdtemp(new URL('../pages/parallel-studio-pause-test-',import.meta.url));let child,browser;
 t.after(async()=>{try{await browser?.close();}finally{try{await stopApp(child);}finally{await rm(fixture,{recursive:true,force:true});}}});
 await writeFile(new URL('index.jsx',`file://${fixture}/`),`'use client';import {useEffect,useState} from 'react';import StudioApp from '../../studio/studio-app';export default function Fixture(){
  const [visual,setVisual]=useState(null);
  useEffect(()=>setVisual(location.search==='?visual'),[]);
  if(visual===null)return null;
  return <StudioApp userId="${userId}" hasApiKey={true} canUseAI={true} credentialSource="default" credentialEpoch={0} defaultAvailable={true} parallelAvailable={true} selectedVisualsAvailable={visual} selectedVisualsRequired={visual} referenceAuthorityEnabled={visual} getApiKey={()=>''} keyInput={<span>Conectada</span>} onRemoveKey={()=>{}} initialObjective={visual?'':'Oficina de cerâmica'} isAuthenticated={()=>true}/>;}`);
 const socket=createServer();await new Promise(resolve=>socket.listen(0,'127.0.0.1',resolve));const port=socket.address().port;await new Promise(resolve=>socket.close(resolve));const origin=`http://127.0.0.1:${port}`;
 let startup='';child=spawn(process.execPath,['node_modules/next/dist/bin/next','dev','-p',String(port),'-H','127.0.0.1'],{stdio:['ignore','pipe','pipe'],env:{...process.env,APP_ORIGIN:origin}});for(const stream of [child.stdout,child.stderr])stream.on('data',chunk=>{startup=(startup+chunk).slice(-6000);});
 await waitForApp({url:`${origin}/${basename(fixture)}`,child,signal:t.signal,diagnostics:()=>startup});
 browser=await chromium.launch({executablePath:browserPath,headless:true});
 const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4z8AAAAMBAQDJ/pLvAAAAAElFTkSuQmCC','base64');

 // A mesma fixture cobre a bancada legada e a seleção durante o lote no compositor.
 // An opaque blue pixel distinguishes proposal 2 from the red upload and its siblings.
 const secondImage=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAACXBIWXMAAAPoAAAD6AG1e1JrAAAADElEQVQImWOQ9bsBAAHPAUQK73JsAAAAAElFTkSuQmCC','base64');
 for(const entry of ['references','timeout','composer','visual','refine','distance']){
  const visualEntry=entry==='visual'||entry==='refine'||entry==='distance',composerEntry=entry==='composer'||visualEntry;
  const context=await browser.newContext({viewport:entry==='distance'?{width:390,height:844}:{width:1440,height:1000}});
  const page=await context.newPage();page.setDefaultTimeout(10000);
  await page.clock.install({time:new Date('2026-11-21T20:45:00Z')});
  const calls=[],batches=new Map(),errors=[];
  const revocation=Promise.withResolvers();
  const batchCompletion=Promise.withResolvers();
  t.after(()=>{revocation.resolve();batchCompletion.resolve();});
  let confirmedSlots=0,createdProject=false;
  const receipts=new Map(),selectedSignals=[];
  let revision=0,selection={version:1,references:[],projectReferenceIds:[],posts:[]};
  page.on('pageerror',error=>errors.push(error.message));
  await page.route('**/api/**',async route=>{
   const request=route.request(),path=new URL(request.url()).pathname,body=request.method()==='POST'?request.postDataJSON():null;
   calls.push({path,body,method:request.method()});
   if(path==='/api/projects'){
    const project={id:projectId,title:'Teste de propostas 21-11',revision:1,created_at:'2026-11-21T20:40:00Z'};
    if(request.method()==='POST'){createdProject=true;return route.fulfill({json:{project}});}
    return route.fulfill({json:{projects:!composerEntry||createdProject?[project]:[]}});
   }
   if(path==='/api/pieces')return route.fulfill({json:{versions:[],posts:[...catalog.records.values()]}});
   if(path==='/api/agent/image/hold')return route.fulfill({json:{screen:'none'}});
   if(visualEntry&&path.endsWith('/reference-authority/selection')){
    if(body.op==='read')return route.fulfill({json:{status:'ready',revision,state:selection}});
    if(body.op==='receipt')return route.fulfill({json:receipts.get(body.commandId)??{status:'absent'}});
    if(body.op==='write'&&body.expectedRevision===revision){
     selection={...body.state,references:body.state.references.map(({id,inputOrigin,source})=>({
      id,inputOrigin,sourceDigest:createHash('sha256').update('compor-reference-source-v1\0').update(JSON.stringify({inputOrigin,source})).digest('hex'),
     }))};
     const receipt={status:'applied',commandId:body.commandId,revision:++revision};
     receipts.set(body.commandId,receipt);
     return route.fulfill({json:receipt});
    }
   }
   if(visualEntry&&path.endsWith('/reference-authority/snapshot')&&body.op==='create'&&body.selectionRevision===revision){
    const {requestId,projectId,conversationId,batchId,purpose,selectionRevision,visualInput}=body;
    const snapshot={requestId,projectId,conversationId,batchId,purpose,selectionRevision,manifestDigest:visualInputDigest(visualInput),consentId:null};
    return route.fulfill({json:{status:'created',snapshot}});
   }
   if(path==='/api/studio/explorations/image'){
    const imageId=new URL(request.url()).searchParams.get('imageId');
    const second=visualEntry&&[...batches.values()].some(batch=>batch.imageIds[1]===imageId);
    return route.fulfill({contentType:'image/png',body:second?secondImage:png});
   }
   if(path==='/api/studio/explorations'&&request.method()==='GET'){
    const images=[...batches.values()].flatMap(batch=>batch.imageIds.slice(0,confirmedSlots).map((imageId,index)=>({id:imageId,project_id:projectId,state:'completed',created_at:'2026-11-21T20:45:27Z',ordinal:index+1,batch_id:batch.batchId,batch_position:index+1})));
    const before=new URL(request.url()).searchParams.get('beforeOrdinal');
    return route.fulfill({json:{images:before?images.filter(item=>item.ordinal<Number(before)):images}});
   }
   if(path.endsWith('/explorations/signals')){
    if(body.action==='selected'){
     const source=[...batches.values()].find(batch=>batch.imageIds.includes(body.imageId));
     const item=source?.plan.items[source.imageIds.indexOf(body.imageId)];
     const signal={...body,createdAt:'2026-11-21T20:45:27Z',plan:item?{composition:item.composition,contrast:item.contrast}:null};
     selectedSignals.push(signal);
     return route.fulfill({status:201,json:{signal}});
    }
    return route.fulfill({json:{signals:selectedSignals.filter(item=>item.pieceId===body.pieceId)}});
   }
   if(path.endsWith('/signals'))return route.fulfill({json:{signals:[]}});
   if(path==='/api/studio/chat')return route.fulfill({status:202,json:{status:'completed',text:'Pedido recebido pelo chat de teste.'}});
   if(path==='/api/studio/explorations/status')return route.fulfill({json:{status:'active'}});
   if(path.endsWith('/intent/epoch'))return route.fulfill({json:{epoch:0}});
   if(path.endsWith('/intent'))return route.fulfill({json:{status:'created',epoch:body.expectedEpoch+1}});
   if(path.endsWith('/intent/revoke')){
    if(entry==='composer')await revocation.promise;
    return route.fulfill({json:{status:'revoked',epoch:2,revocationEpoch:2}});
   }
   if(path.endsWith('/plan')){
    const envelope=visualEntry?{version:2,referenceIds:body.visualInput.entries.map(entry=>entry.id)}:{version:1};
    const scenes=['Dedos marcam o barro','Oleira diante do torno','Borda da tigela'];
    const gestures=['Pressionar a borda','Traçar um sulco','Alisar a superfície'];
    const plan=validateExplorationPlan({...envelope,items:[1,2,3].map(position=>({position,creativePrompt:`caminho ${position}`,composition:scenes[position-1],contrast:`contraste ${position}`,differenceFromOthers:gestures[position-1]}))},body.context,body.visualInput);
    return route.fulfill({json:{status:'completed',retryAutomatically:false,requestId:body.requestId,batchId:body.batchId,plan,planBinding:'synthetic-proof'}});
   }
   if(path.endsWith('/execute')){
    batches.set(body.batchId,body);
    if(entry==='timeout'){await batchCompletion.promise;return route.abort().catch(()=>{});}
    if(visualEntry&&batches.size===2)confirmedSlots=0;
    return route.fulfill({json:{status:'running',batchId:body.batchId,retryAutomatically:false}});
   }
   if(path==='/api/studio/exploration-batches/status'){
    if(!composerEntry)await batchCompletion.promise;
    if(entry==='timeout')return route.abort().catch(()=>{});
    const batch=batches.get(body.batchId);
    if(!batch)return route.fulfill({json:{status:'absent',projectId,batchId:body.batchId}});
    const completed=confirmedSlots===3;
    return route.fulfill({json:{projectId,batchId:body.batchId,pieceId:composerEntry?batch.conversationId:null,state:completed?'completed':'running',completedAt:completed?'2026-11-21T20:45:27Z':null,nextAt:completed?'2026-11-21T20:45:42Z':null,closedAt:null,images:batch.imageIds.map((requestId,index)=>({requestId,position:index+1,ordinal:index+1,status:index<confirmedSlots?'completed':'running',revision:index<confirmedSlots?2:1,replacesImageId:null}))}});
   }
   return route.fulfill({status:503,json:{error:'unavailable'}});
  });
  const catalog=await mockPostCatalog(page);

  await page.goto(origin+'/'+basename(fixture)+(visualEntry?'?visual':''));
  if(visualEntry){
   const refine=entry==='refine'||entry==='distance';
   await t.test(entry==='distance'?'combina duas propostas e varia só a distância sem reenviar as imagens':refine?'mantém o assunto da segunda proposta e pede gestos diferentes com correção das mãos sem digitar':
    'começa só com uma imagem, envia o gesto e a distância e usa a segunda proposta confirmada',async()=>{
    confirmedSlots=3;
    await visualPost(page,calls,png,secondImage,refine,entry==='distance');
    assert.deepEqual(errors,[]);
   });
   await context.close();
   continue;
  }
  if(composerEntry){
   await page.getByLabel('Nome do projeto',{exact:true}).fill('Teste de propostas 21-11');
   await page.getByRole('button',{name:'Criar projeto e continuar',exact:true}).click();
   await page.getByRole('textbox',{name:'O que você quer criar?',exact:true}).fill('Divulgar uma oficina presencial de cerâmica');
   await page.getByRole('button',{name:'Adicionar referências ao post',exact:true}).click();
   await page.getByRole('button',{name:'Propostas do Compor',exact:true}).click();
  }else{
   await page.getByRole('button',{name:/Teste de propostas 21-11/}).click();
   const contextPanel=await openSettings(page,'Contexto');
   await contextPanel.locator('summary').filter({hasText:'Oferta'}).first().click();
   await contextPanel.getByLabel('Oferta',{exact:true}).fill('Oficina de cerâmica');
   await openSettings(page,'Referências');
   await page.getByRole('combobox',{name:'Fonte',exact:true}).selectOption('compor');
  }
  const askButton=page.getByRole('button',{name:'Pedir 3 propostas',exact:true});
  await askButton.waitFor();
  await page.waitForFunction(()=>[...document.querySelectorAll('button')].some(button=>button.textContent==='Pedir 3 propostas'&&!button.disabled));

  // Congela relógio virtual antes do clique explícito e mantém espera + pausa na mesma execução ativa
  await page.clock.pauseAt(new Date('2026-11-21T20:45:13Z'));
  const executeSeen=entry==='timeout'?page.waitForRequest(request=>request.url().endsWith('/exploration-batches/status')):page.waitForResponse(response=>response.url().endsWith('/execute')&&response.ok());
  await askButton.click();
  await executeSeen;
  await page.getByRole('progressbar',{name:'Carregando propostas'}).waitFor();

  if(entry==='timeout'){
   await t.test('depois do prazo o painel mantém a pausa do comando em voo e libera a galeria',async()=>{
    await page.clock.fastForward(120000);
    const panel=page.locator('.reference-exploration-status');
    await panel.getByText(/A consulta automática foi pausada após 2 minutos/).waitFor();
    assert.equal(await page.locator('.reference-gallery-surface').evaluate(el=>el.inert),false);
    assert.equal(await askButton.isDisabled(),true);
    assert.equal(calls.filter(call=>call.path.endsWith('/intent/revoke')).length,0);
    const [revoke]=await Promise.all([
     page.waitForRequest(request=>request.url().endsWith('/intent/revoke')),
     page.getByRole('button',{name:'Pausar exploração',exact:true}).click(),
    ]);
    assert.equal(revoke.postDataJSON().intentId,calls.find(call=>call.path.endsWith('/execute')).body.intentId);
    await panel.getByText('Exploração pausada.',{exact:true}).waitFor();
    batchCompletion.resolve();
    await page.clock.fastForward(120000);
    assert.equal(calls.filter(call=>call.path.endsWith('/execute')).length,1);
    assert.equal(calls.filter(call=>call.path.endsWith('/intent/revoke')).length,1);
   });
   assert.deepEqual(errors,[]);
   await context.close();
   continue;
  }

  if(composerEntry){
   await t.test('troca a primeira proposta e só envia a substituta depois do recibo da pausa',async()=>{
    await page.clock.resume();
    const batch=calls.find(call=>call.path.endsWith('/execute')).body;
    const chat=()=>calls.filter(call=>call.path==='/api/studio/chat');
    const selected=()=>calls.filter(call=>call.path.endsWith('/signals')&&call.body?.action==='selected');
    for(const ordinal of [1,2]){
     confirmedSlots=ordinal;
     const choice=page.getByRole('checkbox',{name:`Escolher imagem ${ordinal}`,exact:true});
     await choice.click({timeout:20000});
     await page.getByRole('checkbox',{name:`Escolher imagem ${ordinal}`,checked:true,exact:true}).waitFor();
    }
    assert.equal(await page.getByRole('checkbox',{name:'Escolher imagem 1',exact:true}).isChecked(),false);
    assert.equal(await page.getByRole('checkbox',{name:'Escolher imagem 3',exact:true}).count(),0);
    assert.deepEqual(selected(),[],'o rascunho ainda não alterou a seleção do lote');
    const references=page.getByRole('dialog',{name:'Referências deste post',exact:true});
    await references.getByRole('button',{name:'Voltar ao post',exact:true}).click();
    await references.waitFor({state:'hidden'});
    await page.getByRole('list',{name:'Materiais escolhidos',exact:true}).getByText('Proposta 2',{exact:true}).waitFor();
    assert.equal(calls.filter(call=>call.path.endsWith('/intent/revoke')).length,0);
    const [revocationRequested]=await Promise.all([
     page.waitForRequest(request=>request.url().endsWith('/intent/revoke')),
     page.getByRole('button',{name:'Pausar propostas e gerar post',exact:true}).click(),
    ]);
    assert.equal(revocationRequested.postDataJSON().intentId,batch.intentId);
    assert.deepEqual(chat(),[],'o chat aguarda o recibo de revogação');
    assert.deepEqual(selected(),[],'a escolha aguarda o recibo de revogação');
    revocation.resolve();
    await page.getByText('Ver conversa',{exact:true}).click();
    await page.getByText('Pedido recebido pelo chat de teste.',{exact:true}).waitFor();
    assert.deepEqual(selected().map(call=>call.body.imageId),[batch.imageIds[1]]);
    assert.equal(chat().length,1);
    assert.equal(chat()[0].body.context.pieceId,batch.conversationId);
    assert.deepEqual(chat()[0].body.context.references.map(item=>item.source.imageId),[batch.imageIds[1]]);
    assert.ok(calls.indexOf(selected()[0])<calls.indexOf(chat()[0]));
    assert.equal(calls.filter(call=>call.path.endsWith('/execute')).length,1);
   });
   assert.deepEqual(errors,[]);
   await context.close();
   continue;
  }
  assert.equal(await page.locator('.reference-gallery-surface').evaluate(el=>el.hasAttribute('inert')),true,'galeria permanece inert durante a geração');

  // Libera a primeira observação do lote com as 3 imagens confirmadas, sem avançar o relógio
  confirmedSlots=3;
  batchCompletion.resolve();
  const timer=page.locator('.reference-exploration-status [role="timer"]');
  await timer.waitFor();
  assert.match(await timer.innerText(),/Próximo lote em 15s\./);

  // Confirma 3 imagens carregadas e os 3 controles de seleção habilitados e fora de qualquer área inert
  await page.waitForFunction(()=>[...document.querySelectorAll('.studio-exploration-grid img')].filter(image=>image.complete&&image.naturalWidth>0).length===3);
  assert.equal(await page.locator('.reference-gallery-surface').evaluate(el=>el.hasAttribute('inert')),false,'janela entre lotes libera a galeria do inert');
  for(const ordinal of [1,2,3]){
   const choice=page.getByRole('checkbox',{name:`Escolher imagem ${ordinal}`,exact:true});
   await choice.waitFor();
   assert.equal(await choice.isEnabled(),true,`opção ${ordinal} habilitada na janela entre lotes`);
   assert.equal(await choice.evaluate(el=>el.closest('[inert]')===null),true,`opção ${ordinal} fora de área inert`);
  }

  // Aciona a pausa na mesma execução ativa e valida encerramento imediato sob relógio congelado
  await page.getByRole('button',{name:'Pausar exploração',exact:true}).click();
  await page.locator('.reference-exploration-status').getByText('Exploração pausada.',{exact:true}).waitFor();
  assert.equal(await timer.count(),0,'contador entre lotes some ao pausar');
  await page.waitForFunction(()=>!document.body.textContent.includes('Concluindo a pausa da tentativa anterior'));

  // Avança o relógio além dos 15s e prova que houve exatamente 1 reserva e nenhuma segunda rodada ou reenvio
  await page.clock.fastForward(30000);
  assert.equal(calls.filter(c=>c.path.endsWith('/execute')).length,1,'exatamente uma reserva de lote');
  assert.equal(calls.filter(c=>c.path.endsWith('/plan')&&c.body?.op==='submit').length,1,'nenhum segundo planejamento');
  assert.equal(calls.filter(c=>c.path.endsWith('/intent')).length,1,'nenhuma segunda intenção');
  assert.deepEqual(errors,[]);
  await context.close();
 }

 // Cenário B: Pausa durante execução já despachada preserva resultados e consulta o mesmo recibo quando resultado está incerto
 {
  const context=await browser.newContext({viewport:{width:1440,height:1000}});
  const page=await context.newPage();page.setDefaultTimeout(10000);
  await page.clock.install({time:new Date('2026-11-21T20:50:00Z')});
  const calls=[],batches=new Map(),errors=[];
  let slot2State='running',slot2Revision=1;
  page.on('pageerror',error=>errors.push(error.message));
  await page.route('**/api/**',async route=>{
   const request=route.request(),path=new URL(request.url()).pathname,body=request.method()==='POST'?request.postDataJSON():null;
   calls.push({path,body,method:request.method()});
   if(path==='/api/projects')return route.fulfill({json:{projects:[{id:projectId,title:'Teste de propostas 21-11',revision:1,created_at:'2026-11-21T20:40:00Z'}]}});
   if(path==='/api/pieces')return route.fulfill({json:{versions:[]}});
   if(path==='/api/studio/explorations/image')return route.fulfill({contentType:'image/png',body:png});
   if(path==='/api/studio/explorations'&&request.method()==='GET'){
    const images=[...batches.values()].flatMap(batch=>batch.imageIds.map((imageId,index)=>({id:imageId,project_id:projectId,state:index===1?slot2State:'completed',created_at:'2026-11-21T20:50:10Z',ordinal:index+1,batch_id:batch.batchId,batch_position:index+1})));
    return route.fulfill({json:{images}});
   }
   if(path.endsWith('/signals'))return route.fulfill({json:{signals:[]}});
   if(path==='/api/studio/explorations/status')return route.fulfill({json:{status:'active'}});
   if(path.endsWith('/intent/epoch'))return route.fulfill({json:{epoch:0}});
   if(path.endsWith('/intent'))return route.fulfill({json:{status:'created',epoch:body.expectedEpoch+1}});
   if(path.endsWith('/intent/revoke'))return route.fulfill({json:{status:'revoked',epoch:2,revocationEpoch:2}});
   if(path.endsWith('/plan')){
    const plan=validateExplorationPlan({version:1,items:[1,2,3].map(position=>({position,creativePrompt:`caminho ${position}`,composition:`composição ${position}`,contrast:`contraste ${position}`,differenceFromOthers:`diferença ${position}`}))},body.context);
    return route.fulfill({json:{status:'completed',retryAutomatically:false,requestId:body.requestId,batchId:body.batchId,plan,planBinding:'synthetic-proof'}});
   }
   if(path.endsWith('/execute')){batches.set(body.batchId,body);return route.fulfill({json:{status:'running',batchId:body.batchId,retryAutomatically:false}});}
   if(path==='/api/studio/exploration-batches/status'){
    const batch=batches.get(body.batchId);
    if(!batch)return route.fulfill({json:{status:'absent',projectId,batchId:body.batchId}});
    const batchState=slot2State==='completed'?'completed':slot2State==='unknown'?'unknown':'running';
    return route.fulfill({json:{projectId,batchId:body.batchId,pieceId:null,state:batchState,completedAt:batchState==='completed'?'2026-11-21T20:50:20Z':null,nextAt:null,closedAt:null,images:batch.imageIds.map((requestId,index)=>({requestId,position:index+1,ordinal:index+1,status:index===1?slot2State:'completed',revision:index===1?slot2Revision:2,replacesImageId:null}))}});
   }
   return route.fulfill({status:503,json:{error:'unavailable'}});
  });

  await page.goto(`${origin}/${basename(fixture)}`);
  await page.getByRole('button',{name:/Teste de propostas 21-11/}).click();
  const contextPanel=await openSettings(page,'Contexto');
  await contextPanel.locator('summary').filter({hasText:'Oferta'}).first().click();
  await contextPanel.getByLabel('Oferta',{exact:true}).fill('Oficina de cerâmica');
  await openSettings(page,'Referências');
  await page.getByRole('combobox',{name:'Fonte',exact:true}).selectOption('compor');
  const askButton=page.getByRole('button',{name:'Pedir 3 propostas',exact:true});
  await askButton.waitFor();
  await page.waitForFunction(()=>[...document.querySelectorAll('button')].some(button=>button.textContent==='Pedir 3 propostas'&&!button.disabled));

  await page.clock.pauseAt(new Date('2026-11-21T20:50:05Z'));
  await askButton.click();
  await page.locator('.reference-exploration-status').getByText('2 de 3 imagens confirmadas.',{exact:true}).waitFor();

  // Pausa enquanto a imagem 2 ainda está pendente (já despachada)
  await page.getByRole('button',{name:'Pausar exploração',exact:true}).click();
  await page.locator('.reference-exploration-status').getByText('Exploração pausada.',{exact:true}).waitFor();
  await page.waitForFunction(()=>!document.body.textContent.includes('Concluindo a pausa da tentativa anterior'));
  assert.equal(calls.filter(c=>c.path.endsWith('/intent/revoke')).length,1,'pausa solicita revogação da intenção');
  await page.clock.fastForward(30000);
  assert.equal(calls.filter(c=>c.path.endsWith('/execute')).length,1,'nenhum novo lote após pausa durante execução');

  const originalBatchId=[...batches.keys()][0];
  // Resultado da imagem 2 fica incerto: consulta pelo mesmo recibo preserva incerteza e os resultados já despachados
  slot2State='unknown';slot2Revision=2;
  const inspectButton=page.getByRole('button',{name:'Consultar tentativa anterior',exact:true});
  await inspectButton.waitFor();
  await inspectButton.click();
  await page.getByText('A consulta terminou. Os resultados ainda não confirmados permanecem preservados.',{exact:true}).waitFor();
  await page.getByText('Resultado desconhecido',{exact:true}).waitFor();
  assert.equal(calls.filter(c=>c.path==='/api/studio/exploration-batches/status').at(-1).body.batchId,originalBatchId,'consulta usa o mesmo recibo de lote');
  assert.equal(calls.filter(c=>c.path.endsWith('/execute')).length,1,'consulta de incerto não reenvia despacho');

  // Quando o servidor confirma a imagem 2 no mesmo recibo, nova consulta confirma as 3 mantendo continuação pausada
  slot2State='completed';slot2Revision=3;
  await inspectButton.click();
  await page.getByText('As imagens foram confirmadas. A continuação permanece pausada.',{exact:true}).waitFor();
  assert.equal(calls.filter(c=>c.path==='/api/studio/exploration-batches/status').at(-1).body.batchId,originalBatchId);
  await page.waitForFunction(()=>[...document.querySelectorAll('.studio-exploration-grid img')].filter(image=>image.complete&&image.naturalWidth>0).length===3);
  await page.clock.fastForward(30000);
  assert.equal(calls.filter(c=>c.path.endsWith('/execute')).length,1,'consulta confirmada não inicia segunda rodada automaticamente');
  assert.equal(calls.filter(c=>c.path.endsWith('/plan')&&c.body?.op==='submit').length,1);
  assert.deepEqual(errors,[]);
  await context.close();
 }
});

async function visualPost(page,calls,upload,secondImage,refine,onlyGenerated){
 await page.getByRole('button',{name:'Começar com imagens',exact:true}).click();
 const composer=page.getByRole('dialog',{name:'Referências deste post',exact:true});
 const [picker]=await Promise.all([
  page.waitForEvent('filechooser'),
  composer.getByRole('button',{name:'Enviar imagem',exact:true}).click(),
 ]);
 await picker.setFiles({name:'gesto.png',mimeType:'image/png',buffer:upload});
 await composer.getByRole('button',{name:'Mostrar o processo',exact:true}).click();
 await composer.getByRole('combobox',{name:'Manter da referência 1',exact:true}).selectOption('gesture');
 const distance=composer.getByRole('button',{name:'Distância',exact:true});
 await distance.click();
 await composer.getByRole('button',{name:'Ângulo',exact:true}).press('Enter');
 assert.equal(await distance.getAttribute('aria-pressed'),'false');
 await composer.getByRole('button',{name:'Desfazer escolha',exact:true}).press('Space');
 assert.equal(await distance.getAttribute('aria-pressed'),'true');
 assert.equal(await composer.getByRole('button',{name:'Pedir 3 propostas',exact:true}).isVisible(),true);
 const sentTo=endpoint=>calls.filter(call=>call.path.endsWith(endpoint)&&call.method==='POST');
 for(const endpoint of ['/intent','/plan','/execute','/chat'])assert.equal(sentTo(endpoint).length,0);
 await page.getByRole('button',{name:'Pedir 3 propostas',exact:true}).click();
 const use=page.getByRole('button',{name:/^Usar esta/});
 try{await use.nth(2).waitFor();}
 catch(error){
  throw Error(JSON.stringify({status:await page.getByRole('status').allTextContents(),calls:calls.map(({path,body})=>[path,body?.op])}),{cause:error});
 }
 const plan=sentTo('/plan').find(call=>call.body.op==='submit').body;
 const batch=sentTo('/execute')[0].body;
 const origin=plan.visualInput.entries[0];
 assert.equal(plan.visualInput.version,2);
 assert.equal(origin.inputOrigin,'local-upload');
 assert.equal(origin.original.sha256,createHash('sha256').update(upload).digest('hex'));
 assert.equal(sentTo('/intent')[0].body.authorityRequestId,plan.requestId);
 assert.deepEqual([plan.context.idea,plan.context.offer,plan.context.direction],['','','']);
 assert.deepEqual(plan.context.visualChoice,{version:3,intent:'process',textMode:'none',vary:'distance',sources:[{id:origin.id,aspect:'gesture'}]});
 assert.deepEqual(batch.context,plan.context);
 assert.deepEqual(batch.referenceImages,plan.referenceImages);
 assert.deepEqual(batch.plan.referenceIds,[origin.id]);
 assert.equal(new Set(batch.plan.items.map(item=>item.prompt)).size,3);
 if(refine)await page.clock.pauseAt(new Date(await page.evaluate(()=>Date.now()+1000)));
 const second=page.locator('figure').filter({has:page.getByRole('checkbox',{name:'Escolher imagem 2',exact:true})});
 await second.getByRole('button',{name:'Mais como esta',exact:true}).click();
 const chosenSource=composer.getByRole('combobox',{name:'Manter da referência 2',exact:true});
 await chosenSource.waitFor();
 await page.waitForFunction(()=>document.querySelector('[aria-label="Manter da referência 2"]')?.value==='composition');
 assert.equal(await distance.getAttribute('aria-pressed'),'true');
 await chosenSource.selectOption('colors');
 assert.equal(await chosenSource.inputValue(),'colors');
 assert.equal(await composer.getByRole('combobox',{name:'Manter da referência 1'}).inputValue(),'gesture');
 await composer.getByRole('button',{name:'Desfazer escolha',exact:true}).click();
 assert.equal(await chosenSource.inputValue(),'composition');
 assert.equal(sentTo('/signals').filter(call=>call.body.action==='selected'&&call.body.imageId===batch.imageIds[1]).length,1);
 assert.equal(sentTo('/execute').length,1,'refinar a direção não inicia outro lote');
 if(onlyGenerated)return distancePost(page,composer,chosenSource,sentTo,batch,origin,secondImage);
 if(refine)return refinePost(page,composer,chosenSource,sentTo,batch,origin,secondImage);
 await second.getByRole('button',{name:'Usar esta',exact:true}).click();
 await composer.waitFor({state:'hidden'});
 const artwork=page.getByRole('img',{name:'Arte integral da versão selecionada',exact:true});
 await artwork.waitFor({state:'visible'});
 assert.equal(await page.getByRole('region',{name:'Conversa do post',exact:true}).isVisible(),false);
 const pixel=await artwork.evaluate(async image=>{
  await image.decode();
  const canvas=document.createElement('canvas');
  canvas.width=canvas.height=1;
  const context=canvas.getContext('2d');
  context.drawImage(image,0,0);
  return Array.from(context.getImageData(0,0,1,1).data);
 });
 assert.deepEqual(pixel,[29,78,216,255]);
 const {creation,bytes}=await page.evaluate(async({scope,pieceId})=>{
  const read=request=>new Promise((resolve,reject)=>{request.onsuccess=()=>resolve(request.result);request.onerror=()=>reject(request.error);});
  const db=await read(indexedDB.open('compor-studio-v1'));
  try{
   const {state}=await read(db.transaction('states').objectStore('states').get(scope));
   const creation=state.drafts.find(draft=>draft.pieceId===pieceId)?.creationContext;
   if(!creation?.explorationSource)throw Error('draft provenance missing');
   const key=JSON.stringify([scope,pieceId,0,'base']);
   const asset=await read(db.transaction('draftAssets').objectStore('draftAssets').get(key));
   return {creation,bytes:Array.from(new Uint8Array(await asset.file.arrayBuffer()))};
  }finally{db.close();}
 },{scope:JSON.stringify([userId,projectId]),pieceId:batch.conversationId});
 assert.deepEqual(creation.explorationSource,{projectId,conversationId:batch.conversationId,imageId:batch.imageIds[1],ordinal:2});
 assert.deepEqual(creation.references.map(reference=>reference.id),[origin.id]);
 assert.deepEqual(Buffer.from(bytes),secondImage);
 assert.equal(sentTo('/intent').length,1);
 assert.equal(sentTo('/plan').filter(call=>call.body.op==='submit').length,1);
 assert.equal(sentTo('/execute').length,1);
 assert.equal(sentTo('/chat').length,0);
}

async function refinePost(page,composer,chosenSource,sentTo,batch,origin,secondImage){
 const gesture=composer.getByRole('button',{name:'Gesto',exact:true});
 const hands=composer.getByRole('checkbox',{name:'Corrigir as mãos',exact:true});
 const undo=composer.getByRole('button',{name:'Desfazer escolha',exact:true});
 const firstSource=composer.getByRole('combobox',{name:'Manter da referência 1',exact:true});
 await chosenSource.selectOption('subject');
 assert.equal(await gesture.isDisabled(),true,'a primeira imagem ainda fixa o gesto');
 await firstSource.selectOption('colors');
 await gesture.click();
 await hands.check();
 await hands.uncheck();
 await undo.click();
 assert.equal(await hands.isChecked(),true);
 await chosenSource.selectOption('inspiration');
 assert.equal(await hands.isChecked(),false,'a correção não segue só com a paleta ao soltar a segunda fonte');
 await undo.click();
 assert.equal(await chosenSource.inputValue(),'subject');
 assert.equal(await hands.isChecked(),true);
 await chosenSource.selectOption('gesture');
 assert.equal(await gesture.isDisabled(),true);
 assert.equal(await gesture.getAttribute('aria-pressed'),'false');
 await undo.click();
 assert.equal(await gesture.getAttribute('aria-pressed'),'true');
 await composer.getByText(/Produto ou pessoa da referência 2\. Três gestos na mesma cena\. Corrigir as mãos\. Sem texto/).waitFor();
 const {next,plan}=await requestRefinement(page,composer,sentTo,batch,secondImage);
 const source=plan.context.visualChoice.sources[1];
 assert.deepEqual(plan.visualInput.entries,[origin]);
 assert.deepEqual(plan.referenceImages,batch.referenceImages);
 assert.deepEqual(plan.context.visualChoice,{version:3,intent:'process',textMode:'none',vary:'gesture',repair:'hands',
  sources:[{id:origin.id,aspect:'colors'},{id:source.id,aspect:'subject',description:'Oleira diante do torno · contraste 2'}]});
 assert.deepEqual(next.plan.referenceIds,[origin.id]);
 assert.equal(new Set(next.plan.items.map(item=>item.creativePrompt)).size,1);
 assert.equal(new Set(next.plan.items.map(item=>item.prompt)).size,3);
 for(const item of next.plan.items){
  assert.match(item.prompt,/Mãos com anatomia natural/);
  assert.ok(item.prompt.includes('Varie apenas o gesto: '+item.differenceFromOthers));
 }
 assert.equal(sentTo('/chat').length,0);
 assert.equal(sentTo('/execute').length,2);
}

async function distancePost(page,composer,chosenSource,sentTo,batch,origin,secondImage){
 await chosenSource.selectOption('subject');
 const first=page.locator('figure').filter({has:page.getByRole('checkbox',{name:'Escolher imagem 1',exact:true})});
 await first.getByRole('button',{name:'Mais como esta',exact:true}).press('Enter');
 const third=composer.getByRole('combobox',{name:'Manter da referência 3',exact:true});
 await third.selectOption('gesture');
 const remove=composer.getByRole('button',{name:'Remover da seleção: gesto.png',exact:true});
 if(!await remove.isVisible())await composer.getByText('Revisar seleção e alcance',{exact:true}).click();
 await remove.click();
 await third.waitFor({state:'detached'});
 assert.equal(await chosenSource.inputValue(),'gesture');
 assert.equal(await composer.getByRole('combobox',{name:'Manter da referência 1',exact:true}).inputValue(),'subject');
 assert.equal(await composer.getByRole('button',{name:'Distância',exact:true}).getAttribute('aria-pressed'),'true');
 const {next,plan}=await requestRefinement(page,composer,sentTo,batch,secondImage);
 assert.deepEqual(plan.visualInput.entries,[]);
 assert.deepEqual(plan.referenceImages,[]);
 assert.deepEqual(next.plan.referenceIds,[]);
 const choice=plan.context.visualChoice;
 assert.equal(choice.vary,'distance');
 assert.deepEqual(choice.sources.map(({aspect,description})=>({aspect,description})),[
   {aspect:'subject',description:'Oleira diante do torno · contraste 2'},
   {aspect:'gesture',description:'Dedos marcam o barro · contraste 1'},
 ]);
 assert.equal(JSON.stringify(plan).includes(origin.original.sha256),false);
 for(const [index,level] of ['fechado','médio','aberto'].entries()){
   assert.ok(next.plan.items[index].prompt.includes('Distância: plano '+level+'.'));
 }
}

async function requestRefinement(page,composer,sentTo,batch,secondImage){
 const request=composer.getByRole('button',{name:'Pedir 3 propostas',exact:true});
 assert.equal(await request.isDisabled(),true);
 assert.equal(await composer.locator('.reference-exploration-status [role="timer"]').isVisible(),true,'selecionar uma origem mantém a espera visível');
 await page.clock.fastForward(60000);
 await composer.getByText('Lote concluído. Peça mais propostas para gerar outro.',{exact:true}).waitFor();
 assert.equal(sentTo('/plan').filter(call=>call.body.op==='submit').length,1);
 assert.equal(sentTo('/execute').length,1);
 const [response]=await Promise.all([
  page.waitForResponse(response=>response.url().endsWith('/execute')&&response.ok()),
  request.click(),
 ]);
 const next=response.request().postDataJSON();
 const plan=sentTo('/plan').filter(call=>call.body.op==='submit')[1].body;
 assert.notEqual(next.batchId,batch.batchId);
 assert.deepEqual([plan.context.idea,plan.context.offer,plan.context.direction],['','','']);
 assert.deepEqual(next.context,plan.context);
 assert.deepEqual(next.referenceImages,plan.referenceImages);
 assert.deepEqual(next.visualInput,plan.visualInput);
 const payload=JSON.stringify([plan,next]);
 for(const id of batch.imageIds)assert.equal(payload.includes(id),false);
 assert.equal(payload.includes(secondImage.toString('base64')),false);
 assert.equal(payload.includes(createHash('sha256').update(secondImage).digest('hex')),false);
 assert.equal(sentTo('/chat').length,0);
 assert.equal(sentTo('/execute').length,2);
 return {next,plan};
}
