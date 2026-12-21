import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {createImageHandler} from '@compor/images-api';
import {createExplorationPlanner,createExplorationPlannerBindings,verifyExplorationPlan} from '@compor/agents-api/exploration-planner';
import {visualInputDigest} from '@compor/agents-api/visual-input';
import {createManagedExplorationPlanProvider} from '@compor/agents-api/exploration-plan-provider';
import {deriveExplorationIntent} from '../lib/exploration-intent.ts';
import {createExplorationIntentRoute} from '../lib/exploration-intent-route.ts';
import {createExplorationParallelResumeRoute} from '../lib/exploration-parallel-resume-route.ts';
import {createExplorationPlannerRoute} from '../lib/exploration-planner-route.ts';
import {createExplorationBatchRoute} from '../lib/exploration-batch-route.ts';
import {decodeExplorationImage} from '../lib/exploration-image-runtime.ts';

const id=n=>`00000000-0000-4000-8000-${String(n).padStart(12,'0')}`;
const origin='https://compor.test',key=`sk-synthetic-${'x'.repeat(30)}`,actor={userId:id(1),token:'synthetic-user'};
const legacyContext={idea:'Oficina sintética',offer:'',audience:'',goal:'',direction:'',offerFacts:[],accepted:[],rejected:[],feedback:[]};
const scope={projectId:id(2),conversationId:'references',batchId:id(3),intentId:id(4)},requestId=id(5);
const pngs=[
 Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4AWJiYGBgAAAAAP//XRcpzQAAAAZJREFUAwAADwADJDd96QAAAABJRU5ErkJggg==','base64'),
 Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4z8AAAAMBAQDJ/pLvAAAAAElFTkSuQmCC','base64'),
 Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a7YQAAAAASUVORK5CYII=','base64'),
 Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+nmTkAAAAASUVORK5CYII=','base64'),
];
function visual(){
 const entries=pngs.map((bytes,index)=>{
  const desc={sha256:createHash('sha256').update(bytes).digest('hex'),mime:'image/png',byteLength:bytes.length};
  const source=index===0?{inputOrigin:'local-upload',source:null}
   :{inputOrigin:'external',source:{originUrl:`https://www.pinterest.com/pin/synthetic-${index}/`,board:'behance/advertising'}};
  return {id:id(10+index),ordinal:index+1,role:'reference',...source,original:desc,transport:{...desc,width:1,height:1},transformation:'none'};
 });
 return {visualInput:{version:2,policy:'optimized-v1',externalConsent:true,entries},referenceImages:entries.map((entry,index)=>({id:entry.id,mime:'image/png',data:pngs[index].toString('base64')}))};
}
const items=[1,2,3].map(position=>({position,creativePrompt:`Caminho ${position}`,composition:`Composição ${position}`,contrast:`Contraste ${position}`,differenceFromOthers:`Diferença ${position}`}));
const request=(value,headers={})=>new Request(`${origin}/test`,{method:'POST',headers:{origin,'content-type':'application/json',...headers},body:JSON.stringify(value)});

test('seleção triada pelo agente mantém os bytes de uploads e externas nas três propostas paralelas', {timeout:15000}, async()=>{
 await dispatchExploration(legacyContext,[1,2,3]);
});

function visualContext(aspects=['subject','inspiration','gesture','colors']){
 return {...legacyContext,idea:'',visualChoice:{
  version:3,intent:'process',textMode:'none',vary:'distance',
  sources:aspects.map((aspect,index)=>({id:id(10+index),aspect})),
 }};
}

test('escolha sem manifesto ou fora de ordem não cria, retoma nem planeja uma tentativa',async()=>{
 const bindings=createExplorationPlannerBindings({secret:Buffer.alloc(32,19),source:'byok',apiKey:key});
 const effects=[];
 const auth={appOrigin:origin,apiKey:key,bindings,resolveActor:async()=>actor,ownsProject:async()=>true,
  prepareVisualAuthority:async()=>{effects.push('authority');return null;}};
 const intent=createExplorationIntentRoute({...auth,allowCreate:true,store:{create:async()=>effects.push('intent')}});
 const {resume}=createExplorationParallelResumeRoute({...auth,allowResume:()=>true,store:{resume:async()=>effects.push('resume')}});
 const plan=createExplorationPlannerRoute({...auth,allowSubmit:true,plannerFor:()=>effects.push('plan')});
 for(const data of [null,visual()]){
  const context=visualContext();
  if(data)context.visualChoice.sources.reverse();
  const common={...scope,context,apiKey:key};
  const attempt={...common,expectedEpoch:1,...(data?{visualInput:data.visualInput,authorityRequestId:requestId}:{})};
  assert.equal((await intent.create(request({...attempt,purpose:'batch'}))).status,400);
  assert.equal((await resume(request(attempt))).status,400);
  assert.equal((await plan(request({...common,op:'submit',requestId,...data}))).status,400);
 }
 assert.deepEqual(effects,[]);
});

