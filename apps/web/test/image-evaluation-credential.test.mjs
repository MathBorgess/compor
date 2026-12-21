import test from 'node:test';
import assert from 'node:assert/strict';
import {resolveImageEvaluationCredential as resolve} from '../lib/image-evaluation-credential.ts';

const appOrigin='https://compor.test';
const service='https://vault.test';
const actor={userId:'00000000-0000-4000-8000-000000000001',token:'user-session'};
const scope={projectId:'00000000-0000-4000-8000-000000000002',requestId:'00000000-0000-4000-8000-000000000003',provider:'openrouter'};
const serverKey='sb_secret_'+'synthetic-server-'.repeat(2);
const jwt=role=>['e30',Buffer.from(JSON.stringify({role})).toString('base64url'),'synthetic'].join('.');
const router='sk-or-v1-'+'synthetic-router-'.repeat(2);
const gemini='AIza'+'synthetic-gemini-'.repeat(2);
const env={COMPOR_IMAGE_EVALUATION_ENABLED:'true',SUPABASE_SERVER_KEY:serverKey};
const request=(init={})=>new Request(appOrigin+'/internal/evaluation',{method:'POST',headers:{origin:appOrigin},...init});

function fixture(){
  const calls=[];
  const deps={
    appOrigin,service,env,
    resolveActor:async()=>{calls.push('session');return actor;},
    ownsProject:async(who,id)=>{calls.push(['ownership',who,id]);return true;},
    authorizeEvaluation:async(who,input)=>{calls.push(['permission',who,input]);return true;},
    fetch:async(url,options)=>{
      calls.push({url:String(url),options});
      return Response.json(url.pathname.endsWith('_gemini_key')?gemini:router);
    },
  };
  return {deps,calls};
}

test('somente uma avaliação autorizada no projeto consulta a RPC fixa do provedor escolhido',async()=>{
  for(const [provider,expected] of [['openrouter',router],['gemini',gemini]]){
    const {deps,calls}=fixture(),input={...scope,provider};
    assert.equal(await resolve(request(),input,deps),expected);
    assert.equal(calls.length,4);
    assert.deepEqual(calls.slice(0,3),['session',['ownership',actor,scope.projectId],['permission',actor,input]]);
    const {url,options}=calls[3];
    assert.equal(url,service+'/rest/v1/rpc/compor_evaluation_'+provider+'_key');
    assert.deepEqual(options.headers,{apikey:serverKey,'content-type':'application/json'});
    assert.equal(options.method,'POST');
    assert.equal(options.body,'{}');
    assert.equal(options.cache,'no-store');
    assert.equal(options.redirect,'error');
    assert.ok(options.signal instanceof AbortSignal);
    assert.equal(JSON.stringify(calls.slice(0,3)).includes(serverKey),false);
    assert.equal(JSON.stringify(options).includes(actor.token),false);
  }
});

test('origem, configuração, escopo ou transportes BYOK inválidos impedem efeitos',async()=>{
  const {deps,calls}=fixture();
  for(const invalid of [
    request({method:'GET'}),request({headers:{}}),request({headers:{origin:'https://other.test'}}),
    new Request('https://other.test',{method:'POST',headers:{origin:appOrigin}}),
    request({headers:{origin:appOrigin,'sec-fetch-site':'cross-site'}}),
    request({signal:AbortSignal.abort()}),request({body:JSON.stringify({apiKey:null})}),
    request({headers:{origin:appOrigin,'content-type':'application/vnd.compor.byok+json'}}),
    ...['x-compor-openai-key','x-compor-openrouter-key','x-compor-gemini-key','x-api-key']
      .map(name=>request({headers:{origin:appOrigin,[name]:''}})),
  ])assert.equal(await resolve(invalid,scope,deps),null);
  for(const patch of [{projectId:''},{requestId:'other'},{provider:'openai'},{provider:'__proto__'},{provider:'compor_default_openai_key'}])
    assert.equal(await resolve(request(),{...scope,...patch},deps),null);
  for(const patch of [
    {service:'http://vault.test'},{service:'https://username@vault.test'},{service:'https://vault.test/other'},
    {service:'https://vault.test/?query'},{env:{SUPABASE_SERVER_KEY:serverKey}},{env:{...env,COMPOR_IMAGE_EVALUATION_ENABLED:'false'}},
  ])assert.equal(await resolve(request(),scope,{...deps,...patch}),null);
  assert.deepEqual(calls,[]);
});

