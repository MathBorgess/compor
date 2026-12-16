import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { createServer } from 'node:net';
import test, { after, before } from 'node:test';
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
    env: { ...process.env, SUPABASE_URL: 'https://example.supabase.co', SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_test', APP_ORIGIN: origin, NEXT_TELEMETRY_DISABLED: '1' },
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

for (const variant of [
  { label: 'desktop', width: 1440, height: 960, modal: false, usePhoto: true },
  { label: 'mobile', width: 390, height: 844, modal: true, usePhoto: false },
]) test(`${variant.label}: primeiro post direto com referências no compositor e um único pedido de arte`, { skip, timeout: 90000 }, async t => {
  const { page, creations, catalog, chats, referenceCalls } = await fixture(t, { width: variant.width, height: variant.height });
  const button = name => page.getByRole('button', { name, exact: true });
  await page.getByLabel('Nome do projeto', { exact: true }).fill('Projeto de encadernação');
  await button('Criar projeto e continuar').click();
  const composer = page.locator('[data-first-post-composer]');
  await composer.getByRole('heading', { name: 'Crie seu primeiro post', exact: true }).waitFor();
  await button('Direção criativa de campanha').click();
  const campaign = page.getByRole('dialog', {name: 'Direção criativa de campanha'});
  await campaign.getByLabel('Briefing da campanha').waitFor();
  await campaign.getByRole('button', {name: 'Fechar direção de campanha'}).click();
  assert.equal(await composer.isVisible(), true);
  assert.equal(creations.length, 1);
  assert.equal(createCalls(catalog).length, 0);
  assert.equal(await page.locator('.reference-step:visible').count(), 0);
  await page.waitForFunction(() => {
    const icon = document.querySelector('.studio-navigation-toggle use');
    return icon instanceof SVGGraphicsElement && icon.getBBox().width > 0;
  });
  assert.equal(await page.getByLabel('Objetivo deste post', { exact: true }).isVisible(), false);
  assert.deepEqual(referenceCalls, []);
  assert.deepEqual(chats, []);

  const message = composer.getByLabel('O que você quer criar?', { exact: true });
  await message.fill(requestText);
  const projectContext = composer.getByRole('group', { name: 'Contexto do projeto', exact: true });
  const scopeHint = 'Oferta e público valem para todos os posts deste projeto.';
  const editContext = composer.getByRole('button', { name: 'Editar oferta e público', exact: true });
  assert.equal(await composer.getByRole('heading', { name: 'Contexto do projeto', exact: true }).isVisible(), true);
  assert.equal(await composer.getByText(scopeHint, { exact: true }).isVisible(), true);
  assert.equal(await editContext.getAttribute('aria-expanded'), 'false');
  assert.equal(await projectContext.isVisible(), false);
  await editContext.click();
  assert.equal(await projectContext.getByRole('textbox', { name: 'Oferta', exact: true }).isVisible(), true);
  assert.equal(await projectContext.getByRole('textbox', { name: 'Público', exact: true }).isVisible(), true);
  assert.ok(await projectContext.getAttribute('aria-describedby'));
  await composer.getByRole('button', { name: 'Fechar oferta e público', exact: true }).click();
  assert.equal(await editContext.getAttribute('aria-expanded'), 'false');
  await composer.getByRole('button', { name: 'Sugerir contexto', exact: true }).click();
  assert.equal(await composer.getByRole('textbox', { name: 'Oferta', exact: true }).inputValue(), 'meu curso de encadernação');
  const audience = composer.getByRole('textbox', { name: 'Público', exact: true });
  assert.equal(await audience.inputValue(), 'iniciantes');
  await audience.fill('Pessoas que vão costurar o primeiro caderno');

  await button('Configurações do projeto').click();
  const settings = page.getByRole('dialog', { name: 'Configurações do projeto', exact: true });
  await settings.getByRole('button', { name: 'IA', exact: true }).click();
  const defaultAI = settings.getByRole('button', { name: /^Usar a IA do Compor/ });
  await defaultAI.click();
  assert.equal(await defaultAI.getAttribute('aria-pressed'), 'true');
  await settings.getByRole('button', { name: 'Voltar ao post', exact: true }).click();
  await page.clock.install();

  const add = composer.getByRole('button', { name: 'Adicionar referências ao post', exact: true });
  await add.click();
  const dialog = page.getByRole('dialog', { name: 'Referências deste post', exact: true });
  assert.equal(await dialog.evaluate(element => element.matches(':modal')), variant.modal);
  const panelHeading = dialog.getByRole('heading', { name: 'Referências deste post', exact: true });
  assert.equal(await panelHeading.evaluate(element => element === document.activeElement), true);
  await page.keyboard.press('Escape');
  await dialog.waitFor({ state: 'hidden' });
  assert.equal(await add.evaluate(element => element === document.activeElement), true);
  await add.click();
  assert.equal(await page.locator('.reference-step:visible').count(), 0);
  for (const label of ['Enviar imagem', 'Pinterest', 'Propostas do Compor']) {
    assert.equal(await dialog.getByRole('button', { name: label, exact: true }).isVisible(), true);
  }
  assert.equal(await dialog.getByRole('region', { name: 'Buscar referências visuais' }).count(), 0);
  assert.deepEqual(referenceCalls, []);

  await dialog.getByRole('button', { name: 'Pinterest', exact: true }).click();
  await dialog.getByText('Nenhuma referência encontrada. Você pode tentar outro assunto ou continuar conversando.', { exact: true }).waitFor();
  assert.ok(referenceCalls.includes('search'));
  const [picker] = await Promise.all([page.waitForEvent('filechooser'), dialog.getByRole('button', { name: 'Enviar imagem', exact: true }).click()]);
  const bytes = await page.evaluate(() => {
    const canvas = document.createElement('canvas');
    canvas.width = 32;
    canvas.height = 32;
    return canvas.toDataURL('image/png').split(',')[1];
  });
  await picker.setFiles({ name: uploadName, mimeType: 'image/png', buffer: Buffer.from(bytes, 'base64') });
  await dialog.getByText(uploadName, { exact: true }).waitFor();
  assert.equal(createCalls(catalog).length, 1);
  const { pieceId } = catalog.calls[0].body;
  assert.equal(catalog.calls[0].body.projectId, projectId);
  const unsolicitedTurn = page.waitForRequest(request => {
    if (request.method() !== 'POST' || new URL(request.url()).pathname !== '/api/studio/chat') return false;
    return !['poll', 'inspect_pending'].includes(request.postDataJSON().op);
  }, { timeout: 2_000 }).then(() => true, error => {
    if (error.name !== 'TimeoutError') throw error;
    return false;
  });
  await page.clock.runFor(6_000);
  assert.equal(await unsolicitedTurn, false, 'a IA padrão escolhida aguarda um gesto mesmo com a bandeja aberta após o tempo de leitura');
  assert.equal(await dialog.isVisible(), true);
  assert.deepEqual(chats, []);
  await dialog.getByRole('button', { name: 'Voltar ao post', exact: true }).click();
  await dialog.waitFor({ state: 'hidden' });
  assert.equal(await add.evaluate(element => element === document.activeElement), true);
  assert.equal(await message.inputValue(), requestText);
  assert.equal(await audience.inputValue(), 'Pessoas que vão costurar o primeiro caderno');
  assert.equal(await composer.getByText('1 envio', { exact: true }).isVisible(), true);
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  assert.deepEqual(chats, []);

  const role = composer.getByRole('combobox', { name: `Papel da imagem ${uploadName}`, exact: true });
  assert.equal(await role.inputValue(), 'reference');
  if (variant.usePhoto) {
    await role.selectOption('product');
    await page.reload();
    await message.waitFor();
    assert.equal(await role.inputValue(), 'product', 'a foto do produto continua marcada após recarregar');
  }
  await composer.getByRole('button', { name: 'Gerar post', exact: true }).click();
  await page.getByText(reply, { exact: true }).waitFor({ state: 'attached' });
  assert.equal(chats.length, 1);
  const [sent] = chats;
  assert.equal(sent.projectId, projectId);
  assert.equal(sent.context.pieceId, pieceId);
  assert.equal(sent.context.postContext.message, requestText);
  assert.equal(sent.context.brief.audience, 'Pessoas que vão costurar o primeiro caderno');
  assert.equal(sent.context.references.length, 1);
  assert.equal(sent.context.references[0].name, uploadName);
  assert.equal(sent.referenceImages.length, 1);
  assert.equal(sent.referenceImages[0].id, sent.context.references[0].id);
  assert.ok(Buffer.from(sent.referenceImages[0].data, 'base64').length > 0);
  assert.equal(sent.message.includes(`Use o upload selecionado de ID ${sent.context.references[0].id}`), variant.usePhoto);
  assert.equal(catalog.calls.filter(call => call.method === 'POST').length, 1);
});

test('gerar direto preserva o mesmo post após recarregar e envia uma vez sem referências', { skip, timeout: 90000 }, async t => {
  const { page, catalog, chats, referenceCalls } = await fixture(t, { width: 390, height: 844 });
  await page.getByLabel('Nome do projeto', { exact: true }).fill('Projeto de encadernação');
  await page.getByRole('button', { name: 'Criar projeto e continuar', exact: true }).click();
  const composer = page.locator('[data-first-post-composer]');
  const message = composer.getByLabel('O que você quer criar?', { exact: true });
  await message.fill(requestText);
  const pieceId = await storedDraftId(page, projectId, requestText);
  const postPath = `/projetos/${projectId}/posts/${pieceId}`;
  assert.equal(createCalls(catalog).length, 0);

  await page.reload();
  await message.waitFor();
  assert.equal(await message.inputValue(), requestText);
  assert.equal(await storedDraftId(page, projectId, requestText), pieceId);
  assert.equal(createCalls(catalog).length, 0);
  assert.deepEqual(chats, []);
  assert.deepEqual(referenceCalls, []);

  await composer.getByRole('button', { name: 'Gerar post', exact: true }).click();
  await page.getByText(reply, { exact: true }).waitFor({ state: 'attached' });
  assert.equal(createCalls(catalog).length, 1);
  assert.equal(catalog.calls[0].body.pieceId, pieceId);
  assert.equal(chats.length, 1);
  assert.equal(chats[0].context.pieceId, pieceId);
  assert.deepEqual(chats[0].context.references, []);
  assert.deepEqual(chats[0].referenceImages, []);

  await page.reload();
  await page.getByText(reply, { exact: true }).waitFor({ state: 'attached' });
  assert.equal(new URL(page.url()).pathname, postPath);
  assert.equal(catalog.calls.filter(call => call.method === 'POST').length, 1);
  assert.equal(chats.length, 1);
  assert.deepEqual(referenceCalls, []);
});

async function storedDraftId(page, projectId, text) {
  const read = await page.waitForFunction(({ projectId, text }) => new Promise(resolve => {
    const open = indexedDB.open('compor-studio-v1');
    open.onerror = () => resolve(null);
    open.onsuccess = () => {
      const db = open.result;
      const request = db.transaction('states').objectStore('states').getAll();
      request.onerror = () => { db.close(); resolve(null); };
      request.onsuccess = () => {
        const state = request.result.find(record => record.state?.projectId === projectId)?.state;
        const pieceId = state?.selection?.pieceId;
        db.close();
        resolve(pieceId && state.posts[pieceId]?.message === text ? pieceId : null);
      };
    };
  }), { projectId, text });
  return read.jsonValue();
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

test('Enter na contagem de lâminas ou fotos confirma sem gerar o post', { skip, timeout: 90000 }, async t => {
  const { page, chats } = await fixture(t, { width: 1440, height: 960 });
  await createProject(page, 'Ateliê da Rua');
  await input(page).fill(requestText);
  const generate = button(editor(page), 'Gerar post');
  const form = editor(page).locator('form');
  await form.evaluate(element => {
    element.addEventListener('submit', () => element.setAttribute('data-test-submitted', 'true'));
  });

  for (const [postFormat, label] of [
    ['carousel', 'Quantas lâminas no carrossel?'],
    ['collection', 'Quantas fotos na coleção?'],
  ]) {
    await format(page).selectOption(postFormat);
    await generate.and(page.locator(':enabled')).waitFor();
    const count = field(page, label);
    await count.fill('42');
    await count.press('Enter');
    assert.equal(await count.inputValue(), '10', 'Enter confirma e limita ao máximo');
    assert.equal(await form.getAttribute('data-test-submitted'), null, 'Enter no campo não aciona Gerar post');
    await count.press('Enter');
    assert.equal(await form.getAttribute('data-test-submitted'), null, 'Enter com a contagem já válida também não envia');
  }

  assert.deepEqual(chats, []);
  await generate.click();
  await page.getByText(reply, { exact: true }).waitFor({ state: 'attached' });
  assert.equal(chats.length, 1, 'o botão continua iniciando a geração explicitamente');
});

for (const [label, value] of [
  ['Nome do post', 'Oficina para iniciantes'],
  ['Oferta', 'Oficina de encadernação'],
  ['Público', 'Iniciantes'],
]) {
  test(`Enter em ${label} não gera o post`, { skip, timeout: 90000 }, async t => {
    const { page, chats } = await fixture(t, { width: 1440, height: 960 });
    await createProject(page, 'Ateliê da Rua');
    await input(page).fill(requestText);
    if (label !== 'Nome do post') await button(editor(page), 'Editar oferta e público').click();
    await button(editor(page), 'Gerar post').and(page.locator(':enabled')).waitFor();
    const form = editor(page).locator('form');
    await form.evaluate(element => {
      element.addEventListener('submit', () => element.setAttribute('data-test-submitted', 'true'));
    });

    const textField = field(page, label);
    await textField.fill(value);
    const canceled = await textField.evaluate(element => [
      { isComposing: true },
      { keyCode: 229 },
    ].map(init => !element.dispatchEvent(new KeyboardEvent('keydown', {
      key: 'Enter', bubbles: true, cancelable: true, ...init,
    }))));
    assert.deepEqual(canceled, [false, false], 'Enter da composição não deve ser cancelado');

    await textField.press('Enter');
    assert.equal(await form.getAttribute('data-test-submitted'), null, 'Enter no campo não deve enviar o formulário');
    assert.equal(await textField.inputValue(), value);
    assert.deepEqual(chats, []);
  });
}

for (const key of ['Enter', 'Space']) {
  test(`${key} no botão Gerar post inicia a geração`, { skip, timeout: 90000 }, async t => {
    const { page, chats } = await fixture(t, { width: 1440, height: 960 });
    await createProject(page, 'Ateliê da Rua');
    await input(page).fill(requestText);
    const generate = button(editor(page), 'Gerar post').and(page.locator(':enabled'));
    await generate.focus();
    await page.keyboard.press(key);
    await page.getByText(reply, { exact: true }).waitFor({ state: 'attached' });
    assert.equal(chats.length, 1);
  });
}

async function openPinSelection(page) {
  await editor(page).getByRole('button', { name: 'Adicionar referências ao post', exact: true }).click();
  const panel = page.getByRole('dialog', { name: 'Referências deste post', exact: true });
  await button(panel, 'Pinterest').click();
  await panel.getByRole('checkbox', { name: `Escolher referência: ${pin.title}`, exact: true }).waitFor();
  return panel;
}

for (const [label, viewport] of [
  ['web', { width: 1040, height: 960 }],
  ['mobile', { width: 390, height: 844 }],
]) {
  test(`${label}: compositor padrão gera direto e mantém uma única versão com arte e legenda`, { skip, timeout: 90000 }, async t => {
    const { page, catalog, chats, imageRequests, versionWrites, versionImages } = await fixture(t, viewport, { artwork: true });
    await createProject(page, 'Ateliê da Rua');
    assert.equal(createCalls(catalog).length, 0, 'abrir o compositor só prepara rascunho local');
    await field(page, 'Nome do post').fill('Oficina para iniciantes');
    const previewFrame = page.getByRole('region', { name: 'Prévia do post' }).locator('.first-post-composer__preview-frame');
    const feed = await previewFrame.boundingBox();
    assert.ok(feed && Math.abs(feed.width - feed.height * 4 / 5) < 1, 'a prévia inicial segue o formato 4:5');
    await format(page).selectOption('story');
    const story = await previewFrame.boundingBox();
    assert.ok(story && Math.abs(story.width - story.height * 9 / 16) < 1, 'a prévia acompanha a alteração para 9:16');
    assert.ok(Math.abs(story.height - feed.height) < 1, 'a troca de formato preserva a altura da prévia');
    await input(page).fill(requestText);
    assert.equal(createCalls(catalog).length, 0, 'editar nome, formato e pedido preserva rascunho local');
    assert.deepEqual(chats, []);
    assert.deepEqual(versionWrites, []);
    await button(editor(page), 'Gerar post').click();
    await page.getByRole('heading', { name: 'Revise seu post', exact: true }).waitFor();
    const [{ body: created }] = createCalls(catalog);
    const [sent] = chats;
    assert.equal(created.name, 'Oficina para iniciantes');
    assert.equal(sent.projectId, projectId);
    assert.equal(sent.conversationId, created.pieceId);
    assert.equal(sent.context.pieceId, created.pieceId);
    assert.equal(sent.context.postFormat, 'story');
    assert.equal(sent.context.postContext.message, requestText);
    assert.deepEqual(sent.context.references, []);
    assert.deepEqual(sent.referenceImages, []);
    const preview = page.getByRole('img', { name: 'Prévia da arte integral, sem textos adicionados pelo aplicativo', exact: true });
    await preview.waitFor();
    assert.equal(await preview.evaluate(async image => { await image.decode(); return image.naturalWidth; }), 32);
    const previewSrc = await preview.getAttribute('src');
    const enlarge = button(page, 'Ampliar arte');
    await enlarge.focus();
    await page.keyboard.press('Enter');
    const viewer = page.getByRole('dialog', { name: 'Visualizar arte', exact: true });
    const viewerImage = viewer.getByRole('img');
    const fit = button(viewer, 'Ajustar');
    const actual = button(viewer, '100%');
    const double = button(viewer, '200%');
    await viewer.waitFor();
    assert.equal(await fit.getAttribute('aria-pressed'), 'true');
    assert.equal(await viewerImage.getAttribute('src'), previewSrc);
    assert.equal(await button(viewer, 'Fechar visualização').evaluate(el => el === document.activeElement), true);
    await actual.click();
    assert.equal(await viewerImage.evaluate(image => image.getBoundingClientRect().width), 32);
    await double.click();
    assert.equal(await double.getAttribute('aria-pressed'), 'true');
    assert.equal(await viewerImage.evaluate(image => image.getBoundingClientRect().width), 64);
    assert.equal(await viewer.getByRole('textbox').count(), 0);
    await page.keyboard.press('Escape');
    await viewer.waitFor({ state: 'hidden' });
    assert.equal(await enlarge.evaluate(el => el === document.activeElement), true);
    await enlarge.click();
    assert.equal(await fit.getAttribute('aria-pressed'), 'true');
    await button(viewer, 'Fechar visualização').click();
    await viewer.waitFor({ state: 'hidden' });
    await page.getByText(caption, { exact: true }).waitFor();
    assert.equal(createCalls(catalog).length, 1);
    assert.equal(chats.length, 1);
    assert.equal(imageRequests.length, 1);
    assert.equal(versionWrites.length, 1);
    assert.equal(versionWrites[0].pieceId, created.pieceId);
    assert.equal(imageRequests[0].version, versionWrites[0].expectedVersion + 1);
    assert.equal(versionImages.get(`${created.pieceId}:1`), imageAssetId);
    assert.deepEqual(await productEvents(page, 'prototype_generated'), [
      { name: 'prototype_generated', utms: { utm_source: 'fixture', utm_campaign: 'colecao' } },
    ]);
    await page.reload();
    await page.getByRole('heading', { name: 'Revise seu post', exact: true }).waitFor();
    assert.equal(chats.length, 1);
    assert.equal(versionWrites.length, 1);
    assert.equal(imageRequests.length, 1);
    await button(page, 'Posts do projeto').click();
    await button(page, 'Criar novo post').click();
    await input(page).waitFor();
    assert.match(await field(page, 'Nome do post').inputValue(), /^Post 2\b/);
    assert.equal(createCalls(catalog).length, 1, 'novo post também abre no compositor sem escrita remota');
  });

  test(`${label}: pin conserva o rascunho após resposta perdida e pode ser retirado`, { skip, timeout: 90000 }, async t => {
    const { page, catalog, chats, requests, loseNextPostReply } = await fixture(t, viewport, { withPin: true });
    await createProject(page, 'Oficina Aberta');
    assert.equal(createCalls(catalog).length, 0);
    await field(page, 'Nome do post').fill('Caderno costurado à mão');
    await input(page).fill(requestText);
    const panel = await openPinSelection(page);
    assert.equal(createCalls(catalog).length, 0, 'abrir o painel e descobrir pins mantém o rascunho local');
    assert.deepEqual(chats, []);
    loseNextPostReply();
    const lost = page.waitForResponse(response => new URL(response.url()).pathname === '/api/posts'
      && response.request().method() === 'POST' && response.status() === 502);
    await panel.getByRole('checkbox', { name: `Escolher referência: ${pin.title}`, exact: true }).click();
    await lost;
    const verify = button(panel, /^(Verificar salvamento|Verificar rascunho)$/);
    await verify.and(page.locator(':enabled')).waitFor();
    await panel.getByText('1 referência aguardando vínculo', { exact: true }).waitFor();
    assert.equal(createCalls(catalog).length, 1);
    const [{ body: created }] = createCalls(catalog);
    const beforeVerify = requests.length;
    const lookup = page.waitForResponse(response => new URL(response.url()).pathname === '/api/pieces'
      && response.request().method() === 'GET' && new URL(response.url()).searchParams.get('projectId') === projectId);
    await verify.click();
    await lookup;
    await panel.getByRole('checkbox', { name: `Escolher referência: ${pin.title}`, exact: true, checked: true }).waitFor();
    await button(panel, 'Voltar ao post').click();
    await button(editor(page), 'Gerar post').and(page.locator(':enabled')).waitFor();
    assert.ok(requests.slice(beforeVerify).some(request => request.path === '/api/pieces' && request.method === 'GET' && new URLSearchParams(request.query).get('projectId') === projectId));
    assert.equal(createCalls(catalog).length, 1, 'verificar uma criação admitida só consulta o catálogo');
    assert.equal(await field(page, 'Nome do post').inputValue(), 'Caderno costurado à mão');
    assert.equal(await input(page).inputValue(), requestText);
    await page.waitForURL(url => url.pathname === `/projetos/${projectId}/posts/${created.pieceId}`);
    for (const expected of [true, false]) {
      await page.reload();
      await input(page).waitFor();
      const reopened = await openPinSelection(page);
      const selected = reopened.getByRole('checkbox', { name: `Escolher referência: ${pin.title}`, exact: true, checked: expected });
      await selected.waitFor();
      if (expected) {
        await selected.click();
        await reopened.getByRole('checkbox', { name: `Escolher referência: ${pin.title}`, exact: true, checked: false }).waitFor();
      }
      await button(reopened, 'Voltar ao post').click();
      await reopened.waitFor({ state: 'hidden' });
      assert.equal(await editor(page).getByRole('button', { name: 'Adicionar referências ao post', exact: true }).evaluate(element => document.activeElement === element), true);
    }
    assert.deepEqual(chats, [], 'selecionar, verificar e retirar referências não inicia geração');
  });

  test(`${label}: B continua editável e consulta apenas a tentativa visual de A`, { skip, timeout: 90000 }, async t => {
    const { page, catalog, chats, imageRequests, actions, consults, versionWrites, offerActionOnConsult } = await fixture(t, viewport, { artwork: 'unknown' });
    await createProject(page, 'Projeto A · Encadernação');
    await field(page, 'Nome do post').fill('Post A · Oficina');
    await input(page).fill(requestText);
    const unknown = page.waitForResponse(response => new URL(response.url()).pathname === '/api/agent/image' && response.status() === 502);
    await button(editor(page), 'Gerar post').click();
    await unknown;
    const [originChat] = chats;
    const originPiece = originChat.context.pieceId;
    await page.waitForFunction(({ userId, requestId }) => localStorage.getItem(`compor-image-submission:${userId}`) === requestId, { userId, requestId: originChat.requestId });
    assert.equal(imageRequests.length, 1);
    await page.goto(origin);
    await createProject(page, 'Projeto B · Feira');
    const bName = 'Post B · Convite da feira';
    const bText = 'Convide os vizinhos para a feira de domingo.';
    const openAttempt = page.getByRole('link', { name: /^Abrir tentativa/ });
    await field(page, 'Nome do post').fill(bName);
    await input(page).fill(bText);
    await format(page).selectOption('story');
    await page.getByText(/Projeto A · Encadernação.*Post A · Oficina/).waitFor();
    assert.equal(await button(editor(page), 'Gerar post').count(), 0);
    await openAttempt.click();
    await page.waitForURL(url => url.pathname === `/projetos/${projectId}/posts/${originPiece}`);
    const firstConsult = consults.length;
    offerActionOnConsult();
    const lookup = page.waitForResponse(response => new URL(response.url()).pathname === '/api/studio/chat' && ['inspect_pending','poll'].includes(response.request().postDataJSON()?.op));
    await button(page, /^(Consultar esta tentativa|Consultar tentativa)$/).click();
    await lookup;
    assert.ok(consults.length > firstConsult);
    assert.ok(consults.slice(firstConsult).every(lookup => lookup.projectId === projectId && lookup.requestId === originChat.requestId));
    await button(page, /^Voltar ao rascunho/).click();
    await input(page).waitFor();
    assert.equal(await field(page, 'Nome do post').inputValue(), bName);
    assert.equal(await input(page).inputValue(), bText);
    assert.equal(await format(page).inputValue(), 'story');
    await openAttempt.waitFor();
    assert.equal(await button(editor(page), 'Gerar post').count(), 0);
    assert.ok(!createCalls(catalog).some(call => call.body.projectId === projectBId), 'o rascunho B permanece local');
    assert.equal(chats.length, 1);
    assert.equal(actions.length, 1);
    assert.equal(imageRequests.length, 1);
    assert.equal(versionWrites.length, 1);
  });
}

function productEvents(page, name) {
  return page.evaluate(name => JSON.parse(sessionStorage.getItem('compor:events') ?? '[]').filter(event => event.name === name), name);
}

test('nova coleção usa o compositor para link e imagem colada sem iniciar geração', { skip, timeout: 90000 }, async t => {
  const { page, chats, imageRequests } = await fixture(t, { width: 390, height: 844 });
  await button(page, 'Nova coleção de referências').click();
  const name = page.getByLabel('Nome do projeto', { exact: true });
  assert.equal(await name.evaluate(input => input === document.activeElement), true);
  await name.fill('Coleção do ateliê');
  await button(page, 'Criar projeto e continuar').click();
  const dialog = page.getByRole('dialog', { name: 'Referências deste post', exact: true });
  const paste = dialog.getByRole('textbox', { name: 'Colar link ou imagem' });
  const add = button(dialog, 'Adicionar link');
  await paste.waitFor();
  assert.equal(await add.isDisabled(), true);
  await paste.fill('file:///etc/example');
  await add.click();
  await dialog.getByText(/Use um link público/).waitFor();
  assert.deepEqual(await productEvents(page, 'reference_added'), []);
  await paste.fill('https://example.org/referencias');
  await add.click();
  await dialog.getByText('Link guardado no pedido. Sem prévia automática.').waitFor();
  await paste.evaluate(input => {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 32;
    const bytes = Uint8Array.from(atob(canvas.toDataURL('image/png').split(',')[1]), value => value.charCodeAt(0));
    const clipboardData = new DataTransfer();
    clipboardData.items.add(new File([bytes], 'Colagem.png', { type: 'image/png' }));
    input.dispatchEvent(new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }));
  });
  await dialog.getByText('Colagem.png', { exact: true }).waitFor();
  await button(dialog, 'Voltar ao post').click();
  assert.equal(await input(page).inputValue(), 'Referência: https://example.org/referencias');
  assert.deepEqual(await productEvents(page, 'reference_added'), Array.from({length: 2}, () => ({
    name: 'reference_added', utms: { utm_source: 'fixture', utm_campaign: 'colecao' },
  })));
  assert.deepEqual(chats, []);
  assert.deepEqual(imageRequests, []);
});

