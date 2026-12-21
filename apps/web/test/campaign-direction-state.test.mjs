import test from 'node:test';
import assert from 'node:assert/strict';
import { campaignDirectionStateRoute } from '../lib/campaign-direction-state-route.ts';

const projectId='11111111-1111-4111-8111-111111111111';
const commandId='22222222-2222-4222-8222-222222222222';
const appOrigin='https://compor.test';
const actor={userId:'owner',token:'token-fixture'};

test('fronteira Web valida origem e fatos, mantém escopo autenticado e não repete após timeout',async()=>{
  const calls=[];
  const route=campaignDirectionStateRoute({appOrigin,resolveActor:async()=>actor,store:{async execute(context,input){
    calls.push({context,input});
    if(input.op==='review_contract')throw Error('response lost after dispatch');
    return {status:'conflict',currentVersion:1};
  }}});
  const send=(body,origin=appOrigin)=>route(new Request(appOrigin,{method:'POST',headers:{origin,'content-type':'application/json'},body:JSON.stringify(body)}));
  const command={op:'review_contract',projectId,commandId,expectedVersion:0,review:'approved',
    facts:{brand:'Ateliê Maré',offer:'Oficina para iniciantes',price:'R$ 180'}};
  assert.equal((await send(command,'https://other.test')).status,403);
  assert.equal((await send({...command,facts:{...command.facts,price:'R$ 190'}})).status,400);
  assert.equal((await send({op:'approve_variant',projectId,expectedVersion:1,proof:'banner'})).status,400);
  assert.equal(calls.length,0);
  const unknown=await send(command);
  assert.equal(unknown.status,503);
  assert.deepEqual(await unknown.json(),{status:'unknown',retryAutomatically:false});
  const lookup={op:'receipt',projectId,commandId};
  assert.equal((await send(lookup)).status,409);
  assert.deepEqual(calls,[command,lookup].map(input=>({context:{actor,token:actor.token},input})));
});
