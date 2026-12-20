import test from 'node:test';
import assert from 'node:assert/strict';
import {createParallelDispatcher} from '../lib/parallel-exploration-dispatch.ts';
import {createExplorationBatchRoute} from '../lib/exploration-batch-route.ts';
import {createExplorationRecoveryStatusRoute} from '../lib/exploration-recovery-status-route.ts';
import {validateExplorationPlan} from '@compor/agents-api/exploration-plan-contract';

const id=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const context={idea:'Oficina',offer:'',audience:'',goal:'',direction:'',offerFacts:[],accepted:[],rejected:[],feedback:[]};
const plan=validateExplorationPlan({version:1,items:[1,2,3].map(position=>({
  position,creativePrompt:'ideia '+position,composition:'composição '+position,contrast:'contraste '+position,differenceFromOthers:'diferença '+position,
}))},context);
const input={
  version:1,userId:id(1),projectId:id(2),batchId:id(3),conversationId:id(4),planRequestId:id(5),
  credentialSource:'default',intentId:id(9),expectedEpoch:0,planSubmitted:false,revocationRequested:false,
  imageIds:[id(6),id(7),id(8)],context,plan:null,stage:'planning',revision:0,
};
const origin='https://local.example';
const access={appOrigin:origin,resolveActor:async()=>({userId:id(1),token:'synthetic'}),ownsProject:async()=>true};
const receipt={
  projectId:input.projectId,batchId:input.batchId,pieceId:input.conversationId,state:'completed',
  completedAt:null,nextAt:null,closedAt:null,
  images:input.imageIds.map((requestId,index)=>({
    requestId,position:index+1,ordinal:index+1,status:'completed',revision:2,replacesImageId:null,
  })),
};

function fixture(mode){
  let value;
  const store={
    async createBeforePlanning(preparation){value=preparation;return value;},
    async updatePreparation(userId,revision,operation){
      value={...value,revision:revision+1,...(operation.kind==='planned'?{stage:'planned',plan}:{})};
      return value;
    },
    async prepareExecution(){value={...value,stage:'executing'};return value;},
    async load(){return {revision:0,progress:{children:receipt.images}};},
    async update(){return this.load();},
  };
  const counts={ms:0,submits:0,polls:0,commands:0,reads:0,reservations:0,generated:0,observations:0};
  const execute=createExplorationBatchRoute({
    ...access,verifyPlan:async()=>mode!=='refused',intentSecret:()=> 'a'.repeat(64),
    intentState:async()=>({state:'active',epoch:1,revocationEpoch:null}),
    store:{reserveBatch:async()=>{counts.reservations++;return {state:'busy',isNew:false};}},
    generate:async()=>{counts.generated++;},
  });
  const status=createExplorationRecoveryStatusRoute({...access,getBatch:async()=>mode==='race'&&counts.reads>1?receipt:null});
  const request=(path,options,headers={})=>new Request(origin+path,{...options,headers:{...options.headers,origin,...headers}});
  const entered=Promise.withResolvers(),late=Promise.withResolvers();
  const fetchApi=async(path,options)=>{
    if(mode==='hung-intent'&&path.endsWith('/intent')){entered.resolve(options.signal);return late.promise;}
    if(path.endsWith('/intent'))return Response.json({status:'created',epoch:1});
    if(path.endsWith('/plan')){
      const submit=JSON.parse(options.body).op==='submit';
      if(submit){counts.submits++;counts.submitSignal=options.signal;}else counts.polls++;
      if(mode==='hung-submit'&&submit){entered.resolve(options.signal);return late.promise;}
      if(mode==='hung-plan'&&!submit){entered.resolve(options.signal);return new Promise(()=>{});}
      return Response.json(submit||mode==='running'
        ?{status:'running',requestId:input.planRequestId,retryAutomatically:false}
        :{status:'completed',requestId:input.planRequestId,batchId:input.batchId,plan,planBinding:'synthetic',retryAutomatically:false});
    }
    if(path.endsWith('/execute')){
      counts.commands++;
      counts.commandSignal=options.signal;
      if(mode==='mismatch')return Response.json({status:'busy',batchId:id(71),retryAutomatically:false},{status:409});
      if(mode==='race'||mode==='hung-status')return new Promise(()=>{});
      return execute.post(request(path,options,{'x-compor-openai-key':'sk-'+'x'.repeat(32)}));
    }
    if(path.endsWith('/status')){
      counts.reads++;
      if(mode==='hung-status'){entered.resolve(options.signal);return new Promise(()=>{});}
      return status.batch(request(path,options));
    }
    throw Error('unexpected request');
  };
  const dispatcher=createParallelDispatcher({
    store,fetchApi,allowed:()=>true,visible:()=>true,canInspect:()=>counts.reads<201,
    beforePlan:mode==='hung-resume'?(_value,signal)=>{entered.resolve(signal);return late.promise;}:undefined,
    onPlanning:()=>{},onSnapshot:()=>{counts.observations++;},onUnavailable:()=>{},
    now:()=>counts.ms,sleep:async ms=>{counts.ms+=ms;},
  });
  return {dispatcher,start:()=>dispatcher.start(input,''),counts,entered:entered.promise,reply:late.resolve,stage:()=>value.stage};
}

