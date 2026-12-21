import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {createExplorationPlanner,createExplorationPlannerBindings,verifyExplorationPlan,validateExplorationPlan,validateCompletedExplorationPlan} from '../src/exploration-planner.mjs';
import {validateExplorationContext,validateExplorationInput} from '../src/exploration-plan-contract.mjs';
import {createManagedExplorationPlanProvider} from '../src/exploration-plan-provider.mjs';
import {visualTriageInstructions} from '../src/visual-triage-instructions.mjs';

const id=n=>`00000000-0000-4000-8000-${String(n).padStart(12,'0')}`;
const key='sk-synthetic-visual-credential-only',secret=Buffer.alloc(32,18);
const context={idea:'Oficina sintética',offer:'',audience:'',goal:'',direction:'',offerFacts:[],accepted:[],rejected:[],feedback:[]};
const scope={actor:{userId:id(1),token:'synthetic'},projectId:id(2),conversationId:'references',batchId:id(3),requestId:id(4),context};
const plan={version:1,items:[1,2,3].map(position=>({position,creativePrompt:`Direção ${position}`,composition:`Composição ${position}`,contrast:`Contraste ${position}`,differenceFromOthers:`Diferença ${position}`}))};
const bytes=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4AWJiYGBgAAAAAP//XRcpzQAAAAZJREFUAwAADwADJDd96QAAAABJRU5ErkJggg==','base64');
function visual(){
 const original={sha256:createHash('sha256').update(bytes).digest('hex'),mime:'image/png',byteLength:bytes.length};
 return {visualInput:{version:1,policy:'optimized-v1',entries:[1,2].map(n=>({id:id(n+10),ordinal:n,role:'reference',inputOrigin:'local-upload',original:{...original},transport:{...original,width:1,height:1},transformation:'none'}))},referenceImages:[1,2].map(n=>({id:id(n+10),mime:'image/png',data:bytes.toString('base64')}))};
}
function fixture(){
 let record=null,creates=0,reads=0,finishes=0,seen,observed={status:'completed',turnId:'turn_visual',plan};
 const bindings=createExplorationPlannerBindings({secret,source:'byok',apiKey:key});
 const store={async reserve(value){if(record)return record.inputDigest===value.inputDigest?{status:'existing',record}:{status:'conflict'};record={userId:value.userId,projectId:value.projectId,conversationId:value.conversationId,batchId:value.batchId,requestId:value.requestId,attemptId:id(5),inputDigest:value.inputDigest,state:'starting',binding:null};return{status:'reserved',record};},async get(){return record;},async bind(value){record.binding=value.binding;record.state='running';},async finish(value){assert.notEqual(record.state,'completed');finishes++;record.state=value.state;}};
 const provider={async create(value){creates++;seen=value;return{sessionId:'sess_visual'};},async get(){reads++;return observed;}};
 const build=(options={})=>createExplorationPlanner({store,provider,bindings,authorize:async()=>true,authorizeVisualInput:async()=>true,...options});
 return{bindings,build,provider,store,setObserved:x=>observed=x,get record(){return record;},get seen(){return seen;},get counts(){return{creates,reads,finishes};}};
}

test('planner visual envia todos os bytes e recupera plano sem blobs nem outro POST',async()=>{
 const f=fixture(),input={...scope,...visual()},p=f.build();assert.equal((await p.submit(input)).status,'running');
 assert.deepEqual(f.seen.referenceImages,input.referenceImages);assert.deepEqual(f.seen.visualInput,input.visualInput);
 const pollInput={...scope,visualInput:input.visualInput},result=await p.poll(pollInput);
 assert.equal(result.status,'completed');assert.equal(verifyExplorationPlan({bindings:f.bindings,input:pollInput,plan:result.plan,token:result.planBinding}),true);
 assert.equal((await p.poll(pollInput)).planBinding,result.planBinding);
 assert.deepEqual(f.counts,{creates:1,reads:2,finishes:1});assert.equal(JSON.stringify(f.record).includes(input.referenceImages[0].data),false);
});

test('manifesto não pode ser removido, vazio, reordenado ou mudado para reutilizar prova',async()=>{
 const f=fixture(),v=visual(),p=f.build();await p.submit({...scope,...v});const result=await p.poll({...scope,visualInput:v.visualInput});
 const reordered=structuredClone(v.visualInput);reordered.entries.reverse().forEach((e,i)=>e.ordinal=i+1);
 const changed=structuredClone(v.visualInput);changed.entries[0].original.sha256='f'.repeat(64);changed.entries[0].transformation='optimized-v1';
 for(const value of [undefined,{version:1,policy:'optimized-v1',entries:[]},reordered,changed]){
  const input={...scope,...(value===undefined?{}:{visualInput:value})};
  assert.equal(verifyExplorationPlan({bindings:f.bindings,input,plan:result.plan,token:result.planBinding}),false);
  assert.equal((await p.poll(input)).status,'unknown');
 }
 assert.equal(f.counts.reads,1);
 const wrong=createExplorationPlannerBindings({secret,source:'default',apiKey:key});
 assert.equal((await f.build({bindings:wrong}).poll({...scope,visualInput:v.visualInput})).status,'unknown');
});

