import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { createServer } from 'node:net';
import { after, before } from 'node:test';
import { chromium } from 'playwright-core';
import { mockPostCatalog } from './mock-post-catalog.mjs';
import { sessionCookie, sessionCookieHeaders } from './session-cookie.mjs';
import { stopApp, waitForApp } from './wait-for-app.mjs';

const browserPath = process.env.BROWSER_EXECUTABLE_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const skip = !existsSync(browserPath);
const userId = '00000000-0000-4000-8000-000000000001';
const projectId = '00000000-0000-4000-8000-000000000003';
const projectBId = '00000000-0000-4000-8000-000000000004';
const captionActionId = '00000000-0000-4000-8000-000000000021';
const imageActionId = '00000000-0000-4000-8000-000000000022';
const imageAttemptId = '00000000-0000-4000-8000-000000000023';
const imageAssetId = '00000000-0000-4000-8000-000000000024';
const requestText = 'Divulgar meu curso de encadernação para iniciantes.';
const uploadName = 'Caderno de ensaio.png';
const reply = 'Pedido de arte e legenda recebido na simulação.';
const caption = 'Costure seu primeiro caderno durante a oficina de sábado.';
const pin = { id: 'e1_stitch', title: 'Costura à mão', board: 'behance/typography', originUrl: 'https://www.pinterest.com/pin/e1_stitch/', previewUrl: 'https://i.pinimg.com/236x/e1_stitch.png' };
const stopping = new AbortController();
let origin, child, browser;

before(async () => {
  if (skip) return;
  const socket = createServer();
  await new Promise(resolve => socket.listen(0, '127.0.0.1', resolve));
  const { port } = socket.address();
  await new Promise(resolve => socket.close(resolve));
  origin = `http://127.0.0.1:${port}`;
  let startup = '';
  child = spawn(process.execPath, ['node_modules/next/dist/bin/next', 'dev', '-p', String(port), '-H', '127.0.0.1'], {
    stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, SUPABASE_URL: 'https://example.supabase.co', SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_test', APP_ORIGIN: origin, NEXT_TELEMETRY_DISABLED: '1',
      COMPOR_CAROUSEL_RENDER_ENABLED: 'true', COMPOR_PRIVATE_IMAGES_ENABLED: 'true' },
  });
  for (const stream of [child.stdout, child.stderr]) stream.on('data', chunk => { startup = (startup + chunk).slice(-6000); });
  await waitForApp({ url: origin, child, signal: stopping.signal, headers: sessionCookieHeaders(origin), nextApp: true, diagnostics: () => startup, timeoutMs: 60000 });
  browser = await chromium.launch({ executablePath: browserPath, headless: true });
});

after(async () => {
  stopping.abort();
  try { await browser?.close(); }
  finally { await stopApp(child); }
});

