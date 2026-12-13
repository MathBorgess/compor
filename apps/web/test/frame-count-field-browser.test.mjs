import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { chromium } from 'playwright-core';
import { waitForApp, stopApp } from './wait-for-app.mjs';
import { mockPostCatalog } from './mock-post-catalog.mjs';
import { sessionCookie } from './session-cookie.mjs';

const id = n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const alice = id(1), project = id(3);
let origin, child, browser;
const stopping = new AbortController();

before(async () => {
  const socket = createServer();
  await new Promise(resolve => socket.listen(0, '127.0.0.1', resolve));
  const port = socket.address().port;
  await new Promise(resolve => socket.close(resolve));
  origin = `http://127.0.0.1:${port}`;
  let logs = '';
  child = spawn(process.execPath, ['node_modules/next/dist/bin/next', 'dev', '-p', String(port), '-H', '127.0.0.1'], {
    stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, SUPABASE_URL: 'https://example.supabase.co', SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_test', APP_ORIGIN: origin },
  });
  for (const stream of [child.stdout, child.stderr]) stream.on('data', value => { logs = (logs + value).slice(-6000); });
  await waitForApp({ url: origin, child, signal: stopping.signal, diagnostics: () => logs, timeoutMs: 60000 });
  browser = await chromium.launch({ executablePath: process.env.BROWSER_EXECUTABLE_PATH, headless: true });
});

after(async () => {
  stopping.abort();
  try { await browser?.close(); } finally { await stopApp(child); }
});

/** The same keystrokes must give the same values wherever the count is edited. */
async function editCount(field, page) {
  const value = () => field.inputValue();
  await field.click();
  await field.press('End');
  await field.press('Backspace');
  assert.equal(await value(), '', 'apagar não restaura o número anterior nem o mínimo');
  await field.pressSequentially('1');
  assert.equal(await value(), '1', 'um valor parcial abaixo do mínimo não é corrigido durante a digitação');
  await field.pressSequentially('0');
  assert.equal(await value(), '10');
  await field.fill('1');
  await page.keyboard.press('Tab');
  assert.equal(await value(), '3', 'abaixo do mínimo vira o mínimo ao sair do campo');
  await field.fill('');
  await page.keyboard.press('Tab');
  assert.equal(await value(), '3', 'vazio confirmado mantém a última contagem válida');
  await field.fill('42');
  await field.press('Enter');
  assert.equal(await value(), '10', 'Enter confirma e limita ao máximo');
  await field.fill('6');
  assert.equal(await value(), '6');
}

test('compositor e Configurações do Post editam a contagem de lâminas com o mesmo comportamento', { timeout: 90000 }, async () => {
  const page = await browser.newPage({ viewport: { width: 1440, height: 950 } });
  await page.context().addCookies([sessionCookie(origin)]);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  let projects = [];
  await page.route('**/auth/session', route => route.fulfill({ json: { state: 'connected', userId: alice } }));
  await page.route('**/api/**', async route => {
    const request = route.request(), { pathname } = new URL(request.url());
    if (pathname === '/api/projects') {
      if (request.method() === 'POST') projects = [{ id: project, title: request.postDataJSON().title, revision: 1 }];
      return route.fulfill({ json: request.method() === 'POST' ? { project: projects[0] } : { projects } });
    }
    if (pathname === '/api/ai/credential-status') return route.fulfill({ json: { defaultAvailable: false } });
    if (pathname === '/api/pieces') return route.fulfill({ json: { versions: [], posts: [...catalog.records.values()] } });
    return route.fulfill({ status: 503, json: { error: 'unexpected' } });
  });
  const catalog = await mockPostCatalog(page);
  try {
    await page.goto(origin);
    await page.getByLabel('Nome do projeto', { exact: true }).fill('Estúdio Editorial');
    await page.getByRole('button', { name: 'Criar projeto e continuar', exact: true }).click();
    const composer = page.getByRole('region', { name: 'Crie seu primeiro post', exact: true });
    await composer.getByRole('combobox', { name: 'Formato', exact: true }).selectOption('carousel');
    const composerCount = composer.getByLabel('Quantas lâminas no carrossel?', { exact: true });
    assert.equal(await composerCount.inputValue(), '5');
    await editCount(composerCount, page);

    await page.getByRole('button', { name: 'Configurações do Post', exact: true }).click();
    const settings = page.getByRole('dialog', { name: 'Configurações do Post', exact: true });
    const settingsCount = settings.getByLabel('Quantas lâminas no carrossel?', { exact: true });
    assert.equal(await settingsCount.inputValue(), '6', 'Configurações mostram a contagem confirmada no compositor');
    await settingsCount.fill('7');
    await editCount(settingsCount, page);
    await settings.getByRole('button', { name: 'Fechar configurações do post', exact: true }).click();
    assert.equal(await composerCount.inputValue(), '6', 'o compositor recebe a contagem confirmada nas Configurações');
    assert.deepEqual(errors, []);
  } finally {
    await page.close();
  }
});
