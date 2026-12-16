import test from 'node:test';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {createServer} from 'node:net';
import {chromium} from 'playwright-core';
import {campaignDirectionHandlers} from '../lib/campaign-direction-route.ts';
import {createCampaignDirectionProvider} from '../lib/campaign-direction-provider.ts';
import {readCampaignReference} from '../lib/campaign-reference-reader.ts';
import {stopApp, waitForApp} from './wait-for-app.mjs';
import {sessionCookie, sessionCookieHeaders} from './session-cookie.mjs';

const id = number => `00000000-0000-4000-8000-${String(number).padStart(12, '0')}`;
const actor = {userId: id(1), token: 'fixture'};
const project = id(2), other = id(3);
const readable = 'https://referencias.example/grid', unreadable = 'https://referencias.example/fechado/' + 'referencia-inacessivel-'.repeat(12);
const replacement = 'https://referencias.example/contraste';
const example = 'Entrega em duas frases. O Festival Farol cobra 79 reais por ingresso.';
const brief = 'Campanha do Clube do Livro Aurora. Inscrições abertas. Sem vermelho.';
const campaignKey = JSON.stringify([actor.userId, project]);
const providerDraft = {
  concept: 'Clube do Livro em página aberta',
  rationale: 'Uma conversa editorial acolhe quem quer retomar a leitura e combina com o Clube Aurora.',
  composition: 'Grade editorial em azul-marinho; destaque a chamada e deixe o convite no rodapé.',
  opening: 'Que tal abrir um livro em boa companhia?',
  tone: 'Convite direto e acolhedor. Exemplo: Venha compartilhar sua próxima leitura.',
};

function fixtures() {
  const providerInputs = [];
  const response = (data) => Response.json({has_more: false, data});
  const fetchProvider = async (url, options) => {
    const path = new URL(url).pathname;
    assert.equal(new URL(url).origin, 'https://api.openai.com', 'somente o destino esperado no transporte falso');
    if (path === '/v1/agents/sessions') {
      const data = JSON.parse(options.body);
      assert.deepEqual(data.agent.tools, []);
      assert.match(data.agent.instructions, /briefing sempre prevalecem/);
      assert.match(data.agent.instructions, /apenas o formato e o tom/);
      providerInputs.push(data.input[0].content);
      if (providerInputs.length === 1) return Response.json({error: 'fixture_unavailable'}, {status: 503});
      return Response.json({id: 'sess_fixture'});
    }
    if (path.endsWith('/turns')) return response([{id: 'turn_fixture', session_id: 'sess_fixture', subagent_id: null, status: 'completed'}]);
    assert.match(path, /turn_fixture\/items$/);
    const source = JSON.parse(providerInputs.at(-1)[1].text);
    const invalid = providerInputs.length === 2 ? {composition: 'Use fundo vermelho para chamar atenção.'} :
      providerInputs.length === 3 ? {opening: 'O Festival Farol cobra 79 reais por ingresso.'} : {};
    const draft = {...providerDraft, ...invalid,
      use: [{text: 'Use uma grade com respiro.', sourceId: source.id}],
      avoid: [{text: 'Evite competir com o convite principal.', sourceId: null}]};
    return response([{type:'message', role:'assistant', phase:'final_answer', status:'completed', turn_id:'turn_fixture',
      content: [{type:'output_text', text: JSON.stringify(draft)}]}]);
  };
  return {providerInputs, generate: createCampaignDirectionProvider(fetchProvider)};
}

function campaignRow({key, record}) {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open('compor-studio-v1');
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const db = open.result;
      const tx = db.transaction('campaignDirections', record ? 'readwrite' : 'readonly');
      const store = tx.objectStore('campaignDirections');
      const request = record ? store.put({scope: key, record}) : store.get(key);
      tx.oncomplete = () => {db.close(); resolve(record ? null : request.result?.record);};
      tx.onabort = () => {db.close(); reject(tx.error);};
    };
  });
}