test('a mesma saída do agente chega ao Flare com os papéis escolhidos e três distâncias, mesmo sem briefing escrito', {timeout:15000}, async()=>{
 // The second source is inspiration only. The retained files become attachments 1, 2 and 3.
 const first=await dispatchExploration(visualContext(),[1,3,4]);
 const swapped=await dispatchExploration(visualContext(['subject','inspiration','colors','gesture']),[1,3,4]);
 const distances=[/fechad|close|detalhe/iu,/médio|intermediári/iu,/abert|ampl|geral/iu];
 for(const [position,distance] of distances.entries()){
  const original=first[position],changed=swapped[position];
  assert.notEqual(original,changed);
  for(const prompt of [original,changed]){
   assert.ok(prompt.includes(items[0].creativePrompt));
   assert.ok(items.slice(1).every(item=>!prompt.includes(item.creativePrompt)));
   assert.match(prompt,/processo|em ação/iu);
   assert.match(prompt,/sem texto|sem letras|não (renderize|inclua) (texto|letras)/iu);
   assert.match(prompt,/\b1\b[^\n]*(assunto|sujeito|objeto|produto)/iu);
   assert.match(prompt,distance);
   for(const other of distances)if(other!==distance)assert.doesNotMatch(prompt,other);
  }
  assert.match(original,/\b2\b[^\n]*(gesto|ação)/iu);
  assert.match(original,/\b3\b[^\n]*(paleta|cores)/iu);
  assert.match(changed,/\b2\b[^\n]*(paleta|cores)/iu);
  assert.match(changed,/\b3\b[^\n]*(gesto|ação)/iu);
 }
});

test('a exploração livre envia cada cena com o texto aprovado e protege o texto contra alterações', {timeout:15000}, async()=>{
 const context=visualContext();
 context.postFormat='story';
 const approvedText='Oficina de cerâmica • edição nº 2';
 context.visualChoice={...context.visualChoice,vary:'explore',textMode:'approved',approvedText};
 const prompts=await dispatchExploration(context,[1,3,4]);
 for(const [index,prompt] of prompts.entries()){
  assert.ok(prompt.includes(items[index].creativePrompt));
  assert.equal(prompt.split(approvedText).length,2);
  assert.doesNotMatch(prompt,/sem texto/iu);
 }
});

test('o planejador não emite prova se omitir uma referência externa com papel explícito', {timeout:15000}, async()=>{
 const context=visualContext();
 for(const ordinals of [[1,3],[1,4]])await dispatchExploration(context,ordinals,{expectRejectedPlan:true});
});

