import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {createExplorationPlannerBindings} from '@compor/agents-api/exploration-planner';
import {visualInputDigest} from '@compor/agents-api/visual-input';
import {createExplorationPlannerRoute} from '../lib/exploration-planner-route.ts';
import {createReferenceAuthorityStore} from '../lib/reference-authority-store.ts';
import {createVisualAuthority} from '../lib/visual-authority.ts';

const id=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const actor={userId:id(1),token:'synthetic-jwt'},origin='https://compor.test',apiKey='sk-synthetic-planner-selection';
const scope={projectId:id(2),conversationId:id(3),batchId:id(4),requestId:id(5)};
const bindings=createExplorationPlannerBindings({secret:Buffer.alloc(32,21),source:'byok',apiKey});
const config={service:'https://service.test',key:'synthetic-public'};
const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4AWJiYGBgAAAAAP//XRcpzQAAAAZJREFUAwAADwADJDd96QAAAABJRU5ErkJggg==','base64');

function fixture(){
 const original={sha256:createHash('sha256').update(png).digest('hex'),mime:'image/png',byteLength:png.length};
 const upload={id:id(11),ordinal:1,role:'reference',inputOrigin:'local-upload',source:null,original,transport:{...original,width:1,height:1},transformation:'none'};
 const visualInput={version:2,policy:'optimized-v1',externalConsent:false,entries:[upload]};
 const sources=[
  {id:id(10),aspect:'subject',description:'Prato de terracota com borda larga.'},
  {id:id(11),aspect:'light'},
  {id:id(12),aspect:'gesture',description:'Esteca inclinada em contato com o sulco.'},
 ];
 const context={idea:'Oficina',offer:'',audience:'',goal:'',direction:'',offerFacts:[],accepted:[],rejected:[],feedback:[],
  visualChoice:{version:3,intent:'process',textMode:'none',vary:'distance',sources}};
 const body={...scope,op:'submit',intentId:id(6),context,visualInput,referenceImages:[{id:id(11),mime:original.mime,data:png.toString('base64')}]};
 const references=[10,11,12,13,14].map(n=>({id:id(n),inputOrigin:n===11?'local-upload':'generated',sourceDigest:'f'.repeat(64)}));
 const posts=[{pieceId:id(9),referenceIds:[id(14)],excludedReferenceIds:[]},
  {pieceId:scope.conversationId,referenceIds:[id(12)],excludedReferenceIds:[id(13)]}];
 const mirror={status:'ready',revision:7,state:{version:1,references,projectReferenceIds:[id(13),id(11),id(10)],posts}};
 const snapshot={...scope,purpose:'parallel',selectionRevision:7,manifestDigest:visualInputDigest(visualInput),consentId:null};
 const responses={get_reference_selection:mirror,get_reference_snapshot:snapshot,check_reference_authority:true};
 const rpcs=[],effects=[];
 const fetch=async(url,options)=>{
  const name=url.pathname.split('/').at(-1);
  rpcs.push({name,headers:options.headers,body:JSON.parse(options.body)});
  return Response.json(responses[name]);
 };
 const prepare=createVisualAuthority(config,true,fetch);
 const deps={appOrigin:origin,apiKey,bindings,allowSubmit:true,resolveActor:async()=>actor,ownsProject:async()=>true,
  selectionStore:createReferenceAuthorityStore(config,fetch),prepareVisualAuthority:input=>prepare({...input,purpose:'parallel'}),
  plannerFor:()=>{
   effects.push('planner');
   return {submit:async()=>{effects.push('submit');return {status:'running'};},poll:async()=>{effects.push('poll');return {status:'unknown'};}};
  }};
 const run=()=>createExplorationPlannerRoute(deps)(new Request(origin+'/plan',{method:'POST',headers:{origin,'content-type':'application/json'},body:JSON.stringify(body)}));
 return {body,mirror,snapshot,responses,rpcs,effects,deps,run};
}