test('bytes ausentes/adulterados e campos visuais sem manifesto não reservam',async()=>{
 const variants=[v=>delete v.referenceImages,v=>v.referenceImages=[],v=>v.referenceImages.reverse(),v=>v.referenceImages[0].data+='AAAA',v=>delete v.visualInput];
 for(const mutate of variants){const f=fixture(),v=visual();mutate(v);assert.equal((await f.build().submit({...scope,...v})).status,'unavailable');assert.equal(f.record,null);assert.equal(f.counts.creates,0);}
});

test('contexto e bytes são congelados antes de await de autorização',async()=>{
 let release;const gate=new Promise(resolve=>{release=resolve;}),f=fixture(),input=structuredClone({...scope,...visual()});
 const original=structuredClone(input),p=f.build({authorize:async()=>{await gate;return true;}}),pending=p.submit(input);
 input.context.idea='Texto alterado';input.visualInput.entries.reverse();input.referenceImages[0].data='AAAA';release();
 assert.equal((await pending).status,'running');assert.equal(f.seen.context.idea,original.context.idea);assert.deepEqual(f.seen.referenceImages,original.referenceImages);
 assert.equal((await p.poll({...scope,visualInput:original.visualInput})).status,'completed');
});

test('unknown visual e replays não criam outra sessão',async()=>{
 const f=fixture(),v=visual(),p=f.build();await p.submit({...scope,...v});f.setObserved({status:'unknown'});
 assert.equal((await p.poll({...scope,visualInput:v.visualInput})).status,'unknown');assert.equal((await p.submit({...scope,...v})).status,'unknown');assert.equal(f.counts.creates,1);
});

test('provider gerenciado envia input_image ordenado sem tools e recusa pacote incompleto',async()=>{
 const calls=[],v=visual(),provider=createManagedExplorationPlanProvider({apiKey:key,fetch:async(url,options)=>{calls.push({url:String(url),...options});return Response.json({id:'sess_visual'});}});
 await provider.create({scope,context,...v});const body=JSON.parse(calls[0].body);
 assert.equal(body.agent.multi_agent.enabled,false);assert.deepEqual(body.agent.tools,[]);assert.equal(body.environment.type,'none');
 assert.deepEqual(body.input[0].content.filter(item=>item.type==='input_image').map(item=>item.image_url),v.referenceImages.map(image=>`data:${image.mime};base64,${image.data}`));
 assert.deepEqual(JSON.parse(body.input[0].content[0].text),{context,visualInput:v.visualInput});
 assert.equal(body.input[0].content[1].text.includes(v.referenceImages[0].id),true);
 await assert.rejects(()=>provider.create({scope,context,visualInput:v.visualInput,referenceImages:[]}));assert.equal(calls.length,1);
});

