import {strict as assert} from 'node:assert';
import {test} from 'node:test';
import {randomBytes, randomUUID} from 'node:crypto';
import {PinterestError} from '../lib/pinterest-api.ts';
import {createPinterestRoute, pinterestProvider} from '../lib/pinterest-route.ts';
import {withRequestCookies} from '../lib/pages-request-cookies.ts';
import {GET, POST} from '../handlers/api/studio/pinterest/[operation]/route.ts';

const appOrigin = 'https://compor.example';
const path = appOrigin + '/api/studio/pinterest/';
const projectId = randomUUID();
const env = {PINTEREST_CLIENT_ID: '12345', PINTEREST_CLIENT_SECRET: 'test-secret', PINTEREST_COOKIE_KEY: randomBytes(32).toString('base64')};
function actor(userId = randomUUID(), sessionId = randomUUID()) {
  const claims = Buffer.from(JSON.stringify({sub: userId, session_id: sessionId, iat: Date.now(), jti: randomUUID()})).toString('base64url');
  return {userId, token: 'header.' + claims + '.signature'};
}
function fixture() {
  const provider = pinterestProvider(appOrigin, env);
  const calls = [];
  const state = {actor: actor(), owns: true, now: Date.now(), expires: 7200, failure: null, provider};
  function record(...args) {
    calls.push(args);
    if (state.failure) throw state.failure;
  }
  provider.api = {
    ...provider.api,
    async exchange(code) {
      record('exchange', code);
      return {accessToken: 'provider-token', expiresIn: state.expires};
    },
    async pins(...args) {
      record('pins', ...args);
      return {references: [], bookmark: 'cursor+more='};
    },
    async boards(...args) {
      record('boards', ...args);
      return {boards: [{id: '1234', name: 'Museus'}]};
    },
  };
  const cookies = new Map();
  let sessionId = randomUUID();
  async function send(operation, {method, query = '', origin = appOrigin, body, headers, input = {projectId}} = {}) {
    const route = createPinterestRoute({
      appOrigin, resolveActor: async () => state.actor, now: () => state.now,
      provider: state.provider, ownsProject: async (who, id) => {
        calls.push(['owns', who.userId, id]);
        return state.owns;
      },
    });
    if (['pins','boards','disconnect','curate'].includes(operation)) input = {sessionId, ...input};
    const request = new Request(path + operation + query, {
      method: method ?? (operation === 'callback' ? 'GET' : 'POST'),
      headers: {
        cookie: [...cookies.values()].join('; '),
        ...(operation === 'callback' ? {} : {origin, 'content-type': operation === 'start' ? 'application/x-www-form-urlencoded' : 'application/json'}),
        ...headers,
      },
      body: body ?? (operation === 'callback' || method === 'GET' ? undefined :
        operation === 'start' ? new URLSearchParams(input) : JSON.stringify(input)),
    });
    const response = await route(operation, request);
    assert.match(response.headers.get('cache-control'), /no-store/);
    for (const value of response.headers.getSetCookie()) {
      const cookie = value.split(';')[0];
      const name = cookie.split('=')[0];
      if (value.includes('Max-Age=0')) cookies.delete(name);
      else cookies.set(name, cookie);
      for (const attr of ['HttpOnly', 'SameSite=Lax', 'Secure', 'Path=/api/studio/pinterest']) assert.ok(value.includes(attr));
      assert.doesNotMatch(value, /provider-token|test-secret|code-from-pinterest/);
    }
    if (operation === 'status' && response.ok) {
      const status = await response.clone().json();
      if (status.connected) {
        assert.match(status.sessionId, /^[a-f0-9-]{36}$/);
        assert.equal(status.expiresAt, state.now + Math.min(state.expires, 3600) * 1000);
        assert.deepEqual(Object.keys(status).sort(), ['available', 'connected', ...state.provider.curator?['curation']:[], 'expiresAt', 'sessionId']);
        sessionId = status.sessionId;
      }
    }
    return response;
  }
  async function start() {
    const response = await send('start');
    assert.equal(response.status, 303);
    const url = new URL(response.headers.get('location'));
    assert.equal(url.origin + url.pathname, 'https://www.pinterest.com/oauth/');
    assert.equal(url.searchParams.get('redirect_uri'), path + 'callback');
    const scopes = ['boards:read', 'pins:read'];
    assert.deepEqual(url.searchParams.get('scope').split(',').sort(), scopes.sort());
    const nonce = url.searchParams.get('state');
    assert.match(nonce, /^[a-zA-Z0-9_-]{43}$/);
    assert.match(response.headers.get('set-cookie'), /Max-Age=600;/);
    assert.ok(!response.headers.get('set-cookie').includes(nonce));
    return '?code=code-from-pinterest&state=' + nonce;
  }
  async function connect() {
    const response = await send('callback', {query: await start()});
    if (response.ok) await send('status');
    return response;
  }
  return {send, state, calls, cookies, start, connect};
}