test('B e E01 orientam três gerações do Flare por texto, sem anexos nem identificadores das imagens', {timeout:15000}, async()=>{
 const context=visualContext(['subject','gesture']);
 const [b,e01]=context.visualChoice.sources;
 b.description='Prato de terracota com borda larga e ramo inciso.';
 e01.description='A mão segura a esteca inclinada e a ponta levanta uma rebarba no sulco.';
 const scene=b.description+' '+e01.description;
 const prompts=await dispatchExploration(context,[],{scene});
 for(const [index,level] of ['fechado','médio','aberto'].entries()){
  const prompt=prompts[index];
  assert.ok(prompt.includes(scene));
  assert.ok(prompt.includes('plano '+level));
  assert.doesNotMatch(prompt,/referência\s*\d|imagem anexada|data:image|https?:\/\//iu);
  assert.ok(!prompt.includes(b.id)&&!prompt.includes(e01.id));
 }
});

test('a composição aberta de D03 orienta outra escolha por texto e varia apenas a luz', {timeout:15000}, async()=>{
 const context=visualContext(['composition']);
 context.visualChoice.vary='light';
 const [chosen]=context.visualChoice.sources;
 chosen.description='Plano aberto que inclui mais da bancada e da oficina ao redor do prato e da mão. · O enquadramento dá mais presença ao ambiente enquanto mantém o gesto identificável.';
 const scene='Plano aberto. A bancada azul ocupa o primeiro plano e o ateliê aparece ao fundo. A mão traça um sulco no prato com uma esteca.';
 const prompts=await dispatchExploration(context,[],{scene});
 for(const [index,light] of ['frontal','lateral','contraluz'].entries()){
  assert.ok(prompts[index].startsWith(scene));
  assert.ok(prompts[index].includes('Luz: '+light+'.'));
  assert.doesNotMatch(prompts[index],/D03|Distância:|data:image|https?:\/\//iu);
  assert.ok(!prompts[index].includes(chosen.id));
 }
});

async function dispatchExploration(context,ordinals,{expectRejectedPlan=false,scene}={}){
 const v=scene?{visualInput:{version:2,policy:'optimized-v1',externalConsent:false,entries:[]},referenceImages:[]}:visual();
 const selected=ordinals.map(n=>v.referenceImages[n-1]);
 const rawPlan={version:2,items:scene?items.map(item=>({...item,creativePrompt:scene})):items,referenceIds:selected.map(image=>image.id)};
 const bindings=createExplorationPlannerBindings({secret:Buffer.alloc(32,19),source:'byok',apiKey:key});
 let state='none',epoch=0,expectedDigest='',record=null,reservations=0,plannerCreates=0,plannerReads=0;
 const agentCalls=[],imageCalls=[],stored=[];
 const allImagesStarted=Promise.withResolvers(),releaseImages=Promise.withResolvers();
 const agentFetch=async(url,options)=>{
  assert.equal(new URL(url).origin,'https://api.openai.com');
  const path=new URL(url).pathname;
  if(options.method==='POST'&&path==='/v1/agents/sessions'){
   plannerCreates++;const body=JSON.parse(options.body);agentCalls.push(body);
   return Response.json({id:'sess_visual'});
  }
  assert.equal(options.method,'GET');plannerReads++;
  if(path==='/v1/agents/sessions/sess_visual')return Response.json({id:'sess_visual',status:'idle',agent:{tools:[]},required_actions:[]});
  if(path==='/v1/agents/sessions/sess_visual/turns')return Response.json({data:[{id:'turn_visual',session_id:'sess_visual',subagent_id:null,status:'completed'}],has_more:false});
  if(path==='/v1/agents/sessions/sess_visual/turns/turn_visual/items')return Response.json({data:[{type:'message',role:'assistant',status:'completed',phase:'final_answer',turn_id:'turn_visual',content:[{type:'output_text',text:JSON.stringify(rawPlan)}]}],has_more:false});
  throw Error('unexpected synthetic provider request');
 };
 const provider=createManagedExplorationPlanProvider({apiKey:key,fetch:agentFetch});
 const intentStore={create:async value=>{if(value.expectedEpoch!==epoch)return {status:'conflict'};expectedDigest=value.intentProofDigest;state='active';return {status:'created',epoch:++epoch};},revoke:async()=>{throw Error('unexpected revoke');},epoch:async()=>({epoch})};
 const auth={appOrigin:origin,apiKey:key,bindings,allowCreate:true,resolveActor:async()=>actor,ownsProject:async()=>true};
 const manifestDigest=visualInputDigest(v.visualInput),consentHeader=Buffer.alloc(32,42).toString('base64url');
 // The SQL and HTTP bridge tests cover the real mirror and revocation.
 let selectionActive=true;
 const prepareVisualAuthority=async input=>selectionActive&&input.actor.userId===actor.userId&&input.projectId===scope.projectId&&
  input.requestId===requestId&&input.consentHeader===consentHeader&&visualInputDigest(input.visualInput)===manifestDigest
  ? {requestId,manifestDigest,consentSecret:Buffer.alloc(32,42).toString('hex')} : null;
 const checkVisualDispatch=async()=>selectionActive&&state==='consumed';
 const authorizeVisualInput=async input=>selectionActive&&input.requestId===requestId&&visualInputDigest(input.visualInput)===manifestDigest;
 const intentRoute=createExplorationIntentRoute({...auth,prepareVisualAuthority,store:intentStore});
 const visualHeaders={'x-compor-reference-consent':consentHeader};
 const intentResponse=await intentRoute.create(request({...scope,purpose:'batch',context,visualInput:v.visualInput,authorityRequestId:requestId,expectedEpoch:0,apiKey:key},visualHeaders));assert.equal(intentResponse.status,200);
 const sha=value=>createHash('sha256').update(Buffer.from(value,'hex')).digest('hex');
 const plannerFor=cap=>createExplorationPlanner({bindings,provider,authorize:async()=>true,authorizeVisualInput,store:{
  reserve:async value=>{assert.equal(state,'active');assert.equal(sha(cap.intentSecret),expectedDigest);record={userId:actor.userId,projectId:scope.projectId,conversationId:scope.conversationId,batchId:scope.batchId,requestId,attemptId:id(6),inputDigest:value.inputDigest,state:'starting',binding:null};return {status:'reserved',record};},
  get:async()=>record,bind:async value=>{record={...record,binding:value.binding,state:'running'};},finish:async value=>{record={...record,state:value.state};},
 }});
 const references=scene?context.visualChoice.sources.map(({id})=>({id,inputOrigin:'generated'})):v.visualInput.entries;
 const selectionStore={
  read:async()=>({revision:3,state:{references,projectReferenceIds:references.map(source=>source.id),posts:[]}}),
  readSnapshot:async()=>({...scope,purpose:'parallel',requestId,manifestDigest,selectionRevision:3}),
 };
 const planRoute=createExplorationPlannerRoute({...auth,prepareVisualAuthority,selectionStore,allowSubmit:true,plannerFor});
 const planned=await planRoute(request({op:'submit',...scope,requestId,context,...v,apiKey:key},visualHeaders));assert.equal(planned.status,202);
 assert.equal(plannerCreates,1);const blocks=agentCalls[0].input[0].content.filter(item=>item.type==='input_image');assert.deepEqual(blocks.map(item=>item.image_url),v.referenceImages.map(image=>`data:${image.mime};base64,${image.data}`));
 const externalChoice=structuredClone(context.visualChoice);
 if(scene&&context.visualChoice.vary==='light')assert.match(agentCalls[0].agent.instructions,/escala do assunto no quadro/);
 if(scene)for(const source of externalChoice.sources){
  assert.ok(!JSON.stringify(agentCalls[0]).includes(source.id));
  delete source.id;
 }
 assert.deepEqual(JSON.parse(agentCalls[0].input[0].content[0].text).context.visualChoice,externalChoice);
 const poll=await planRoute(request({op:'poll',projectId:scope.projectId,conversationId:scope.conversationId,batchId:scope.batchId,requestId,context,visualInput:v.visualInput,apiKey:key}));
 const result=await poll.json();assert.equal(plannerReads,3);
 if(expectRejectedPlan){
  assert.equal(result.status,'failed');assert.equal(record.state,'failed');
  assert.equal(result.planBinding,undefined);assert.equal(result.plan,undefined);
  assert.equal(result.retryAutomatically,false);
  return;
 }
 assert.equal(result.status,'completed');assert.equal(result.plan.version,2);assert.deepEqual(result.plan.referenceIds,rawPlan.referenceIds);
 const imageHandler=createImageHandler({profile:'reference',authenticate:async()=>actor,fetch:async(url,options)=>{
  assert.equal(options.method,'POST');
  if(scene){
   assert.equal(String(url),'https://api.openai.com/v1/images/generations');
   const {prompt,output_format,...profile}=JSON.parse(options.body);
   assert.equal(output_format,'png');
   imageCalls.push({profile,prompt,files:[]});
  }else{
   assert.equal(String(url),'https://api.openai.com/v1/images/edits');assert.ok(options.body instanceof FormData);
   const files=options.body.getAll('image[]');
   const profile=Object.fromEntries(['model','size','quality','complexity','n'].map(name=>[name,options.body.get(name)]));
   imageCalls.push({profile,prompt:options.body.get('prompt'),files:await Promise.all(files.map(async file=>({type:file.type,bytes:Buffer.from(await file.arrayBuffer())})))});
  }
  if(imageCalls.length===3)allImagesStarted.resolve();
  await releaseImages.promise;
  return Response.json({data:[{b64_json:pngs[0].toString('base64')}]});
 }});
 const batchRoute=createExplorationBatchRoute({appOrigin:origin,visualEnabled:true,resolveActor:async()=>actor,ownsProject:async()=>true,prepareVisualAuthority,checkVisualDispatch,
  verifyPlan:async value=>value.apiKey===key&&verifyExplorationPlan({bindings,input:{actor,projectId:value.projectId,conversationId:value.conversationId,batchId:value.batchId,requestId:value.requestId,context:value.context,visualInput:value.visualInput},plan:value.plan,token:value.token}),
  intentSecret:value=>deriveExplorationIntent(bindings,{...value,purpose:'batch'}).intentSecret,
  intentState:async()=>({state,epoch,revocationEpoch:null}),
  store:{reserveBatch:async(who,value)=>{reservations++;assert.equal(value.visualAuthority.manifestDigest,manifestDigest);assert.equal(who.userId,actor.userId);assert.equal(sha(value.intentSecret),expectedDigest);if(state==='consumed')return {state:'running',isNew:false};assert.equal(state,'active');state='consumed';return {state:'running',isNew:true};},plan:async()=>{},put:async(_actor,_project,requestId,bytes)=>stored.push({requestId,bytes:Buffer.from(bytes)}),finish:async()=>{},reject:async()=>{}},
  generate:async(who,apiKey,prompt,images,review,size)=>decodeExplorationImage(await imageHandler(request({apiKey,prompt,size,authorizeGeneration:true,images:images.map(({mime,data})=>({mime,data}))}),{authorizeReview:review.authorizeReview})),
 });
 const batch={...scope,planRequestId:requestId,context,plan:result.plan,planBinding:result.planBinding,visualInput:v.visualInput,referenceImages:selected,imageIds:[id(20),id(21),id(22)]};
 const headers={...visualHeaders,'x-compor-openai-key':key};
 if(context.visualChoice){
  const choice=context.visualChoice;
  const modified=structuredClone(batch);
  modified.plan.items[1].prompt=modified.plan.items[2].prompt;
  assert.equal((await batchRoute.post(request(modified,headers))).status,403);
  const sources=choice.sources.map(source=>source.aspect==='gesture'?{...source,aspect:'light'}:source.aspect==='composition'?{...source,aspect:'subject'}:source);
  const changes=[{sources},{vary:'angle'},{intent:'invite'}];
  if(scene)changes.push({sources:choice.sources.map(source=>({...source,description:'Outro prato.'}))});
  if(choice.textMode==='approved')changes.push({approvedText:'Outro texto'});
  for(const change of changes){
   const changed={...batch,context:{...context,visualChoice:{...choice,...change}}};
   const denied=await batchRoute.post(request(changed,headers));
   assert.equal(denied.status,403);
   assert.equal((await denied.json()).error,'invalid_plan');
  }
  assert.equal(reservations,0);assert.equal(imageCalls.length,0);
 }
 const corruptProof=`${result.planBinding.slice(0,-1)}${result.planBinding.endsWith('A')?'B':'A'}`;
 const modifiedPlan={...result.plan,referenceIds:v.referenceImages.map(image=>image.id)};
 const bad=[{...batch,planBinding:corruptProof}];
 if(scene)bad.push({...batch,referenceImages:[visual().referenceImages[0]]});
 else bad.push({...batch,plan:modifiedPlan,referenceImages:v.referenceImages},{...batch,referenceImages:[selected[1],selected[0],selected[2]]},{...batch,referenceImages:[{...selected[0],data:pngs[1].toString('base64')},...selected.slice(1)]});
 for(const input of bad){const response=await batchRoute.post(request(input,headers));assert.ok([400,403].includes(response.status));}
 assert.equal((await batchRoute.post(request(batch,{...visualHeaders,'x-compor-openai-key':`${key}other`}))).status,403);assert.equal(reservations,0);assert.equal(imageCalls.length,0);
 selectionActive=false;
 assert.equal((await batchRoute.post(request(batch,headers))).status,403);
 assert.equal(reservations,0);assert.equal(imageCalls.length,0);
 selectionActive=true;
 const pending=batchRoute.post(request(batch,headers));
 // All three requests must reach the provider while the first remains in flight.
 await Promise.race([allImagesStarted.promise,pending.then(()=>assert.fail('batch ended before all three requests entered the provider'))]);
 assert.equal(stored.length,0);assert.equal(reservations,1);assert.equal(new Set(imageCalls.map(call=>call.prompt)).size,3);
 releaseImages.resolve();
 const done=await pending;const resultBatch=await done.json();assert.equal(done.status,200);assert.equal(resultBatch.status,'completed');
 assert.deepEqual(imageCalls.map(call=>call.prompt).sort(),result.plan.items.map(item=>item.prompt).sort());
 for(const call of imageCalls){
  const size=context.postFormat==='story'?'720x1280':'768x960';
  assert.deepEqual(call.profile,{model:'gpt-image-2.6-flare',size,quality:'low',complexity:'low',n:scene?1:'1'});
  assert.ok(v.referenceImages.every(image=>!call.prompt.includes(image.id)));
  assert.deepEqual(call.files.map(file=>file.type),ordinals.map(()=>'image/png'));
  assert.deepEqual(call.files.map(file=>file.bytes),ordinals.map(n=>pngs[n-1]));
 }
 assert.equal(stored.length,3);assert.ok(stored.every(item=>item.bytes.equals(pngs[0])));assert.equal(plannerCreates,1);
 const replay=await batchRoute.post(request(batch,headers));assert.equal(replay.status,409);assert.equal(imageCalls.length,3);assert.equal(plannerCreates,1);
 // Resolve positions from the signed plan. The three HTTP calls can arrive out of order.
 return result.plan.items.map(item=>imageCalls.find(call=>call.prompt===item.prompt).prompt);
}
