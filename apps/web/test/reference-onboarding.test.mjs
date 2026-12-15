import test from 'node:test';
import assert from 'node:assert/strict';
import {createReferenceOnboarding,createSupabaseReferenceOnboarding} from '../lib/reference-onboarding.ts';
import {onboardingStatus} from '../lib/reference-onboarding-contract.ts';
import {onboardingAction} from '../lib/reference-onboarding-request.ts';
import {createReferenceOnboardingHandler} from '../handlers/api/reference-onboarding/route.ts';

const uuid = n => `00000000-0000-4000-8000-${String(n).padStart(12,'0')}`;
const actor = {userId:uuid(1),token:'verified-user-token'};
const appOrigin = 'https://compor.example';
const now = '2026-12-14T10:00:00.000Z';

test('onboarding schemas retain strict response validation and approval limits',()=>{
  const status = {
    needsOnboarding:true,nextStep:'review_soul_draft',activeConnections:[{id:uuid(2),provider:'local_mcp'}],
    approvedCollections:1,analyzableItems:0,soulDraft:{version:'one',markdown:'draft'},activeSoul:null,
    connectUrl:appOrigin+'/?reference-onboarding=1',
  };
  assert.deepEqual(onboardingStatus.parse(status),status);
  assert.equal(onboardingStatus.parse({...status,connectUrl:' \thttps://compor.\nexample/?reference-onboarding=1\r '}).connectUrl,status.connectUrl);
  for (const invalid of [
    {approvedCollections:-1},{approvedCollections:2**53},{analyzableItems:0.5},{connectUrl:'/relative'},
    {activeConnections:[{id:'invalid',provider:'local_mcp'}]},{soulDraft:{...status.soulDraft,extra:true}},
  ]) assert.equal(onboardingStatus.safeParse({...status,...invalid}).success,false);

  const approval = {action:'approve_collection',connectionId:uuid(2),externalId:'a'.repeat(200)};
  assert.deepEqual(onboardingAction.parse(approval),approval);
  for (const externalId of ['',approval.externalId+'a']) {
    assert.equal(onboardingAction.safeParse({...approval,externalId}).success,false);
  }
});

test('shared onboarding confirms with the connector, uses only approved evidence, and resumes the same draft',async()=>{
  const state = {connections:[],collections:[],items:[],souls:[]};
  const owned = {ownerId:actor.userId,provider:'browser_clipper',createdAt:now,updatedAt:now};
  let writes = 0;
  const service = createReferenceOnboarding({appOrigin,now:()=>now,store:{
    async load(){return state;},
    async saveDraft(who,draft) {
      assert.deepEqual(who,actor);
      assert.equal(draft.record.ownerId,actor.userId);
      assert.equal(draft.record.status,'draft');
      assert.equal(draft.record.parent,undefined);
      assert.deepEqual(draft.record.claims.map(c=>[c.statement,c.state,c.evidence[0].id]),[['warm','hypothesis',uuid(4)]]);
      assert.match(draft.markdown,/hypothesis/);
      writes++;
      state.souls.push({version:draft.record.version,status:'draft',markdown:draft.markdown});
      return 'created';
    },
  },connector:{
    async connect(who,provider) {
      assert.deepEqual(who,actor);
      assert.equal(provider,'browser_clipper');
      state.connections.push({...owned,id:uuid(2),status:'active',scopes:['read','analyze_metadata'],grantVersion:'one',revokedAt:null});
    },
    async approve(who,connection,externalId) {
      assert.deepEqual(who,actor);
      assert.equal(connection.id,uuid(2));
      assert.equal(externalId,'board');
      state.collections.push({...owned,id:uuid(3),connectionId:uuid(2),externalId,title:'Board',visibility:'private',approvalState:'approved',syncedAt:null});
      const item = {...owned,id:uuid(4),collectionId:uuid(3),connectionId:uuid(2),externalId:'123',sourceUrl:'https://www.behance.net/gallery/123/',
        storageMode:'user_snapshot',title:'',tags:[],visualSummary:'',digest:'a'.repeat(64),grantVersion:'one',selection:'selected',
        attributesJson:[{dimension:'palette',value:'warm'}],approvedAt:now};
      state.items.push(item,{...item,id:uuid(5),ownerId:uuid(9)},{...item,id:uuid(6),grantVersion:'obsolete'},
        {...item,id:uuid(7),selection:'counterexample',digest:'b'.repeat(64),attributesJson:[{dimension:'palette',value:'cold'}]});
    },
  }});
  assert.equal((await service.getReferenceOnboardingStatus(actor)).nextStep,'connect_provider');
  assert.equal((await service.startSoulDraft(actor)).soulDraft,null);
  assert.equal((await service.connectProvider(actor,'browser_clipper')).nextStep,'approve_collections');
  await assert.rejects(service.approveCollection(actor,uuid(71),'board'));
  assert.equal((await service.approveCollection(actor,uuid(2),'board')).analyzableItems,1);
  const draft = await service.startSoulDraft(actor);
  assert.equal(draft.nextStep,'review_soul_draft');
  assert.equal(draft.activeSoul,null);
  assert.deepEqual(await service.startSoulDraft(actor),draft);
  assert.equal(writes,1);
});

test('API authenticates, rejects forged connector fields and does not turn failures into disconnected state',async()=>{
  let available = true;
  let signedIn = true;
  const service = createReferenceOnboarding({appOrigin,store:{
    async load() {
      if (!available) throw Error('database unavailable');
      return {connections:[],collections:[],items:[],souls:[]};
    },
    async saveDraft(){throw Error('unexpected save');},
  }});
  const handle = createReferenceOnboardingHandler({appOrigin,service,resolveActor:async()=>signedIn?actor:null});
  const url = appOrigin+'/api/reference-onboarding';
  assert.equal((await (await handle(new Request(url))).json()).nextStep,'connect_provider');
  const post = (body,origin=appOrigin)=>handle(new Request(url,{method:'POST',headers:{origin},body:JSON.stringify(body)}));
  const connect = {action:'connect_provider',provider:'pinterest_oauth'};
  assert.equal((await post(connect,'https://another.example')).status,403);
  assert.equal((await post({...connect,ownerId:actor.userId,grantVersion:'forged'})).status,400);
  assert.equal((await post(connect)).status,503);
  available = false;
  const error = await handle(new Request(url));
  assert.equal(error.status,503);
  assert.deepEqual(await error.json(),{error:'onboarding_unavailable'});
  signedIn = false;
  assert.equal((await handle(new Request(url))).status,401);
});

test('Supabase adapter reads with the verified actor token and an explicit owner filter',async()=>{
  let requests = 0;
  const service = createSupabaseReferenceOnboarding({app:appOrigin,service:'https://supabase.example',key:'publishable'},async(url,init)=>{
    requests++;
    assert.equal(url.searchParams.get('owner_id'),'eq.'+actor.userId);
    assert.equal(init.headers.authorization,'Bearer '+actor.token);
    return Response.json([]);
  });
  assert.equal((await service.getReferenceOnboardingStatus(actor)).nextStep,'connect_provider');
  assert.equal(requests,4);
});
