import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {existsSync} from 'node:fs';
import {spawn} from 'node:child_process';
import {createServer} from 'node:net';
import {chromium} from 'playwright-core';
import {visualInputDigest} from '@compor/agents-api/visual-input';
import {sessionCookie} from './session-cookie.mjs';
import {stopApp,waitForApp} from './wait-for-app.mjs';

const browserPath=process.env.BROWSER_EXECUTABLE_PATH||'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const project='00000000-0000-4000-8000-000000000002';
const user='00000000-0000-4000-8000-000000000001';
const syntheticKey='sk-compor-browser-synthetic-key';
const testOptions={skip:!existsSync(browserPath),timeout:90000};
const pin=(id,title)=>({id,title,board:'behance/typography',originUrl:`https://www.pinterest.com/pin/${id}/`,previewUrl:`https://i.pinimg.com/236x/${id}.png`});
const imageActionId='00000000-0000-4000-8000-000000000021';
const imageAttemptId='00000000-0000-4000-8000-000000000022';
const imageAssetId='00000000-0000-4000-8000-000000000023';

async function studio(t,{defaultAvailable=false,width=390,pins=[]}={}){
 const socket=createServer();
 await new Promise(resolve=>socket.listen(0,'127.0.0.1',resolve));
 const port=socket.address().port;
 await new Promise(resolve=>socket.close(resolve));
 const origin=`http://127.0.0.1:${port}`;
 const child=spawn(process.execPath,['node_modules/next/dist/bin/next','dev','-p',String(port),'-H','127.0.0.1'],{
  stdio:['ignore','pipe','pipe'],
  env:{
   ...process.env,APP_ORIGIN:origin,SUPABASE_URL:'https://example.supabase.co',SUPABASE_PUBLISHABLE_KEY:'sb_publishable_test',
   COMPOR_AGENT_ENABLED:'true',COMPOR_AGENT_HMAC_SECRET:Buffer.alloc(32,1).toString('base64url'),
   COMPOR_STUDIO_CHAT_ENABLED:'true',COMPOR_PRIVATE_IMAGES_ENABLED:'true',COMPOR_SELECTED_LOCAL_VISUALS_ENABLED:'true',
   COMPOR_REFERENCE_AUTHORITY_ENABLED:'true',COMPOR_PARALLEL_EXPLORATION_ENABLED:'true',
  },
 });
 let browser,logs='';
 for(const stream of [child.stdout,child.stderr])stream.on('data',data=>{logs=(logs+data.toString()).slice(-6000);});
 t.after(async()=>{try{await browser?.close();}finally{await stopApp(child);}});
 await waitForApp({url:origin,child,signal:t.signal,diagnostics:()=>logs});
 browser=await chromium.launch({executablePath:browserPath,headless:true});
 const page=await browser.newPage({viewport:{width,height:820}});
 await page.context().addCookies([sessionCookie(origin)]);
 page.setDefaultTimeout(12000);

 let savedProject,savedPost,selectionAvailable=false,epochAvailable=false,revision=0;
 let state={version:1,references:[],projectReferenceIds:[],posts:[]};
 let sessionCheck,grantGate,rejectImageSnapshot=false,sessionUser=user;
 const receipts=new Map(),snapshots=new Map(),requests=[],errors=[],grants=[],submissions=[],selectionSignals=[];
 const pollIds=[],imageRequests=[],versions=[];
 const pinImages=new Map(),versionImages=new Map();
 const capability='A'.repeat(43);
 page.on('pageerror',error=>errors.push(error.message));
 await page.route('**/*',async route=>{
  const request=route.request(),url=new URL(request.url());
  if(url.origin!==origin){
   const pixels=pinImages.get(url.href);
   if(pixels)return route.fulfill({contentType:'image/png',body:pixels});
   return route.abort();
  }
  const path=url.pathname;
  if(path==='/auth/session'){
   if(sessionCheck)await sessionCheck.promise;
   return route.fulfill({json:{state:'connected',userId:sessionUser}});
  }
  if(!path.startsWith('/api/'))return route.continue();
  const body=request.method()==='POST'?request.postDataJSON():null;
  requests.push({path,method:request.method(),op:body?.op});
  if(path==='/api/projects'){
   if(body){savedProject={id:project,title:body.title,revision:1};return route.fulfill({json:{project:savedProject}});}
   return route.fulfill({json:{projects:savedProject&&sessionUser===user?[savedProject]:[]}});
  }
  if(path==='/api/posts'&&body){savedPost={...body,deleted:false};return route.fulfill({json:{status:'created',post:savedPost}});}
  if(path==='/api/pieces'){
   if(body){
    const version={project_id:body.projectId,piece_id:body.pieceId,content:body.content,version:body.expectedVersion+1};
    versions.push(version);
    return route.fulfill({status:201,json:{status:'saved',version}});
   }
   return route.fulfill({json:{versions,posts:savedPost?[savedPost]:[]}});
  }
  if(path==='/api/piece-version-images'){
   const pieceId=body?.pieceId??url.searchParams.get('pieceId');
   const version=body?.version??url.searchParams.get('version');
   const key=`${pieceId}:${version}`;
   if(body){
    versionImages.set(key,body.assetId);
    return route.fulfill({json:{status:'bound',assetId:body.assetId}});
   }
   return route.fulfill({json:{assetId:versionImages.get(key)??null}});
  }
  if(path==='/api/ai/credential-status')return route.fulfill({json:{defaultAvailable}});
  if(path==='/api/agent/image/hold'){
   assert.equal(request.method(),'POST');
   assert.deepEqual(body,{projectId:project});
   assert.equal(request.headers()['x-compor-openai-key'],undefined);
   assert.equal(request.headers()['x-compor-reference-consent'],undefined);
   return route.fulfill({json:{screen:'none'}});
  }
  if(path==='/api/studio/explorations'&&request.method()==='GET')return route.fulfill({json:{images:[]}});
  if(path==='/api/studio/explorations/status')return route.fulfill({json:{status:'active'}});
  if(path==='/api/studio/references/history')return route.fulfill({json:{references:[]}});
  if(path==='/api/studio/references/search')return route.fulfill({json:{status:'ok',references:pins}});
  if(path==='/api/studio/references/preview'&&pinImages.has(body.previewUrl))return route.fulfill({contentType:'image/png',body:pinImages.get(body.previewUrl)});
  if(path==='/api/studio/references/signals'&&body.action==='selected'){
   selectionSignals.push(body);
   return route.fulfill({status:201,json:{signal:{...body,createdAt:'2026-12-02T12:00:00.000Z'}}});
  }
  if(path.endsWith('/signals'))return route.fulfill({json:{signals:[]}});
  if(path.endsWith('/intent/epoch')&&epochAvailable)return route.fulfill({json:{epoch:0}});
  if(path.endsWith('/intent'))return route.fulfill({json:{status:'created',epoch:1}});
  if(path.endsWith('/intent/revoke'))return route.fulfill({json:{status:'revoked',epoch:2,revocationEpoch:2}});
  if(path.endsWith('/reference-authority/selection')&&selectionAvailable){
   if(body.op==='read')return route.fulfill({json:{status:'ready',revision,state}});
   if(body.op==='receipt')return route.fulfill({json:receipts.get(body.commandId)??{status:'absent'}});
   if(body.op==='write'&&body.expectedRevision===revision){
    state={...body.state,references:body.state.references.map(({id,inputOrigin,source})=>{
     const sourceDigest=createHash('sha256').update('compor-reference-source-v1\0').update(JSON.stringify({inputOrigin,source})).digest('hex');
     return {id,inputOrigin,sourceDigest};
    })};
    const receipt={status:'applied',commandId:body.commandId,revision:++revision};
    receipts.set(body.commandId,receipt);
    return route.fulfill({json:receipt});
   }
  }
  if(path.endsWith('/reference-authority/consent')&&body.op==='grant'){
   grants.push(body.consentId);
   if(grantGate)await grantGate;
   return route.fulfill({json:{status:'granted',consentId:body.consentId,capability}});
  }
  if(path.endsWith('/reference-authority/snapshot')){
   if(body.op==='read'){
    if(rejectImageSnapshot&&pollIds.length)return route.fulfill({status:503,json:{error:'unavailable'}});
    const snapshot=snapshots.get(body.requestId);
    return route.fulfill({json:snapshot?{status:'found',snapshot}:{status:'absent'}});
   }
   const {requestId,projectId,conversationId,batchId,purpose,selectionRevision,visualInput,consentId=null}=body;
   const snapshot={requestId,projectId,conversationId,batchId,purpose,selectionRevision,manifestDigest:visualInputDigest(visualInput),consentId};
   snapshots.set(requestId,snapshot);
   return route.fulfill({json:{status:'created',snapshot}});
  }
  if(path==='/api/studio/chat'){
   if(body.op==='poll'){
    pollIds.push(body.requestId);
    if(imageRequests.length)return route.fulfill({status:202,json:{status:'completed',text:'Pedido de arte recebido na simulação.'}});
    const original=submissions.find(item=>item.body.requestId===body.requestId);
    assert.ok(original,'a consulta mantém o ID do pedido inicial');
    const prompt='Arte para divulgar a oficina de cerâmica.';
    return route.fulfill({status:202,json:{status:'consent_required',requestId:body.requestId,attemptId:imageAttemptId,imageActionId,
     prompt,proposal:{prompt,operation:'create',baseImageId:null,referenceIds:original.body.visualInput.entries.map(entry=>entry.id)},
     actionBinding:'synthetic-artwork-binding',declineBinding:'synthetic-decline',visualInputRequired:true}});
   }
   submissions.push({body,capability:request.headers()['x-compor-reference-consent']});
   return route.fulfill({status:202,json:{status:'running',requestId:body.requestId}});
  }
  if(path==='/api/agent/image'){
   imageRequests.push({body,capability:request.headers()['x-compor-reference-consent']});
   return route.fulfill({status:202,json:{status:'accepted',assetId:imageAssetId}});
  }
  if(path==='/api/images'&&url.searchParams.get('assetId')===imageAssetId){
   return route.fulfill({contentType:'image/png',body:pinImages.values().next().value});
  }
  if(path.endsWith('/plan'))return route.fulfill({json:{status:'unknown',retryAutomatically:false,requestId:body.requestId,batchId:body.batchId}});
  return route.fulfill({status:503,json:{error:'unavailable'}});
 });
 const fixture={page,origin,requests,errors,grants,snapshots,submissions,selectionSignals,capability,pinImages,pollIds,imageRequests,versions,versionImages,
  get state(){return state;},get savedPost(){return savedPost;},
  set selectionAvailable(value){selectionAvailable=value;},set epochAvailable(value){epochAvailable=value;},
  set sessionCheck(value){sessionCheck=value;},set sessionUser(value){sessionUser=value;},set grantGate(value){grantGate=value;},
  set rejectImageSnapshot(value){rejectImageSnapshot=value;}};
 return fixture;
}