test('conecta uma vez, pagina pins e pastas no escopo do projeto e encerra o acesso local', async () => {
  const {send, calls, start, cookies} = fixture();
  assert.deepEqual(await (await send('status')).json(), {available: true, connected: false});
  const query = await start();
  const result = await send('callback', {query});
  assert.equal(result.status, 200);
  assert.equal(result.headers.get('location'), null);
  assert.equal(result.headers.get('referrer-policy'), 'no-referrer');
  assert.match(result.headers.get('set-cookie'), /Max-Age=3600;/);
  const html = await result.text();
  assert.match(html, /Pinterest conectado/);
  assert.doesNotMatch(html, /provider-token|code-from-pinterest|<script|test-secret/);
  assert.equal(cookies.size, 1);
  assert.equal((await send('callback', {query})).status, 400);
  assert.equal((await (await send('status')).json()).connected, true);
  const {boards} = await (await send('boards', {input: {projectId, bookmark: 'page+2'}})).json();
  const [{id: boardId}] = boards;
  assert.match(boardId, /^1234\.[a-zA-Z0-9_-]{43}$/);
  assert.deepEqual(boards, [{id: boardId, name: 'Museus'}]);
  assert.deepEqual(await (await send('pins', {input: {projectId, boardId, bookmark: 'page/3='}})).json(), {references: [], bookmark: 'cursor+more='});
  assert.deepEqual(calls.filter(([op]) => op !== 'owns'), [
    ['exchange', 'code-from-pinterest'], ['boards', 'provider-token', 'page+2'], ['pins', 'provider-token', '1234', 'page/3='],
  ]);
  assert.deepEqual(calls.filter(([op]) => op === 'owns').map(([, , id]) => id), Array(6).fill(projectId));
  assert.deepEqual(await (await send('disconnect')).json(), {available: true, connected: false});
  assert.equal(cookies.size, 0);
  assert.equal((await send('pins')).status, 401);
});

test('curadoria exige sessão, pasta assinada e projeto do titular antes de ler imagens',async()=>{
  const {send,connect,state}=fixture();
  const input={projectId,query:'Nike'};
  assert.equal((await send('curate',{input})).status,401);
  await connect();
  assert.equal((await send('curate',{input})).status,503);
  let count=0;
  state.provider.curator=async(api,token,request,signal)=>{
    count++;
    assert.equal(api,state.provider.api);
    assert.equal(token,'provider-token');
    assert.deepEqual(request,{query:'Nike',anchors:['5'],boardId:'1234'});
    assert.equal(signal.aborted,false);
    return {checked:0,references:[],partial:false};
  };
  assert.equal((await (await send('status')).json()).curation,true);
  for(const extra of [{query:'  '},{query:'...'}, {query:'a'.repeat(321)}, {anchors:Array(7).fill('1')},
    {anchors:['2','2']},{anchors:['http://localhost/']},{boardId:'1234'}, {images:['forged']}, {bookmark:'1234'}]){
    assert.equal((await send('curate',{input:{...input,...extra}})).status,400);
  }
  assert.equal((await send('curate',{origin:'https://other.example',input})).status,403);
  assert.equal((await send('curate',{input:{...input,sessionId:randomUUID()}})).status,401);
  const {boards:[{id:boardId}]}=await (await send('boards')).json();
  state.owns=false;
  assert.equal((await send('curate',{input})).status,404);
  state.owns=true;
  assert.equal(count,0);
  assert.equal((await send('curate',{input:{...input,boardId,anchors:['5']}})).status,200);
  await connect();
  assert.equal((await send('curate',{input:{...input,boardId}})).status,400);
  assert.equal(count,1);
  state.provider.curator=async()=>{state.now+=3600001;return {references:[]};};
  assert.equal((await send('curate',{input})).status,401);
});

