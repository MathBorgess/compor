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

test('MCP autenticado valida fatos e permite recuperar o recibo de resultado incerto', async () => {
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
  const handle = createRemoteMcpHandler({ authenticate: async () => ({ userId: 'alice' }), campaignStore: store });
  const client = new Client({ name: 'teste', version: '1' });
  await client.connect(new StreamableHTTPClientTransport(new URL('https://compor.test/mcp'), {
    requestInit: { headers: { Authorization: 'Bearer token-fixture' } },
    fetch: (input, init) => handle(new Request(input, init)),
  }));
  const call = command => client.callTool({ name: 'campaign_direction', arguments: { command } });
  try {
    const wrong = await call({ ...command, facts: { ...facts, price: 'R$ 190' } });
    assert.equal(wrong.isError, true);
    assert.equal(operations.length, 0);
    assert.deepEqual((await call(command)).structuredContent, { status: 'unknown', retryAutomatically: false });
    assert.deepEqual((await call({ op: 'receipt', commandId, projectId })).structuredContent, applied);
    const { projectId: scope, ...operation } = command;
    assert.equal(scope, projectId);
    assert.deepEqual(operations, [operation, { op: 'receipt', commandId }]);
  } finally { await client.close(); }
});
