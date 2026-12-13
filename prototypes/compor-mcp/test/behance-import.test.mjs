import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { importBehanceReference, parseBehanceUrl } from '../dist/providers/behance_import.js';

const projectUrl = 'https://www.behance.net/gallery/123456';
const cdn = 'https://mir-s3-cdn-cf.behance.net';
const retrievedAt = '2026-12-12T12:00:00.000Z';
const now = () => new Date(retrievedAt);
const html = (body, init) => new Response(body, { ...init, headers: { 'content-type': 'text/html', ...init?.headers } });
const fixture = (name) => readFile(new URL(`fixtures/behance/${name}.html`, import.meta.url), 'utf8');
const error = (code) => ({ ok: false, error: code });

test('parses supported public page shapes and strips URL tracking', () => {
  assert.deepEqual(parseBehanceUrl('https://behance.net/gallery/123456/name/?tracking=1#x'),
    { kind: 'project', id: '123456', url: `${projectUrl}/name` });
  assert.deepEqual(parseBehanceUrl('https://www.behance.net/Lia-Studio/'),
    { kind: 'profile', id: 'lia-studio', url: 'https://www.behance.net/Lia-Studio' });
  assert.deepEqual(parseBehanceUrl('https://www.behance.net/lia/moodboards'),
    { kind: 'profile', id: 'lia', url: 'https://www.behance.net/lia/moodboards' });
  assert.deepEqual(parseBehanceUrl('https://example.behance.net/moodboard/999/vibes'),
    { kind: 'moodboard', id: '999', url: 'https://www.behance.net/moodboard/999/vibes' });
});

test('rejects invalid URLs before any fetch', async () => {
  let calls = 0;
  const fetchApi = async () => { calls++; throw Error('unexpected call'); };
  for (const url of [
    'http://www.behance.net/lia', 'https://www.behance.net.evil.example/lia', 'https://evilbehance.net/lia',
    'https://www.behance.net@evil.example/lia', 'https://user@www.behance.net/lia',
    'https://www.behance.net:8443/lia', 'https://www.behance.net\\@evil.example/lia',
    `${cdn}/avatar.jpg`, 'https://www.behance.net/search', 'https://www.behance.net/gallery/no-id',
    'https://www.behance.net/lia/unknown', 'https://www.behance.net/lia%2Fadmin',
  ]) {
    assert.deepEqual(await importBehanceReference(url, { fetchApi }), error('invalid_url'), url);
  }
  assert.equal(calls, 0);
});

test('extracts a project from meta and embedded JSON without reading any images', async () => {
  const body = await fixture('project');
  const calls = [];
  const result = await importBehanceReference(projectUrl, { now, fetchApi: async (url, options) => {
    calls.push(url);
    assert.equal(options.redirect, 'manual');
    assert.ok(options.signal instanceof AbortSignal);
    assert.equal(options.signal.aborted, false);
    assert.deepEqual(Object.keys(options.headers), ['accept']);
    return html(body);
  }});
  assert.deepEqual(calls, [projectUrl]);
  const cover = `${cdn}/project_modules/404/cover.jpg?one=1&two=2`;
  assert.deepEqual(result, { ok: true, candidate: {
    kind: 'project', title: 'Identidade editorial', coverUrl: cover,
    imageUrls: [cover, `${cdn}/project_modules/1400/module-a.jpg`, `${cdn}/project_modules/1400/module-b.png`],
    tags: ['Editorial', 'Direção de arte', 'Tipografia'], fields: ['Graphic Design'],
    provenance: {
      source: 'behance', sourceUrl: `${projectUrl}/Identidade-Editorial`, author: 'Lia Costa',
      retrievedAt, usage: 'preview_only', generationAuthority: false,
    },
  }});
});

test('imports a profile from Open Graph and ignores unrelated canonical metadata', async () => {
  const body = await fixture('profile');
  const url = 'https://www.behance.net/lia';
  assert.deepEqual(await importBehanceReference(url, { now, fetchApi: async () => html(body) }), {
    ok: true, candidate: {
      kind: 'profile', title: 'Lia & Estúdio 🎨', coverUrl: `${cdn}/profile/avatar.jpg`,
      imageUrls: [`${cdn}/profile/avatar.jpg`], tags: [], fields: [],
      provenance: { source: 'behance', sourceUrl: url, author: 'Lia Costa', retrievedAt, usage: 'preview_only', generationAuthority: false },
    },
  });
});

test('imports a moodboard from a JSON assignment without executing scripts', async () => {
  const body = await fixture('moodboard');
  const url = 'https://www.behance.net/moodboard/999/Tipos-e-texturas';
  assert.deepEqual(await importBehanceReference(url, { now, fetchApi: async () => html(body) }), {
    ok: true, candidate: {
      kind: 'moodboard', title: 'Tipos e texturas', coverUrl: `${cdn}/moodboard/cover.jpg`,
      imageUrls: [`${cdn}/moodboard/cover.jpg`, `${cdn}/moodboard/type.webp`],
      tags: ['Tipografia'], fields: ['Design Editorial'],
      provenance: { source: 'behance', sourceUrl: url, author: 'Lia Costa', retrievedAt, usage: 'preview_only', generationAuthority: false },
    },
  });
});

test('classifies HTTP failures without following redirects', async () => {
  for (const [status, code] of [
    [302, 'blocked'], [401, 'blocked'], [403, 'blocked'], [429, 'blocked'],
    [451, 'blocked'], [404, 'not_found'], [410, 'not_found'], [503, 'unavailable'],
  ]) {
    const calls = [];
    assert.deepEqual(await importBehanceReference(projectUrl, { fetchApi: async (url) => {
      calls.push(url);
      return html('ignored', { status, headers: { location: 'https://evil.example/' } });
    }}), error(code), String(status));
    assert.deepEqual(calls, [projectUrl]);
  }
  assert.deepEqual(await importBehanceReference(projectUrl, {
    fetchApi: async () => { throw new DOMException('timed out', 'TimeoutError'); },
  }), error('unavailable'));
});

test('rejects non-HTML and metadata hidden inside comments, attributes, or runnable scripts', async () => {
  const fakeMeta = '<meta property="og:title" content="Fake">';
  for (const response of [
    new Response(fakeMeta, { headers: { 'content-type': 'application/json' } }),
    html(`<!--${fakeMeta}--><div title='${fakeMeta}'></div><script>const fake = '${fakeMeta}';</script>`),
  ]) {
    assert.deepEqual(await importBehanceReference(projectUrl, { fetchApi: async () => response }), error('parse_failure'));
  }
});

test('rejects oversized advertised and streamed bodies and cancels excess reads', async () => {
  const announced = html('small', { headers: { 'content-length': String(1024 * 1024 + 1) } });
  let cancelled = false;
  const stream = new ReadableStream({
    start(controller) {
      controller.enqueue(new Uint8Array(1024 * 1024));
      controller.enqueue(new Uint8Array(1));
    },
    cancel() { cancelled = true; },
  });
  for (const response of [announced, html(stream)]) {
    assert.deepEqual(await importBehanceReference(projectUrl, { fetchApi: async () => response }), error('oversize'));
  }
  assert.equal(cancelled, true);
});
