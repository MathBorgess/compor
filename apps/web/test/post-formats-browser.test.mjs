import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { crc32 } from 'node:zlib';
import { chromium } from 'playwright-core';
import { waitForApp, stopApp } from './wait-for-app.mjs';
import {mockPostCatalog} from './mock-post-catalog.mjs';
import { sessionCookie } from './session-cookie.mjs';
import { closeSettings } from './guided-navigation.mjs';
import { connectOwnOpenAiKey } from './openai-credentials.mjs';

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

function readStoredZip(bytes) {
  const end = bytes.length - 22;
  assert.equal(bytes.readUInt32LE(end), 0x06054b50);
  const count = bytes.readUInt16LE(end + 10);
  let directory = bytes.readUInt32LE(end + 16);
  const entries = [];
  for (let index = 0; index < count; index++) {
    assert.equal(bytes.readUInt32LE(directory), 0x02014b50);
    assert.equal(bytes.readUInt16LE(directory + 8), 0x0800, 'nome de arquivo UTF-8');
    assert.equal(bytes.readUInt16LE(directory + 10), 0, 'PNG armazenado sem recompressão');
    const length = bytes.readUInt16LE(directory + 28);
    const name = bytes.toString('utf8', directory + 46, directory + 46 + length);
    const local = bytes.readUInt32LE(directory + 42);
    assert.equal(bytes.readUInt32LE(local), 0x04034b50);
    assert.equal(bytes.toString('utf8', local + 30, local + 30 + length), name);
    const start = local + 30 + bytes.readUInt16LE(local + 26) + bytes.readUInt16LE(local + 28);
    const file = bytes.subarray(start, start + bytes.readUInt32LE(directory + 20));
    assert.equal(crc32(file), bytes.readUInt32LE(directory + 16));
    entries.push({name, file});
    directory += 46 + length + bytes.readUInt16LE(directory + 30) + bytes.readUInt16LE(directory + 32);
  }
  assert.equal(directory, end);
  return entries;
}

