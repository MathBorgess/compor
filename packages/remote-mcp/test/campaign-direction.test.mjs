import test from 'node:test';
import assert from 'node:assert/strict';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { createRemoteMcpHandler } from '../src/index.js';
import { createSupabaseCampaignStore } from '../src/campaign-direction.js';

const projectId = '11111111-1111-4111-8111-111111111111';
const commandId = '22222222-2222-4222-8222-222222222222';
const facts = { brand: 'Ateliê Maré', offer: 'Oficina para iniciantes', price: 'R$ 180' };
const command = { projectId, commandId, op: 'review_contract', expectedVersion: 0, facts, review: 'approved' };
const applied = { status: 'applied', projectId, commandId, version: 1, contract: {
  facts, review: 'approved', omissions: ['date', 'time', 'location', 'spots'],
  conflicts: { hierarchyDate: 'omit_date', counterexampleCrop: 'preserve_rim' },
} };

async function connectCampaign(t, store) {
  const handle = createRemoteMcpHandler({ authenticate: async () => ({ userId: 'alice' }), campaignStore: store });
  const client = new Client({ name: 'teste', version: '1' });
  await client.connect(new StreamableHTTPClientTransport(new URL('https://compor.test/mcp'), {
    requestInit: { headers: { Authorization: 'Bearer token-fixture' } },
    fetch: (input, init) => handle(new Request(input, init)),
  }));
  t.after(() => client.close());
  return { client, call: command => client.callTool({ name: 'campaign_direction', arguments: { command } }) };
}

test('MCP autenticado valida fatos e permite recuperar o recibo de resultado incerto', async t => {
  const operations = [];
  const store = createSupabaseCampaignStore({ url: 'https://project.supabase.co', anonKey: 'public-test', fetchImpl: async (url, init) => {
    assert.equal(url.pathname, '/rest/v1/rpc/execute_campaign_direction');
    assert.equal(init.headers.authorization, 'Bearer token-fixture');
    const input = JSON.parse(init.body);
    assert.equal(input.p_project_id, projectId);
    operations.push(input.p_operation);
    if (operations.length === 1) throw Error('response lost after dispatch');
    return Response.json(applied);
  } });
  const { call } = await connectCampaign(t, store);
  const wrong = await call({ ...command, facts: { ...facts, price: 'R$ 190' } });
  assert.equal(wrong.isError, true);
  const selection = await call({ ...command, expectedVersion: 2, action: { kind: 'image', imageId: commandId } });
  assert.equal(selection.isError, true);
  assert.equal(operations.length, 0);
  assert.deepEqual((await call(command)).structuredContent, { status: 'unknown', retryAutomatically: false });
  assert.deepEqual((await call({ op: 'receipt', commandId, projectId })).structuredContent, applied);
  const { projectId: scope, ...operation } = command;
  assert.equal(scope, projectId);
  assert.deepEqual(operations, [operation, { op: 'receipt', commandId }]);
});

const workspace = { choice: 'A', title: facts.offer, undoTitle: null, font: 'suggested' };
const found = { status: 'found', projectId, version: 2, contract: { ...applied.contract, workspace } };
const approvals = { status: 'approvals', projectId, version: 2, proofs: ['poster1'] };
const approve = { op: 'approve_variant', projectId, expectedVersion: 2, proof: 'poster1' };
const accepted = { status: 'approved_variant', projectId, version: 2, proof: 'poster1' };

test('MCP consulta prova e aceites por versão sem oferecer nem enviar o aceite humano', async t => {
  const operations = [];
  const store = createSupabaseCampaignStore({ url: 'https://project.supabase.co', anonKey: 'public-test', fetchImpl: async (url, init) => {
    const { p_operation: operation } = JSON.parse(init.body);
    operations.push(operation);
    return Response.json(operation.op === 'proof' ? found : approvals);
  } });
  const { client, call } = await connectCampaign(t, store);
  const tool = (await client.listTools()).tools.find(item => item.name === 'campaign_direction');
  assert.doesNotMatch(JSON.stringify(tool.inputSchema), /approve_variant/);
  assert.equal((await call(approve)).isError, true);
  assert.equal((await call({ projectId, op: 'proof', version: 0 })).isError, true);
  assert.equal((await call({ projectId, op: 'approvals' })).isError, true);
  assert.deepEqual((await call({ projectId, op: 'proof' })).structuredContent, found);
  assert.deepEqual((await call({ projectId, op: 'proof', version: 2 })).structuredContent, found);
  assert.deepEqual((await call({ projectId, op: 'approvals', version: 2 })).structuredContent, approvals);
  assert.deepEqual(operations, [{ op: 'proof' }, { op: 'proof', version: 2 }, { op: 'approvals', version: 2 }]);
});

test('adaptador associa prova, aceite e consulta ao projeto, versão e variante exatos', async () => {
  let result = accepted;
  const store = createSupabaseCampaignStore({ url: 'https://project.supabase.co', anonKey: 'public-test',
    fetchImpl: async () => Response.json(result),
  });
  const execute = input => store.execute({ token: 'token-fixture' }, input);
  const proof = { op: 'proof', projectId, version: 2 };
  const read = { op: 'approvals', projectId, version: 2 };
  assert.deepEqual(await execute(approve), accepted);
  for (const [input, response] of [
    [approve, { ...accepted, proof: 'banner' }],
    [approve, { ...accepted, version: 3 }],
    [approve, { ...accepted, projectId: commandId }],
    [approve, approvals],
    [proof, { ...found, version: 3 }],
    [proof, { ...found, contract: applied.contract }],
    [proof, { ...found, contract: { ...found.contract, review: 'draft' } }],
    [proof, { ...found, contract: { ...found.contract, workspace: { ...workspace, choice: 'C' } } }],
    [read, { ...approvals, version: 3 }],
    [read, { ...approvals, proofs: ['poster1', 'poster1'] }],
    [read, accepted],
  ]) {
    result = response;
    await assert.rejects(execute(input));
  }
  result = { status: 'absent' };
  assert.deepEqual(await execute(proof), result);
  assert.deepEqual(await execute(read), result);
  result = { status: 'conflict', currentVersion: 3 };
  assert.deepEqual(await execute(approve), result);
});
