import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { crc32, deflateSync, inflateSync } from 'node:zlib';
import { ownsSupabaseProject, ownsSupabaseVersion } from '../../../apps/web/lib/agent-auth.ts';
import { studioAttemptsRoute, canReconcileStored } from '../../../apps/web/lib/studio-attempts-route.ts';
import { createCredentialSessionBindings, createCredentialStudioBindings } from '../../../apps/web/lib/openai-credential-bindings.ts';
import { createStudioChatHandlers } from '../../../packages/agents-api/src/studio-chat.mjs';
import { createStudioStore } from '../../../packages/agents-api/src/studio-chat-store.mjs';
import { createSupabaseAttemptStore } from '../../../packages/agents-api/src/attempt-store.mjs';
import { createSessionBindings } from '../../../packages/agents-api/src/session-binding.mjs';
import { createImageToolExecution } from '../../../packages/agents-api/src/image-tool-execution.mjs';
import { createImageToolReservationStore } from '../../../packages/agents-api/src/image-tool-reservation.mjs';
import { createPrivateImageHandler } from '../../../packages/private-images/src/index.mjs';
import { createExplorationPlanner, createExplorationPlannerBindings, verifyExplorationPlan } from '../../../packages/agents-api/src/exploration-planner.mjs';
import { createExplorationIntentRoute } from '../../../apps/web/lib/exploration-intent-route.ts';
import { createExplorationIntentStore } from '../../../apps/web/lib/exploration-intent-store.ts';
import { deriveExplorationIntent } from '../../../apps/web/lib/exploration-intent.ts';
import { createExplorationPlannerRoute } from '../../../apps/web/lib/exploration-planner-route.ts';
import { createExplorationPlannerStore } from '../../../apps/web/lib/exploration-planner-store.ts';
import { createExplorationBatchRoute } from '../../../apps/web/lib/exploration-batch-route.ts';
import { createExplorationBatchStore } from '../../../apps/web/lib/exploration-batch-store.ts';
import { createReferenceAuthorityStore } from '../../../apps/web/lib/reference-authority-store.ts';
import { createVisualAuthority } from '../../../apps/web/lib/visual-authority.ts';
import { parseVisualInputManifest } from '../../../packages/agents-api/src/visual-input-contract.mjs';

// Valid 9x16 RGB fixtures with distinct pixels for each post and proposal.
// A swapped file must fail even when the numbers of calls and objects match.
export function fixturePng(color) {
  function chunk(name, bytes) {
    const result = Buffer.alloc(12 + bytes.length);
    result.writeUInt32BE(bytes.length);
    result.write(name, 4);
    bytes.copy(result, 8);
    result.writeUInt32BE(crc32(result.subarray(4,-4)), result.length-4);
    return result;
  }
  const row = Buffer.alloc(1 + 9 * 3, color);
  row[0] = 0;
  return Buffer.concat([
    Buffer.from('89504e470d0a1a0a','hex'),
    chunk('IHDR',Buffer.from('00000009000000100802000000','hex')),
    chunk('IDAT',deflateSync(Buffer.concat(Array(16).fill(row)))),
    chunk('IEND',Buffer.alloc(0)),
  ]);
}
const png = fixturePng(200);
const apiKey = 'sk-synthetic-' + 'x'.repeat(30);
const secret = Buffer.alloc(32, 7);
const context = {idea:'Oficina de criatividade', offer:'', audience:'', goal:'', direction:'', offerFacts:[], accepted:[], rejected:[], feedback:[]};
const app = 'https://studio.test';
export const service = 'https://storage.test';
const request = (body, headers = {}) => new Request(app + '/fixture', {
  method:'POST', headers:{origin:app, 'content-type':'application/json', ...headers}, body:JSON.stringify(body),
});