test('clicar no formato ativo preserva as sete lâminas do rascunho', { timeout: 90000 }, async () => {
  const page = await browser.newPage({ viewport: { width: 1440, height: 950 } });
  await page.context().addCookies([sessionCookie(origin)]);
  let projects = [];
  await page.route('**/auth/session', route => route.fulfill({ json: { state: 'connected', userId: alice } }));
  await page.route('**/api/**', route => {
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
  const button = name => page.getByRole('button', { name, exact: true });
  const frames = page.locator('.studio-frame-chip');
  try {
    await page.goto(origin);
    await page.getByLabel('Nome do projeto', { exact: true }).fill('Estúdio Editorial');
    await button('Criar projeto e continuar').click();
    await page.getByRole('heading', { name: 'Crie seu primeiro post', exact: true }).waitFor();
    await button('Posts do projeto').click();
    await button('Criar novo post').click();
    await page.getByLabel('Nome do post', { exact: true }).fill('Carrossel com sete lâminas');
    await page.getByRole('combobox', { name: 'Formato', exact: true }).selectOption('carousel');
    await page.getByLabel('Quantas lâminas no carrossel?', { exact: true }).fill('7');
    await button('Abrir no editor').click();
    await frames.nth(6).waitFor();
    assert.equal(await frames.count(), 7);

    await button('Configurações do Post').click();
    const settings = page.getByRole('dialog', { name: 'Configurações do Post', exact: true });
    const carousel = settings.getByRole('button', { name: /^Carrossel / });
    const carouselCount = settings.getByLabel('Quantas lâminas no carrossel?', { exact: true });
    assert.equal(await carousel.getAttribute('aria-pressed'), 'true');
    assert.equal(await carouselCount.inputValue(), '7');
    await carousel.click();
    assert.equal(await carouselCount.inputValue(), '7', 'clicar no formato ativo mantém a contagem personalizada');
    await button('Fechar configurações do post').click();
    assert.equal(await frames.count(), 7, 'o rascunho mantém todas as lâminas');

    await button('Configurações do Post').click();
    const collection = settings.getByRole('button', { name: /^Coleção / });
    await collection.click();
    assert.equal(await collection.getAttribute('aria-pressed'), 'true');
    const collectionCount = settings.getByLabel('Quantas fotos na coleção?', { exact: true });
    assert.equal(await collectionCount.inputValue(), '3', 'trocar de formato aplica sua contagem padrão');
    await collectionCount.fill('4');
    await button('Fechar configurações do post').click();
    assert.equal(await frames.count(), 4, 'editar explicitamente a contagem atualiza as lâminas do rascunho');
  } finally {
    await page.close();
  }
});

test('trocar de lâmina encerra a marcação de área da lâmina anterior', { timeout: 90000 }, async () => {
  const page = await browser.newPage({ viewport: { width: 1440, height: 950 } });
  await page.context().addCookies([sessionCookie(origin)]);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  let projects = [];
  await page.route('**/auth/session', route => route.fulfill({json:{state:'connected', userId:alice}}));
  await page.route('**/api/**', route => {
    const request = route.request(), {pathname:path} = new URL(request.url());
    if (path === '/api/projects') {
      if (request.method() === 'POST') projects = [{ id: project, title: request.postDataJSON().title, revision: 1 }];
      return route.fulfill({ json: request.method() === 'POST' ? { project: projects[0] } : { projects } });
    }
    if (path === '/api/ai/credential-status') return route.fulfill({ json: { defaultAvailable: false } });
    if (path === '/api/pieces') return route.fulfill({json:{versions:[], posts:[...catalog.records.values()]}});
    return route.fulfill({ status: 503, json: { error: 'unexpected' } });
  });
  const catalog = await mockPostCatalog(page);
  const button = name => page.getByRole('button', { name, exact: true });
  const chip = position => page.locator('.studio-frame-chip').nth(position - 1);
  const draftMark = page.locator('.studio-area-mark:not(.saved)');
  const areaNote = page.getByLabel('O que deve mudar nesta área?', { exact: true });
  try {
    await page.goto(origin);
    await page.getByLabel('Nome do projeto', { exact: true }).fill('Estúdio Editorial');
    await button('Criar projeto e continuar').click();
    await page.getByRole('heading', { name: 'Crie seu primeiro post', exact: true }).waitFor();
    await button('Posts do projeto').click();
    await button('Criar novo post').click();
    await page.getByLabel('Nome do post', { exact: true }).fill('Carrossel marcado');
    await page.getByRole('combobox', {name:'Formato', exact:true}).selectOption('carousel');
    await page.getByLabel('Quantas lâminas no carrossel?', { exact: true }).fill('3');
    await button('Abrir no editor').click();
    await page.locator('.studio-badge-format', { hasText: 'Carrossel · 4:5' }).waitFor();

    const pngs = await page.evaluate(() => {
      const canvas = document.createElement('canvas');
      canvas.width = 64;
      canvas.height = 80;
      const context = canvas.getContext('2d');
      return ['#b12f87', '#2147bd'].map(color => {
        context.fillStyle = color;
        context.fillRect(0, 0, canvas.width, canvas.height);
        return canvas.toDataURL('image/png').split(',')[1];
      });
    });
    for (const position of [1, 2]) {
      await chip(position).click();
      const input = page.getByLabel('Imagem-base PNG ou JPEG', {exact:true});
      if (!await input.isVisible()) await button('Imagem-base').click();
      await input.setInputFiles({name:`lamina-${position}.png`, mimeType:'image/png', buffer:Buffer.from(pngs[position - 1], 'base64')});
      await chip(position).getByText('Gerada', {exact:true}).waitFor();
    }

    await chip(1).click();
    await button('Marcar área').click();
    await areaNote.fill('Clarear o fundo da capa');
    assert.equal(await draftMark.count(), 1);

    await chip(2).click();
    await page.getByRole('img', { name: 'Arte integral da lâmina 2', exact: true }).waitFor();
    assert.equal(await button('Marcar área').getAttribute('aria-pressed'), 'false', 'o modo volta a Ver arte');
    assert.equal(await draftMark.count(), 0, 'o retângulo da lâmina 1 não aparece na lâmina 2');
    assert.equal(await areaNote.count(), 0, 'a observação da lâmina 1 não pode ser registrada na lâmina 2');

    const art = await page.locator('.studio-post-frame').boundingBox();
    await page.mouse.move(art.x + art.width * 0.2, art.y + art.height * 0.2);
    await page.mouse.down();
    await page.mouse.move(art.x + art.width * 0.6, art.y + art.height * 0.6);
    await page.mouse.up();
    assert.equal(await draftMark.count(), 0, 'arrastar sem Marcar área não desenha seleção');

    await chip(1).click();
    assert.equal(await draftMark.count(), 0);
    assert.deepEqual(errors, []);
  } finally {
    await page.close();
  }
});

test('Gerar demais lâminas envia só as posições pendentes após a âncora', { timeout: 90000 }, async () => {
  const page = await browser.newPage({ viewport: { width: 1440, height: 950 } });
  try {
    await page.context().addCookies([sessionCookie(origin)]);
    let projects = [];
    await page.route('**/*', route => {
      const request = route.request(), url = new URL(request.url());
      if (url.origin !== origin) return route.abort();
      if (url.pathname === '/auth/session') return route.fulfill({json:{state:'connected', userId:alice}});
      if (url.pathname === '/api/projects') {
        if (request.method() === 'POST') projects = [{id:project, title:request.postDataJSON().title, revision:1}];
        return route.fulfill({json:request.method() === 'POST' ? {project:projects[0]} : {projects}});
      }
      if (url.pathname === '/api/ai/credential-status') return route.fulfill({json:{defaultAvailable:false}});
      if (url.pathname === '/api/pieces') return route.fulfill({json:{versions:[], posts:[...catalog.records.values()]}});
      if (url.pathname === '/api/studio/chat') return route.fulfill({json:{status:'completed', text:'Turno simulado.'}});
      if (url.pathname === '/api/agent/image/hold') return route.fulfill({json:{screen:'none'}});
      if (url.pathname.startsWith('/api/')) return route.fulfill({status:503, json:{error:'unexpected'}});
      return route.continue();
    });
    const catalog = await mockPostCatalog(page);
    const button = name => page.getByRole('button', {name, exact:true});
    await page.goto(origin);
    await page.getByLabel('Nome do projeto', {exact:true}).fill('Estúdio Editorial');
    await button('Criar projeto e continuar').click();
    await page.getByRole('heading', {name:'Crie seu primeiro post', exact:true}).waitFor();
    await button('Posts do projeto').click();
    await button('Criar novo post').click();
    await page.getByLabel('Nome do post', {exact:true}).fill('Carrossel com lacunas');
    await page.getByRole('combobox', {name:'Formato', exact:true}).selectOption('carousel');
    await page.getByLabel('Quantas lâminas no carrossel?', {exact:true}).fill('5');
    await button('Abrir no editor').click();
    await page.locator('.studio-frame-chip').nth(4).waitFor();
    await connectOwnOpenAiKey(page, 'sk-synthetic-xxxxxxxxxxxxxxxxxxxxxxxxxxxxxx');
    await closeSettings(page);

    const png = await page.evaluate(() => document.createElement('canvas').toDataURL('image/png').split(',')[1]);
    async function uploadFrame(position) {
      const frame = page.locator('.studio-frame-chip').nth(position - 1);
      await frame.click();
      const input = page.getByLabel('Imagem-base PNG ou JPEG', {exact:true});
      if (!await input.isVisible()) await button('Imagem-base').click();
      await input.setInputFiles({name:`lamina-${position}.png`, mimeType:'image/png', buffer:Buffer.from(png, 'base64')});
      await frame.getByText('Gerada', {exact:true}).waitFor();
    }

    await uploadFrame(3);
    await page.getByRole('button', {name:/^Gerar demais lâminas/}).waitFor({state:'hidden'});
    await uploadFrame(1);
    await uploadFrame(4);
    const [chat] = await Promise.all([
      page.waitForRequest(request => new URL(request.url()).pathname === '/api/studio/chat' && request.method() === 'POST'),
      button('Gerar demais lâminas (2)').click(),
    ]);
    assert.equal(chat.postDataJSON().message, 'A Lâmina 1 (âncora visual) está aprovada como referência de estilo. Gere a próxima lâmina pendente (2, 5) mantendo a coesão visual da Lâmina 1 e os textos revisados de cada lâmina.');
  } finally {
    await page.close();
  }
});

test('formatos, Voz da marca e download completo do carrossel funcionam sem geração automática', { timeout: 90000 }, async t => {
  const page = await browser.newPage({ viewport: { width: 1440, height: 950 } });
  await page.context().addCookies([sessionCookie(origin)]);
  const errors = [], calls = [];
  page.on('pageerror', error => errors.push(error.message));
  let projects = [];
  const versions = [];
  const privateImages = new Map();
  const coverBindings = new Map();
  let interrupted = false;
  let completeSave;
  const saveResponse = new Promise(resolve => { completeSave = resolve; });
  const routeApi = async route => {
    const request = route.request(), {pathname:path, searchParams} = new URL(request.url());
    calls.push(path);
    if (path === '/api/projects') {
      if (request.method() === 'POST') {
        projects = [{ id: project, title: request.postDataJSON().title, revision: 1 }];
        return route.fulfill({ json: { project: projects[0] } });
      }
      return route.fulfill({ json: { projects } });
    }
    if (path === '/api/ai/credential-status') return route.fulfill({ json: { defaultAvailable: false } });
    if (path === '/api/pieces') {
      if (request.method() === 'GET') return route.fulfill({json:{versions, posts:[...catalog.records.values()]}});
      await saveResponse;
      const body = request.postDataJSON();
      const latest = versions.filter(version => version.piece_id === body.pieceId).at(-1)?.version ?? 0;
      if (latest !== body.expectedVersion) return route.fulfill({status:409, json:{status:'conflict', currentVersion:latest}});
      const version = {
        project_id:project, piece_id:body.pieceId, version:latest + 1, content:body.content,
        metadata:{revision:1, baseVersion:body.baseVersion || null, approval:{status:'unapproved'}},
      };
      versions.push(version);
      return route.fulfill({json:{status:'saved', version}});
    }
    if (path === '/api/piece-version-images') {
      if (request.method() === 'GET') {
        const key = [searchParams.get('pieceId'), searchParams.get('version')].join('/');
        return route.fulfill({json:{assetId:coverBindings.get(key) ?? null}});
      }
      const {pieceId, version, assetId} = request.postDataJSON();
      coverBindings.set([pieceId, version].join('/'), assetId);
      return route.fulfill({json:{status:'bound', assetId}});
    }
    if (path === '/api/images') {
      const [projectId, pieceId, version, assetId] = ['projectId','pieceId','version','assetId'].map(key => searchParams.get(key));
      assert.equal(projectId, project);
      assert.equal(versions.some(item => item.piece_id === pieceId && String(item.version) === version), true);
      const key = [pieceId, version, assetId].join('/');
      if (request.method() === 'GET') {
        const image = privateImages.get(key);
        return image ? route.fulfill({contentType:'image/png', body:image}) : route.fulfill({status:404, json:{error:'not_found'}});
      }
      if (privateImages.has(key)) return route.fulfill({status:409, json:{error:'asset_exists'}});
      if (!interrupted && privateImages.size === 2) {
        interrupted = true;
        return route.fulfill({status:502, json:{error:'result_unknown'}});
      }
      privateImages.set(key, request.postDataBuffer());
      return route.fulfill({status:201, json:{status:'stored', assetId}});
    }
    return route.fulfill({ status: 503, json: { error: 'unexpected' } });
  };
  async function installRoutes(target) {
    await target.route('**/auth/session', route => route.fulfill({json:{state:'connected', userId:alice}}));
    await target.route('**/api/**', routeApi);
  }
  await installRoutes(page);
  const catalog = await mockPostCatalog(page);

  const button = name => page.getByRole('button', { name, exact: true });
  try {
    await page.goto(origin);
    await page.getByLabel('Nome do projeto', { exact: true }).fill('Estúdio Editorial');
    await button('Criar projeto e continuar').click();
    await page.getByRole('heading', { name: 'Crie seu primeiro post', exact: true }).waitFor();
    const offer = page.getByRole('textbox', { name: 'Oferta', exact: true });
    if (!await offer.isVisible()) await button('Editar oferta e público').click();
    await offer.fill('Curso de fotografia de café');

    // 1. Preencher Voz da marca em Configurações do projeto -> Marca e direção
    await button('Configurações do projeto').click();
    await page.getByRole('dialog', { name: 'Configurações do projeto', exact: true }).waitFor();
    await page.getByRole('button', { name: 'Marca e direção', exact: true }).click();
    await page.getByLabel('Tom e registro do perfil', { exact: true }).fill('Direto e artesanal');
    await page.getByLabel('Palavras, clichês ou estilos a evitar', { exact: true }).fill('destrave, revolucione');
    await closeSettings(page);

    // 2. Preparar um carrossel nomeado com 4 lâminas.
    await button('Posts do projeto').click();
    await button('Criar novo post').click();
    await page.getByLabel('Nome do post', { exact: true }).fill('Carrossel de luz natural');
    await page.getByRole('combobox', {name:'Formato', exact:true}).selectOption('carousel');
    await page.getByLabel('Quantas lâminas no carrossel?', { exact: true }).fill('4');
    await button('Abrir no editor').click();

    await page.locator('.studio-badge-format', { hasText: 'Carrossel · 4:5' }).waitFor();
    assert.equal(await page.locator('.studio-frame-chip').count(), 4);
    await button('+ Lâmina').click();
    assert.equal(await page.locator('.studio-frame-chip').count(), 5);

    // Alternar visão em grade e testar painel Textos + botão Refinar copy com IA
    await button('Ver grade (5)').click();
    assert.equal(await page.locator('.studio-frame-grid-card').count(), 5);
    await button('Ver grade (5)').click();
    await button('Textos').click();
    await page.getByLabel('Manchete na imagem (gancho)', { exact: true }).fill('Por que sua foto fica cinza');
    assert.ok(await button('Refinar copy com IA').isVisible());
    const caption = 'À luz da manhã.\nSalve para testar.';
    await page.getByLabel('Legenda', {exact:true}).fill(caption);

    const assets = await page.evaluate(() => {
      const canvas = document.createElement('canvas');
      canvas.width = 320;
      canvas.height = 400;
      const context = canvas.getContext('2d');
      return ['#b12f87', '#795611', '#32a36f', '#2147bd', '#ac3429'].map((color, index) => {
        context.fillStyle = color;
        context.fillRect(0, 0, canvas.width, canvas.height);
        context.fillStyle = 'white';
        context.font = 'bold 44px sans-serif';
        context.textAlign = 'center';
        context.fillText(`Lâmina ${index + 1}`, 160, 218);
        return canvas.toDataURL('image/png').split(',')[1];
      });
    });
    async function uploadFrame(position) {
      const frame = page.locator('.studio-frame-chip').nth(position - 1);
      await frame.click();
      const input = page.getByLabel('Imagem-base PNG ou JPEG', {exact:true});
      if (!await input.isVisible()) await button('Imagem-base').click();
      await input.setInputFiles({name:`lamina-${position}.png`, mimeType:'image/png', buffer:Buffer.from(assets[position - 1], 'base64')});
      await frame.getByText('Gerada', {exact:true}).waitFor();
    }
    async function assertSecondFramePreview(dismiss) {
      const trigger = button('Ver arte');
      const editorImage = page.getByRole('img', {name:'Arte integral da lâmina 2', exact:true});
      await editorImage.waitFor({timeout:6000});
      await trigger.click();
      const preview = page.getByRole('dialog', {name:'Arte do post', exact:true});
      const image = preview.getByRole('img', {name:'Arte integral do post', exact:true});
      try {
        await image.waitFor({timeout:6000});
        if (process.env.COMPOR_PREVIEW_CAPTURE) {
          await image.evaluate(element => element.decode());
          await page.screenshot({path:`${process.env.COMPOR_PREVIEW_CAPTURE}-${await page.locator('.studio-post-frame').getAttribute('data-format')}.png`});
        }
        const bytes = await image.evaluate(async element => Array.from(new Uint8Array(await (await fetch(element.src)).arrayBuffer())));
        assert.ok(Buffer.from(bytes).equals(Buffer.from(assets[1], 'base64')), 'a prévia deve usar o PNG da lâmina 2 selecionada');
        await dismiss(preview);
        await preview.waitFor({state:'hidden'});
        assert.equal(await trigger.evaluate(element => element === document.activeElement), true, 'o foco volta a Ver arte');
      } finally {
        if (await preview.isVisible()) await page.keyboard.press('Escape');
      }
    }
    await uploadFrame(1);
    await button('Revisar post').click();
    const archiveButton = button('Baixar carrossel em ZIP');
    assert.equal(await archiveButton.isDisabled(), true);
    await page.getByText('Carrossel incompleto. 1 de 5 lâminas disponíveis. Faltam 2, 3, 4, 5.', {exact:true}).waitFor();
    assert.equal(await button('Baixar lâmina 2').isDisabled(), true);
    assert.equal(await button('Ampliar lâmina 2').count(), 0);
    await button('Ampliar lâmina 1').click();
    const viewer = page.getByRole('dialog', { name: 'Visualizar arte', exact: true });
    assert.equal(
      await viewer.getByRole('img', { name: 'Prévia da lâmina 1', exact: true }).getAttribute('src'),
      await page.locator('.studio-review-frame-card img').first().getAttribute('src'),
    );
    await viewer.getByRole('button', { name: 'Fechar visualização', exact: true }).click();
    await page.getByText('Prévia da capa no perfil', {exact:true}).click();
    const cover = page.getByRole('img', {name:'Capa do carrossel com recorte central de perfil em 3:4'});
    assert.equal(await cover.evaluate(image => getComputedStyle(image).aspectRatio), '3 / 4');
    const individual = page.waitForEvent('download');
    await button('Baixar lâmina 1').click();
    assert.deepEqual(await readFile(await (await individual).path()), Buffer.from(assets[0], 'base64'));

    await button('Pedir ajuste no estúdio').click();
    for (const position of [5, 2, 4, 3]) await uploadFrame(position);
    await t.test('Ver arte amplia a segunda lâmina do carrossel, não a capa', async () => {
      await page.locator('.studio-frame-chip').nth(1).click();
      await assertSecondFramePreview(preview => preview.getByRole('button', {name:'Fechar visualização', exact:true}).click({timeout:6000}));
    });
    await button('Revisar post').click();
    await page.setViewportSize({width:390, height:844});
    assert.equal(await archiveButton.isEnabled(), true);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'revisão do carrossel cabe em celular');
    const archive = page.waitForEvent('download');
    let downloads = 0;
    page.on('download', () => {downloads++;});
    await archiveButton.click();
    const result = await archive;
    await page.getByRole('status').filter({hasText:'Download do ZIP iniciado.'}).waitFor();
    assert.equal(result.suggestedFilename(), 'Carrossel de luz natural-v0.zip');
    const entries = readStoredZip(await readFile(await result.path()));
    assert.equal(downloads, 1);
    assert.deepEqual(entries.map(entry => entry.name), [
      ...assets.map((_, index) => `Carrossel de luz natural-v0-0${index + 1}.png`),
      'legenda.txt',
    ]);
    assets.forEach((asset, index) => assert.deepEqual(entries[index].file, Buffer.from(asset, 'base64')));
    assert.equal(entries.at(-1).file.toString('utf8'), caption);
    assert.equal(calls.includes('/api/images'), false, 'exportar não grava imagens');
    assert.equal(versions.length, 0, 'exportar não salva versão');
    await button('Salvar versão').click();
    assert.equal(await button('Salvando…').isDisabled(), true);
    assert.equal(await archiveButton.isDisabled(), true);
    completeSave();
    await page.getByRole('status').filter({hasText:'O resultado do salvamento é desconhecido.'}).waitFor();
    assert.equal(versions.length, 1, 'o texto ficou na versão reservada');
    assert.equal(privateImages.size, 2, 'interrompe publicações posteriores após resultado desconhecido');
    await button('Salvar versão').click();
    await page.getByRole('status').filter({hasText:'Nova versão salva.'}).waitFor();
    assert.equal(versions.length, 1);
    assert.equal(versions[0].content.frames.length, 5);
    assert.equal(versions[0].content.caption, caption);
    const savedPost = versions[0];
    assert.equal(privateImages.size, 5, 'uma publicação privada para cada lâmina');
    const savedIds = savedPost.content.frames.map(frame => frame.assetId);
    assert.equal(new Set(savedIds).size, 5);
    for (const frame of savedPost.content.frames) {
      assert.match(frame.assetId, /^[\da-f]{8}-[\da-f]{4}-5[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/);
      assert.deepEqual(privateImages.get([savedPost.piece_id, savedPost.version, frame.assetId].join('/')),
        Buffer.from(assets[frame.position - 1], 'base64'));
    }
    await page.setViewportSize({width:1440, height:950});
    await page.reload();
    await archiveButton.and(page.locator(':enabled')).waitFor();
    const savedArchive = page.waitForEvent('download');
    await archiveButton.click();
    const savedResult = await savedArchive;
    assert.equal(savedResult.suggestedFilename(), 'Carrossel de luz natural-v1.zip');
    const savedEntries = readStoredZip(await readFile(await savedResult.path()));
    assert.deepEqual(savedEntries.map(entry => entry.file), entries.map(entry => entry.file));
    await button('Pedir ajuste no estúdio').click();

    const fresh = await browser.newPage({viewport:{width:390,height:844}});
    try {
      await fresh.context().addCookies([sessionCookie(origin)]);
      await installRoutes(fresh);
      await fresh.goto(`${origin}/projetos/${project}/posts/${savedPost.piece_id}`);
      const open = fresh.getByRole('button', {name:'Revisar post', exact:true});
      await open.waitFor();
      const minimize = fresh.getByRole('button', {name:'Minimizar conversa', exact:true});
      if (await minimize.isVisible()) await minimize.click();
      await open.click();
      const freshExport = fresh.getByRole('button', {name:'Baixar carrossel em ZIP', exact:true});
      await freshExport.and(fresh.locator(':enabled')).waitFor();
      const freshDownload = fresh.waitForEvent('download');
      await freshExport.click();
      const archive = await freshDownload;
      assert.equal(archive.suggestedFilename(), 'Carrossel de luz natural-v1.zip');
      assert.deepEqual(readStoredZip(await readFile(await archive.path())), savedEntries);
      assert.equal(privateImages.size, 5, 'reabrir e baixar não gravam ativos');
    } finally {
      await fresh.close();
    }

    // 3. Criar novo post como Story 9:16 e alternar Guia de áreas seguras
    await button('Posts do projeto').click();
    await button('Criar novo post').click();
    await page.getByLabel('Nome do post', { exact: true }).fill('Story bastidor');
    await page.getByRole('combobox', {name:'Formato', exact:true}).selectOption('story');
    await button('Abrir no editor').click();

    await page.locator('.studio-badge-format', { hasText: 'Story · 9:16' }).waitFor();
    assert.equal(await page.locator('.studio-post-frame').getAttribute('data-format'), 'story');
    assert.equal(await page.locator('.studio-safe-zones').count(), 0);
    await button('Guia de áreas seguras').click();
    assert.equal(await page.locator('.studio-safe-zones').count(), 1);
    await button('Guia de áreas seguras').click();
    assert.equal(await page.locator('.studio-safe-zones').count(), 0);

    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'sem rolagem horizontal');

    await t.test('Ver arte amplia a segunda lâmina da coleção mesmo sem imagem na primeira', async () => {
      await button('Posts do projeto').click();
      await button('Criar novo post').click();
      await page.getByLabel('Nome do post', {exact:true}).fill('Coleção de luz natural');
      await page.getByRole('combobox', {name:'Formato', exact:true}).selectOption('collection');
      await button('Abrir no editor').click();
      await page.locator('.studio-badge-format', {hasText:'Coleção · 4:5'}).waitFor();
      await uploadFrame(2);
      await assertSecondFramePreview(() => page.keyboard.press('Escape'));
    });
    assert.equal(calls.some(path => path === '/api/studio/chat' || path === '/api/agent/image'), false, 'trocar formato e editar não gera imagem automaticamente');
    assert.deepEqual(errors, []);
  } finally {
    completeSave();
    await page.close();
  }
});