async function studio(t) {
  const socket = createServer();
  await new Promise(resolve => socket.listen(0, '127.0.0.1', resolve));
  const {port} = socket.address();
  await new Promise(resolve => socket.close(resolve));
  const origin = `http://127.0.0.1:${port}`;
  let logs = '';
  const mode = process.env.COMPOR_CAMPAIGN_PRODUCTION_TEST === '1' ? 'start' : 'dev';
  const app = spawn(process.execPath, ['node_modules/next/dist/bin/next', mode, '-p', String(port), '-H', '127.0.0.1'], {
    stdio: ['ignore', 'pipe', 'pipe'],
    env: {...process.env, NEXT_TELEMETRY_DISABLED:'1', SUPABASE_URL: 'https://example.supabase.co',
      SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_test', APP_ORIGIN: origin},
  });
  for (const stream of [app.stdout, app.stderr]) stream.on('data', value => {logs = (logs + value).slice(-6000);});
  let browser;
  t.after(async () => {try {await browser?.close();} finally {await stopApp(app);}});
  await waitForApp({url: origin, child: app, signal: t.signal, headers: sessionCookieHeaders(origin), nextApp: true, diagnostics: () => logs});
  browser = await chromium.launch({executablePath: process.env.BROWSER_EXECUTABLE_PATH, headless: true});
  const page = await browser.newPage({viewport: {width: 1280, height: 900}, permissions: ['clipboard-read', 'clipboard-write']});
  page.setDefaultTimeout(6000);
  await page.context().addCookies([sessionCookie(origin)]);
  const errors = [], unexpected = [], calls = [], read = [];
  const {providerInputs, generate} = fixtures();
  const handlers = campaignDirectionHandlers({appOrigin: origin, actor: async () => actor, ownsProject: async (_, which) => which === project}, {
    readReference: async url => {
      read.push(url);
      return url === unreadable ? null : {kind:'text', text: url === readable ? 'Grade editorial espaçada.' : 'Contraste calmo.'};
    }, generate,
  });
  page.on('pageerror', error => errors.push(error.message));
  await page.route('**/*', async route => {
    const request = route.request(), url = new URL(request.url());
    if (url.origin !== origin) {unexpected.push(request.url()); return route.abort();}
    if (url.pathname === '/auth/session') return route.fulfill({json: {state: 'connected', userId: actor.userId}});
    if (url.pathname === '/api/projects' && request.method() === 'GET') return route.fulfill({json: {projects: [
      {id: project, title: 'Clube Aurora', revision: 1}, {id: other, title: 'Projeto separado', revision: 1},
    ]}});
    if (url.pathname === '/api/pieces' && request.method() === 'GET') return route.fulfill({json: {versions: [], posts: []}});
    if (url.pathname === '/api/ai/credential-status') return route.fulfill({json: {defaultAvailable: true}});
    if (url.pathname === '/api/studio/campaign-direction') {
      const method = request.method(), body = request.postData();
      const saved = await page.evaluate(campaignRow, {key: campaignKey});
      calls.push({method, value: JSON.parse(body), saved});
      const input = new Request(request.url(), {method, body, headers: await request.allHeaders()});
      const output = method === 'PUT' ? await handlers.read(input) : await handlers.generate(input, 'sk-fixture-not-a-real-provider-key');
      return route.fulfill({status: output.status, json: await output.json()});
    }
    if (url.pathname.startsWith('/api/')) {
      if (request.method() !== 'GET') unexpected.push(`${request.method()} ${url.pathname}`);
      return route.fulfill({status: 503, json: {error: 'unexpected_test_operation'}});
    }
    return route.continue();
  });
  return {page, origin, errors, unexpected, calls, read, providerInputs};
}

test('digitação coalesce gravações no IndexedDB e preserva o texto ao fechar ou sair do projeto', {timeout: 90000}, async t => {
  const {page, origin, errors, unexpected} = await studio(t);
  const dialog = page.getByRole('dialog', {name: 'Direção criativa de campanha'});
  const briefing = dialog.getByLabel('Briefing da campanha', {exact: true});
  async function open() {
    await page.getByRole('button', {name: 'Direção criativa de campanha', exact: true}).click();
    await briefing.waitFor();
  }
  const close = () => dialog.getByRole('button', {name: 'Fechar direção de campanha', exact: true}).click();
  const saved = () => page.evaluate(campaignRow, {key: campaignKey});
  await page.goto(`${origin}/projetos/${project}`);
  await open();
  await close();
  await dialog.waitFor({state: 'hidden'});
  const data = Buffer.alloc(256 * 1024, 0xab).toString('base64');
  const references = Array.from({length: 5}, (_, index) => ({
    id: id(index + 10), url: '', note: 'Observe a composição.',
    file: {name: `referencia-${index + 1}.png`, content: {kind: 'image', image: {mime: 'image/png', data}}},
  }));
  await page.evaluate(campaignRow, {key: campaignKey, record: {
    revision: 1, input: {brief: '', audience: '', example, exampleAuthorized: true, references},
    summary: null, attemptId: null, versions: [], approvedIds: [], refusedIds: [],
  }});
  await page.evaluate(() => {
    const put = IDBObjectStore.prototype.put;
    window.campaignWrites = [];
    IDBObjectStore.prototype.put = function(value, ...args) {
      if (this.name === 'campaignDirections') {
        const length = JSON.stringify(value.record).length;
        this.transaction.addEventListener('complete', () => {
          window.campaignWrites.push({length, brief: value.record.input.brief});
        });
      }
      return put.call(this, value, ...args);
    };
  });
  await open();
  const text = 'Editorial em azul-marinho'.slice(0, 24);
  await briefing.pressSequentially(text);
  assert.equal(await briefing.inputValue(), text, 'a digitação é otimista');
  await page.waitForFunction(text => window.campaignWrites.at(-1)?.brief === text, text);
  const writes = await page.evaluate(() => window.campaignWrites);
  console.log(`24 teclas, 5 referências: ${writes.length} gravações, ${writes.reduce((sum, {length}) => sum + length, 0)} caracteres`);
  assert.equal(writes.length, 1, 'a rajada de digitação produz uma única gravação');
  assert.equal((await saved()).revision, 2);

  const closingText = `${text}, com café e ação. `;
  await briefing.fill(closingText);
  await close();
  await dialog.waitFor({state: 'hidden'});
  assert.equal((await saved()).input.brief, closingText, 'fechar aguarda o IndexedDB');
  await open();
  assert.equal(await briefing.inputValue(), closingText);

  const unmountingText = `${closingText}Até a próxima!`;
  await page.evaluate(({text, projectId}) => {
    const briefing = document.querySelector('textarea[aria-label="Briefing da campanha"]');
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(briefing, text);
    briefing.dispatchEvent(new Event('input', {bubbles: true}));
    history.pushState(null, '', `/projetos/${projectId}`);
    window.dispatchEvent(new PopStateEvent('popstate'));
  }, {text: unmountingText, projectId: other});
  await dialog.waitFor({state: 'hidden'});
  // IndexedDB is asynchronous even if flushing starts during React cleanup.
  await page.waitForFunction(() => window.campaignWrites.length === 3);
  assert.equal((await saved()).input.brief, unmountingText, 'sair sem usar o botão também preserva a digitação');
  assert.deepEqual(unexpected, []);
  assert.deepEqual(errors, []);
});

test('SCRUM-86: curadoria, resumo fiel, recuperação, revisão, aprovação explícita, Markdown e isolamento', {timeout: 90000}, async t => {
  const {page, origin, errors, unexpected, calls, read, providerInputs} = await studio(t);
  const dialog = page.getByRole('dialog', {name:'Direção criativa de campanha'});
  const button = name => dialog.getByRole('button', {name, exact: true});
  const field = name => dialog.getByLabel(name, {exact: true});
  const action = name => page.getByRole('button', {name, exact: true});
  const open = async which => {
    await page.goto(`${origin}/projetos/${which}`);
    await action('Direção criativa de campanha').click();
    await dialog.getByRole('navigation', {name:'Etapas da direção'}).waitFor();
  };
  await open(project);
  await field('Briefing da campanha').fill(brief);
  await field('Exemplo de entrega').fill(example);
  await dialog.getByRole('checkbox').check();
  for (let index = 1; index <= 3; index++) {
    await button('Adicionar referência').click();
    await field(`Nota da referência ${index}`).fill(['Use a hierarquia, não a cor.', 'Confronte a preferência visual.', 'Observe a tipografia.'][index - 1]);
  }
  await field('Link da referência 1').fill(readable);
  await field('Link da referência 2').fill(unreadable);
  await field('Arquivo da referência 3').setInputFiles({name: 'hierarquia.txt', mimeType: 'text/plain', buffer: Buffer.from('Tipografia editorial, com peso único.')});
  await button('Conferir resumo').click();
  const summary = dialog.getByRole('region', {name:'Resumo antes de gerar'});
  await summary.waitFor();
  assert.equal(calls[0].saved.input.brief, brief, 'conferir o resumo aguarda as entradas persistidas');
  assert.deepEqual(read, [readable, unreadable]);
  assert.equal(providerInputs.length, 0, 'inspecionar não gera');
  assert.match(await summary.innerText(), /hierarquia\.txt — Observe a tipografia\. — Será usada na leitura/);
  assert.match(await summary.innerText(), /Não lido/);
  assert.match(await summary.innerText(), /página editável.*Markdown/s);
  assert.match(await summary.innerText(), /Salvo neste navegador/);
  assert.deepEqual(await summary.getByText('Para quem é esta campanha?', {exact:true}).count(), 1);
  assert.ok(await button('Gerar direção').isDisabled());
  await page.setViewportSize({width: 390, height: 844});
  assert.ok(await summary.getByText(unreadable, {exact:true}).evaluate(link =>
    getComputedStyle(link).textOverflow === 'ellipsis' && link.scrollWidth > link.clientWidth));
  await button('Substituir link').click();
  await page.setViewportSize({width: 1280, height: 900});
  assert.equal(await field('Link da referência 2').evaluate(element => document.activeElement === element), true);
  await field('Link da referência 2').fill(replacement);
  assert.equal(await field('Nota da referência 2').inputValue(), 'Confronte a preferência visual.');
  await button('Conferir resumo').click();
  await summary.getByText(replacement, {exact:true}).waitFor();
  assert.doesNotMatch(await summary.innerText(), /Não lido/);
  // Keep one unreadable source in the reviewed input, after exercising replacement.
  await button('Entradas').click();
  await field('Link da referência 2').fill(unreadable);
  await button('Conferir resumo').click();
  await summary.getByText(unreadable, {exact:true}).waitFor();
  const audience = field('Público da campanha');
  await audience.fill('Leitores retomando o hábito. '.repeat(10).trim());
  assert.ok(await audience.evaluate(element => element instanceof HTMLTextAreaElement && element.scrollWidth <= element.clientWidth));
  await button('Gerar direção').click();
  for (let failure = 0; failure < 3; failure++) {
    await dialog.getByRole('alert').getByText(/Seu trabalho foi mantido/).waitFor();
    assert.equal(await field('Histórico de versões').count(), 0, 'falha não cria versão');
    assert.match(await summary.innerText(), /Não lido/);
    await button('Tentar gerar novamente').click();
  }
  await dialog.getByRole('heading', {name: 'Rascunho de direção'}).waitFor();
  const attempts = calls.filter(call => call.method === 'POST').map(call => call.value);
  assert.equal(attempts.length, 4);
  const firstGeneration = calls.find(call => call.method === 'POST');
  assert.equal(firstGeneration.saved.input.audience, firstGeneration.value.reviewed.audience);
  assert.equal(firstGeneration.saved.attemptId, firstGeneration.value.requestId);
  assert.deepEqual(attempts.map(call => call.requestId), Array(4).fill(attempts[0].requestId));
  assert.equal(attempts[0].reviewed.brief, brief);
  assert.equal(attempts[0].reviewed.example, example);
  assert.equal(attempts[0].reviewed.sources[1].content, null);
  assert.doesNotMatch(JSON.stringify(providerInputs), /fechado|Confronte a preferência visual/);
  assert.match(JSON.stringify(providerInputs), /hierarquia\.txt|Tipografia editorial/);
  assert.equal(await field('Histórico de versões').locator('option').count(), 1);
  assert.doesNotMatch(await dialog.getByRole('region', {name:'Direção e histórico'}).innerText(), /vermelh|Festival Farol/);
  assert.equal(await field('Markdown aprovado').count(), 0);
  await button('Editar direção').click();
  await field('Conceito recomendado').fill('Conceito editado para o Clube Aurora');
  await button('Salvar revisão').click();
  await dialog.getByText('Revisão salva como rascunho.', {exact: true}).waitFor();
  const beforeApproval = await page.evaluate(campaignRow, {key: campaignKey});
  await button('Entradas').click();
  const approvedBrief = `${brief} Compare a hierarquia.`;
  await field('Briefing da campanha').fill(approvedBrief);
  await button('Direção e histórico').click();
  await button('Aprovar esta versão').click();
  await dialog.getByText('Versão aprovada. Nada foi publicado.', {exact: true}).waitFor();
  const afterApproval = await page.evaluate(campaignRow, {key: campaignKey});
  assert.equal(afterApproval.input.brief, approvedBrief);
  assert.equal(afterApproval.revision, beforeApproval.revision + 2, 'entradas persistidas antes da revisão de aprovação');
  const approved = await field('Markdown aprovado').inputValue();
  assert.match(approved, /## Conceito recomendado\n\nConceito editado para o Clube Aurora/);
  assert.match(approved, /grid.*Use a hierarquia, não a cor\./);
  assert.match(approved, /hierarquia\.txt — Observe a tipografia\./);
  assert.doesNotMatch(approved, /fechado|Festival Farol|vermelh/);
  await button('Copiar Markdown aprovado').click();
  const copyNotice = dialog.getByRole('region', {name:'Exportação aprovada'}).getByRole('status');
  await copyNotice.getByText('Markdown copiado.', {exact: true}).waitFor();
  assert.equal(await page.evaluate(() => navigator.clipboard.readText()), approved);
  await button('Editar direção').click();
  await field('Conceito recomendado').fill('Rascunho posterior que não deve sair');
  await button('Salvar revisão').click();
  await dialog.getByText('Revisão salva como rascunho.', {exact:true}).waitFor();
  assert.equal(await field('Markdown aprovado').inputValue(), approved);
  await button('Recusar esta versão').click();
  await dialog.getByRole('heading', {name:'Direção recusada'}).waitFor();
  assert.equal(await field('Markdown aprovado').inputValue(), approved);
  await button('Fechar direção de campanha').click();
  await open(other);
  assert.equal(await field('Briefing da campanha').inputValue(), '');
  assert.equal(await field('Markdown aprovado').count(), 0);
  assert.equal(await field('Histórico de versões').count(), 0);
  await button('Fechar direção de campanha').click();
  await open(project);
  assert.equal(await field('Histórico de versões').locator('option').count(), 3);
  assert.match(await field('Histórico de versões').locator('option').last().innerText(), /Recusada/);
  assert.equal(await field('Markdown aprovado').inputValue(), approved);
  await button('Entradas').click();
  assert.equal(await field('Briefing da campanha').inputValue(), approvedBrief);
  assert.equal(await field('Nota da referência 2').inputValue(), 'Confronte a preferência visual.');
  assert.equal(await field('Nota da referência 3').inputValue(), 'Observe a tipografia.');
  assert.ok(calls.every(call => call.value.projectId === project), 'nenhuma operação de outro projeto');
  assert.deepEqual(unexpected, [], 'nenhum tráfego externo, promoção ao SOUL ou publicação');
  assert.deepEqual(errors, []);

  for (const [name, mode] of [
    ['clipboard indisponível', 'missing'],
    ['writeText indisponível', 'missing-write'],
    ['writeText rejeita a cópia', 'reject'],
  ]) {
    await t.test(name, async () => {
      await open(project);
      await page.evaluate(mode => {
        const value = mode === 'missing' ? undefined : mode === 'missing-write' ? {} : {
          writeText: () => Promise.reject(new DOMException('Cópia não permitida', 'NotAllowedError')),
        };
        Object.defineProperty(navigator, 'clipboard', {configurable: true, value});
      }, mode);
      const errorCount = errors.length;
      try {
        await button('Copiar Markdown aprovado').click();
        await dialog.getByRole('alert').getByText(
          'Não foi possível copiar automaticamente. Selecione o Markdown e copie manualmente.', {exact: true},
        ).waitFor();
        assert.equal(await field('Markdown aprovado').inputValue(), approved);
      } finally {
        await page.evaluate(() => {delete navigator.clipboard;});
        assert.deepEqual(errors.slice(errorCount), []);
      }
    });
  }
});

test('leitura de referências recusa endereços internos e geração exige origem, identidade e escopo', async () => {
  for (const url of ['https://localhost/', 'https://127.0.0.1/', 'https://[::1]/', 'https://169.254.169.254/'])
    assert.equal(await readCampaignReference(url), null);
  const origin = 'https://compor.example', input = {projectId: other, links: [{id: id(8), url: readable}]};
  const handlers = campaignDirectionHandlers({appOrigin: origin, actor: async () => actor, ownsProject: async () => false}, {
    readReference: async () => assert.fail('a leitura não pode preceder a autorização'),
    generate: async () => assert.fail('o provedor não pode preceder a autorização'),
  });
  const request = headers => new Request(origin, {method: 'PUT', headers: {'content-type': 'application/json', ...headers}, body:JSON.stringify(input)});
  assert.equal((await handlers.read(request({origin: 'https://outro.example'}))).status, 403);
  assert.equal((await handlers.read(request({origin}))).status, 404);
  const body = {projectId: other, requestId: id(10), reviewed: {
    brief, audience:'Leitores', example, sources: [id(4), id(5), id(6)].map(id => ({id, label: readable, note: 'nota', url: readable, content: null})),
  }};
  const generation = () => new Request(origin, {method:'POST', headers:{origin}, body: JSON.stringify(body)});
  assert.equal((await handlers.generate(generation(), 'sk-fixture-not-real')).status, 404);
  const unauthorized = campaignDirectionHandlers({appOrigin: origin, actor: async () => null, ownsProject: async () => assert.fail()}, {
    readReference: async () => assert.fail(), generate: async () => assert.fail(),
  });
  assert.equal((await unauthorized.generate(generation(), 'sk-fixture-not-real')).status, 401);
});
