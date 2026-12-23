import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {randomBytes} from 'node:crypto';
import {once} from 'node:events';
import {readdir, readFile} from 'node:fs/promises';
import {createServer} from 'node:http';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {build} from 'esbuild';
import {chromium} from 'playwright-core';

const enabled = process.env.COMPOR_PINTEREST_LOCAL_E2E === 'true';
const withClip = enabled && process.env.COMPOR_PINTEREST_CLIP_E2E === 'true';
const api = '/api/studio/pinterest/';
const root = new URL('../../../', import.meta.url);

// The caller owns the isolated Colima stack. Never start, reset or stop it here.
async function localStack(t) {
  const cwd = process.env.COMPOR_PINTEREST_SUPABASE_DIR;
  assert.ok(cwd, 'Provide the isolated Supabase directory');
  const config = await readFile(join(cwd, 'supabase/config.toml'), 'utf8');
  const project = config.match(/^project_id\s*=\s*"(compor-[a-z0-9-]+)"/m)?.[1];
  const port = config.split('[api]')[1]?.split('[')[0].match(/^port\s*=\s*(\d+)/m)?.[1];
  assert.ok(project && port, 'Expected a Compor test stack');
  const run = (command, args, extraEnv = {}) => {
    try {
      return execFileSync(command, args, {
        cwd, encoding:'utf8', stdio:['ignore','pipe','pipe'], timeout:10000,
        env:{PATH:process.env.PATH, HOME:process.env.HOME, ...extraEnv},
      }).trim();
    } catch { throw Error('Local Supabase or Colima unavailable'); }
  };
  const host = run('docker', ['context','inspect','colima','--format','{{.Endpoints.docker.Host}}']);
  assert.ok(host.startsWith('unix://'), 'Expected local Colima socket');
  const rows = run('docker', ['--context','colima','exec','supabase_db_' + project,
    'psql','-XAt','-v','ON_ERROR_STOP=1','-U','postgres','-d','postgres','-c',
    'select version from supabase_migrations.schema_migrations order by version']);
  const expected = (await readdir(new URL('supabase/migrations/', root)))
    .filter(file => /^\d{14}_.*\.sql$/.test(file)).map(file => file.slice(0,14)).sort();
  assert.ok(expected.length && expected.at(-1) >= '20261220205234');
  assert.deepEqual(rows.split('\n'), expected);
  t.diagnostic(`Supabase local · ${expected.length} migrações em ordem até ${expected.at(-1)}`);
  let status;
  try {
    status = JSON.parse(run(process.env.COMPOR_SUPABASE_CLI || 'supabase', ['status','-o','json'], {DOCKER_HOST:host}));
  } catch { throw Error('Could not confirm local Supabase status'); }
  const origin = 'http://127.0.0.1:' + port;
  assert.ok(status.API_URL === origin && status.ANON_KEY, 'Unexpected local API or missing anon key');
  return {origin, key:status.ANON_KEY};
}