test('referências no primeiro projeto recuperam seleção e intenção e aceitam imagem sem BYOK',testOptions,async t=>{
 const fixture=await studio(t),{page,origin,requests,errors}=fixture;
 const button=name=>page.getByRole('button',{name,exact:true});
 await page.goto(origin);
 await page.getByLabel('Nome do projeto',{exact:true}).fill('Oficina do Bairro');
 await button('Criar projeto e continuar').click();
 await page.getByRole('textbox',{name:'O que você quer criar?',exact:true}).fill('Inscrições para uma oficina de cerâmica');
 assert.equal(fixture.savedPost,undefined,'digitar no compositor mantém o post local');
 const references=page.getByRole('dialog',{name:'Referências deste post',exact:true});
 const referenceButton=name=>references.getByRole('button',{name,exact:true});
 async function openProposals(){
  await button('Adicionar referências ao post').click();
  await referenceButton('Propostas do Compor').click();
 }
 await openProposals();
 const upload=referenceButton('Enviar imagem'),proposals=referenceButton('Pedir 3 propostas');
 await page.getByText(/Não foi possível verificar a seleção de referências/).waitFor();
 assert.equal(await upload.isDisabled(),true);
 assert.equal(await proposals.isDisabled(),true);
 fixture.selectionAvailable=true;
 await referenceButton('Consultar confirmação').click();
 await page.getByText('Escolha uma IA para pedir propostas.',{exact:true}).waitFor();
 assert.equal(await proposals.isDisabled(),true);
 assert.equal(requests.filter(({path,op})=>path.endsWith('/reference-authority/selection')&&op==='write').length,0,'consultar não publica uma seleção');
 assert.equal(fixture.savedPost,undefined,'abrir fontes e consultar seleção não cria o post');

 const image=await page.evaluate(()=>{
  const canvas=document.createElement('canvas');canvas.width=32;canvas.height=40;
  const context=canvas.getContext('2d');context.fillStyle='#123eab';context.fillRect(0,0,32,40);
  return canvas.toDataURL('image/png').split(',')[1];
 });
 async function chooseDuringSessionCheck(name){
  const picker=page.waitForEvent('filechooser');
  await upload.click();
  const chooser=await picker;
  // Native file pickers return focus before delivering the chosen file.
  const sessionCheck=Promise.withResolvers();fixture.sessionCheck=sessionCheck;
  const checking=page.waitForRequest(req=>new URL(req.url()).pathname==='/auth/session');
  await page.evaluate(()=>window.dispatchEvent(new Event('focus')));
  await checking;
  await chooser.setFiles({name,mimeType:'image/png',buffer:Buffer.from(image,'base64')});
  return sessionCheck;
 }
 const uploadCheck=await chooseDuringSessionCheck('referência sem chave.png');
 assert.equal(fixture.state.references.length,0,'o envio aguarda a confirmação da mesma conta');
 assert.equal(fixture.savedPost,undefined,'a confirmação da conta precede a criação do post');
 uploadCheck.resolve();
 assert.equal(await page.locator('.reference-upload-feedback').filter({hasNotText:'Adicionando imagens'}).innerText(),'Imagem adicionada à seleção.');
 assert.equal(fixture.state.references.length,1);
 assert.equal(fixture.state.references[0].inputOrigin,'local-upload');
 assert.ok(fixture.savedPost?.pieceId);
 assert.equal(requests.filter(({path,method})=>path==='/api/posts'&&method==='POST').length,1);
 assert.equal(requests.filter(({path})=>path.endsWith('/intent')||path.endsWith('/plan')).length,0);

 await referenceButton('Propostas do Compor').click();
 await referenceButton('Escolher IA').click();
 await page.getByRole('button',{name:/^Usar minha chave Conectar/}).click();
 await page.getByLabel('Chave OpenAI',{exact:true}).fill(syntheticKey);
 await button('Usar minha chave').click();
 await button('Voltar ao post').click();
 await openProposals();
 await page.getByText('Não foi possível verificar a disponibilidade da exploração.',{exact:true}).waitFor();
 assert.equal(await proposals.isDisabled(),true);
 fixture.epochAvailable=true;
 await referenceButton('Verificar disponibilidade').click();
 await proposals.and(page.locator(':enabled')).waitFor();
 const epochReads=()=>requests.filter(({path})=>path.endsWith('/intent/epoch')).length;
 const beforeFocus=epochReads();
 await page.evaluate(()=>{
  Object.defineProperty(document,'hasFocus',{configurable:true,value:()=>false});
  window.dispatchEvent(new Event('blur'));
 });
 await proposals.and(page.locator(':disabled')).waitFor();
 const sessionCheck=Promise.withResolvers();fixture.sessionCheck=sessionCheck;
 const focusCheck=page.waitForRequest(req=>new URL(req.url()).pathname==='/auth/session');
 await page.evaluate(()=>{delete document.hasFocus;window.dispatchEvent(new Event('focus'));});
 await focusCheck;
 assert.equal(epochReads(),beforeFocus);
 sessionCheck.resolve();
 await proposals.and(page.locator(':enabled')).waitFor();
 assert.equal(epochReads(),beforeFocus+1,'a confirmação da mesma conta libera o botão com uma consulta');
 assert.equal(requests.filter(({path})=>path.endsWith('/intent')||path.endsWith('/plan')).length,0);
 const planning=page.waitForRequest(request=>new URL(request.url()).pathname.endsWith('/plan'));
 await proposals.click();
 const plan=await planning,submission=plan.postDataJSON();
 assert.equal(plan.headers()['x-compor-openai-key']===syntheticKey,true);
 assert.equal(submission.op,'submit');
 assert.deepEqual(fixture.state.projectReferenceIds,[]);
 const postSelection=fixture.state.posts.find(item=>item.pieceId===fixture.savedPost.pieceId);
 assert.ok(postSelection?.referenceIds.length);
 assert.deepEqual(submission.visualInput.entries.map(item=>item.id),postSelection.referenceIds);
 assert.deepEqual(submission.referenceImages,[{id:postSelection.referenceIds[0],mime:'image/png',data:image}]);
 assert.equal(requests.filter(({path})=>path.endsWith('/intent')).length,1);
 const inspect=page.getByRole('region',{name:'Tentativa paralela anterior'}).getByRole('button',{name:'Consultar tentativa anterior',exact:true});
 await inspect.click();
 await page.getByText('O planejamento ainda não foi confirmado. Nenhuma nova tentativa foi enviada.',{exact:true}).waitFor();
 assert.equal(requests.filter(({path,op})=>path.endsWith('/plan')&&op==='poll').length,1);
 assert.equal(requests.filter(({path,op})=>path.endsWith('/plan')&&op==='submit').length,1);
 // A file chosen in the previous account must never be saved under either account.
 const switchedCheck=await chooseDuringSessionCheck('arquivo da conta anterior.png');
 fixture.sessionUser='00000000-0000-4000-8000-000000000003';
 switchedCheck.resolve();
 await page.getByLabel('Nome do projeto',{exact:true}).waitFor();
 const stored=await page.evaluate(async()=>{
  const db=await new Promise((resolve,reject)=>{
   const open=indexedDB.open('compor-studio-v1');
   open.onsuccess=()=>resolve(open.result);open.onerror=()=>reject(open.error);
  });
  try{
   const entries=await new Promise((resolve,reject)=>{
    const read=db.transaction('references').objectStore('references').getAll();
    read.onsuccess=()=>resolve(read.result);read.onerror=()=>reject(read.error);
   });
   return Promise.all(entries.map(async entry=>({scope:entry.scope,name:entry.metadata.name,bytes:Array.from(new Uint8Array(await entry.file.arrayBuffer()))})));
  }finally{db.close();}
 });
 assert.deepEqual(stored,[{scope:JSON.stringify([user,project]),name:'referência sem chave.png',bytes:[...Buffer.from(image,'base64')]}]);
 assert.equal(requests.filter(({path,op})=>path.endsWith('/reference-authority/selection')&&op==='write').length,1);
 assert.deepEqual(errors,[]);
});