async function readPng(response, color) {
  assert.equal(response.status, 200);
  const bytes = Buffer.from(await response.arrayBuffer());
  assert.deepEqual(bytes, fixturePng(color));
  const offset = bytes.indexOf('IDAT');
  const raw = inflateSync(bytes.subarray(offset + 4, offset + 4 + bytes.readUInt32BE(offset - 4)));
  assert.equal(raw.length, 16 * (1 + 9 * 3));
  for (let i = 0; i < raw.length; i++) assert.equal(raw[i], i % 28 === 0 ? 0 : color);
}

function references({actor, config, fetchApi, colorBase}) {
  const bindings = createExplorationPlannerBindings({secret, source:'byok', apiKey});
  const store = createExplorationIntentStore(config, fetchApi);
  const batchStore = createExplorationBatchStore(config, fetchApi);
  const authorize = args => ownsSupabaseProject({...args, config, fetch:fetchApi});
  const auth = {appOrigin:app, apiKey, bindings, allowCreate:true, resolveActor:async () => actor,
    ownsProject:(actor, projectId) => authorize({actor, projectId})};
  const intents = createExplorationIntentRoute({...auth, store});
  let plans = 0;
  const generated = [];
  const colors = new Map();
  const provider = {
    create:async () => ({sessionId:'sess_test_' + ++plans}),
    get:async () => ({status:'completed', turnId:'turn_fixture', plan:{version:1, items:[1,2,3].map(position => ({
      position, creativePrompt:'Caminho ' + position, composition:'Composição ' + position,
      contrast:'Contraste ' + position, differenceFromOthers:'Diferença ' + position,
    }))}}),
  };
  const plan = createExplorationPlannerRoute({...auth, allowSubmit:true, plannerFor:intent =>
    createExplorationPlanner({store:createExplorationPlannerStore(config, fetchApi, intent), bindings, provider, authorize})});
  const batch = createExplorationBatchRoute({...auth, store:batchStore, intentState:store.state,
    verifyPlan:async value => verifyExplorationPlan({bindings, input:{actor, projectId:value.projectId, conversationId:value.conversationId,
      batchId:value.batchId, requestId:value.requestId, context}, plan:value.plan, token:value.token}),
    intentSecret:value => deriveExplorationIntent(bindings, value).intentSecret,
    generate:async (_actor, _key, prompt) => {
      generated.push(prompt);
      assert.ok(colors.has(prompt));
      return fixturePng(colors.get(prompt));
    },
  });
  async function propose({projectId, pieceId}) {
    const batchId = randomUUID(), requestId = randomUUID(), intentId = randomUUID();
    const inputs = {projectId, conversationId:pieceId ?? 'references', batchId, context};
    const {epoch} = await store.epoch({actor});
    const intent = await (await intents.create(request({...inputs, intentId, purpose:'batch', expectedEpoch:epoch, apiKey}))).json();
    assert.equal(intent.status, 'created');
    const first = await plan(request({...inputs, intentId, requestId, op:'submit', apiKey}));
    assert.equal((await first.json()).status, 'running');
    const poll = () => plan(request({...inputs, requestId, op:'poll', apiKey})).then(r => r.json());
    const out = await poll();
    assert.equal(out.status, 'completed');
    assert.equal(out.plan.items.length, 3);
    out.plan.items.forEach((item,index) => colors.set(item.prompt, colorBase + index));
    assert.deepEqual((await poll()).plan, out.plan);
    const imageIds = [randomUUID(),randomUUID(),randomUUID()];
    const execute = () => batch.post(request({...inputs, planRequestId:requestId, plan:out.plan, planBinding:out.planBinding,
      intentId, imageIds}, {'x-compor-openai-key':apiKey}));
    const revoke = async () => {
      const response = await intents.revoke(request({projectId, intentId, expectedEpoch:intent.epoch}));
      assert.equal((await response.json()).status, 'revoked');
    };
    return {execute, revoke, imageIds, batchId, intentId};
  }
  return {propose, batchStore, generated, count:() => plans};
}

