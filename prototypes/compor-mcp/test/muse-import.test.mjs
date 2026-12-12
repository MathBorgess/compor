import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { connectAllume, importMuseBoard, loadApprovedImage } from '../dist/providers/muse_import.js';

const fake = fileURLToPath(new URL('fixtures/muse/fake-allume.mjs', import.meta.url));
const boardId = 'board_moodboard';
const consent = { source: 'muse', scope: 'read_only', boardId, grantedAt: '2026-12-12T18:00:00.000Z' };
const now = () => new Date('2026-12-12T18:30:00.000Z');
const connect = (mode = 'read_only', timeoutMs = 2000) =>
  connectAllume({ command: process.execPath, args: [fake], env: { ...process.env, FAKE_ALLUME_MODE: mode }, timeoutMs });

async function withClient(mode, fn) {
  const client = await connect(mode);
  try { return await fn(client); } finally { client.close(); }
}

test('imports an authorized board over stdio as preview-only candidates', async () => {
  const result = await withClient('read_only', client => importMuseBoard({ client, consent, boardId, now }));
  assert.equal(result.ok, true);
  const { candidates, skipped, writeToolsVisible, provenance } = result.value;
  assert.deepEqual(candidates.map(c => [c.kind, c.cardId]), [
    ['image', 'card_img_1'], ['link', 'card_pin'], ['link', 'card_be'], ['link', 'card_site'], ['note', 'card_note'],
  ]);
  assert.deepEqual(candidates.filter(c => c.kind === 'link').map(c => [c.url, c.handoff]), [
    ['https://br.pinterest.com/pin/123456/', 'pinterest'],
    ['https://www.behance.net/gallery/987654/Verao', 'behance'],
    ['https://example.com/colecao', null],
  ]);
  assert.equal(candidates[4].untrusted, true);
  assert.equal(skipped, 4);
  assert.equal(writeToolsVisible, false);
  assert.deepEqual(provenance, {
    source: 'muse', app: 'allume', transport: 'local_stdio', boardId,
    retrievedAt: '2026-12-12T18:30:00.000Z', usage: 'preview_only', generationAuthority: false,
  });
});

test('requires read-only consent for the same board before calling Allume', async () => {
  let calls = 0;
  const client = { listTools: async () => { calls++; return []; }, callTool: async () => { calls++; throw Error('unexpected'); }, close() {} };
  for (const bad of [undefined, { ...consent, boardId: 'other' }, { ...consent, scope: 'read_write' }, { ...consent, grantedAt: 'x' }]) {
    assert.deepEqual(await importMuseBoard({ client, consent: bad, boardId }), { ok: false, error: 'consent_required' });
  }
  assert.deepEqual(await importMuseBoard({ client, consent: { ...consent, boardId: '../x' }, boardId: '../x' }), { ok: false, error: 'invalid_id' });
  assert.equal(calls, 0);
});

test('flags write mode and never calls write tools', async () => {
  await withClient('read_write', async client => {
    const result = await importMuseBoard({ client, consent, boardId, now });
    assert.equal(result.value.writeToolsVisible, true);
    await assert.rejects(client.callTool('delete', { id: 'card_img_1' }), { code: 'consent_required' });
  });
});

test('maps helper failures to explicit errors', async () => {
  for (const [mode, error] of [['disabled', 'mcp_disabled'], ['not_running', 'not_running'], ['garbage', 'parse_failure']]) {
    assert.deepEqual(await withClient(mode, client => importMuseBoard({ client, consent, boardId })), { ok: false, error }, mode);
  }
  const missing = { ...consent, boardId: 'board_missing' };
  assert.deepEqual(await withClient('read_only', client => importMuseBoard({ client, consent: missing, boardId: 'board_missing' })),
    { ok: false, error: 'not_found' });
  await assert.rejects(connectAllume({ command: '/nonexistent/allume-cli' }), { code: 'not_installed' });
  await assert.rejects(connect('exit'), { code: 'unavailable' });
  const slow = await connect('hang', 200);
  try { assert.deepEqual(await importMuseBoard({ client: slow, consent, boardId }), { ok: false, error: 'unavailable' }); } finally { slow.close(); }
});

test('rejects servers without the expected board tool', async () => {
  const client = { listTools: async () => [{ name: 'search', inputSchema: { properties: {} } }], callTool: async () => { throw Error('unexpected'); }, close() {} };
  assert.deepEqual(await importMuseBoard({ client, consent, boardId }), { ok: false, error: 'incompatible_server' });
});

test('loads image bytes only for selected cards and checks magic bytes', async () => {
  await withClient('read_only', async client => {
    const base = { client, consent, boardId };
    assert.deepEqual(await loadApprovedImage({ ...base, cardId: 'card_img_1', approvedCardIds: new Set() }), { ok: false, error: 'not_approved' });
    const image = await loadApprovedImage({ ...base, cardId: 'card_img_1', approvedCardIds: new Set(['card_img_1']) });
    assert.equal(image.ok, true);
    assert.equal(image.mimeType, 'image/png');
    assert.match(image.sha256, /^[a-f0-9]{64}$/);
    assert.deepEqual(await loadApprovedImage({ ...base, cardId: 'card_fake_png', approvedCardIds: new Set(['card_fake_png']) }),
      { ok: false, error: 'unsupported_media' });
    assert.deepEqual(await loadApprovedImage({ ...base, cardId: 'card_note', approvedCardIds: new Set(['card_note']) }),
      { ok: false, error: 'unsupported_media' });
    assert.deepEqual(await loadApprovedImage({ ...base, cardId: 'card_img_1', approvedCardIds: new Set(['card_img_1']), maxBytes: 4 }),
      { ok: false, error: 'oversize' });
  });
});
