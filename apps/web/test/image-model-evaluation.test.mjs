import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createHash, randomUUID} from 'node:crypto';
import sharp from 'sharp';
import {validateExplorationPlan} from '@compor/agents-api/exploration-plan-contract';
import {mkdtemp,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {privateEvaluationRound} from '../lib/image-evaluation-round.ts';
import {describeImageTrial,runImageModelEvaluation} from '../lib/image-model-evaluation.ts';

const origin='https://app.test',service='https://compor.test';
const api={openrouter:'sk-or-v1-'+'X'.repeat(32),gemini:'AIza'+'Y'.repeat(35)};
const solid=async(width,height)=>sharp({create:{width,height,channels:3,background:'#284fde'}}).png().toBuffer();
const bytes=await solid(512,640);
const descriptor={mime:'image/png',byteLength:bytes.length,sha256:createHash('sha256').update(bytes).digest('hex')};
const id=randomUUID(),projectId=randomUUID();
const referenceImages=[{id,mime:'image/png',data:bytes.toString('base64')}];
const visualInput={version:2,policy:'optimized-v1',externalConsent:false,entries:[
  {id,ordinal:1,role:'reference',inputOrigin:'local-upload',source:null,original:descriptor,transport:{...descriptor,width:512,height:640},transformation:'none'},
]};
const context={idea:'',offer:'',audience:'',goal:'',direction:'',accepted:[],rejected:[],feedback:[],offerFacts:[],
  visualChoice:{version:3,intent:'process',textMode:'none',sources:[{id,aspect:'gesture'}],vary:'distance'}};
const plan=validateExplorationPlan({version:2,referenceIds:[id],items:[1,2,3].map(position=>({
  position,creativePrompt:'Mãos modelam o barro no torno.',differenceFromOthers:'Distância',composition:'Gesto',contrast:'Barro claro sobre azul',
}))},context,visualInput);
const setup=(profile='muse')=>{
  const calls=[],reserved=new Set();
  const request=new Request(origin+'/internal',{method:'POST',headers:{origin}});
  const input={projectId,profile,requestId:randomUUID(),position:2,context,plan,visualInput,referenceImages};
  const provider=profile==='gemini'?'gemini':'openrouter';
  const deps={
    appOrigin:origin,service,env:{COMPOR_IMAGE_EVALUATION_ENABLED:'true',SUPABASE_SERVER_KEY:'sb_secret_'+'x'.repeat(36)},
    resolveActor:async()=>({userId:randomUUID(),token:'user-test'}),
    ownsProject:async(_actor,project)=>project===projectId,
    reserveTrial:async(_actor,receipt)=>{
      calls.push(['reserve',receipt]);
      if(reserved.has(receipt.requestId))return false;
      reserved.add(receipt.requestId);return true;
    },
    fetch:async url=>{calls.push(['vault',String(url)]);return Response.json(api[provider]);},
    providerFetch:async (url,options)=>{
      calls.push(['operator',String(url),new Headers(options.headers),JSON.parse(options.body)]);
      if(provider==='gemini')return Response.json({status:'completed',steps:[{type:'model_output',content:[
        {type:'image',mime_type:'image/png',data:(await solid(895,1120)).toString('base64')},
      ]}]});
      return Response.json({data:[{media_type:'image/png',b64_json:(await solid(896,1120)).toString('base64')}]},
        {headers:{'x-provider-name':{muse:'Meta',flux:'Black Forest Labs',seedream:'Seed'}[profile]}});
    },
    finishTrial:async(receipt,result)=>{calls.push(['finish',receipt,result.status]);},
  };
  return {request,input,deps,calls};
};

for(const profile of ['muse','flux','seedream','gemini'])test('reserva V3 e chave isolada para '+profile,async()=>{
  const {request,input,deps,calls}=setup(profile);
  const output=await runImageModelEvaluation(request,input,deps);
  assert.equal(output.status,'completed');
  assert.deepEqual(calls.map(item=>item[0]),['reserve','vault','operator','finish']);
  const [,url,headers,body]=calls[2];
  assert.deepEqual(calls[0][1],calls[3][1]);
  assert.match(calls[0][1].digest,/^[a-f0-9]{64}$/);
  assert.equal(calls[1][1],service+'/rest/v1/rpc/compor_evaluation_'+output.provider+'_key');
  assert.equal(new URL(url).hostname,profile==='gemini'?'generativelanguage.googleapis.com':'openrouter.ai');
  assert.equal(headers.get('authorization'),profile==='gemini'?null:'Bearer '+api.openrouter);
  assert.equal(headers.get('x-goog-api-key'),profile==='gemini'?api.gemini:null);
  assert.equal(body.prompt??body.input[0].text,plan.items[1].prompt);
  assert.equal(JSON.stringify(body).includes(referenceImages[0].data),true);
  assert.equal(JSON.stringify([output,calls[0][1]]).includes(api[output.provider]),false);
  assert.equal((await runImageModelEvaluation(request,input,deps)).status,'invalid_request');
  assert.equal(calls.filter(([kind])=>kind==='operator').length,1);
});

for(const profile of ['muse','flux','seedream','gemini'])test('B e E01 seguem apenas como texto para '+profile,async()=>{
  const {request,input,deps,calls}=setup(profile);
  const sources=[{id:randomUUID(),aspect:'subject',description:'Prato assimétrico de terracota.'},
    {id:randomUUID(),aspect:'gesture',description:'Esteca inclinada abrindo o sulco.'}];
  input.context={...context,visualChoice:{...context.visualChoice,sources}};
  input.visualInput={...visualInput,entries:[]};
  input.referenceImages=[];
  input.plan=validateExplorationPlan({version:2,referenceIds:[],items:plan.items.map(({prompt,...item})=>item)},input.context,input.visualInput);
  assert.equal((await runImageModelEvaluation(request,input,deps)).status,'completed');
  assert.deepEqual(calls.map(item=>item[0]),['reserve','vault','operator','finish']);
  const body=calls[2][3];
  assert.equal(body.prompt??body.input[0].text,input.plan.items[1].prompt);
  assert.equal('input_references' in body,false);
  if(profile==='gemini')assert.deepEqual(body.input.map(item=>item.type),['text']);
  assert.ok(!sources.some(source=>JSON.stringify(body).includes(source.id)));
});

test('recusa a imagem gerada de um plano antigo antes de qualquer reserva',async()=>{
  const {request,input,deps,calls}=setup();
  input.visualInput={...visualInput,entries:[{...visualInput.entries[0],inputOrigin:'generated',source:{projectId,imageId:randomUUID()}}]};
  assert.equal(describeImageTrial(input),null);
  assert.equal((await runImageModelEvaluation(request,input,deps)).status,'invalid_request');
  assert.deepEqual(calls,[]);
});

test('bloqueia troca de prompt ou anexo e recusa de orçamento antes da chave',async()=>{
  const {request,input,deps,calls}=setup();
  for(const change of [{profile:'unsupported'},{position:4},{referenceImages:[]},{plan:{...plan,items:plan.items.map(i=>({...i,prompt:'alterado'}))}}]){
    assert.equal((await runImageModelEvaluation(request,{...input,...change},deps)).status,'invalid_request');
  }
  assert.equal((await runImageModelEvaluation(request,input,{...deps,reserveTrial:async()=>false})).status,'invalid_request');
  assert.deepEqual(calls,[]);
});

test('perda de resposta preserva a reserva e termina sem fallback',async()=>{
  const {request,input,deps,calls}=setup();
  let dispatches=0;
  deps.providerFetch=async()=>{dispatches++;throw Error('transport');};
  const result=await runImageModelEvaluation(request,input,deps);
  assert.deepEqual(result,{status:'unknown',retryAutomatically:false});
  assert.equal(calls.at(-1)[2],'unknown');
  assert.equal(dispatches,1);
});

async function roundFixture(t){
  const temp=await mkdtemp(join(tmpdir(),'compor-evaluation-'));
  t.after(()=>rm(temp,{recursive:true,force:true}));
  const directory=join(temp,'private');
  const {request,input,deps,calls}=setup();
  const {input:other,deps:otherDeps}=setup('flux');
  const actor={userId:randomUUID(),token:'test-token'};
  const grant={
    userId:actor.userId,projectId,controlDigest:describeImageTrial(input).controlDigest,
    control:{model:'gpt-image-2.6-flare',imageId:randomUUID(),status:'completed',reviewed:true,maxMicroUsd:600000},
    trials:[input,other].map(item=>({
      profile:item.profile,requestId:item.requestId,digest:describeImageTrial(item).digest,maxMicroUsd:1200000,
    })),
  };
  const send=(raw,providerFetch=raw===input?deps.providerFetch:otherDeps.providerFetch)=>
    runImageModelEvaluation(request,raw,{
      ...deps,resolveActor:async()=>actor,providerFetch,...privateEvaluationRound(directory,async()=>grant),
    });
  return {directory,grant,input,other,send,calls};
}
test('uma rodada privada só avança com Flare avaliado, teto agregado e reserva exclusiva mesmo após reabrir',async t=>{
  const {directory,grant,input,other,send,calls}=await roundFixture(t);
  grant.control.reviewed=false;
  assert.equal((await send(input)).status,'invalid_request');
  grant.control.reviewed=true;
  grant.control.maxMicroUsd++;
  assert.equal((await send(input)).status,'invalid_request');
  grant.control.maxMicroUsd--;
  assert.equal((await send(other)).status,'invalid_request');
  assert.equal((await send({...input,position:1})).status,'invalid_request');
  assert.equal(calls.length,0);
  const results=await Promise.all([send(input),send(input)]);
  assert.deepEqual(results.map(r=>r.status).sort(),['completed','invalid_request']);
  assert.equal((await readFile(join(directory,'0.png'))).toString('base64'),results.find(r=>r.status==='completed').imageBase64);
  const receipt=JSON.parse(await readFile(join(directory,'0.json'),'utf8'));
  assert.equal(receipt.usage.costUsd,null);
  assert.ok(receipt.elapsedMs>=0);
  grant.control.maxMicroUsd--;
  assert.equal((await send(other)).status,'invalid_request');
  grant.control.maxMicroUsd++;
  assert.equal((await send(other)).status,'completed');
  assert.equal((await send(other)).status,'invalid_request');
  assert.equal((await send(input)).status,'invalid_request');
  assert.equal(calls.filter(([kind])=>kind==='vault').length,2);
});
test('resposta incerta persiste, bloqueia o próximo perfil e não permite repetir com outro ID',async t=>{
  const {directory,grant,input,other,send,calls}=await roundFixture(t);
  assert.equal((await send(input,async()=>{throw Error('transport');})).status,'unknown');
  assert.equal(JSON.parse(await readFile(join(directory,'0.json'),'utf8')).status,'unknown');
  assert.equal((await send(other)).status,'invalid_request');
  grant.trials[0].requestId=randomUUID();
  assert.equal((await send({...input,requestId:grant.trials[0].requestId})).status,'invalid_request');
  assert.equal(calls.length,1);
});
