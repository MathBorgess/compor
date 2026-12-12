import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

async function connect(t, env = {}) {
  const client = new Client({ name: 'fixture-agent', version: '0' });
  await client.connect(new StdioClientTransport({
    command: process.execPath,
    args: [fileURLToPath(new URL('../dist/references_stdio.js', import.meta.url))],
    env,
  }));
  t.after(() => client.close());
  return client;
}

const preview = (client, request) => client.callTool({ name: 'preview_reference_source', arguments: { request } });
async function call(client, name, args) {
  const reply = await client.callTool({ name, arguments: args });
  assert.ok(!reply.isError, JSON.stringify(reply.content));
  return reply.structuredContent;
}

test('discovers the isolated connector and curates explicitly selected fixture and manual references', async t => {
  const client = await connect(t);
  const { tools } = await client.listTools();
  assert.deepEqual(tools.map(tool => tool.name).sort(), [
    'add_hint', 'add_reference', 'get_prototype_status', 'list_references', 'preview_reference_source', 'request_prototype',
  ]);
  assert.ok(tools.find(tool => tool.name === 'preview_reference_source').inputSchema.properties.request);
  const selected = [];
  for (const example of [
    { source: 'pinterest', url: 'https://www.pinterest.com/compor-demo/editorial/', limit: 1 },
    { source: 'pinterest', url: 'https://www.pinterest.com/pin/4711/' },
    { source: 'behance', url: 'https://www.behance.net/gallery/123456' },
    { source: 'muse', boardId: 'board_moodboard' },
  ]) {
    const result = await call(client, 'preview_reference_source', { request: { ...example, consent: true } });
    assert.equal(result.mode, 'fixture');
    assert.equal(result.usage, 'preview_only');
    assert.equal(result.generationAuthority, false);
    assert.equal(result.untrusted, true);
    assert.ok(result.candidates.length > 0);
    const capture = example.source === 'muse'
      ? result.candidates.find(card => card.kind === 'note').capture : result.candidates[0].capture;
    assert.ok(capture.origin.startsWith(`${example.source}:fixture`));
    selected.push(capture);
    if (example.source === 'muse') assert.equal(result.candidates.find(card => card.kind === 'image').capture, null);
  }
  assert.deepEqual((await call(client, 'list_references', {})).references, []);
  for (const reference of [...selected, { kind: 'link', value: 'https://example.invalid/inspiracao' }]) {
    const stored = await call(client, 'add_reference', { operationId: randomUUID(), reference });
    const { hint } = await call(client, 'add_hint', { referenceId: stored.reference.referenceId, text: 'Explorar contraste sem copiar.' });
    assert.equal(hint.kind, 'hypothesis');
  }
  const { references } = await call(client, 'list_references', {});
  assert.equal(references.length, 5);
  assert.equal(references[0].value, 'https://www.pinterest.com/pin/4711/');
  assert.equal(references.every(ref => ref.hints.length === 1), true);
});

test('requires consent and fails explicitly when a source is not available in fixture mode', async t => {
  const client = await connect(t);
  const request = { source: 'pinterest', url: 'https://www.pinterest.com/pin/123456/' };
  assert.equal((await preview(client, request)).isError, true);
  const missing = await preview(client, { ...request, consent: true });
  assert.equal(missing.isError, true);
  assert.equal(missing.structuredContent.code, 'fixture_only');
  assert.deepEqual((await call(client, 'list_references', {})).references, []);
});

test('limits the live Muse helper to the board configured by the host', async t => {
  const client = await connect(t, { COMPOR_ALLUME_COMMAND: '/nonexistent/allume-cli', COMPOR_ALLUME_BOARD_ID: 'approved' });
  const request = { source: 'muse', consent: true };
  assert.equal((await preview(client, { ...request, boardId: 'other' })).structuredContent.code, 'board_not_authorized');
  assert.equal((await preview(client, { ...request, boardId: 'approved' })).structuredContent.code, 'not_installed');
});