test('v2 confere pelo JWT a união ordenada do projeto e post, com exclusões, originais e descrições',async()=>{
 const {run,rpcs,effects}=fixture();
 assert.equal((await run()).status,202);
 assert.deepEqual(effects,['planner','submit']);
 assert.deepEqual(rpcs.map(r=>r.name).sort(),['check_reference_authority','get_reference_selection','get_reference_snapshot']);
 for(const {name,headers,body} of rpcs){
  assert.equal(headers.authorization,'Bearer '+actor.token);
  assert.equal(body.p_project_id,scope.projectId);
  if(name!=='get_reference_selection')assert.equal(body.p_request_id,scope.requestId);
 }
 assert.ok(!JSON.stringify(rpcs).includes(apiKey));
});

test('IDs, ordem, origem e omissão integral ou parcial da escolha exigem nova seleção antes do planner',async()=>{
 for(const change of [
  f=>{f.body.context.visualChoice.sources[0].id=id(14);},
  f=>{f.body.context.visualChoice.sources.reverse();},
  f=>{f.body.context.visualChoice.sources.pop();},
  f=>{f.body.context.visualChoice.sources.splice(2,1);f.body.context.visualChoice.sources.shift();},
  f=>{delete f.body.context.visualChoice;},
  f=>{
   delete f.body.context.visualChoice;
   f.body.visualInput.version=1;
   delete f.body.visualInput.externalConsent;
   delete f.body.visualInput.entries[0].source;
   f.snapshot.manifestDigest=visualInputDigest(f.body.visualInput);
  },
  f=>{f.mirror.state.references[2].inputOrigin='external';},
  f=>{f.mirror.state.references[1].inputOrigin='generated';},
  f=>{f.mirror.state.posts[1].excludedReferenceIds=[];},
 ]){
  const f=fixture();change(f);
  const response=await f.run();
  assert.equal(response.status,403,String(change));
  assert.deepEqual(await response.json(),{error:'visual_references_not_authorized',retryAutomatically:false});
  assert.deepEqual(f.effects,[]);
 }
});

test('escopo, revisão e check são cumulativos e falham sem reservar nem chamar o planner',async()=>{
 for(const change of [
  f=>{f.snapshot.selectionRevision--;},f=>{f.snapshot.manifestDigest='0'.repeat(64);},
  f=>{f.snapshot.purpose='replacement';},f=>{f.snapshot.projectId=id(99);},
  f=>{f.snapshot.batchId=id(99);},f=>{f.snapshot.requestId=id(99);},f=>{f.snapshot.conversationId='references';},
  f=>{f.responses.check_reference_authority=false;},f=>{f.responses.get_reference_selection=null;},
  f=>{f.responses.get_reference_snapshot=null;},f=>{delete f.deps.selectionStore;},
 ]){
  const f=fixture();change(f);
  assert.equal((await f.run()).status,403,String(change));
  assert.deepEqual(f.effects,[]);
 }
 const f=fixture();f.responses.get_reference_selection={status:'unavailable'};
 assert.equal((await f.run()).status,503);
 assert.deepEqual(f.effects,[]);
});

test('revisão obrigatória com pixels bloqueia o V3 antes do planejamento pago',async()=>{
 const f=fixture();
 f.deps.requiresPixelReview=true;
 const response=await f.run();
 assert.equal(response.status,503);
 assert.equal((await response.json()).error,'incompatible_pixel_review');
 assert.deepEqual(f.effects,[]);
 assert.deepEqual(f.rpcs,[]);
});

test('manifesto legado com geração física só pode consultar uma tentativa existente',async()=>{
 const f=fixture();
 const entry=f.body.visualInput.entries[0];
 Object.assign(entry,{inputOrigin:'generated',source:{projectId:scope.projectId,imageId:id(22)}});
 delete f.body.context.visualChoice;
 assert.equal((await f.run()).status,400);
 assert.deepEqual(f.effects,[]);
 f.body.op='poll';
 delete f.body.intentId;
 delete f.body.referenceImages;
 assert.equal((await f.run()).status,202);
 assert.deepEqual(f.effects,['planner','poll']);
 assert.deepEqual(f.rpcs,[]);
});