test('sem chaves válidas a conexão fica indisponível, sem simular acesso', async () => {
  for (const field of Object.keys(env)) assert.equal(pinterestProvider(appOrigin, {...env, [field]: ''}), null);
  assert.equal(pinterestProvider(appOrigin, {...env, PINTEREST_COOKIE_KEY: Buffer.alloc(16).toString('base64')}), null);
  const {send, state} = fixture();
  state.provider = null;
  assert.deepEqual(await (await send('status')).json(), {available: false, connected: false});
  assert.equal((await send('start')).status, 503);
});

test('a aba anterior nunca lê nem desconecta a nova sessão e os vínculos das pastas expiram com ela', async () => {
  const {send, connect, calls} = fixture();
  await connect();
  const {sessionId} = await (await send('status')).json();
  const {boards} = await (await send('boards')).json();
  const boardId = boards[0].id;
  for (const invalid of ['1234', boardId.replace('1234.', '4356.')]) {
    assert.equal((await send('pins', {input: {projectId, boardId:invalid}})).status, 400);
  }
  await connect();
  for (const operation of ['boards','pins','disconnect']) {
    const input = {projectId, sessionId};
    assert.equal((await send(operation,{input})).status, 401);
  }
  assert.equal((await send('pins', {input:{projectId, boardId}})).status, 400);
  assert.notEqual((await (await send('status')).json()).sessionId, sessionId);
  assert.deepEqual(calls.filter(([op])=>op!=='owns').map(([op])=>op), ['exchange','boards','exchange']);
});

test('a negativa de acesso não encerra a sessão nem aciona a busca que exige escopos secretos', async () => {
  const {send, state, connect} = fixture();
  await connect();
  assert.equal((await send('search', {input:{projectId,term:'Nike'}})).status, 404);
  for (const op of ['boards','pins']) {
    for (const reason of ['pinner_data_access_denied','insufficient_scope',undefined]) {
      state.failure = new PinterestError(403,reason);
      const denied = await send(op);
      assert.equal(denied.status, 403);
      assert.deepEqual(await denied.json(), {error:reason ?? 'access_denied'});
    }
  }
  state.failure = null;
  assert.equal((await send('pins')).status, 200);
});

test('origem, sessão, propriedade, método e esquema são necessários antes do Pinterest', async () => {
  const {send, state, calls} = fixture();
  for (const operation of ['status', 'start', 'disconnect', 'pins', 'boards']) {
    assert.equal((await send(operation, {origin: 'https://other.example'})).status, 403);
    assert.equal((await send(operation, {method: 'GET'})).status, 405);
  }
  assert.equal((await send('callback', {method: 'POST'})).status, 405);
  for (const op of ['unrecognized','chat','images','partner','toString']) assert.equal((await send(op)).status, 404);
  assert.equal((await send('start', {input:{projectId, secretBoards:'1'}})).status, 400);
  assert.equal((await send('pins', {body:JSON.stringify({projectId})})).status, 400);
  for (const value of [
    {projectId: 'broken'}, {boardId: '../', projectId}, {projectId, bookmark: 'a'.repeat(2049)},
    {projectId, bookmark: 'a b'}, {projectId, token: 'forged'}, {projectId, userId: randomUUID()},
  ]) assert.equal((await send('pins', {input: value})).status, 400);
  assert.equal((await send('start', {body: 'projectId=' + projectId + '&projectId=' + projectId})).status, 400);
  assert.equal((await send('boards', {body: 'a'.repeat(8193)})).status, 400);
  assert.equal((await send('status', {headers: {'content-type': 'text/plain'}})).status, 400);
  assert.equal(calls.length, 0);
  state.owns = false;
  for (const operation of ['status', 'start', 'disconnect', 'pins', 'boards']) assert.equal((await send(operation)).status, 404);
  state.actor = {...state.actor, userId: randomUUID()};
  assert.equal((await send('pins')).status, 401);
  state.actor = null;
  assert.equal((await send('start')).status, 401);
  assert.ok(calls.every(([op]) => op === 'owns'));
});