function transport(t, local, currentStep) {
  const original = globalThis.fetch;
  const calls = [];
  if (!withClip) delete process.env.PINTEREST_CLIP_TOKEN;
  const shapes = withClip ? JSON.parse(execFileSync(process.env.CLIP_TEST_PYTHON, [
    '-B','-c','from control import corpus; import json; print(json.dumps([r["image"] for r in corpus("en")]))',
  ],{cwd:new URL('scripts/evals/pinterest/',root), encoding:'utf8',env:{PATH:process.env.PATH}})) : [];
  const https = local.origin.replace('http:', 'https:');
  // Map only this test's Supabase transport to loopback HTTP. Do not relax authConfig.
  t.mock.method(globalThis, 'fetch', async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : input);
    if (url.origin === https && /^\/(auth|rest)\/v1\//.test(url.pathname)) {
      return original(local.origin + url.pathname + url.search, {...init, redirect:'error'});
    }
    if (withClip && url.href==='http://127.0.0.1:'+(process.env.PINTEREST_CLIP_PORT??'8787')+'/rank') {
      assert.equal(init.redirect,'error');
      const step = currentStep();
      const started = performance.now();
      let status;
      try {
        const response = await original(url,init);
        status = response.status;
        return response;
      } finally {
        const outcome = status ? 'HTTP ' + status : init.signal?.aborted ? 'abortado' : 'falha de transporte';
        t.diagnostic(`CLIP /rank · ${step} · ${outcome} · ${Math.round(performance.now() - started)} ms`);
      }
    }
    if (withClip && url.origin==='https://i.pinimg.com') {
      const i = Number(url.pathname.match(/\/(\d+)\.png$/)?.[1]);
      assert.ok(shapes[i]);
      return new Response(Buffer.from(shapes[i],'base64'),{headers:{'content-type':'image/png'}});
    }
    if (url.origin !== 'https://api.pinterest.com') throw Error('Unexpected outbound request');
    calls.push(url.pathname);
    if (url.pathname === '/v5/oauth/token') return Response.json({
      token_type:'bearer', access_token:'test-pinterest', expires_in:600, scope:'boards:read pins:read',
    });
    if (new Headers(init.headers).get('authorization') !== 'Bearer test-pinterest') return new Response(null,{status:401});
    if (withClip && url.pathname === '/v5/boards/10/pins') {
      const start=url.searchParams.has('bookmark')?12:0;
      return Response.json({items:shapes.slice(start,start+12).map((_,i)=>({
        id:String(start+i+1),title:'Forma '+(start+i),is_owner:false,
        media:{media_type:'image',images:{'600x':{url:'https://i.pinimg.com/600x/'+(start+i)+'.png'}}},
      })), bookmark:start?null:'second'});
    }
    if (url.pathname === '/v5/boards') return Response.json({items:[{id:'10',name:'Corrida',privacy:'PUBLIC'}]});
    if (url.pathname === '/v5/pins') return Response.json({items:[]});
    if (url.pathname === '/v5/boards/10/pins') return Response.json({items:[{
      id:'20', title:'Largada', is_owner:false,
      media:{media_type:'image', images:{'600x':{url:'https://i.pinimg.com/600x/synthetic.png'}}},
    }]});
    throw Error('Unexpected Pinterest operation');
  });
  Object.assign(process.env, {
    NODE_ENV:'development', VERCEL_ENV:'development', COMPOR_LOCAL_AUTH_ENABLED:'true',
    SUPABASE_URL:https, SUPABASE_PUBLISHABLE_KEY:local.key,
    PINTEREST_CLIENT_ID:'1234', PINTEREST_CLIENT_SECRET:'test-only',
    PINTEREST_COOKIE_KEY:randomBytes(32).toString('base64'),
  });
  return calls;
}