for(const unavailable of [false,true])test(unavailable
 ?'Desktop: Pinterest retoma a mesma imagem após falha no snapshot sem marcar envio anterior'
 :'Mobile: Pinterest envia somente o pin escolhido após o pedido explícito do primeiro post',testOptions,async t=>{
 const pins=[pin('e1_selected','Cerâmica em luz natural'),pin('e1_unselected','Embalagens coloridas')];
 const fixture=await studio(t,{defaultAvailable:true,width:unavailable?1440:390,pins});
 const {page,origin,grants,snapshots,submissions,selectionSignals,capability,pinImages,requests,errors,pollIds,imageRequests,versions}=fixture;
 await page.goto(origin);
 const pixels=await page.evaluate(()=>['#463811','#af2372'].map(color=>{
  const canvas=document.createElement('canvas');canvas.width=32;canvas.height=40;
  const context=canvas.getContext('2d');context.fillStyle=color;context.fillRect(0,0,canvas.width,canvas.height);
  return canvas.toDataURL('image/png').split(',')[1];
 }));
 pins.forEach(({previewUrl},index)=>pinImages.set(previewUrl,Buffer.from(pixels[index],'base64')));
 await page.getByLabel('Nome do projeto',{exact:true}).fill('Oficina da Rua');
 await page.getByRole('button',{name:'Criar projeto e continuar',exact:true}).click();
 const composer=page.locator('[data-first-post-composer]');
 await composer.getByRole('textbox',{name:'O que você quer criar?',exact:true}).fill('Divulgar inscrições para uma oficina de cerâmica.');
 await page.getByRole('button',{name:'Configurações do projeto',exact:true}).click();
 const settings=page.getByRole('dialog',{name:'Configurações do projeto',exact:true});
 await settings.getByRole('button',{name:'IA',exact:true}).click();
 await settings.getByRole('button',{name:/^Usar a IA do Compor/}).click();
 await settings.getByRole('button',{name:'Voltar ao post',exact:true}).click();
 const generate=composer.getByRole('button',{name:'Gerar post',exact:true});
 await page.waitForURL(url=>url.pathname.startsWith(`/projetos/${project}/posts/`));
 const pieceId=new URL(page.url()).pathname.split('/').at(-1);
 assert.equal(fixture.savedPost,undefined,'a escolha da IA não confirma o rascunho');
 await composer.getByRole('button',{name:'Adicionar referências ao post',exact:true}).click();
 const references=page.getByRole('dialog',{name:'Referências deste post',exact:true});
 await references.waitFor();
 assert.equal(await references.evaluate(dialog=>dialog.matches(':modal')),!unavailable);
 await references.getByRole('button',{name:'Pinterest',exact:true}).click();
 const selected=references.getByRole('checkbox',{name:`Escolher referência: ${pins[0].title}`,exact:true});
 const unselected=references.getByRole('checkbox',{name:`Escolher referência: ${pins[1].title}`,exact:true});
 const permissionControls=references.getByRole('button',{name:/Permitir uso na geração|Retirar permissão de geração|Permitir nesta sessão/});
 const selectionReady=references.getByText('Seleção de referências confirmada.',{exact:true});
 await unselected.waitFor();
 const synchronize=references.getByRole('button',{name:'Consultar confirmação',exact:true});
 await synchronize.waitFor();
 fixture.selectionAvailable=true;
 await synchronize.click();
 await generate.and(page.locator(':enabled')).waitFor();
 assert.equal(await permissionControls.count(),0);
 assert.deepEqual(grants,[]);
 assert.deepEqual(selectionSignals,[]);
 assert.equal(fixture.savedPost,undefined,'sugestões visíveis ainda não exigem catálogo');
 const savedSelection=page.waitForResponse(response=>new URL(response.url()).pathname.endsWith('/reference-authority/selection')&&response.request().postDataJSON()?.op==='write');
 await selected.click();
 assert.equal((await savedSelection).ok(),true);
 await references.getByRole('checkbox',{name:`Escolher referência: ${pins[0].title}`,checked:true}).and(page.locator(':not([aria-disabled=true])')).waitFor();
 await selectionReady.waitFor({state:'attached'});
 assert.equal(await unselected.isChecked(),false);
 assert.equal(await permissionControls.count(),0);
 assert.equal(selectionSignals.length,1);
 assert.equal(selectionSignals[0].originUrl,pins[0].originUrl);
 assert.equal(selectionSignals[0].pieceId,pieceId);
 assert.equal(fixture.savedPost.pieceId,pieceId);
 assert.equal(requests.filter(({path,method})=>path==='/api/posts'&&method==='POST').length,1);
 assert.deepEqual(grants,[]);
 assert.equal(snapshots.size,0);
 assert.deepEqual(submissions,[]);
 await references.getByRole('button',{name:'Voltar ao post',exact:true}).click();
 await references.waitFor({state:'hidden'});
 assert.deepEqual(grants,[]);

 const gate=Promise.withResolvers();fixture.grantGate=gate.promise;
 fixture.rejectImageSnapshot=unavailable;
 const deniedImageSnapshot=unavailable?page.waitForResponse(response=>response.status()===503&&
  new URL(response.url()).pathname.endsWith('/reference-authority/snapshot')&&response.request().postDataJSON()?.op==='read'):null;
 const granting=page.waitForRequest(request=>request.method()==='POST'&&new URL(request.url()).pathname.endsWith('/reference-authority/consent'));
 let grant;
 try{
  await generate.click();
  grant=(await granting).postDataJSON();
  assert.equal(grant.op,'grant');
  assert.equal(snapshots.size,0,'o pedido aguarda a confirmação da capacidade');
  assert.deepEqual(submissions,[]);
 }finally{gate.resolve();}
 if(unavailable){
  await deniedImageSnapshot;
  // HTTP 503 arrives before the original poll releases the chat's recovery lock.
  const chatConsult=composer.getByRole('button',{name:'Consultar esta tentativa',exact:true,includeHidden:true});
  await chatConsult.and(page.locator(':enabled')).waitFor({state:'attached'});
  assert.equal(await chatConsult.isVisible(),false,'a conversa segue recolhida ao consultar pelo compositor');
  const consult=composer.getByRole('button',{name:'Consultar tentativa',exact:true});
  await consult.and(page.locator(':enabled')).waitFor();
  assert.equal(pollIds.length,1);
  assert.deepEqual(imageRequests,[]);
  const marker=`compor-image-submission:${user}`;
  assert.equal(await page.evaluate(key=>localStorage.getItem(key),marker),null);
  fixture.rejectImageSnapshot=false;
  await consult.click();
  await composer.getByRole('region',{name:'Resultado a confirmar',exact:true})
   .filter({hasText:'Há uma decisão aguardando você. Veja os detalhes da conversa deste post.'}).waitFor();
  assert.deepEqual(pollIds,Array(2).fill(submissions[0].body.requestId));
  assert.deepEqual(imageRequests,[],'a consulta do compositor não encaminha a ação de geração');
  assert.equal(await page.evaluate(key=>localStorage.getItem(key),marker),null);
  await composer.locator('summary').filter({hasText:'Ver conversa'}).click();
  await chatConsult.click();
 }
 await page.getByText('Pedido de arte recebido na simulação.',{exact:true}).waitFor({state:'attached'});
 assert.deepEqual(grants,[grant.consentId]);
 assert.equal(submissions.length,1);
 assert.equal(snapshots.size,1);
 const [{body,capability:usedCapability}]=submissions;
 assert.equal(usedCapability,capability);
 assert.equal(body.projectId,project);
 assert.equal(body.conversationId,pieceId);
 assert.equal(body.context.pieceId,pieceId);
 const postSelection=fixture.state.posts.find(post=>post.pieceId===pieceId);
 assert.equal(postSelection.referenceIds.length,1);
 const [referenceId]=postSelection.referenceIds;
 const [entry]=body.visualInput.entries;
 assert.equal(body.visualInput.entries.length,1);
 assert.equal(entry.id,referenceId);
 assert.equal(entry.inputOrigin,'external');
 assert.deepEqual(entry.source,{originUrl:pins[0].originUrl,board:pins[0].board});
 assert.deepEqual(body.visualImages,[{id:referenceId,mime:'image/png',data:pixels[0]}]);
 assert.deepEqual(pollIds,Array(unavailable?4:2).fill(body.requestId));
 assert.equal(versions.length,1);
 assert.equal(imageRequests.length,1);
 const [image]=imageRequests;
 assert.equal(image.capability,capability);
 assert.equal(image.body.requestId,body.requestId);
 assert.equal(image.body.pieceId,pieceId);
 assert.equal(image.body.version,versions[0].version);
 assert.equal(fixture.versionImages.get(`${pieceId}:${image.body.version}`),imageAssetId);
 assert.equal(image.body.attemptId,imageAttemptId);
 assert.equal(image.body.explicitApproval,true);
 assert.deepEqual(image.body.artworkInput.visualInput,body.visualInput);
 assert.deepEqual(image.body.artworkInput.images,[{id:referenceId,role:'reference',mime:'image/png',data:pixels[0]}]);
 assert.equal(await page.locator('.studio-image-consent').count(),0);
 assert.equal(snapshots.get(body.requestId).consentId,grant.consentId);
 assert.equal(snapshots.get(body.requestId).manifestDigest,visualInputDigest(body.visualInput));
 assert.ok(requests.some(({path,op})=>path.endsWith('/reference-authority/snapshot')&&op==='read'));
 assert.equal(await page.evaluate(token=>(JSON.stringify(localStorage)+JSON.stringify(sessionStorage)).includes(token),capability),false);
 assert.deepEqual(errors,[]);
});