test('callback rejeita estado trocado, expirado ou ambíguo, sessão substituída e perda do projeto', async () => {
  const {send, state, start, calls, cookies} = fixture();
  const query = await start();
  for (const invalid of [query + 'bad', query + '&state=other']) {
    assert.equal((await send('callback', {query: invalid})).status, 400);
  }
  state.actor = actor(state.actor.userId);
  assert.equal((await send('callback', {query})).status, 400);
  const fresh = await start();
  state.now += 600000;
  assert.equal((await send('callback', {query: fresh})).status, 400);
  const denied = await start();
  state.owns = false;
  assert.equal((await send('callback', {query: denied})).status, 404);
  assert.equal(cookies.size, 0);
  state.owns = true;
  const cancelled = await start();
  assert.equal((await send('callback', {query: cancelled + '&error=access_denied'})).status, 400);
  assert.equal(cookies.size, 0);
  assert.ok(calls.every(([op]) => op === 'owns'));
});

test('o acesso não atravessa sessão, projeto, conta, alteração do cookie ou prazo do token', async () => {
  const {send, state, connect, cookies, calls} = fixture();
  state.expires = 15;
  assert.match((await connect()).headers.get('set-cookie'), /Max-Age=15;/);
  assert.equal((await send('pins', {input: {projectId: randomUUID()}})).status, 401);
  const original = state.actor;
  state.actor = actor(original.userId);
  assert.equal((await send('pins')).status, 401);
  state.actor = actor();
  assert.equal((await send('boards')).status, 401);
  state.actor = original;
  const [[key, cookie]] = cookies;
  cookies.set(key, cookie.slice(0, -4) + (cookie.endsWith('abcd') ? 'efgh' : 'abcd'));
  assert.equal((await send('boards')).status, 401);
  cookies.set(key, cookie);
  state.now += 15000;
  assert.equal((await send('pins')).status, 401);
  assert.ok(calls.every(([op]) => op === 'owns' || op === 'exchange'));
});

test('uma renovação do JWT na mesma sessão preserva a conexão, mas uma nova chave a invalida', async () => {
  const {send, state, start} = fixture();
  const sessionId = randomUUID(), userId = randomUUID();
  state.actor = actor(userId, sessionId);
  const query = await start();
  state.actor = actor(userId, sessionId);
  assert.equal((await send('callback', {query})).status, 200);
  state.actor = actor(userId, sessionId);
  assert.equal((await (await send('status')).json()).connected, true);
  state.provider.key = randomBytes(32);
  assert.deepEqual(await (await send('status')).json(), {available: true, connected: false});
  assert.equal((await send('boards')).status, 401);
});

test('falhas não repetem a troca nem exibem dados do provedor; consultas atrasadas não sobrescrevem cookies', async () => {
  const {send, state, connect, calls, cookies} = fixture();
  state.failure = Error('provider-token');
  const result = await connect();
  assert.equal(result.status, 503);
  assert.doesNotMatch(await result.text(), /provider-token/);
  assert.equal(calls.filter(([op]) => op === 'exchange').length, 1);
  assert.equal(cookies.size, 0);
  state.failure = null;
  assert.equal((await connect()).status, 200);
  state.failure = new PinterestError(429);
  assert.equal((await send('pins')).status, 429);
  assert.equal(cookies.size, 1);
  state.failure = new PinterestError(401);
  const expired = await send('boards');
  assert.equal(expired.status, 401);
  assert.equal(expired.headers.has('set-cookie'), false);
});

