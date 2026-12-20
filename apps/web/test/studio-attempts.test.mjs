import assert from 'node:assert/strict';
import test from 'node:test';
import { studioAttemptsRoute } from '../lib/studio-attempts-route.ts';
import { inspectStudioAttempts, closeUnsubmittedStudioAttempt } from '../lib/studio-attempts.ts';

const id = n => '00000000-0000-4000-8000-' + String(n).padStart(12,'0');
const config = {app:'https://app.test', service:'https://service.test', key:'sb_publishable_fixture'};
const actor = {userId:id(1),token:'local-test'};
const query = {projectId:id(2),requestId:id(3),batchId:id(4),intentId:id(5)};
const evidence = {
  post:{requestId:id(3),projectId:id(6),status:'unsubmitted'},
  references:{batchId:id(4),intentId:id(5),projectId:id(7),conversationId:'references',status:'archivable'},
};
const inspect = {op:'inspect', ...query};
const close = {op:'close_unsubmitted',projectId:id(6),requestId:id(3)};
function handler({value=evidence, owner=actor, owns=true}={}) {
  const calls = [];
  const transport = async (url, options) => {
    assert.equal(url.origin, config.service);
    assert.equal(options.headers.authorization, 'Bearer ' + actor.token);
    assert.equal(options.headers.apikey, config.key);
    assert.equal(options.redirect, 'error');
    if (url.pathname === '/rest/v1/projects') {
      return Response.json(owns ? [{id:url.searchParams.get('id').slice(3),owner_id:actor.userId}] : []);
    }
    calls.push([url.pathname, JSON.parse(options.body)]);
    return Response.json(value);
  };
  return {calls, run:async (input, headers={}) => {
    const req = new Request(config.app, {method:'POST', body:JSON.stringify(input), headers:{
      origin:config.app,'content-type':'application/json', ...headers,
    }});
    const result = await studioAttemptsRoute(req, config, async () => owner, transport);
    assert.equal(result.headers.get('cache-control'),'no-store');
    return result;
  }};
}

test('uma leitura retorna as duas origens e envia somente os IDs à RPC de inspeção', async () => {
  const f = handler();
  assert.deepEqual(await (await f.run(inspect)).json(), evidence);
  assert.deepEqual(f.calls,[['/rest/v1/rpc/inspect_studio_attempts',{
    p_project_id:id(2),p_request_id:id(3),p_batch_id:id(4),p_intent_id:id(5),
  }]]);
  const receipt = {requestId:close.requestId,status:'closed'};
  const g = handler({value:receipt});
  assert.deepEqual(await (await g.run(close)).json(),receipt);
  assert.deepEqual(g.calls,[['/rest/v1/rpc/close_unsubmitted_studio_attempt',{p_project_id:id(6),p_request_id:id(3)}]]);
});

test('sem origem, identidade, escopo, formato ou corpo limitado a recuperação não alcança a RPC', async () => {
  const f = handler();
  assert.equal((await f.run(inspect,{origin:'https://other.test'})).status,403);
  assert.equal((await f.run(inspect,{'content-type':'text/plain'})).status,400);
  for (const data of [{...inspect,requestId:'invalid'}, {...inspect,apiKey:'never'}, {...inspect,owner:actor.userId},
    {...inspect,batchId:undefined}, {...close,projectId:undefined}, {...close,op:'other'},
    {op:'inspect',projectId:id(2)}, 'x'.repeat(1025)]) assert.equal((await f.run(data)).status,400);
  assert.equal(f.calls.length,0);
  for (const g of [handler({owner:null}),handler({owns:false})]) {
    assert.equal((await g.run(inspect)).status,404);
    assert.equal(g.calls.length,0);
  }
});

test('evidência alheia, imagem incompleta e campos privados nunca liberam a tentativa', async () => {
  for (const value of [
    {...evidence,post:{...evidence.post,requestId:id(9)}}, {...evidence,post:{...evidence.post,status:'stored'}},
    {...evidence,references:{...evidence.references,intentId:id(9)}},
    {...evidence,references:{...evidence.references,prompt:'private'}}, {...evidence,token:'private'},
  ]) {
    const result = await handler({value}).run(inspect);
    assert.equal(result.status,503);
    assert.equal(await result.json(),null);
  }
  assert.equal((await handler({value:{status:'closed',requestId:id(8)}}).run(close)).status,503);
});

test('cliente preserva o recibo em erro de transporte ou resposta trocada, sem reenviar', async t => {
  const calls = [];
  t.mock.method(globalThis,'fetch',async (path,options) => {
    calls.push([path,JSON.parse(options.body).op]);
    if(calls.length===1)throw Error('network');
    return Response.json({status:'closed',requestId:id(8)});
  });
  assert.equal(await inspectStudioAttempts(query),null);
  assert.equal(await closeUnsubmittedStudioAttempt({projectId:close.projectId,requestId:close.requestId}),false);
  assert.deepEqual(calls,[['/api/studio/attempts','inspect'],['/api/studio/attempts','close_unsubmitted']]);
});
