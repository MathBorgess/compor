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
const requestText = 'Divulgar meu curso de encadernação para iniciantes.';
const uploadName = 'Caderno de ensaio.png';
const reply = 'Pedido de arte e legenda recebido na simulação.';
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

async function fixture(t, viewport) {
  const page = await browser.newPage({ viewport, hasTouch: viewport.width < 800 });
  page.setDefaultTimeout(10000);
  await page.context().addCookies([sessionCookie(origin)]);
  const projects = [], creations = [], chats = [], referenceCalls = [], unexpected = [], errors = [];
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
      unexpected.push(`${request.method()} ${url.origin}`);
      return route.abort();
    }
    if (url.pathname === '/auth/session') return route.fulfill({ json: { state: 'connected', userId } });
    if (url.pathname === '/api/projects') {
      if (request.method() === 'GET') return route.fulfill({ json: { projects } });
      const body = request.postDataJSON();
      assert.equal(request.method(), 'POST');
      creations.push(body);
      const project = { id: projectId, title: body.title, revision: 1 };
      projects.push(project);
      return route.fulfill({ status: 201, json: { project } });
    }
    if (url.pathname === '/api/ai/credential-status') return route.fulfill({ json: { defaultAvailable: true } });
    if (url.pathname === '/api/pieces') return route.fulfill({ json: { versions: [], posts: [...catalog.records.values()] } });
    if (url.pathname === '/api/studio/references/history') {
      referenceCalls.push('history');
      return route.fulfill({ json: { references: [] } });
    }
    if (url.pathname === '/api/studio/references/search') {
      referenceCalls.push('search');
      return route.fulfill({ json: { status: 'empty', references: [] } });
    }
    if (url.pathname.endsWith('/signals')) return route.fulfill({ json: { signals: [] } });
    if (url.pathname === '/api/studio/chat') {
      chats.push(request.postDataJSON());
      return route.fulfill({ status: 202, json: { status: 'completed', text: reply } });
    }
    if (url.pathname.startsWith('/api/')) {
      unexpected.push(`${request.method()} ${url.pathname}`);
      return route.fulfill({ status: 503, json: { error: 'unexpected_test_operation' } });
    }
    return route.continue();
  });
  catalog = await mockPostCatalog(page);
  await page.goto(origin);
  return { page, creations, catalog, chats, referenceCalls };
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
  assert.equal(creations.length, 1);
  assert.equal(catalog.calls.filter(call => call.method === 'POST').length, 1);
  const { pieceId } = catalog.calls[0].body;
  assert.equal(catalog.calls[0].body.projectId, projectId);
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
  if (variant.usePhoto) await role.selectOption('product');
  await composer.getByRole('button', { name: 'Gerar post', exact: true }).click();
  await page.getByText(reply, { exact: true }).waitFor();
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
  const { pieceId } = catalog.calls[0].body;
  const postPath = `/projetos/${projectId}/posts/${pieceId}`;
  await page.waitForURL(url => url.pathname === postPath);
  await page.waitForFunction(({ pieceId, expected }) => new Promise(resolve => {
    const query = indexedDB.open('compor-studio-v1');
    query.onsuccess = () => {
      const store = query.result.transaction('states').objectStore('states');
      const request = store.getAll();
      request.onsuccess = () => {
        const persisted = request.result.some(record => record.state?.posts[pieceId]?.message === expected);
        query.result.close();
        resolve(persisted);
      };
    };
  }), { pieceId, expected: requestText });

  await page.reload();
  await message.waitFor();
  assert.equal(new URL(page.url()).pathname, postPath);
  assert.equal(await message.inputValue(), requestText);
  assert.equal(catalog.calls.filter(call => call.method === 'POST').length, 1);
  assert.deepEqual(chats, []);
  assert.deepEqual(referenceCalls, []);

  await composer.getByRole('button', { name: 'Gerar post', exact: true }).click();
  await page.getByText(reply, { exact: true }).waitFor();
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