async function fixture(t, viewport, { withPin = false, artwork = false } = {}) {
  const page = await browser.newPage({ viewport, hasTouch: viewport.width < 800 });
  page.setDefaultTimeout(10000);
  await page.context().addCookies([sessionCookie(origin)]);
  const projects = [], creations = [], chats = [], referenceCalls = [], unexpected = [], errors = [];
  const versionWrites = [], versions = [], imageRequests = [], actions = [], consults = [], requests = [];
  const versionImages = new Map();
  const imageUnknown = artwork === 'unknown';
  let loseNextPostReply = false, consultationExposesAction = false, pixels;
  let catalog;
  t.after(async () => {
    await page.close();
    assert.deepEqual(unexpected, [], 'a jornada usa apenas rotas locais simuladas');
    assert.deepEqual(errors, [], 'o compositor não lança erros no navegador');
  });
  page.on('pageerror', error => errors.push(error.message));
  await page.route('**/*', async route => {
    const request = route.request(), url = new URL(request.url());
    if (url.origin !== origin) {
      if (withPin && url.href === pin.previewUrl && request.method() === 'GET') return route.fulfill({ contentType: 'image/png', body: pixels });
      unexpected.push(`${request.method()} ${url.origin}`);
      return route.abort();
    }
    if (url.pathname.startsWith('/api/')) requests.push({ path: url.pathname, method: request.method(), query: url.search });
    if (url.pathname === '/auth/session') return route.fulfill({ json: { state: 'connected', userId } });
    if (url.pathname === '/api/projects') {
      if (request.method() === 'GET') return route.fulfill({ json: { projects } });
      const body = request.postDataJSON();
      assert.equal(request.method(), 'POST');
      creations.push(body);
      const id = [projectId, projectBId][projects.length];
      assert.ok(id, 'a fixture oferece dois projetos');
      const project = { id, title: body.title, revision: 1 };
      projects.push(project);
      return route.fulfill({ status: 201, json: { project } });
    }
    if (url.pathname === '/api/ai/credential-status') return route.fulfill({ json: { defaultAvailable: true } });
    if (url.pathname === '/api/pieces') {
      if (request.method() === 'POST' && artwork) {
        const body = request.postDataJSON();
        const version = { project_id: body.projectId, piece_id: body.pieceId, version: body.expectedVersion + 1, content: body.content };
        versionWrites.push(body);
        versions.push(version);
        return route.fulfill({ status: 201, json: { status: 'saved', version } });
      }
      assert.equal(request.method(), 'GET');
      const scope = url.searchParams.get('projectId');
      return route.fulfill({ json: { versions: versions.filter(version => version.project_id === scope), posts: [...catalog.records.values()].filter(post => post.projectId === scope) } });
    }
    if (url.pathname === '/api/studio/references/history') {
      referenceCalls.push('history');
      return route.fulfill({ json: { references: [] } });
    }
    if (url.pathname === '/api/studio/references/search') {
      referenceCalls.push('search');
      return route.fulfill({ json: { status: withPin ? 'ok' : 'empty', references: withPin ? [pin] : [] } });
    }
    if (withPin && url.pathname === '/api/studio/references/preview') {
      assert.equal(request.postDataJSON().previewUrl, pin.previewUrl);
      return route.fulfill({ contentType: 'image/png', body: pixels });
    }
    if (withPin && url.pathname === '/api/studio/references/signals' && request.postDataJSON()?.action === 'selected') {
      return route.fulfill({ status: 201, json: { signal: { ...request.postDataJSON(), createdAt: '2026-12-02T16:00:00.000Z' } } });
    }
    if (url.pathname.endsWith('/signals')) return route.fulfill({ json: { signals: [] } });
    if (url.pathname === '/api/studio/chat') {
      const body = request.postDataJSON();
      if (artwork && ['poll','inspect_pending'].includes(body.op)) {
        consults.push(body);
        if (body.op === 'inspect_pending') return route.fulfill({ status: 200, json: { status: consultationExposesAction ? 'action_required' : imageUnknown ? 'unknown' : 'completed', retryAutomatically: false } });
        if (consultationExposesAction) {
          const original = chats.find(chat => chat.requestId === body.requestId);
          assert.ok(original);
          const { pieceId, revision, baseVersion } = original.context;
          const args = { projectId: body.projectId, requestId: captionActionId, revision, pieceId, baseVersion, field: 'caption', value: 'Consulta não deve aplicar esta legenda.' };
          return route.fulfill({ status: 202, json: { status: 'action_required', action: { name: 'compor_editar_peca', args }, actionBinding: 'synthetic-caption-recovery' } });
        }
        return route.fulfill({ status: 202, json: { status: imageUnknown ? 'unknown' : 'completed', requestId: body.requestId, text: reply } });
      }
      chats.push(body);
      if (artwork) {
        const { pieceId, revision, baseVersion } = body.context;
        const args = { projectId: body.projectId, requestId: captionActionId, revision, pieceId, baseVersion, field: 'caption', value: caption };
        return route.fulfill({ status: 202, json: { status: 'action_required', action: { name: 'compor_editar_peca', args }, actionBinding: 'synthetic-caption' } });
      }
      return route.fulfill({ status: 202, json: { status: 'completed', text: reply } });
    }
    if (artwork && url.pathname === '/api/studio/action') {
      const body = request.postDataJSON();
      actions.push(body);
      const original = chats.find(chat => chat.requestId === body.requestId);
      assert.ok(original);
      assert.equal(body.result.status, 'completed');
      const prompt = 'Uma oficina de encadernação de sábado.';
      const proposal = { prompt, operation: 'create', baseImageId: null, referenceIds: original.context.references.map(reference => reference.id) };
      return route.fulfill({ status: 202, json: { status: 'consent_required', requestId: body.requestId, attemptId: imageAttemptId, imageActionId, proposal, prompt, actionBinding: 'synthetic-artwork', declineBinding: 'synthetic-decline' } });
    }
    if (artwork && url.pathname === '/api/agent/image') {
      imageRequests.push(request.postDataJSON());
      return route.fulfill(imageUnknown ? { status: 502, json: { error: 'result_unknown', assetId: imageAssetId } } : { status: 202, json: { status: 'accepted', assetId: imageAssetId } });
    }
    if (url.pathname === '/api/agent/image/hold') {
      const original = chats[0];
      if (!imageUnknown || !original || !imageRequests.length) return route.fulfill({ json: { screen: 'none' } });
      const body = request.postDataJSON();
      const { pieceId } = original.context;
      const post = [...catalog.records.values()].find(item => item.pieceId === pieceId);
      return route.fulfill({ json: { screen: 'result_unknown', sameProject: body.projectId === original.projectId, projectId: original.projectId,
        projectTitle: projects.find(item => item.id === original.projectId).title, pieceId, postTitle: post?.name,
        requestId: original.requestId, startedAt: '2026-12-02T16:00:00.000Z', kind: 'post' } });
    }
    if (artwork && url.pathname === '/api/agent/image/reconcile') {
      return route.fulfill({ status: 200, json: { status: imageUnknown ? 'unknown' : 'completed', ...(imageUnknown ? {} : { assetId: imageAssetId }) } });
    }
    if (artwork && url.pathname === '/api/piece-version-images') {
      const body = request.method() === 'POST' ? request.postDataJSON() : null;
      const key = `${body?.pieceId ?? url.searchParams.get('pieceId')}:${body?.version ?? url.searchParams.get('version')}`;
      if (body) {
        versionImages.set(key, body.assetId);
        return route.fulfill({ json: { status: 'bound', assetId: body.assetId } });
      }
      return route.fulfill({ json: { assetId: versionImages.get(key) ?? null } });
    }
    if (artwork && url.pathname === '/api/images' && url.searchParams.get('assetId') === imageAssetId) {
      return imageUnknown ? route.fulfill({ status: 404, json: { error: 'not_found' } }) : route.fulfill({ contentType: 'image/png', body: pixels });
    }
    if (url.pathname.startsWith('/api/')) {
      unexpected.push(`${request.method()} ${url.pathname}`);
      return route.fulfill({ status: 503, json: { error: 'unexpected_test_operation' } });
    }
    return route.continue();
  });
  catalog = await mockPostCatalog(page);
  if (withPin) await page.route('**/api/posts', async route => {
    if (!loseNextPostReply || route.request().method() !== 'POST') return route.fallback();
    loseNextPostReply = false;
    const body = route.request().postDataJSON();
    catalog.calls.push({ method: 'POST', body });
    catalog.records.set(`${body.projectId}:${body.pieceId}`, { ...body, deleted: false });
    return route.fulfill({ status: 502, json: { error: 'result_unknown' } });
  });
  await page.goto(`${origin}/?utm_source=fixture&utm_campaign=colecao`);
  if (artwork || withPin) pixels = Buffer.from(await page.evaluate(() => {
    const canvas = document.createElement('canvas');
    canvas.width = 32; canvas.height = 40;
    const context = canvas.getContext('2d');
    context.fillStyle = '#123eab'; context.fillRect(0, 0, 32, 40);
    return canvas.toDataURL('image/png').split(',')[1];
  }), 'base64');
  return { page, creations, catalog, chats, referenceCalls, requests, imageRequests, actions, consults, versionWrites, versionImages,
    loseNextPostReply: () => { loseNextPostReply = true; }, offerActionOnConsult: () => { consultationExposesAction = true; } };
}

const button = (page, name) => page.getByRole('button', { name, exact: typeof name === 'string' });
const editor = page => page.locator('[data-first-post-composer]');
const field = (page, name) => editor(page).getByLabel(name, { exact: true });
const input = page => field(page, 'O que você quer criar?');
const format = page => editor(page).getByRole('combobox', { name: /^Formato/ });
const createCalls = catalog => catalog.calls.filter(call => call.method === 'POST');

async function createProject(page, title) {
  await page.getByLabel('Nome do projeto', { exact: true }).fill(title);
  await button(page, 'Criar projeto e continuar').click();
  await input(page).waitFor();
}

async function openPinSelection(page) {
  await editor(page).getByRole('button', { name: 'Adicionar referências ao post', exact: true }).click();
  const panel = page.getByRole('dialog', { name: 'Referências deste post', exact: true });
  await button(panel, 'Pinterest').click();
  await panel.getByRole('checkbox', { name: `Escolher referência: ${pin.title}`, exact: true }).waitFor();
  return panel;
}

export {
  skip, userId, projectId, projectBId, imageActionId, imageAttemptId, imageAssetId, requestText, uploadName, reply,
  caption, pin, origin, fixture, button, editor, field, input, format, createCalls, createProject, openPinSelection,
};