function candidates(){const v=visual();v.visualInput.version=2;v.visualInput.externalConsent=true;v.visualInput.entries[0].source=null;Object.assign(v.visualInput.entries[1],{inputOrigin:'external',source:{originUrl:'https://www.pinterest.com/pin/synthetic/',board:'behance/advertising'}});return v;}
test('triagem v2 assina o subset com todos uploads e não permite alterar lote ou seleção',async()=>{
 const v=candidates(),f=fixture(),p=f.build(),raw={...plan,version:2,referenceIds:[v.visualInput.entries[0].id]};
 f.setObserved({status:'completed',turnId:'turn_visual',plan:raw});assert.equal((await p.submit({...scope,...v})).status,'running');
 const input={...scope,visualInput:v.visualInput},result=await p.poll(input);assert.equal(result.status,'completed');assert.deepEqual(result.plan.referenceIds,raw.referenceIds);
 assert.equal(verifyExplorationPlan({bindings:f.bindings,input,plan:result.plan,token:result.planBinding}),true);
 assert.equal(verifyExplorationPlan({bindings:f.bindings,input:{...input,batchId:id(99)},plan:result.plan,token:result.planBinding}),false);
 const all=v.visualInput.entries.map(e=>e.id),changed={...result.plan,referenceIds:all};assert.equal(validateCompletedExplorationPlan(changed,context,v.visualInput),true);assert.equal(verifyExplorationPlan({bindings:f.bindings,input,plan:changed,token:result.planBinding}),false);
 assert.equal(validateCompletedExplorationPlan(result.plan,context),false);assert.equal(validateExplorationPlan(raw,context),null);
 for(const referenceIds of [[],all.slice(1),[...all].reverse(),[all[0],id(99)]])assert.equal(validateExplorationPlan({...raw,referenceIds},context,v.visualInput),null);
 assert.equal((await p.poll(input)).status,'completed');assert.deepEqual(f.counts,{creates:1,reads:2,finishes:1});
});
test('omissão de upload ou resultado textual para manifesto v2 não vira plano executável',async()=>{
 for(const bad of [plan,{...plan,version:2,referenceIds:[]}]){const f=fixture(),v=candidates(),p=f.build();f.setObserved({status:'completed',turnId:'turn_visual',plan:bad});await p.submit({...scope,...v});assert.equal((await p.poll({...scope,visualInput:v.visualInput})).status,'failed');assert.equal((await p.submit({...scope,...v})).status,'failed');assert.equal(f.counts.creates,1);}
});
test('provider instrui triagem v2 no mesmo turno sem criar outra sessão de análise',async()=>{
 const calls=[],v=candidates(),provider=createManagedExplorationPlanProvider({apiKey:key,fetch:async(url,options)=>{calls.push(JSON.parse(options.body));return Response.json({id:'sess_triage'});}});
 await provider.create({scope,context,...v});assert.equal(calls.length,1);assert.match(calls[0].agent.instructions,/OBRIGATORIAMENTE/);assert.match(calls[0].agent.instructions,/"version":2/);assert.deepEqual(calls[0].agent.tools,[]);assert.equal(calls[0].input[0].content.filter(c=>c.type==='input_image').length,2);
});
test('o pedido ao provedor distingue texto, uploads v1 e triagem v2 preservando os formatos anteriores',async()=>{
 const bodies=[];
 const provider=createManagedExplorationPlanProvider({apiKey:key,fetch:async(_url,options)=>{
  assert.equal(options.method,'POST');
  bodies.push(JSON.parse(options.body));
  return Response.json({id:'sess_visual'});
 }});
 for(const data of [{},visual(),candidates()])await provider.create({context,...data});
 const [textOnly,uploads,triaged]=bodies.map(body=>body.agent.instructions);
 assert.ok(!textOnly.includes(visualTriageInstructions));
 assert.ok(uploads.includes(visualTriageInstructions));
 assert.ok(triaged.includes(visualTriageInstructions));
 assert.match(textOnly,/"version":1/);assert.match(uploads,/"version":1/);
 assert.ok(!uploads.includes('referenceIds'));
 assert.match(triaged,/"version":2/);
 assert.match(triaged,/local-upload.*external/);
 assert.match(triaged,/ordem do manifesto/);
 for(const body of bodies){
  for(const limit of ['creativePrompt comporta até 4000','composition até 300','contrast até 300','differenceFromOthers até 500']){
   assert.ok(body.agent.instructions.includes(limit));
  }
  assert.ok(body.agent.instructions.includes('Compare os três pares'));
  assert.match(body.agent.instructions,/Skill direcao-visual-de-campanha@1\.2\.0/);
  assert.match(body.agent.instructions,/Skill preparar-prompt-de-arte@1\.1\.0/);
  assert.match(body.agent.instructions,/Skill formatos-instagram@1\.1\.0/);
  assert.match(body.agent.instructions,/antes de escrever o creativePrompt de cada rota/);
  assert.match(body.agent.instructions,/preserve o schema do plano e descreva a composição de uma imagem por item/);
  assert.match(body.agent.instructions,/## Criação/);
  assert.doesNotMatch(body.agent.instructions,/## Edição/);
  assert.deepEqual(body.agent.tools,[]);
  assert.equal(body.agent.multi_agent.enabled,false);
  assert.ok(!body.agent.instructions.includes('referenceReadings'));
 }
});

test('o planejador assina a seleção v2 no limite de contraste e recusa o excedente sem outro POST',async()=>{
 const v=candidates();
 const selected=[v.visualInput.entries[0].id];
 const input={...scope,...v,context:{...context,offerFacts:[{id:'entry',label:'Ingresso',value:'R$ 15',status:'confirmed'}]}};
 for(const length of [300,301]){
  let creates=0;
  const raw={...structuredClone(plan),version:2,referenceIds:selected};
  raw.items[2].contrast='A'.repeat(length);
  const response=path=>{
   if(path.endsWith('/items'))return {has_more:false,data:[{type:'message',role:'assistant',phase:'final_answer',status:'completed',
    turn_id:'turn_visual',content:[{type:'output_text',text:JSON.stringify(raw)}]}]};
   if(path.endsWith('/turns'))return {has_more:false,data:[{id:'turn_visual',session_id:'sess_visual',subagent_id:null,status:'completed'}]};
   return {id:'sess_visual',status:'idle',agent:{tools:[]},required_actions:[]};
  };
  const provider=createManagedExplorationPlanProvider({apiKey:key,fetch:async(url,options)=>{
   if(options.method==='GET')return Response.json(response(new URL(url).pathname));
   assert.equal(options.method,'POST');creates++;
   return Response.json({id:'sess_visual'});
  }});
  const f=fixture(),planner=f.build({provider});
  assert.equal((await planner.submit(input)).status,'running');
  const pollInput={...scope,context:input.context,visualInput:v.visualInput};
  const completed=await planner.poll(pollInput);
  assert.equal(completed.status,length===300?'completed':'failed');
  if(length===300){
   assert.ok(verifyExplorationPlan({bindings:f.bindings,input:pollInput,plan:completed.plan,token:completed.planBinding}));
   assert.deepEqual(completed.plan.referenceIds,selected);
   assert.ok(completed.plan.items.every(item=>item.prompt.includes('Ingresso: R$ 15')));
  }else{assert.equal(completed.planBinding,undefined);}
  assert.equal(creates,1);
 }
});

test('um plano com pixels gerados permanece legível mas não pode iniciar outro envio',async()=>{
 const v=candidates();
 const generatedBytes=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4z8AAAAMBAQDJ/pLvAAAAAElFTkSuQmCC','base64');
 const original={sha256:createHash('sha256').update(generatedBytes).digest('hex'),mime:'image/png',byteLength:generatedBytes.length};
 const generated={...v.visualInput.entries[0],id:id(35),inputOrigin:'generated',source:{projectId:scope.projectId,imageId:id(36)},original,transport:{...original,width:1,height:1}};
 v.visualInput.entries.unshift(generated);
 v.visualInput.entries.forEach((entry,index)=>{entry.ordinal=index+1;});
 v.referenceImages.unshift({id:generated.id,mime:original.mime,data:generatedBytes.toString('base64')});
 const f=fixture();
 const provider=createManagedExplorationPlanProvider({apiKey:key,fetch:async()=>assert.fail('unexpected fetch')});
 await assert.rejects(provider.create({context,...v}),/generated/);
 assert.equal((await f.build().submit({...scope,...v})).status,'unavailable');
 assert.equal(f.record,null);
 const prior=validateExplorationPlan({...plan,version:2,referenceIds:v.visualInput.entries.map(e=>e.id)},context,v.visualInput);
 assert.ok(validateCompletedExplorationPlan(prior,context,v.visualInput));
});
test('extras sem autoridade no servidor não reservam; booleano não é autorização',async()=>{
 for(const authorizeVisualInput of [undefined,async()=>false,async()=>{throw Error('unavailable');}]){const f=fixture(),v=candidates(),p=f.build({authorizeVisualInput});assert.equal((await p.submit({...scope,...v})).status,'unavailable');assert.equal(f.record,null);assert.equal(f.counts.creates,0);}
});
test('autoridade perdida durante reserva bloqueia envio e mantém recibo incerto',async()=>{
 const f=fixture(),v=candidates();let checked=0;const p=f.build({authorizeVisualInput:async()=>++checked===1});assert.equal((await p.submit({...scope,...v})).status,'unknown');assert.equal(checked,2);assert.equal(f.record.state,'starting');assert.equal(f.counts.creates,0);
});
test('revogar admissão de extras não impede GET de plano já vinculado',async()=>{
 const f=fixture(),v=candidates(),raw={...plan,version:2,referenceIds:[v.visualInput.entries[0].id]};f.setObserved({status:'completed',turnId:'turn_visual',plan:raw});await f.build().submit({...scope,...v});
 const p=f.build({authorizeVisualInput:undefined});assert.equal((await p.poll({...scope,visualInput:v.visualInput})).status,'completed');assert.deepEqual(f.counts,{creates:1,reads:1,finishes:1});
});
test('plano textual legado nunca ganha prova visual ao acrescentar manifesto vazio',async()=>{
 const f=fixture(),p=f.build();await p.submit(scope);const result=await p.poll(scope),empty={version:1,policy:'optimized-v1',entries:[]};
 assert.equal(result.status,'completed');
 assert.equal(validateCompletedExplorationPlan(result.plan,context,empty),true,'validação estrutural não atesta a entrada do fornecedor');
 assert.equal(verifyExplorationPlan({bindings:f.bindings,input:{...scope,visualInput:empty},plan:result.plan,token:result.planBinding}),false);
 assert.equal((await p.poll({...scope,visualInput:empty})).status,'unknown');assert.equal(f.counts.creates,1);assert.equal(f.counts.reads,1);
});

function choiceInput(change={}) {
 const {visualInput,referenceImages}=candidates();
 const external={...visualInput.entries[1],id:id(13),ordinal:3,source:{originUrl:'https://www.pinterest.com/pin/third/',board:'ceramics/feed'}};
 visualInput.entries.push(external);
 referenceImages.push({...referenceImages[1],id:external.id});
 const sources=visualInput.entries.map(({id},index)=>({id,aspect:['subject','inspiration','gesture'][index]}));
 const visualChoice={version:3,intent:'process',textMode:'none',vary:'distance',sources,...change};
 return {...scope,context:{...context,idea:'',visualChoice},visualInput,referenceImages};
}

test('v3 exige papéis fechados, uma fonte por ID, âncora na convergência e texto explícito',()=>{
 const {context:empty}=choiceInput();
 const {sources}=empty.visualChoice;
 assert.equal(validateExplorationContext({...context,idea:''}),false);
 assert.equal(validateExplorationContext(empty),true);
 const allOptional=sources.map(s=>({...s,aspect:'inspiration'}));
 for(const change of [
  {version:2},{intent:'offer'},{textMode:'free'},{vary:'toString'},{extra:true},
  {sources:[]},{sources:[sources[0],sources[0]]},{sources:allOptional},
  {sources:[{...sources[0],aspect:'base'}]},{sources:[{...sources[0],id:'1'}]},
  {sources:[{...sources[0],description:'  '}]},
  {vary:'light',sources:[{...sources[0],aspect:'light'}]},
  {vary:'gesture'},{vary:'gesture',sources:allOptional},
  {vary:'explore',sources:allOptional,repair:'hands'},
  ...[null,undefined,'','feet',['hands']].map(repair=>({repair})),
  {approvedText:'Texto solto'},{textMode:'approved'},
  ...['','   ',' frase ','a\nb','a'.repeat(501),key].map(approvedText=>({textMode:'approved',approvedText})),
 ])assert.equal(validateExplorationContext(choiceInput(change).context),false);
 assert.equal(validateExplorationContext(choiceInput({vary:'explore',sources:allOptional}).context),true);
 assert.equal(validateExplorationContext(choiceInput({vary:'explore',repair:'hands'}).context),true);
 assert.equal(validateExplorationContext(choiceInput({textMode:'approved',approvedText:'á'.repeat(500)}).context),true);
});

test('v3 sem manifesto v2 idêntico não reserva, não consulta a sessão nem faz POST direto',async()=>{
 const f=fixture(),planner=f.build();
 let calls=0;
 const provider=createManagedExplorationPlanProvider({apiKey:key,fetch:async()=>{calls++;return Response.json({id:'sess_bad'});}});
 for(const mutate of [
  input=>{delete input.visualInput;delete input.referenceImages;},
  input=>Object.assign(input,visual()),
  input=>input.context.visualChoice.sources.reverse(),
  input=>input.context.visualChoice.sources.pop(),
  input=>{input.context.visualChoice.sources[1].id=id(99);},
  input=>{input.context.visualChoice.vary='gesture';},
  input=>{input.context.visualChoice.repair='texto livre';},
 ]) {
  const input=choiceInput();
  mutate(input);
  assert.equal(validateExplorationInput(input.context,input.visualInput),false);
  assert.equal((await planner.submit(input)).status,'unavailable');
  await assert.rejects(provider.create(input),/invalid visual choice/);
  delete input.referenceImages;
  assert.equal((await planner.poll(input)).status,'unavailable');
 }
 assert.equal(calls,0);
 assert.equal(f.record,null);
 assert.deepEqual(f.counts,{creates:0,reads:0,finishes:0});
});

test('v3 mantém uploads e papéis explícitos mesmo externos, sem repetir uma omissão',async()=>{
 const first=choiceInput();
 const sources=first.context.visualChoice.sources.map((s,index)=>({...s,aspect:['inspiration','colors','gesture'][index]}));
 const input=choiceInput({sources});
 const ids=sources.map(s=>s.id);
 for(const missing of ids){
  const f=fixture(),planner=f.build();
  const bad={...plan,version:2,referenceIds:ids.filter(value=>value!==missing)};
  f.setObserved({status:'completed',turnId:'turn_missing',plan:bad});
  assert.equal((await planner.submit(input)).status,'running');
  assert.equal((await planner.poll({...scope,context:input.context,visualInput:input.visualInput})).status,'failed');
  assert.equal((await planner.submit(input)).status,'failed');
  assert.deepEqual(f.counts,{creates:1,reads:1,finishes:1});
 }
});

test('v3 reindexa anexos, fixa a cena em ordem de posição e aplica só o nível escolhido',()=>{
 const referenceIds=[id(11),id(13)];
 const items=[...plan.items].reverse().map(item=>({...item,composition:'Mesma cena',contrast:'Mesmo contraste'}));
 const raw={version:2,referenceIds,items};
 for(const [vary,levels] of [
  ['distance',['Distância: plano fechado.','Distância: plano médio.','Distância: plano aberto.']],
  ['light',['Luz: frontal.','Luz: lateral.','Luz: contraluz.']],
  ['angle',['Ângulo: de frente.','Ângulo: três quartos.','Ângulo: de perfil.']],
 ]){
  const {context,visualInput}=choiceInput({vary});
  const result=validateExplorationPlan(raw,context,visualInput);
  assert.equal(result.version,2);
  assert.deepEqual(result.items.map(item=>item.differenceFromOthers),levels);
  const scenes=result.items.map((item,index)=>{
   assert.equal(item.creativePrompt,'Direção 1');
   assert.ok(item.prompt.endsWith(levels[index]));
   assert.match(item.prompt,/Mostre o processo em ação/);
   assert.match(item.prompt,/Referência 1: preservar o assunto principal\.\nReferência 2: preservar o gesto\./);
   assert.doesNotMatch(item.prompt,/Referência 3|inspiração|Direção [23]|00000000-/);
   assert.match(item.prompt,/Arte sem texto/);
   return item.prompt.slice(0,-levels[index].length);
  });
  assert.equal(new Set(scenes).size,1);
  assert.equal(validateCompletedExplorationPlan(result,context,visualInput),true);
  assert.equal(validateCompletedExplorationPlan(result,context),false);
  assert.equal(validateCompletedExplorationPlan({...result,referenceIds:[id(11)]},context,visualInput),false);
  const tampered=structuredClone(result);
  tampered.items[1].prompt=result.items[2].prompt;
  assert.equal(validateCompletedExplorationPlan(tampered,context,visualInput),false);
 }
});

function gestureInput() {
 const sources=choiceInput().context.visualChoice.sources.map((s,index)=>({...s,aspect:['colors','inspiration','subject'][index]}));
 return choiceInput({vary:'gesture',repair:'hands',sources});
}

test('v3 conserva a cena, compila os três gestos do planejador e vincula a correção de mãos',async()=>{
 const input=gestureInput();
 const gestures=['Alise o bordo.','Abra o sulco.','Apare a borda.'];
 const items=plan.items.map((item,i)=>({...item,differenceFromOthers:gestures[i]})).reverse();
 const raw={version:2,referenceIds:[id(11),id(13)],items};
 const f=fixture(),planner=f.build();
 f.setObserved({status:'completed',turnId:'turn_gesture',plan:raw});
 assert.equal((await planner.submit(input)).status,'running');
 const pollInput={...scope,context:input.context,visualInput:input.visualInput};
 const result=await planner.poll(pollInput);
 assert.equal(result.status,'completed');
 for(const [i,item] of result.plan.items.entries()){
  assert.equal(item.creativePrompt,'Direção 1');
  assert.equal(item.differenceFromOthers,gestures[i]);
  assert.ok(item.prompt.includes(`Varie apenas o gesto: ${gestures[i]}`));
  assert.equal(gestures.filter(g=>item.prompt.includes(g)).length,1);
  assert.match(item.prompt,/Referência 2: preservar o assunto principal/);
  assert.match(item.prompt,/Mãos com anatomia natural/);
  assert.match(item.prompt,/Arte sem texto/);
 }
 const verify=(input,plan)=>verifyExplorationPlan({bindings:f.bindings,input,plan,token:result.planBinding});
 assert.ok(verify(pollInput,result.plan));
 const swapped=structuredClone(result.plan);
 swapped.items[1].differenceFromOthers=gestures[0];
 assert.equal(validateCompletedExplorationPlan(swapped,input.context,input.visualInput),false);
 const repeated=structuredClone(raw);
 repeated.items[0].differenceFromOthers='  ABRA    o sulco. ';
 assert.equal(validateExplorationPlan(repeated,input.context,input.visualInput),null);
 for(const position of [0,1,2.5,4,'3',null]){
  const malformed=structuredClone(raw);
  malformed.items[0].position=position;
  assert.equal(validateExplorationPlan(malformed,input.context,input.visualInput),null);
 }
 const missing={...raw,referenceIds:[id(11)]};
 assert.equal(validateExplorationPlan(missing,input.context,input.visualInput),null);
 const changed=structuredClone(pollInput);
 delete changed.context.visualChoice.repair;
 const uncorrected=validateExplorationPlan(raw,changed.context,changed.visualInput);
 assert.doesNotMatch(uncorrected.items[0].prompt,/Mãos/);
 assert.equal(validateCompletedExplorationPlan(result.plan,changed.context,changed.visualInput),false);
 assert.equal(verify(changed,uncorrected),false);
 assert.equal((await planner.poll(changed)).status,'unknown');
 assert.deepEqual(f.counts,{creates:1,reads:1,finishes:1});
});

test('v3 planeja os gestos a partir dos pixels sem pedir texto nem fixar o eixo variável',async()=>{
 const calls=[];
 const provider=createManagedExplorationPlanProvider({apiKey:key,fetch:async(_url,options)=>{
  calls.push(JSON.parse(options.body));return Response.json({id:'sess_gesture'});
 }});
 const input=gestureInput();
 await provider.create(input);
 assert.equal(calls.length,1);
 const {agent,input:[{content}]}=calls[0];
 assert.deepEqual(JSON.parse(content[0].text).context,input.context);
 assert.match(content[5].text,/external.*preservar o assunto principal/);
 assert.equal(content[6].type,'input_image');
 assert.ok(agent.instructions.includes(visualTriageInstructions));
 assert.match(agent.instructions,/três gestos distintos/);
 // Regression from a real selection: a line, a circle and dots on the
 // same piece were three different results of almost the same hand pose.
 assert.match(agent.instructions,/silhueta da mão/);
 assert.match(agent.instructions,/Esconda mentalmente o resultado/);
 assert.match(agent.instructions,/preserve as marcas existentes/);
 assert.match(agent.instructions,/fora da cena-base/);
 assert.doesNotMatch(agent.instructions,/ferramentas constantes|1024 ?[×x] ?1280/);
 assert.match(agent.instructions,/differenceFromOthers.*contato/);
 assert.match(agent.instructions,/mãos/);
 assert.doesNotMatch(agent.instructions,/Mantenha assunto, gesto|Explore três ideias|aplica o nível/);
 assert.deepEqual(agent.tools,[]);
});

test('v3 permite pedir anatomia natural sem substituir uma variação de distância ou um gesto fixo',()=>{
 const {context,visualInput}=choiceInput({repair:'hands'});
 const raw={...plan,version:2,referenceIds:[id(11),id(13)]};
 const result=validateExplorationPlan(raw,context,visualInput);
 assert.ok(validateCompletedExplorationPlan(result,context,visualInput));
 for(const item of result.items){
  assert.match(item.prompt,/preservar o gesto/);
  assert.match(item.prompt,/Mãos com anatomia natural/);
  assert.match(item.prompt,/Distância: plano/);
  assert.doesNotMatch(item.prompt,/Varie apenas o gesto/);
 }
});

test('v3 exploração conserva três rotas distintas e separa texto aprovado de fatos',async()=>{
 const input=choiceInput({intent:'invite',vary:'explore',textMode:'approved',approvedText:'Vem fazer "comigo"?'});
 input.context.offerFacts=[
  {id:'local',label:'Cidade',value:'Recife',status:'confirmed'},
  {id:'price',label:'Valor',value:'R$ 70',status:'pending'},
  {id:'day',label:'Dia',value:'sexta',status:'omitted'},
 ];
 const referenceIds=[id(11),id(12),id(13)],raw={...plan,version:2,referenceIds};
 assert.equal(validateExplorationPlan({...raw,items:raw.items.map(item=>({...item,composition:'igual'}))},input.context,input.visualInput),null);
 const f=fixture(),planner=f.build();
 f.setObserved({status:'completed',turnId:'turn_variants',plan:raw});
 assert.equal((await planner.submit(input)).status,'running');
 assert.deepEqual(f.seen.context.offerFacts,[input.context.offerFacts[0]]);
 const pollInput={...scope,context:input.context,visualInput:input.visualInput};
 const result=await planner.poll(pollInput);
 assert.equal(result.status,'completed');
 for(const item of result.plan.items){
  assert.ok(item.prompt.startsWith(`Direção ${item.position}\n`));
  assert.match(item.prompt,/Convide a participar/);
  assert.match(item.prompt,/Referência 2: usar apenas como inspiração/);
  assert.match(item.prompt,/Cidade: Recife/);
  assert.match(item.prompt,/Único texto autorizado na arte, reproduza literalmente: "Vem fazer "comigo"\?"/);
  assert.doesNotMatch(item.prompt,/R\$ 70|sexta|Arte sem texto/);
 }
 const verify=input=>verifyExplorationPlan({bindings:f.bindings,input,plan:result.plan,token:result.planBinding});
 assert.ok(verify(pollInput));
 for(const change of [{approvedText:'Outra frase'},{intent:'show'},{vary:'angle'}]){
  const changed=structuredClone(pollInput);
  Object.assign(changed.context.visualChoice,change);
  assert.equal(verify(changed),false);
  assert.equal((await planner.poll(changed)).status,'unknown');
 }
 assert.deepEqual(f.counts,{creates:1,reads:1,finishes:1});
});

test('provider v3 descreve papéis junto aos pixels sem impor manchete nem outro eixo',async()=>{
 const calls=[];
 const provider=createManagedExplorationPlanProvider({apiKey:key,fetch:async(url,options)=>{
  calls.push(JSON.parse(options.body));return Response.json({id:'sess_choice'});
 }});
 const input=choiceInput();
 input.context.postFormat='story';
 await provider.create(input);
 await provider.create(choiceInput({intent:'show',vary:'explore',textMode:'approved',approvedText:'Minha frase'}));
 assert.equal(calls.length,2);
 const [silent,approved]=calls;
 const instructions=silent.agent.instructions;
 assert.match(instructions,/"version":2/);
 assert.match(instructions,/story 9:16/);
 assert.match(instructions,/Arte sem texto/);
 assert.match(instructions,/Posição 3\. Distância: plano aberto/);
 assert.doesNotMatch(instructions,/manchete|on-image-copy|diversidade real de ângulo/i);
 assert.match(silent.input[0].content[1].text,/preservar o assunto principal/);
 assert.match(silent.input[0].content[3].text,/usar apenas como inspiração/);
 assert.match(silent.input[0].content[5].text,/preservar o gesto/);
 assert.deepEqual(silent.agent.tools,[]);
 assert.equal(silent.agent.multi_agent.enabled,false);
 assert.match(approved.agent.instructions,/approvedText/);
 assert.match(approved.agent.instructions,/Explore três ideias/);
 assert.doesNotMatch(approved.agent.instructions,/Minha frase|Convergência/);
 assert.match(approved.input[0].content[0].text,/Minha frase/);
});

function textRefinement() {
 const selected=choiceInput();
 selected.visualInput.entries=[];
 selected.visualInput.externalConsent=false;
 selected.referenceImages=[];
 selected.context.visualChoice.sources=[
  {id:id(20),aspect:'subject',description:'Prato raso de terracota com borda larga e ramo inciso.'},
  {id:id(21),aspect:'gesture',description:'Uma mão inclina a esteca no sulco e levanta uma rebarba.'},
 ];
 return selected;
}

test('B e E01 entram como escolhas textuais, sem arquivos, identificadores nem nova leitura visual',async()=>{
 const input=textRefinement(),calls=[];
 const provider=createManagedExplorationPlanProvider({apiKey:key,spendLimitCents:10,fetch:async(_url,options)=>{
  calls.push(JSON.parse(options.body));return Response.json({id:'sess_text'});
 }});
 await provider.create(input);
 const [body]=calls;
 assert.equal(calls.length,1);
 assert.deepEqual(body.spend_control,{limit:10});
 assert.deepEqual(body.input[0].content.map(c=>c.type),['input_text']);
 const data=JSON.parse(body.input[0].content[0].text);
 assert.deepEqual(data.context.visualChoice.sources,input.context.visualChoice.sources.map(({aspect,description})=>({aspect,description})));
 assert.deepEqual(data.visualInput.entries,[]);
 assert.doesNotMatch(JSON.stringify(body),/00000000-|input_image|image_url|base64/);
 assert.match(body.agent.instructions,/referenceIds.*\[\]/);
 assert.match(body.agent.instructions,/apenas o aspecto/);
 assert.match(body.agent.instructions,/composition registre o assunto.*contrast inclua o gesto/);
 assert.match(body.agent.instructions,/geometria, quantidade.*alinhamento da ferramenta/);
 assert.doesNotMatch(body.agent.instructions,/Examine os pixels|Quando receber pixels/);
 const f=fixture(),p=f.build();
 f.setObserved({status:'completed',turnId:'turn_distance',plan:{...plan,version:2,referenceIds:[],items:plan.items.map(i=>({...i,creativePrompt:'Prato de terracota. A ponta da esteca ergue a rebarba.'}))}});
 assert.equal((await p.submit(input)).status,'running');
 const poll={...input,referenceImages:undefined},out=await p.poll(poll);
 assert.equal(out.status,'completed');
 assert.deepEqual(out.plan.referenceIds,[]);
 assert.match(out.plan.items[0].prompt,/detalhe principal/);
 assert.match(out.plan.items[1].prompt,/assunto por inteiro/);
 assert.match(out.plan.items[2].prompt,/menos da metade/);
 assert.deepEqual(out.plan.items.map(i=>i.differenceFromOthers),['Distância: plano fechado.','Distância: plano médio.','Distância: plano aberto.']);
 for(const item of out.plan.items){
  assert.match(item.prompt,/terracota.*esteca/);
  assert.doesNotMatch(item.prompt,/Referência|00000000-/i);
 }
 const verify=()=>verifyExplorationPlan({input:poll,plan:out.plan,bindings:f.bindings,token:out.planBinding});
 assert.equal(verify(),true);
 poll.context.visualChoice.sources[1].description='Outro gesto.';
 assert.equal(verify(),false);
 assert.equal((await p.poll(poll)).status,'unknown');
 assert.equal(f.counts.creates,1);
});

test('fontes textuais intercaladas não mudam o papel nem a ordem dos originais',async()=>{
 const v=candidates(),input=textRefinement();
 input.context.visualChoice.sources.splice(1,0,{id:id(11),aspect:'colors'});
 input.context.visualChoice.sources.push({id:id(12),aspect:'light'});
 Object.assign(input,v);
 const calls=[];
 const provider=createManagedExplorationPlanProvider({apiKey:key,fetch:async(_url,options)=>{
  calls.push(JSON.parse(options.body));return Response.json({id:'sess_mixed'});
 }});
 await provider.create(input);
 const content=calls[0].input[0].content;
 assert.match(content[1].text,/paleta de cores/);
 assert.match(content[3].text,/iluminação/);
 assert.equal(content.filter(i=>i.type==='input_image').length,2);
 assert.ok(!JSON.stringify(content).includes(id(20)));
 const raw={...plan,version:2,referenceIds:[id(11),id(12)]};
 const built=validateExplorationPlan(raw,input.context,input.visualInput);
 assert.match(built.items[0].prompt,/Referência 1: preservar a paleta de cores.*\nReferência 2: preservar a iluminação/);
 assert.equal(validateExplorationPlan({...raw,referenceIds:[id(11)]},input.context,input.visualInput),null);
 input.context.visualChoice.sources[1].description='Um upload não pode virar texto e manter o arquivo.';
 assert.equal(validateExplorationInput(input.context,input.visualInput),false);
});

test('descrição inválida, mídia disfarçada ou arquivo excedente não chegam à reserva',async()=>{
 for(const description of [undefined,null,'','x'.repeat(1201),'a\nb','https://cdn.test/file','data:image/png;base64,abc',bytes.toString('base64'),id(8)]){
  const input=textRefinement(),f=fixture();
  input.context.visualChoice.sources[0].description=description;
  assert.equal((await f.build().submit(input)).status,'unavailable');
  assert.equal(f.record,null);
 }
 const input=textRefinement(),f=fixture();
 input.referenceImages=visual().referenceImages;
 assert.equal((await f.build().submit(input)).status,'unavailable');
 assert.equal(f.record,null);
 const raw={...plan,version:2,referenceIds:[],items:plan.items.map(i=>({...i,creativePrompt:'Como na referência 2.'}))};
 assert.equal(validateExplorationPlan(raw,input.context,input.visualInput),null);
});