for(const mode of ['refused','busy'])test('reconcilia recusa e ausência após a resposta de execute, sem repetir '+mode,async()=>{
  const f=fixture(mode);
  await assert.rejects(f.start(),error=>error.reason===mode);
  assert.equal(f.counts.submits,1);
  assert.equal(f.counts.commands,1);
  assert.equal(f.counts.reservations,mode==='refused'?0:1);
  assert.equal(f.counts.generated,0);
  assert.ok(f.counts.reads>=2&&f.counts.reads<5);
  assert.equal(f.stage(),'executing');
});

test('ausência antes da resposta de execute não interrompe lote válido',async()=>{
  const f=fixture('race');
  await f.start();
  assert.equal(f.counts.observations,1);
  assert.equal(f.counts.commands,1);
  assert.equal(f.counts.reads,2);
});

for(const mode of ['running','mismatch'])test('prazo absoluto para '+mode+' não vira autorização de repetir',async()=>{
  const f=fixture(mode);
  await assert.rejects(f.start(),error=>error.reason==='timeout');
  assert.equal(f.counts.ms,mode==='running'?120000:123000);
  assert.equal(f.counts.commands,mode==='running'?0:1);
  assert.equal(f.counts.submits,1);
  assert.equal(f.stage(),mode==='running'?'planning':'executing');
});

for(const mode of ['hung-plan','hung-status'])test('prazo interrompe só leitura pendurada em '+mode,async t=>{
  t.mock.timers.enable({apis:['setTimeout']});
  const f=fixture(mode);
  const result=assert.rejects(f.start(),error=>error.reason==='timeout');
  const signal=await f.entered;
  t.mock.timers.tick(120000);
  await result;
  assert.equal(signal.aborted,true);
  assert.equal(f.counts.submitSignal.aborted,false);
  if(mode==='hung-status')assert.equal(f.counts.commandSignal.aborted,false);
  assert.equal(f.counts.submits,1);
  assert.equal(f.counts.commands,mode==='hung-status'?1:0);
});

for(const mode of ['hung-intent','hung-resume','hung-submit'])test('resposta tardia não avança o despacho após o prazo em '+mode,async t=>{
  t.mock.timers.enable({apis:['setTimeout']});
  const f=fixture(mode);
  const result=assert.rejects(f.start(),error=>error.reason==='timeout');
  const signal=await f.entered;
  t.mock.timers.tick(120000);
  await result;
  assert.equal(signal.aborted,false);
  const pending=f.dispatcher.pendingCommand;
  assert.ok(pending instanceof Promise);
  f.reply(mode==='hung-resume'?undefined:Response.json(mode==='hung-intent'?{status:'created',epoch:1}:
    {status:'completed',requestId:input.planRequestId,batchId:input.batchId,plan,planBinding:'synthetic',retryAutomatically:false}));
  await pending;
  assert.equal(f.dispatcher.pendingCommand,undefined);
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(f.counts.submits,mode==='hung-submit'?1:0);
  assert.equal(f.counts.commands,0);
  assert.equal(f.stage(),'planning');
});