async function studio(t) {
  const routes = new Map([
    ['/auth/sign-in', (await import('../pages/api/__compor_bridge/auth/sign-in.ts')).default],
    ['/auth/sign-out', (await import('../pages/api/__compor_bridge/auth/sign-out.ts')).default],
    ['/api/projects', (await import('../pages/api/projects.ts')).default],
    [api, (await import('../pages/api/studio/pinterest/[operation].ts')).default],
  ]);
  const server = createServer((req, res) => {
    const path = new URL(req.url, 'http://127.0.0.1').pathname;
    const route = routes.get(path.startsWith(api) ? api : path);
    if (!route) return res.writeHead(404).end();
    route(req, res).catch(() => res.writeHead(500).end());
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise(resolve => { server.closeAllConnections(); server.close(resolve); }));
  process.env.APP_ORIGIN = 'http://127.0.0.1:' + server.address().port;
  return process.env.APP_ORIGIN;
}

async function openLibrary(page, origin, projectId) {
  const bundle = await build({
    stdin:{contents:`
      import {createRoot} from 'react-dom/client';
      import PinterestLibrary from './studio/pinterest-library';
      createRoot(document.getElementById('app')).render(<PinterestLibrary projectId="${projectId}"/>);
    `, loader:'tsx', resolveDir:fileURLToPath(new URL('../', import.meta.url))},
    bundle:true, write:false, format:'esm', platform:'browser', target:'es2022', jsx:'automatic',
    loader:{'.css':'empty'}, define:{'process.env.NODE_ENV':'"test"'},
  });
  await page.route('**/*', route => {
    const url = new URL(route.request().url());
    if (url.origin === origin) {
      if (url.pathname === '/') return route.fulfill({contentType:'text/html', body:'<div id="app"></div><script type="module" src="/app.js"></script>'});
      if (url.pathname === '/app.js') return route.fulfill({contentType:'text/javascript',body:bundle.outputFiles[0].text});
      if (url.pathname.startsWith(api)) return route.continue();
    }
    if (url.origin === 'https://i.pinimg.com') return route.fulfill({status:204});
    return route.abort();
  });
  page.setDefaultTimeout(5000);
  await page.goto(origin);
}

test('Pinterest · dois logins e projetos Supabase locais, Pages e seletor reais, provedor simulado',
  {skip:!enabled, timeout:60000}, async t => {
    const local = await localStack(t);
    let step = 'busca';
    const calls = transport(t, local, () => step);
    const origin = await studio(t);
    const browser = await chromium.launch({
      executablePath:process.env.BROWSER_EXECUTABLE_PATH, headless:true,
      args:['--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1'],
    });
    t.after(() => browser.close());
    const headers = {origin};
    async function account(title) {
      const ctx = await browser.newContext();
      const login = await ctx.request.post(origin + '/auth/sign-in', {headers, form:{}, maxRedirects:0});
      assert.equal(login.status(), 303);
      const created = await ctx.request.post(origin + '/api/projects', {headers, data:{title}});
      assert.equal(created.status(), 201);
      const {project} = await created.json();
      const send = (op, data = {}) => ctx.request.post(origin + api + op, {
        headers, data:{projectId:project.id,...data}, maxRedirects:0,
      });
      return {ctx, project, send};
    }
    const owner = await account('Estudo Pinterest');
    const other = await account('Outra conta');
    const projectId = owner.project.id;
    assert.notEqual(projectId, other.project.id);
    const page = await owner.ctx.newPage();
    const button = name => page.getByRole('button',{name,exact:true});
    await openLibrary(page, origin, projectId);
    await button('Conectar Pinterest').waitFor();
    // Do not follow the provider redirect. Complete the callback with a synthetic grant.
    const start = await owner.ctx.request.post(origin + api + 'start', {headers, form:{projectId}, maxRedirects:0});
    assert.equal(start.status(), 303);
    const oauth = new URL(start.headers().location);
    assert.equal(oauth.origin, 'https://www.pinterest.com');
    assert.equal(oauth.searchParams.get('scope'), 'boards:read,pins:read');
    assert.equal(oauth.searchParams.get('redirect_uri'), origin + api + 'callback');
    const callback = new URL(origin + api + 'callback');
    callback.searchParams.set('state', oauth.searchParams.get('state'));
    callback.searchParams.set('code', 'synthetic');
    assert.equal((await owner.ctx.request.get(callback.href, {maxRedirects:0})).status(), 200);
    await button('Atualizar conexão').click();
    if (withClip) {
      page.setDefaultTimeout(25000);
      const search=page.getByRole('searchbox',{name:'Buscar nos salvos'});
      await search.fill('red circle on white background');
      await button('Buscar por imagem').click();
      const choice=page.getByLabel('Selecionar pin: Forma 0',{exact:true});
      await choice.waitFor();
      assert.equal(await page.getByRole('checkbox').first().getAttribute('aria-label'),'Selecionar pin: Forma 0');
      await page.getByText('24 imagens analisadas',{exact:true}).waitFor();
      await choice.check();
      step = 'refinamento';
      const [response] = await Promise.all([
        page.waitForResponse(r=>r.url()===origin+api+'curate'),
        button('Mais como estes').click(),
      ]);
      assert.equal(response.status(),200);
      await choice.waitFor({state:'detached'});
      await page.locator('[aria-label="Pinterest"][aria-busy="false"]').waitFor();
      assert.equal(await choice.count(),0);
      assert.ok(await page.getByRole('checkbox').count()>0);
      await button('Selecionados (1)').click();
      assert.ok(await choice.isChecked());
      step = 'abstenção';
      await search.fill('Quero criar um post sobre submarino');
      await search.press('Enter');
      await page.getByText('Nenhuma correspondência nesta amostra.').waitFor();
      assert.equal(await page.getByRole('checkbox').count(),0);
      assert.equal(await page.evaluate(()=>localStorage.length+sessionStorage.length),0);
      t.diagnostic('CLIP real · 24 imagens sintéticas · busca, refinamento e abstenção');
    } else {
      await button('Pastas').click();
      await button('Corrida').click();
      await page.getByLabel('Selecionar pin: Largada').check();
      await button('Selecionados (1)').click();
      assert.equal(await page.getByLabel('Selecionar pin: Largada').isChecked(), true);
    }

    const {sessionId} = await (await owner.send('status')).json();
    assert.ok(sessionId);
    assert.equal((await other.send('status',{projectId})).status(), 404);
    assert.equal((await other.send('pins',{projectId,sessionId})).status(), 404);
    assert.equal((await other.send('pins',{sessionId})).status(), 401);
    assert.equal((await other.send('curate',{projectId,sessionId,query:'Nike'})).status(),404);
    assert.equal((await other.send('curate',{sessionId,query:'Nike'})).status(),401);
    assert.equal((await owner.send('pins',{projectId:other.project.id,sessionId})).status(), 404);
    await button('Encerrar acesso').click();
    await button('Conectar Pinterest').waitFor();
    assert.equal((await owner.send('pins',{sessionId})).status(), 401);
    assert.equal((await owner.send('curate',{sessionId,query:'Nike'})).status(),401);
    assert.deepEqual(calls, withClip
      ? ['/v5/oauth/token',...Array(3).fill(['/v5/boards','/v5/boards/10/pins','/v5/boards/10/pins']).flat()]
      : ['/v5/oauth/token','/v5/pins','/v5/boards','/v5/boards/10/pins']);
    for (const {ctx} of [owner, other]) {
      assert.equal((await ctx.request.post(origin + '/auth/sign-out', {headers, maxRedirects:0})).status(), 200);
    }
  });
