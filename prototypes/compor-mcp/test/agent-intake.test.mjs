import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { CreateMessageRequestSchema, ElicitRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import { createComporServer } from '../dist/server.js';

async function connect(t, { sample, elicit, fakeProvider, enabled = true } = {}) {
  const server = createComporServer(enabled ? { agentIntake: { fakeProvider } } : {});
  const client = new Client({ name: 'fake-agent', version: '1' }, {
    capabilities: { ...(sample ? { sampling: {} } : {}), ...(elicit ? { elicitation: { form: {} } } : {}) },
  });
  if (sample) client.setRequestHandler(CreateMessageRequestSchema, ({ params }) => sample(params));
  if (elicit) client.setRequestHandler(ElicitRequestSchema, ({ params }) => elicit(params));
  const [ct, st] = InMemoryTransport.createLinkedPair();
  t.after(async () => { await client.close(); await server.close(); });
  await server.connect(st);
  await client.connect(ct);
  return client;
}

function add(client, value = 'Contraste entre fundo e título', extra = {}) {
  return call(client, 'add_reference', { operationId: randomUUID(), reference: { kind: 'text', value }, ...extra });
}

async function call(client, name, args) {
  const reply = await client.callTool({ name, arguments: args });
  assert.ok(!reply.isError, JSON.stringify(reply.content));
  return reply.structuredContent;
}

test('local intake asks the fake client for a hint and executes only the elicited selection', async t => {
  const invocations = [];
  let samples = 0;
  let selected;
  const client = await connect(t, {
    sample: params => {
      samples++;
      assert.equal(params.includeContext, 'none');
      assert.deepEqual(params.messages, [{ role: 'user', content: { type: 'text', text: 'Usar contraste' } }]);
      assert.equal(params.tools, undefined);
      return { role: 'assistant', model: 'fake-model', content: { type: 'text', text: 'Testar hierarquia sem copiar.' } };
    },
    elicit: params => {
      assert.equal(params.mode, 'form');
      assert.deepEqual(params.requestedSchema.properties.referenceIds.items.anyOf[0], { const: selected, title: 'Usar contraste' });
      return { action: 'accept', content: { generate: true, referenceIds: [selected] } };
    },
    fakeProvider: async request => { invocations.push(request); return 'completed'; },
  });
  const operationId = randomUUID();
  const { reference } = await add(client, 'Usar contraste', { operationId, sampleHint: true });
  selected = reference.referenceId;
  assert.equal(reference.sourceClient, 'fake-agent');
  assert.ok(Number.isFinite(Date.parse(reference.createdAt)));
  assert.deepEqual(reference.hints, [{
    kind: 'hypothesis', method: 'sampling', sourceClient: 'fake-agent', createdAt: reference.hints[0].createdAt,
    model: 'fake-model', text: 'Testar hierarquia sem copiar.',
  }]);
  assert.ok(Number.isFinite(Date.parse(reference.hints[0].createdAt)));
  assert.equal((await add(client, 'Usar contraste', { operationId, sampleHint: true })).reference.referenceId, selected);
  assert.equal(samples, 1);
  const unused = (await add(client)).reference.referenceId;
  assert.deepEqual((await call(client, 'list_references', { limit: 1 })).references, [reference]);
  assert.equal((await call(client, 'list_references', { after: selected })).references[0].referenceId, unused);
  assert.equal(invocations.length, 0);
  const request = { requestId: randomUUID(), referenceIds: [selected, unused], brief: 'Cartaz para revisão' };
  const receipt = await call(client, 'request_prototype', request);
  assert.equal(receipt.state, 'completed');
  assert.deepEqual(receipt.draft, { kind: 'synthetic', brief: request.brief, referenceIds: [selected] });
  assert.deepEqual(invocations, [{ ...request, referenceIds: [selected] }]);
  assert.deepEqual(await call(client, 'get_prototype_status', { requestId: request.requestId }), receipt);
});

test('clients without optional capabilities can add hints but cannot execute a prototype', async t => {
  const client = await connect(t, { fakeProvider: async () => assert.fail('ran without elicitation') });
  const { reference } = await add(client, '', { sampleHint: true, reference: { kind: 'link', value: 'https://fixture.invalid/reference', origin: 'origem declarada' } });
  assert.equal(reference.origin, 'origem declarada');
  assert.deepEqual(reference.hints, []);
  const { hint } = await call(client, 'add_hint', { referenceId: reference.referenceId, text: 'Dica revisada' });
  assert.equal(hint.kind, 'hypothesis');
  assert.equal(hint.method, 'manual');
  assert.equal((await call(client, 'list_references', {})).references[0].hints[0].text, 'Dica revisada');
  const requestId = randomUUID();
  const pending = await call(client, 'request_prototype', { requestId, referenceIds: [reference.referenceId], brief: 'Rascunho' });
  assert.deepEqual(pending, { requestId, state: 'pending', nextAction: 'confirm_in_studio', retryAutomatically: false });
  assert.deepEqual(await call(client, 'get_prototype_status', { requestId }), pending);
  const other = await connect(t);
  assert.deepEqual((await call(other, 'list_references', {})).references, []);
  assert.equal((await other.callTool({ name: 'get_prototype_status', arguments: { requestId } })).isError, true);
});

test('sampling refusal preserves the reference and denied or false form consent never invokes the provider', async t => {
  let consentCalls = 0;
  let generationCalls = 0;
  const client = await connect(t, {
    sample: () => { throw Error('Sampling declined'); },
    elicit: () => ++consentCalls === 1 ? { action: 'decline' } : { action: 'accept', content: { generate: false } },
    fakeProvider: async () => { generationCalls++; return 'completed'; },
  });
  const { reference } = await add(client, 'Sem dica', { sampleHint: true });
  assert.deepEqual(reference.hints, []);
  assert.equal((await call(client, 'list_references', {})).references.length, 1);
  for (let i = 0; i < 2; i++) {
    const request = { requestId: randomUUID(), referenceIds: [], brief: 'Rascunho' };
    assert.equal((await call(client, 'request_prototype', request)).state, 'declined');
  }
  assert.equal(consentCalls, 2);
  assert.equal(generationCalls, 0);
});

test('unknown outcomes and duplicate requests never repeat the fake execution', async t => {
  let calls = 0;
  const client = await connect(t, {
    elicit: () => ({ action: 'accept', content: { generate: true } }),
    fakeProvider: async () => { calls++; throw Error('response lost'); },
  });
  const request = { requestId: randomUUID(), referenceIds: [], brief: 'Rascunho' };
  const expected = { requestId: request.requestId, state: 'unknown', retryAutomatically: false };
  assert.deepEqual(await call(client, 'request_prototype', request), expected);
  assert.deepEqual(await call(client, 'get_prototype_status', { requestId: request.requestId }), expected);
  assert.deepEqual(await call(client, 'request_prototype', request), expected);
  assert.equal(calls, 1);
});

test('only opted-in servers advertise the tools; invalid inputs fail closed', async t => {
  const disabled = await connect(t, { enabled: false });
  assert.ok(!(await disabled.listTools()).tools.some(tool => tool.name === 'add_reference'));
  const client = await connect(t);
  for (const reference of [
    { kind: 'text', value: 'x'.repeat(2001) },
    { kind: 'text', value: 'x', title: 'x'.repeat(161) },
    { kind: 'text', value: 'x', image: 'fake' },
    { kind: 'link', value: 'http://fixture.invalid' },
    { kind: 'link', value: 'https://user@fixture.invalid' },
    { kind: 'link', value: 'https://fixture.invalid/' + 'x'.repeat(2048) },
  ]) {
    assert.equal((await client.callTool({ name: 'add_reference', arguments: { operationId: randomUUID(), reference } })).isError, true);
  }
  assert.deepEqual((await call(client, 'list_references', {})).references, []);
  assert.equal((await client.callTool({ name: 'list_references', arguments: { limit: 21 } })).isError, true);
  const { reference } = await add(client);
  assert.equal((await client.callTool({ name: 'add_hint', arguments: { referenceId: reference.referenceId, text: 'x'.repeat(2001) } })).isError, true);
  assert.equal((await client.callTool({
    name: 'request_prototype',
    arguments: { requestId: randomUUID(), referenceIds: [randomUUID()], brief: 'Rascunho' },
  })).isError, true);
});