export const postReferenceScenarios = ['same-post', 'other-post', 'other-project'];

export async function generationFlow({actor, other, key, fetchApi, scenario = 'references'}) {
  assert.ok(scenario === 'references' || postReferenceScenarios.includes(scenario));
  const colorBase = 10 * (2 + postReferenceScenarios.indexOf(scenario));
  const config = {app, service, key};
  function send(path, body, who = actor) {
    return fetchApi(new URL(path, service), {
      method:body ? 'POST' : 'GET', redirect:'error', signal:AbortSignal.timeout(10000),
      headers:{apikey:key, authorization:'Bearer ' + who.token, 'content-type':'application/json', prefer:'return=representation'},
      ...(body ? {body:JSON.stringify(body)} : {}),
    });
  }
  async function rpc(name, body) {
    const result = await send('/rest/v1/rpc/' + name, body);
    assert.equal(result.ok, true, name + ' HTTP ' + result.status);
    return result.json();
  }
  async function project(who) {
    const result = await send('/rest/v1/projects', {title:'Fixture de recuperação'}, who);
    assert.equal(result.status, 201);
    return (await result.json())[0].id;
  }
  async function post(projectId) {
    const pieceId = randomUUID();
    assert.equal((await rpc('create_project_post', {p_project_id:projectId, p_piece_id:pieceId, p_name:'Criatividade'})).status, 'created');
    return {projectId, pieceId};
  }
  async function start({projectId, pieceId}, baseVersion) {
    const requestId = randomUUID(), turnId = 'turn_' + requestId;
    const scope = {p_project_id:projectId, p_request_id:requestId};
    const visual = projectId === c ? await selectReference({projectId,pieceId,requestId}) : null;
    const result = await rpc(visual ? 'reserve_studio_turn_authorized' : 'reserve_studio_turn', {
      ...scope, p_input_digest:'a'.repeat(64), ...(visual && {p_piece_id:pieceId,
        p_manifest_digest:visual.visualAuthority.manifestDigest,p_consent_secret:null}),
    });
    assert.equal(result.status, 'reserved');
    if (visual) {
      const attemptId = result.turn.attempt_id;
      const binding = chatBindings.issueRecovery({userId:actor.userId, projectId, attemptId, sessionId:'sess_' + requestId,
        conversationId:pieceId, visualInputDigest:visual.visualAuthority.manifestDigest, visualReferenceIds:[visual.id]});
      await chatStore.bind({actor, projectId, requestId, binding, expiresAt:new Date(Date.now() + 120000).toISOString()});
      await attempts.bindRecovery({actor, projectId, attemptId, binding});
    }
    assert.equal(await rpc('set_studio_turn_state', {...scope, p_state:'action_required', p_turn_id:turnId}), true);
    const saved = await rpc('save_piece_version', {p_project_id:projectId, p_piece_id:pieceId, p_expected_version:baseVersion,
      p_content:{headline:'', price:'', date:'', caption:'Oficina ' + requestId, captionOrigin:'user'}});
    assert.equal(saved.status, 'saved');
    assert.equal(saved.version.version, baseVersion + 1);
    return {projectId, pieceId, requestId, attemptId:result.turn.attempt_id, turnId, version:baseVersion+1, visual};
  }
  async function selectReference({projectId,pieceId,requestId}) {
    const id = randomUUID(), mime = 'image/png';
    const selection = {version:1,references:[{id,inputOrigin:'local-upload',source:null}],projectReferenceIds:[id],posts:[]};
    const store = createReferenceAuthorityStore(config, fetchApi);
    const written = await store.write(actor, {projectId,commandId:randomUUID(),expectedRevision:0,state:selection});
    assert.equal(written.status,'applied');
    const original = {mime,byteLength:png.length,sha256:createHash('sha256').update(png).digest('hex')};
    const visualInput = parseVisualInputManifest({version:2,policy:'optimized-v1',externalConsent:false,entries:[{
      ...selection.references[0],ordinal:1,role:'reference',original,transport:{...original,width:9,height:16},transformation:'none',
    }]});
    const scope = {projectId,conversationId:pieceId,batchId:null,purpose:'artwork',requestId};
    const frozen = await store.snapshot(actor, {...scope,selectionRevision:1,manifestJson:JSON.stringify(visualInput),
      consentId:null,consentSecret:null});
    assert.equal(frozen.status,'created');
    const check = () => createVisualAuthority(config,true,fetchApi)({...scope,actor,visualInput,consentHeader:null});
    const visualAuthority = await check();
    assert.ok(visualAuthority);
    const images = [{id,role:'reference',mime,data:png.toString('base64')}];
    return {id,visualAuthority,check,artworkInput:{literalText:{headline:'',price:'',date:''},source:null,images,visualInput,format:'story'}};
  }
  async function recovery(body, who = actor) {
    const response = await studioAttemptsRoute(request(body), config, async () => who, fetchApi);
    assert.equal(response.status, 200);
    return response.json();
  }

  const refs = references({actor, config, fetchApi, colorBase});
  async function completeBatch(destination, inspectFrom) {
    const fresh = await refs.propose(destination);
    const replies = await Promise.all([fresh.execute(),fresh.execute()]);
    assert.deepEqual(replies.map(r => r.status).sort(), [200,409]);
    assert.equal((await fresh.execute()).status, 409);
    assert.equal(refs.count(), 2);
    assert.equal(refs.generated.length, 3);
    assert.equal(new Set(refs.generated).size, 3);
    const receipt = await refs.batchStore.getBatch(actor, destination.projectId, fresh.batchId);
    assert.equal(receipt.state, 'completed');
    assert.equal(receipt.pieceId, destination.pieceId ?? null);
    assert.deepEqual(receipt.images.map(x => x.status), ['completed', 'completed', 'completed']);
    assert.equal(Date.parse(receipt.nextAt) - Date.parse(receipt.completedAt), 15000);
    assert.deepEqual(receipt.images.map(x => x.requestId), fresh.imageIds);
    for (const [index,image] of fresh.imageIds.entries()) {
      const path = '/storage/v1/object/authenticated/compor-exploration-images/' + [actor.userId,destination.projectId,image + '.png'].join('/');
      await readPng(await send(path), colorBase + index);
      assert.equal((await send(path, null, other)).ok, false);
    }
    const snapshot = await recovery({op:'inspect', projectId:inspectFrom, batchId:fresh.batchId, intentId:fresh.intentId});
    assert.deepEqual(snapshot, {post:null, references:{
      projectId:destination.projectId, conversationId:destination.pieceId ?? 'references',
      batchId:fresh.batchId, intentId:fresh.intentId, status:'completed',
    }});
  }

  // A new account per scenario keeps the real per-owner cooldown intact.
  if (scenario !== 'references') {
    const origin = await post(await project(actor));
    const revoked = await refs.propose(origin);
    await revoked.revoke();
    const destination = scenario === 'same-post' ? origin :
      await post(scenario === 'other-post' ? origin.projectId : await project(actor));
    assert.equal(destination.projectId === origin.projectId, scenario !== 'other-project');
    assert.equal(destination.pieceId === origin.pieceId, scenario === 'same-post');
    const inspect = () => recovery({op:'inspect', projectId:destination.projectId,
      batchId:revoked.batchId, intentId:revoked.intentId});
    const expected = {post:null, references:{projectId:origin.projectId, conversationId:origin.pieceId,
      batchId:revoked.batchId, intentId:revoked.intentId, status:'archivable'}};
    assert.deepEqual(await inspect(), expected);
    assert.equal((await revoked.execute()).status, 409);
    assert.equal(refs.generated.length, 0);
    await completeBatch(destination, origin.projectId);
    assert.deepEqual(await inspect(), expected);
    assert.equal(await refs.batchStore.getBatch(actor, origin.projectId, revoked.batchId), null);
    return {postCalls:0, proposals:refs.generated.length, plans:refs.count()};
  }

  const credentials = {url:service, anonKey:key, fetch:fetchApi};
  const chatStore = createStudioStore(credentials);
  const attempts = createSupabaseAttemptStore(credentials);
  const signing = {secret, source:'byok', apiKey};
  const chatBindings = createCredentialSessionBindings(signing);
  async function reconcileDelivery({projectId,pieceId,requestId,turnId,sessionId}, restore, evidence) {
    assert.equal(evidence.deliveryPending, undefined);
    await chatStore.state({actor, projectId, requestId, turnId, state:'running'});
    assert.deepEqual(await restore(), {...evidence, deliveryPending:true});
    const reads = [];
    const {chat} = createStudioChatHandlers({
      appOrigin:app, resolveActor:async () => actor,
      ownsProject:args => ownsSupabaseProject({...args, config, fetch:fetchApi}),
      store:chatStore, attempts, bindings:chatBindings, studioBindings:createCredentialStudioBindings(signing),
      canReconcileStored:scope => canReconcileStored(config, scope, fetchApi),
      fetch:async (url, init) => {
        const path = new URL(url).pathname;
        reads.push([init.method ?? 'GET',path]);
        if (path.endsWith('/turns')) return Response.json({has_more:false, data:[{
          id:turnId, session_id:sessionId, subagent_id:null, status:'completed',
        }]});
        return Response.json({id:sessionId, status:'idle', required_actions:[]});
      },
    });
    const session = '/v1/agents/sessions/' + sessionId;
    for (let i=0; i<2; i++) {
      const result = await chat(request({op:'reconcile_stored', projectId, requestId, conversationId:pieceId, apiKey}));
      assert.equal(result.status, 200);
      assert.deepEqual(await result.json(), {status:'completed', retryAutomatically:false});
      assert.deepEqual(reads, [['GET',session],['GET',session + '/turns']]);
      assert.equal((await chatStore.get({actor,projectId,requestId})).state, 'completed');
      assert.deepEqual(await restore(), evidence);
    }
  }

  const a = await project(actor), b = await project(actor), c = await project(actor);
  const foreign = await project(other);
  const revoked = await refs.propose({projectId:a});
  await revoked.revoke();
  const same = await post(b);
  const old = await start(same, 0);
  const inspect = {op:'inspect', projectId:c, requestId:old.requestId, intentId:revoked.intentId, batchId:revoked.batchId};
  for (let i=0; i<4; i++) {
    const snapshot = await recovery(inspect);
    assert.deepEqual(snapshot.references, {projectId:a, conversationId:'references', intentId:revoked.intentId, batchId:revoked.batchId, status:'archivable'});
    assert.deepEqual(snapshot.post, {projectId:b, requestId:old.requestId, status:'unsubmitted'});
  }
  assert.deepEqual(await recovery({...inspect, projectId:foreign}, other), {post:null, references:null});
  const close = {op:'close_unsubmitted', projectId:b, requestId:old.requestId};
  const closed = await Promise.all([recovery(close), recovery(close)]);
  assert.deepEqual(closed.map(x => x.status), ['closed','closed']);
  assert.equal((await recovery(inspect)).post.status, 'closed');
  assert.equal((await revoked.execute()).status, 409);
  assert.equal(refs.generated.length, 0);
  const reservations = createImageToolReservationStore({url:service, anonKey:key, fetch:fetchApi});
  const call = turn => ({...turn, actor, userId:actor.userId, sessionId:'sess_' + turn.requestId, callId:'exec_' + turn.requestId});
  await assert.rejects(reservations.reserve(call(old)));
  const storage = createPrivateImageHandler({appOrigin:app, supabaseUrl:service, publishableKey:key, authenticate:async () => actor, fetch:fetchApi});
  const bindings = createSessionBindings({secret});
  let postCalls = 0;
  for (const destination of [same, await post(b), await post(c)]) {
    const turn = await start(destination, destination === same ? 1 : 0);
    const action = call(turn);
    const visual = turn.visual;
    const color = postCalls + 1;
    const prompt = 'Esboço sobre fundo azul';
    const proposal = visual ? {prompt,operation:'create',baseImageId:null,referenceIds:[visual.id]} : {prompt};
    const actionBinding = bindings.issueApprovedAction({...action, artworkInput:visual?.artworkInput,
      actionBinding:bindings.issueAction({...action, proposal, visualInputDigest:visual?.visualAuthority.manifestDigest})});
    const execute = createImageToolExecution({bindings, reservations, appOrigin:app, imageStorageHandler:storage,
      checkVisualAuthority:async () => Boolean(await visual?.check()),
      ownsVersion:args => ownsSupabaseVersion({...args, config, fetch:fetchApi}),
      fetch:async () => Response.json({id:action.sessionId, status:'requires_action', required_actions:[{
        type:'function_call', name:'generate_image', turn_id:action.turnId, call_id:action.callId, arguments:proposal,
      }]}),
      imageHandler:async input => {
        postCalls++;
        assert.deepEqual((await input.json()).images, visual ? [{mime:'image/png',data:png.toString('base64')}] : []);
        return Response.json({imageBase64:fixturePng(color).toString('base64')});
      },
    });
    const run = () => execute({...action, actionBinding, apiKey, explicitApproval:true,
      artworkInput:visual?.artworkInput,visualAuthority:visual?.visualAuthority});
    const before = postCalls;
    if (visual) {
      const changed = structuredClone(visual.artworkInput);
      changed.images[0].data = fixturePng(201).toString('base64');
      const refused = await execute({...action, actionBinding, apiKey, explicitApproval:true,
        artworkInput:changed, visualAuthority:visual.visualAuthority});
      assert.equal(refused.status, 'rejected');
      assert.equal(postCalls, before);
    }
    const results = await Promise.all([run(),run()]);
    assert.equal(results.filter(x => x.status === 'completed').length, 1, results.map(x => x.status).join(','));
    // Discard both replies. Recovery must identify the asset before final delivery to the agent.
    const restore = () => recovery({op:'inspect', projectId:c, requestId:turn.requestId}).then(x => x.post);
    const evidence = await restore();
    assert.equal(evidence.status, 'stored');
    assert.deepEqual([evidence.projectId,evidence.pieceId,evidence.version], [destination.projectId,destination.pieceId,turn.version]);
    const asset = {projectId:evidence.projectId, pieceId:evidence.pieceId, version:evidence.version, assetId:evidence.assetId};
    await readPng(await storage(new Request(app + '/image?' + new URLSearchParams(asset))), color);
    const path = ['compor-project-images', actor.userId, asset.projectId, asset.pieceId, asset.version, asset.assetId + '.png'].join('/');
    assert.equal((await send('/storage/v1/object/authenticated/' + path, null, other)).ok, false);
    const linked = await rpc('bind_piece_version_image', {
      p_project_id:asset.projectId,p_piece_id:asset.pieceId,p_version:asset.version,p_asset_id:asset.assetId,
    });
    assert.deepEqual(linked, {status:'bound',assetId:asset.assetId});
    assert.deepEqual(await restore(), evidence);
    if (visual) await reconcileDelivery(action, restore, evidence);
    assert.equal((await recovery({...close, projectId:turn.projectId, requestId:turn.requestId})).status, 'unverified');
    await run();
    assert.equal(postCalls - before, 1);
  }
  await completeBatch({projectId:a}, c);
  return {postCalls, proposals:refs.generated.length, plans:refs.count()};
}
