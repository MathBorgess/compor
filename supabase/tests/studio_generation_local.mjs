// Only a task-owned local Supabase. Input is the CLI's status JSON through stdin.
// Never forward a production credential, listen on a port or contact a model.
import assert from 'node:assert/strict';
import { json } from 'node:stream/consumers';
import { createHash, randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { ownsSupabaseProject } from '../../apps/web/lib/agent-auth.ts';
import { createExplorationIntentRoute } from '../../apps/web/lib/exploration-intent-route.ts';
import { createExplorationIntentStore } from '../../apps/web/lib/exploration-intent-store.ts';
import { deriveExplorationIntent } from '../../apps/web/lib/exploration-intent.ts';
import { createExplorationPlannerRoute } from '../../apps/web/lib/exploration-planner-route.ts';
import { createExplorationPlannerStore } from '../../apps/web/lib/exploration-planner-store.ts';
import { createExplorationBatchRoute } from '../../apps/web/lib/exploration-batch-route.ts';
import { createExplorationBatchStore } from '../../apps/web/lib/exploration-batch-store.ts';
import { createReferenceAuthorityStore } from '../../apps/web/lib/reference-authority-store.ts';
import { createVisualAuthority } from '../../apps/web/lib/visual-authority.ts';
import { createExplorationPlanner, createExplorationPlannerBindings, verifyExplorationPlan } from '../../packages/agents-api/src/exploration-planner.mjs';
import { parseVisualInputManifest } from '../../packages/agents-api/src/visual-input-contract.mjs';
import { fixturePng, generationFlow, postReferenceScenarios, service } from '../../scripts/quality/fixtures/generation-flow.mjs';

const { API_URL, ANON_KEY } = await json(process.stdin);
const root = new URL(API_URL);
if (root.origin !== API_URL || root.protocol !== 'http:' || root.hostname !== '127.0.0.1' ||
    !root.port || root.port !== process.env.COMPOR_RECOVERY_PORT || !ANON_KEY) throw Error('Expected explicit local Supabase port');
const fetchApi = async (url, options) => {
  const endpoint = new URL(url);
  assert.equal(endpoint.origin, service);
  const target = new URL(root);
  target.pathname = endpoint.pathname;
  target.search = endpoint.search;
  return fetch(target, {...options, redirect:'error'});
};
async function account() {
  const response = await fetchApi(new URL('/auth/v1/signup', service), {
    method:'POST', headers:{apikey:ANON_KEY, 'Content-Type':'application/json'}, body:'{}',
    signal:AbortSignal.timeout(5000),
  });
  assert.equal(response.status, 200, 'Local anonymous sign-up');
  const {user, access_token} = await response.json();
  assert.ok(user?.id && access_token);
  return {userId:user.id, token:access_token};
}

const actor = await account(), other = await account(), visualOwner = await account();
const first = await visualBatch(visualOwner, other);
const result = await generationFlow({actor, other, key:ANON_KEY, fetchApi});
assert.deepEqual(result, {plans:2, proposals:3, postCalls:3});
console.log('PASS Supabase local', result);
for (const scenario of postReferenceScenarios) {
  const next = await generationFlow({actor:await account(), other, key:ANON_KEY, fetchApi, scenario});
  assert.deepEqual(next, {plans:2, proposals:3, postCalls:0});
  console.log('PASS Supabase local', scenario, next);
}
// A second, explicit request on the same post respects the database cooldown.
await delay(Math.max(0, Date.parse(first.nextAt) - Date.now()) + 100);
await visualBatch(visualOwner, other, first);

// A separate account keeps the per-owner cooldown intact. Only the two AI
// providers are simulated. The selection, snapshot, intent, plan and batch use
// authenticated Supabase RPCs and private Storage on the local instance.
async function visualBatch(owner, outsider, prior) {
  const config = {app:'https://studio.test', service, key:ANON_KEY};
  const apiKey = 'sk-synthetic-' + 'x'.repeat(30);
  const bindings = createExplorationPlannerBindings({secret:Buffer.alloc(32, 16), source:'byok', apiKey});
  const request = (body, headers={}) => new Request(config.app, {method:'POST',
    headers:{origin:config.app, 'content-type':'application/json', ...headers}, body:JSON.stringify(body)});
  const send = (path, who, body) => fetchApi(new URL(path, service), {
    method:body ? 'POST' : 'GET', body:body && JSON.stringify(body), signal:AbortSignal.timeout(5000),
    headers:{apikey:ANON_KEY, authorization:'Bearer ' + who.token, 'content-type':'application/json', prefer:'return=representation'},
  });
  let projectId = prior?.scope.projectId;
  const conversationId = prior?.scope.conversationId ?? randomUUID();
  const batchId = randomUUID(), requestId = randomUUID(), intentId = randomUUID();
  if (!prior) {
    const project = await send('/rest/v1/projects', owner, {title:'Escolha visual'});
    assert.equal(project.status, 201);
    projectId = (await project.json())[0].id;
    const post = await send('/rest/v1/rpc/create_project_post', owner,
      {p_project_id:projectId, p_piece_id:conversationId, p_name:'Oficina'});
    assert.equal((await post.json()).status, 'created');
  }
  const scope = {projectId, conversationId, batchId, requestId, purpose:'parallel'};
  // Distinct PNGs for uploads and each output. The second request must not
  // send the preceding results, even though they are selected in the mirror.
  const pixels = (prior ? [141,142,143] : [131,132,133]).map(fixturePng);
  const selected = prior ? prior.pixels.slice(0,2) : [121,122].map(fixturePng);
  const references = prior
    ? prior.imageIds.slice(0,2).map(imageId=>({id:randomUUID(),inputOrigin:'generated',source:{projectId,imageId}}))
    : selected.map(()=>({id:randomUUID(),inputOrigin:'local-upload',source:null}));
  const files = selected.map((bytes,i)=>({id:references[i].id,mime:'image/png',data:bytes.toString('base64')}));
  const referenceImages = prior ? [] : files;
  const referenceIds = referenceImages.map(ref => ref.id);
  const manifest = entries => parseVisualInputManifest({version:2, policy:'optimized-v1', externalConsent:false,
    entries:entries.map((ref,index)=>{
      const original = {mime:'image/png', byteLength:selected[index].length, sha256:createHash('sha256').update(selected[index]).digest('hex')};
      return {...ref, ordinal:index+1, role:'reference', original, transport:{...original,width:9,height:16}, transformation:'none'};
    })});
  const visualInput = manifest(prior ? [] : references);
  const authority = createReferenceAuthorityStore(config, fetchApi);
  const write = await authority.write(owner, {projectId, commandId:randomUUID(), expectedRevision:prior?.revision ?? 0,
    state:{version:1,references,projectReferenceIds:references.map(ref=>ref.id),posts:[]}});
  assert.equal(write.status, 'applied');
  const snapshotFor = (purpose, input, id=randomUUID()) => authority.snapshot(owner, {...scope, purpose, requestId:id,
    batchId:purpose === 'artwork' ? null : batchId, selectionRevision:write.revision,
    manifestJson:JSON.stringify(input), consentId:null, consentSecret:null});
  if (prior) {
    assert.equal(await authority.check(owner, prior.scope), false, 'stale selection');
    const attached = manifest(references);
    for (const purpose of ['parallel','replacement']) {
      assert.equal((await snapshotFor(purpose, attached)).status, 'conflict', 'generated pixels refused');
    }
    const replacement = await snapshotFor('replacement', visualInput);
    assert.equal(replacement.status, 'created');
    assert.equal(await authority.check(owner, {...replacement.snapshot,consentSecret:null}), true);
    assert.equal((await snapshotFor('artwork', visualInput)).status, 'conflict', 'artwork keeps its own policy');
  }
  const snapshot = await snapshotFor('parallel', visualInput, requestId);
  assert.equal(snapshot.status, 'created');
  assert.equal(await authority.readSnapshot(outsider, projectId, requestId), null);

  const descriptions = ['Prato raso de terracota com borda larga e ramo inciso.', 'Uma mão inclina a esteca no sulco e levanta uma rebarba.'];
  const context = {idea:'', offer:'', audience:'', goal:'', direction:'', offerFacts:[], accepted:[], rejected:[], feedback:[],
    visualChoice:{version:3,intent:'process',textMode:'none',vary:'distance',
      sources:references.map(({id},i)=>({id,aspect:i===0?'subject':'gesture',...(prior?{description:descriptions[i]}:{})}))}};
  const inputs = {projectId, conversationId, batchId, context, visualInput};
  const prepareVisualAuthority = createVisualAuthority(config,true,fetchApi);
  const authorize = args => ownsSupabaseProject({...args,config,fetch:fetchApi});
  const auth = {appOrigin:config.app, apiKey, bindings, resolveActor:async()=>owner,
    ownsProject:(actor,projectId)=>authorize({actor,projectId}), prepareVisualAuthority};
  const store = createExplorationIntentStore(config,fetchApi);
  const intents = createExplorationIntentRoute({...auth, store, allowCreate:true, visualRequired:true});
  const {epoch} = await store.epoch({actor:owner});
  const intent = await intents.create(request({...inputs, purpose:'batch', intentId, authorityRequestId:requestId, expectedEpoch:epoch}));
  assert.equal((await intent.json()).status, 'created');

  const levels = ['plano fechado','plano médio','plano aberto'];
  let plans = 0;
  const provider = {
    async create(input) {
      assert.deepEqual(input.referenceImages,referenceImages);
      assert.deepEqual(input.context.visualChoice,context.visualChoice);
      const current = await store.state({actor:owner,projectId,intentId});
      assert.equal(current.state,'active');
      assert.ok(await authority.checkDispatch(owner,{...scope,manifestDigest:snapshot.snapshot.manifestDigest,consentSecret:null,
        intentId,intentEpoch:current.epoch,intentState:'active'}));
      plans++;
      return {sessionId:'sess_local'};
    },
    async get() {
      return {status:'completed',turnId:'turn_local',plan:{version:2,referenceIds,items:levels.map((level,i)=>({
        position:i+1,creativePrompt:prior ? descriptions.join(' ') : 'Mãos modelando argila.',
        composition:level,contrast:'Argila e fundo',differenceFromOthers:level,
      }))}};
    },
  };
  const planner = createExplorationPlannerRoute({...auth,allowSubmit:true,visualMode:'required',selectionStore:authority,
    prepareVisualAuthority:input=>prepareVisualAuthority({...input,purpose:'parallel'}),
    plannerFor:cap=>createExplorationPlanner({bindings,provider,authorize,store:createExplorationPlannerStore(config,fetchApi,cap)})});
  const submitPlan = changes => planner(request({...inputs,op:'submit',intentId,requestId,referenceImages,...changes}));
  if (prior) {
    const forged = structuredClone(context);
    forged.visualChoice.sources[0].id = randomUUID();
    assert.equal((await submitPlan({context:forged})).status, 403);
    const omitted = {...context,idea:'Cerâmica'};
    delete omitted.visualChoice;
    assert.equal((await submitPlan({context:omitted})).status, 403);
    assert.equal((await submitPlan({referenceImages:files})).status, 400);
    assert.equal(plans, 0);
  }
  const submit = await submitPlan();
  assert.equal((await submit.json()).status,'running');
  const out = await (await planner(request({...inputs,op:'poll',requestId}))).json();
  assert.equal(out.status,'completed');
  assert.equal(out.plan.version,2);
  assert.equal(plans,1);

  const generated = [];
  const batchStore = createExplorationBatchStore(config,fetchApi);
  const batch = createExplorationBatchRoute({...auth,store:batchStore,intentState:store.state,visualEnabled:true,visualRequired:true,
    verifyPlan:async input=>verifyExplorationPlan({bindings,input,plan:input.plan,token:input.token}),
    intentSecret:input=>deriveExplorationIntent(bindings,input).intentSecret,
    checkVisualDispatch:input=>authority.checkDispatch(input.actor,{...scope,...input.authority,
      intentId:input.intentId,intentEpoch:input.intentEpoch,intentState:'consumed'}),
    async generate(_actor,_key,prompt,images,{destination}) {
      assert.deepEqual(destination,{policyVersion:1,task:'refine',profile:'flare',provider:'openai',
        model:'gpt-image-2.6-flare',version:'gpt-image-2.6-flare'});
      assert.deepEqual(images,referenceImages);
      if (prior) {
        assert.match(prompt,/terracota.*esteca.*rebarba/);
        assert.doesNotMatch(prompt,/Referência \d|data:image|https?:/);
        for (const {id,source} of references) {
          assert.ok(!prompt.includes(id) && !prompt.includes(source.imageId));
        }
      } else {
        assert.match(prompt,/Referência 1: preservar o assunto principal/);
        assert.match(prompt,/Referência 2: preservar o gesto/);
      }
      assert.match(prompt,/Arte sem texto/);
      const index = levels.findIndex(level=>prompt.includes(level));
      assert.ok(index>=0);
      if (prior) assert.match(prompt,[/detalhe principal/,/assunto por inteiro/,/menos da metade/][index]);
      generated.push(index);
      return pixels[index];
    },
  });
  const imageIds = levels.map(()=>randomUUID());
  const execute = change=>batch.post(request({...inputs,intentId,planRequestId:requestId,plan:out.plan,
    planBinding:out.planBinding,imageIds,referenceImages,...change},{'x-compor-openai-key':apiKey}));
  const changed = structuredClone(context);
  if (prior) changed.visualChoice.sources[1].description = 'Troca a esteca por um pincel.';
  else changed.visualChoice.sources[1].aspect='colors';
  assert.equal((await execute({context:changed})).status,403);
  assert.equal((await execute({referenceImages:prior ? files : [...referenceImages].reverse()})).status,400);
  assert.equal(generated.length,0);
  assert.equal((await execute()).status,200);
  assert.equal((await execute()).status,409);
  assert.deepEqual(generated.sort(),[0,1,2]);
  const receipt = await batchStore.getBatch(owner,projectId,batchId);
  assert.equal(receipt.state,'completed');
  assert.deepEqual(receipt.images.map(item=>item.requestId),imageIds);
  for(const [index,id] of imageIds.entries()){
    const path = '/storage/v1/object/authenticated/compor-exploration-images/'+[owner.userId,projectId,id+'.png'].join('/');
    const response = await send(path,owner);
    assert.equal(response.status,200);
    assert.deepEqual(Buffer.from(await response.arrayBuffer()),pixels[index]);
    assert.ok([400,403,404].includes((await send(path,outsider)).status));
  }
  console.log('PASS Supabase local visualChoice v3', {plans, uploads:referenceImages.length, proposals:generated.length});
  assert.ok(Number.isFinite(Date.parse(receipt.nextAt)));
  return {scope:{...scope,manifestDigest:snapshot.snapshot.manifestDigest,consentSecret:null},
    revision:write.revision, imageIds, pixels, nextAt:receipt.nextAt};
}
