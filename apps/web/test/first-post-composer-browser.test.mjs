import assert from 'node:assert/strict';
import test from 'node:test';
import { visualInputDigest } from '@compor/agents-api/visual-input';
import {
  skip, userId, projectId, projectBId, imageAssetId, requestText, uploadName, reply, caption, pin,
  origin, fixture, button, editor, field, input, format, createCalls, createProject, openPinSelection,
} from './first-post-composer-fixture.mjs';

for (const width of [1440,390]) test(`triagem visual no primeiro post a ${width}px reaproveita o pedido sem criar um post`, {skip,timeout:60000}, async t=>{
  const {page,catalog,chats,referenceCalls}=await fixture(t,{width,height:844},{withPin:true});
  const searches=[];
  await page.route('**/api/studio/pinterest/status',route=>route.fulfill({json:{
    available:true,connected:true,sessionId:projectId,expiresAt:Date.now()+60000,curation:true,
  }}));
  await page.route('**/api/studio/pinterest/curate',route=>{
    const body=route.request().postDataJSON();
    searches.push(body);
    return route.fulfill({json:{checked:24,partial:false,references:body.anchors?[]:[{...pin,cue:'Plano fechado'}]}});
  });
  await createProject(page,'Oficina');
  await input(page).fill(requestText);
  await button(editor(page),'Adicionar referências ao post').click();
  const panel=page.getByRole('dialog',{name:'Referências deste post'});
  await button(panel,'Pinterest').click();
  const query=panel.getByRole('searchbox',{name:'Buscar nos salvos'});
  assert.equal(await query.inputValue(),requestText);
  assert.deepEqual(searches,[]);
  await query.press('Enter');
  await panel.getByRole('checkbox',{name:`Selecionar pin: ${pin.title}`}).check();
  await panel.getByText('Plano fechado',{exact:true}).waitFor();
  assert.ok(await panel.evaluate(node=>node.scrollWidth<=node.clientWidth+1));
  await button(panel,'Mais como estes').click();
  await panel.getByText('Nenhuma correspondência nesta amostra.').waitFor();
  assert.deepEqual(searches.map(({query,anchors})=>[query,anchors]),[[requestText,undefined],[requestText,[pin.id]]]);
  await button(panel,'Voltar ao post').click();
  assert.equal(await input(page).inputValue(),requestText);
  assert.deepEqual([referenceCalls,chats,createCalls(catalog)],[[],[],[]]);
});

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
  await dialog.getByText('Nenhum pin com prévia compatível nesta página.', { exact: true }).waitFor();
  assert.deepEqual(referenceCalls, ['status', 'pins']);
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