test('falhas de sessão e propriedade não alcançam a autorização do ensaio nem o Vault',async()=>{
  for(const patch of [
    {resolveActor:async()=>null},{resolveActor:async()=>({...actor,token:''})},
    {resolveActor:async()=>({...actor,userId:'invalid'})},{resolveActor:async()=>{throw Error('session error');}},
    {ownsProject:async()=>false},{ownsProject:async()=>{throw Error('project error');}},
  ]){
    const {deps,calls}=fixture();
    assert.equal(await resolve(request(),scope,{...deps,...patch}),null);
    assert.ok(calls.every(item=>item==='session'));
  }
});

test('a permissão é obrigatória a cada consulta, mesmo com o mesmo requestId',async()=>{
  const {deps,calls}=fixture();
  assert.equal(await resolve(request(),scope,deps),router);
  const aborted=new AbortController();
  const denied=[
    undefined,async()=>false,async()=>({allowed:true}),async()=>{throw Error('permission error');},
    async()=>{aborted.abort();return true;},
  ];
  for(const authorizeEvaluation of denied){
    assert.equal(await resolve(request({signal:aborted.signal}),scope,{...deps,authorizeEvaluation}),null);
  }
  assert.equal(calls.filter(item=>item.url).length,1);
  assert.equal(calls.filter(item=>item==='session').length,1+denied.length);
});

test('a autorização permanece vinculada ao provedor e ao pedido originais durante a verificação',async()=>{
  const {deps,calls}=fixture(),input={...scope};
  deps.resolveActor=async()=>{input.provider='gemini';input.requestId=actor.userId;return actor;};
  assert.equal(await resolve(request(),input,deps),router);
  assert.deepEqual(calls[1],['permission',actor,scope]);
  assert.ok(Object.isFrozen(calls[1][2]));
  assert.equal(calls[2].url,service+'/rest/v1/rpc/compor_evaluation_openrouter_key');
});

test('recusa credenciais públicas do Supabase e suporta o JWT legado de serviço',async()=>{
  const {deps,calls}=fixture();
  for(const key of [undefined,'sb_publishable_'+'x'.repeat(30),jwt('anon'),jwt('authenticated'),'bad.jwt.payload']){
    assert.equal(await resolve(request(),scope,{...deps,env:{...env,SUPABASE_SERVER_KEY:key}}),null);
  }
  assert.equal(calls.filter(item=>item.url).length,0);
  const key=jwt('service_role');
  assert.equal(await resolve(request(),scope,{...deps,env:{...env,SUPABASE_SERVER_KEY:key}}),router);
  assert.deepEqual(calls.at(-1).options.headers,{apikey:key,authorization:'Bearer '+key,'content-type':'application/json'});
});

test('falha, troca de provedor e resposta inválida não expõem conteúdo nem acionam fallback',async()=>{
  const {deps}=fixture();
  const calls=[];
  const localEnv={...env,OPENROUTER_API_KEY:router,GEMINI_API_KEY:gemini};
  let cancelled=false;
  const stream=new ReadableStream({start(controller){controller.enqueue(new Uint8Array(1025));},cancel(){cancelled=true;}});
  for(const reply of [
    ()=>Response.json(null),()=>Response.json({apiKey:router}),()=>Response.json(gemini),
    ()=>Response.json(router+'\n'),()=>Response.json('sk-or-'+'x'.repeat(507)),
    ()=>Response.json(router,{status:403}),()=>new Response(JSON.stringify(router)),
    ()=>new Response(stream,{headers:{'content-type':'application/json'}}),
    ()=>new Response('{',{headers:{'content-type':'application/json'}}),
    ()=>{throw Error(router+serverKey);},
  ]){
    calls.length=0;
    assert.equal(await resolve(request(),scope,{...deps,env:localEnv,fetch:async url=>{calls.push(String(url));return reply();}}),null);
    assert.deepEqual(calls,[service+'/rest/v1/rpc/compor_evaluation_openrouter_key']);
  }
  assert.equal(cancelled,true);
  assert.equal(await resolve(request(),{...scope,provider:'gemini'},{...deps,fetch:async()=>Response.json(router)}),null);
  const alternate='AQ.'+'synthetic-gemini-'.repeat(2);
  assert.equal(await resolve(request(),{...scope,provider:'gemini'},{...deps,fetch:async()=>Response.json(alternate)}),alternate);
});