test('o handler verifica o projeto via Supabase e não transfere dados a outro serviço', async t => {
  const config = {
    ...env, APP_ORIGIN: appOrigin, VERCEL_ENV: 'development', SUPABASE_URL: 'https://tenant.example',
    SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_fixture',
  };
  for (const [name, value] of Object.entries(config)) {
    const previous = process.env[name];
    process.env[name] = value;
    t.after(() => { if (previous === undefined) delete process.env[name]; else process.env[name] = previous; });
  }
  const {userId, token} = actor();
  const session = {access_token: token, refresh_token: 'fake', token_type: 'bearer', expires_at: 4102444800, user: {id: userId}};
  const account = 'sb-tenant-auth-token=base64-' + Buffer.from(JSON.stringify(session)).toString('base64url');
  const cookies = new Map();
  const calls = [];
  let owns = true;
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    const {hostname, pathname} = new URL(url);
    const headers = new Headers(init.headers);
    calls.push({hostname, pathname, headers, body: init.body});
    if (hostname === 'tenant.example') {
      if (pathname === '/auth/v1/user') return Response.json({id: userId, aud: 'authenticated'});
      if (pathname === '/rest/v1/projects') return Response.json(owns ? [{id: projectId, owner_id: userId}] : []);
    }
    if (hostname === 'api.pinterest.com') {
      if (pathname === '/v5/oauth/token') return Response.json({
        scope:'boards:read pins:read', access_token:'provider-token', refresh_token:'unused',
        token_type:'bearer', expires_in: 3600,
      });
      if (pathname === '/v5/pins') return Response.json({items:[{
        id:'1357', is_owner:false, description:'do not expose', alt_text:'private alt',
        media:{media_type:'image', images:{'600x':{url:'https://i.pinimg.com/600x/example.png'}}},
      }]});
    }
    throw Error('unexpected host');
  });
  async function send(operation, input = {projectId}, query = '') {
    const callback = operation === 'callback';
    const form = operation === 'start';
    const headers = new Headers({
      origin:appOrigin, cookie:[account, ...cookies.values()].join('; '),
      'content-type':form ? 'application/x-www-form-urlencoded' : 'application/json',
    });
    const request = new Request(path + operation + query, {
      method: callback ? 'GET' : 'POST', headers,
      body: callback ? undefined : form ? new URLSearchParams(input) : JSON.stringify(input),
    });
    const route = callback ? GET : POST;
    const response = await withRequestCookies(headers, () => route(request, {params: Promise.resolve({operation})}));
    for (const line of response.headers.getSetCookie()) {
      const cookie = line.split(';')[0], key = cookie.split('=')[0];
      if (line.includes('Max-Age=0')) cookies.delete(key);
      else cookies.set(key, cookie);
    }
    return response;
  }
  const start = await send('start');
  assert.equal(start.status,303);
  const nonce = new URL(start.headers.get('location')).searchParams.get('state');
  const result = await send('callback', {}, '?code=example&state=' + nonce);
  assert.equal(result.status,200);
  const {sessionId} = await (await send('status')).json();
  const references = await (await send('pins', {projectId,sessionId})).json();
  assert.deepEqual(references,{references:[{
    id:'1357',title:'Pin do Pinterest',previewUrl:'https://i.pinimg.com/600x/example.png',originUrl:'https://www.pinterest.com/pin/1357/',
  }]});
  owns = false;
  assert.equal((await send('pins',{projectId,sessionId})).status,404);
  assert.equal((await send('chat')).status,404);
  const external = calls.filter(call => call.hostname !== 'tenant.example');
  assert.deepEqual(external.map(call => [call.hostname,call.pathname]), [
    ['api.pinterest.com','/v5/oauth/token'], ['api.pinterest.com','/v5/pins'],
  ]);
  assert.equal(external[1].headers.get('authorization'),'Bearer provider-token');
  assert.ok(calls.every(call => !call.headers.has('cookie')));
  assert.ok(calls.filter(call=>call.hostname==='tenant.example').every(call=>call.headers.get('authorization')==='Bearer '+token));
});