for (const width of [1440, 390]) test(`retoma o post e a conversa aberta ou recolhida a ${width}px`, { skip, timeout: 60000 }, async t => {
  const { page, catalog, chats } = await fixture(t, { width, height: 844 });
  await createProject(page, 'Oficina Aberta');
  await input(page).fill(requestText);
  await button(editor(page), 'Gerar post').click();
  const message = editor(page).getByText(reply, { exact: true });
  await message.waitFor({ state: 'attached' });
  const postPath = `/projetos/${projectId}/posts/${chats[0].context.pieceId}`;

  async function checkPost(open) {
    await page.waitForURL(url => url.pathname === postPath);
    await message.waitFor({ state: open ? 'visible' : 'attached' });
    assert.equal(await input(page).inputValue(), requestText);
    assert.equal(await message.isVisible(), open, 'a conversa conserva a escolha de exibição deste post');
    assert.equal(createCalls(catalog).length, 1);
    assert.equal(chats.length, 1);
  }

  for (const open of [true, false]) {
    await editor(page).getByText('Ver conversa', { exact: true }).click();
    await checkPost(open);
    await button(page, 'Todos os projetos').click();
    await button(page, 'Oficina Aberta Abrir projeto').click();
    await checkPost(open);
    await page.reload();
    await checkPost(open);
  }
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

// O seletor antigo guardava os bytes antes de confirmar o post e só depois vinculava o pin.
async function restoreLegacyPin(page, pixels, pieceId, linked) {
  await page.evaluate(({ scope, pieceId, pin, bytes, linked }) => new Promise((resolve, reject) => {
    const open = indexedDB.open('compor-studio-v1');
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const db = open.result;
      const tx = db.transaction(['states', 'references', 'imageUsage'], 'readwrite');
      tx.oncomplete = () => { db.close(); resolve(); };
      tx.onabort = () => { db.close(); reject(tx.error); };
      const states = tx.objectStore('states');
      const request = states.get(scope);
      request.onsuccess = () => {
        const { state } = request.result;
        const post = state.posts[pieceId];
        const id = crypto.randomUUID(), key = JSON.stringify([scope, id]);
        const file = new File([Uint8Array.from(bytes)], 'pin.png', { type: 'image/png' });
        const metadata = { id, name: file.name, mime: file.type, size: file.size, width: 32, height: 40,
          source: { originUrl: pin.originUrl, title: pin.title, board: 'behance/typography' } };
        tx.objectStore('references').add({ key, scope, metadata, file });
        tx.objectStore('imageUsage').add({ store: 'references', key, scope, size: file.size });
        if (linked) {
          post.prepared = true;
          state.references.push(metadata);
          post.referenceIds.push(id);
          state.direction.criteria.push({id:crypto.randomUUID(),viewpoint:'creator',dimension:'visual',statement:'Contraste',
            example:{description:'Aproxima',referenceId:id},counterexample:{description:'Afasta',referenceId:null},
            provenance:'hypothesis',source:'',tension:''});
        } else post.composer.pendingReference = metadata;
        state.revision++;
        states.put({ scope, state });
      };
    };
  }), { scope: JSON.stringify([userId, projectId]), pieceId, pin, bytes: [...pixels], linked });
}

for (const linked of [false, true]) test(
  `pin legado ${linked ? 'vinculado apenas no navegador com autoridade ativa' : 'pendente'} pode ser retirado ao reabrir o projeto`,
  { skip, timeout: 60000 }, async t => {
    const { page, catalog, chats, referenceCalls, pixels } = await fixture(t, { width: 1440, height: 960 }, { withPin: true });
    await createProject(page, 'Oficina Aberta');
    await input(page).fill(requestText);
    const pieceId = await storedDraftId(page, projectId, requestText);
    const writes = [];
    const snapshots = new Map();
    if (linked) {
      const name = await field(page, 'Nome do post').inputValue();
      catalog.records.set(`${projectId}:${pieceId}`, { projectId, pieceId, name, deleted: false });
      // Simula a ativação da autoridade entre a sessão antiga e a retomada neste navegador.
      await page.route(url => url.origin === origin && url.pathname.startsWith('/projetos/'), async route => {
        const response = await route.fetch();
        const body = (await response.text()).replace(/"(referenceAuthorityEnabled|selectedVisualsAvailable|selectedVisualsRequired)":false/g, '"$1":true');
        return route.fulfill({ response, body });
      });
      await page.route('**/api/studio/reference-authority/selection', route => {
        const body = route.request().postDataJSON();
        if (body.op === 'read') return route.fulfill({ json: { status: 'ready', revision: 0,
          state: { version: 1, references: [], projectReferenceIds: [], posts: [] } } });
        writes.push(body);
        return route.fulfill({ status: 410, json: { error: 'pinterest_disconnected_retired' } });
      });
      await page.route('**/api/studio/reference-authority/snapshot', route => {
        const body = route.request().postDataJSON();
        if (body.op === 'read') {
          const snapshot = snapshots.get(body.requestId);
          return route.fulfill({ json: snapshot ? { status: 'found', snapshot } : { status: 'absent' } });
        }
        const { requestId, projectId, conversationId, batchId, purpose, selectionRevision, visualInput, consentId = null } = body;
        const snapshot = { requestId, projectId, conversationId, batchId, purpose, selectionRevision,
          manifestDigest: visualInputDigest(visualInput), consentId };
        snapshots.set(requestId, snapshot);
        return route.fulfill({ json: { status: 'created', snapshot } });
      });
    }
    await restoreLegacyPin(page, pixels, pieceId, linked);
    const observed = linked && page.waitForResponse('**/api/studio/reference-authority/selection');
    await page.reload();
    if (observed) await observed;
    const remove = button(editor(page), `Retirar ${pin.title}`);
    const generate = button(editor(page), 'Gerar post');
    await remove.waitFor();
    assert.equal(await generate.and(page.locator(':enabled')).count(), 0);
    await remove.click();
    await remove.waitFor({ state: 'detached' });
    await generate.and(page.locator(':enabled')).waitFor();
    await page.reload();
    await generate.and(page.locator(':enabled')).waitFor();
    assert.equal(await remove.count(), 0);
    assert.equal(await input(page).inputValue(), requestText);
    assert.equal(await storedDraftId(page, projectId, requestText), pieceId);
    assert.deepEqual([createCalls(catalog), chats, referenceCalls, writes], [[], [], [], []]);
    assert.equal(snapshots.size, 0);
    await generate.click();
    await page.getByText(reply, { exact: true }).waitFor({ state: 'attached' });
    assert.equal(chats.length, 1);
    assert.equal(chats[0].context.pieceId, pieceId);
    assert.deepEqual(chats[0].context.references, []);
    assert.deepEqual([referenceCalls, writes], [[], []]);
    assert.equal(createCalls(catalog).length, linked ? 0 : 1);
    if (linked) {
      assert.deepEqual(chats[0].visualInput.entries, []);
      assert.equal(snapshots.get(chats[0].requestId)?.manifestDigest, visualInputDigest(chats[0].visualInput));
    } else assert.deepEqual(chats[0].referenceImages, []);
  });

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

  test(`${label}: pin é temporário e um envio conserva o rascunho após resposta perdida`, { skip, timeout: 90000 }, async t => {
    const { page, catalog, chats, requests, pixels, loseNextPostReply } = await fixture(t, viewport, { withPin: true });
    await createProject(page, 'Oficina Aberta');
    assert.equal(createCalls(catalog).length, 0);
    await field(page, 'Nome do post').fill('Caderno costurado à mão');
    await input(page).fill(requestText);
    const panel = await openPinSelection(page);
    const preview = button(panel, `Ampliar referência: ${pin.title}`);
    const box = await preview.boundingBox();
    assert.ok(box && box.width >= 120 && Math.abs(box.width - box.height) < 1, 'a referência tem prévia quadrada de pelo menos 120 px');
    assert.equal(await preview.locator('img').evaluate(image => getComputedStyle(image).objectFit), 'contain');
    assert.equal(createCalls(catalog).length, 0, 'abrir o painel e descobrir pins mantém o rascunho local');
    assert.deepEqual(chats, []);
    await panel.getByLabel(`Selecionar pin: ${pin.title}`, { exact:true }).check();
    assert.equal(createCalls(catalog).length, 0, 'uma escolha de pin não altera o post');
    assert.deepEqual(chats, []);
    loseNextPostReply();
    const lost = page.waitForResponse(response => new URL(response.url()).pathname === '/api/posts'
      && response.request().method() === 'POST' && response.status() === 502);
    await panel.locator('input[type=file]').setInputFiles({ name: uploadName, mimeType: 'image/png', buffer: pixels });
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
    await panel.getByText(uploadName, { exact:true }).waitFor();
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
      assert.equal(await reopened.getByLabel(`Selecionar pin: ${pin.title}`, { exact:true }).isChecked(), false);
      await reopened.getByText('Revisar seleção e alcance',{exact:true}).click();
      const remove = button(reopened, 'Remover da seleção: ' + uploadName);
      if (expected) {
        await remove.click();
        await remove.waitFor({state:'detached'});
      } else assert.equal(await remove.count(), 0);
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
    await button(page, /^(Continuar solicitação|Consultar tentativa)$/).click();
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