test('mobile: datas conflitantes exigem uma única decisão antes de enviar', { skip, timeout: 90000 }, async t => {
  const { page, catalog, chats, imageRequests } = await fixture(t, { width: 390, height: 844 });
  await createProject(page, 'Oficina no bairro');
  const conflictingRequest = 'A oficina será sábado. Na agenda está marcada para domingo. Convide quem está começando.';
  await input(page).fill(conflictingRequest);
  await button(editor(page), 'Gerar post').click();
  const saturday = button(editor(page), 'Sábado');
  const sunday = button(editor(page), 'Domingo');
  await sunday.waitFor();
  assert.equal(await editor(page).getByRole('group', { name: 'Qual dia vai na arte?', exact: true }).count(), 1);
  assert.equal(await saturday.count(), 1);
  assert.equal(await sunday.count(), 1);
  assert.equal(createCalls(catalog).length, 0);
  assert.deepEqual(chats, []);
  assert.deepEqual(imageRequests, []);
  const submitted = page.waitForResponse(response => new URL(response.url()).pathname === '/api/studio/chat');
  await sunday.click();
  await submitted;
  await sunday.waitFor({ state: 'hidden' });
  assert.equal(createCalls(catalog).length, 1);
  assert.equal(chats.length, 1);
  assert.equal(chats[0].context.postContext.message, conflictingRequest);
  assert.match(chats[0].message, /Decisão confirmada pela pessoa:.*é domingo\./);
});
