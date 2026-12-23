import assert from 'node:assert/strict';
import test from 'node:test';
import {createPinterestApi, PinterestError} from '../lib/pinterest-api.ts';

const config = {
  clientId: '12345', clientSecret: 'app-secret', redirectUri: 'https://studio.example/api/pinterest/callback',
};
const auth = {
  access_token: 'temporary-token', token_type: 'bearer', expires_in: 2592000,
  scope: 'pins:read boards:read', refresh_token: 'discard-me',
};
const image = 'https://i.pinimg.com/600x/aa/bb/cc/photo.jpg';
const media = {media_type:'image', images:{'600x':{url:image}, '150x150':{url:'https://i.pinimg.com/avatar.png'}}};
const pin = {id:'12345678901234567890', title:'  Cores  ', media};
const bookmark = 'cursor+next=/&a?';
const expectStatus = status => error => error instanceof PinterestError && error.status === status
  && !/secret|credential|temporary-token|discard-me/.test(error.stack + JSON.stringify(error));

function mock(...payloads) {
  return mockFor(config,...payloads);
}

function mockFor(options,...payloads) {
  const calls = [];
  const api = createPinterestApi(options, async (url, init) => {
    calls.push({url:new URL(url), ...init, headers:new Headers(init.headers)});
    const value = payloads.shift();
    return value instanceof Response ? value : Response.json(value);
  });
  return {calls, api};
}

test('OAuth pede somente leitura pública e troca o código uma vez, sem expor o segredo ou o refresh token', async () => {
  const {api, calls} = mock(auth);
  const consent = new URL(api.authorize('state+/='));
  assert.equal(consent.origin + consent.pathname, 'https://www.pinterest.com/oauth/');
  assert.deepEqual(Object.fromEntries(consent.searchParams), {
    client_id: config.clientId, redirect_uri: config.redirectUri, response_type: 'code',
    scope: 'boards:read,pins:read', state: 'state+/=',
  });
  assert.deepEqual(await api.exchange('a+b&c'), {accessToken:'temporary-token', expiresIn:2592000});
  assert.equal(calls.length, 1);
  const [request] = calls;
  assert.equal(request.url.href, 'https://api.pinterest.com/v5/oauth/token');
  assert.equal(request.method, 'POST');
  assert.equal(request.headers.get('authorization'), 'Basic ' + Buffer.from('12345:app-secret').toString('base64'));
  assert.match(request.headers.get('content-type'), /^application\/x-www-form-urlencoded/);
  assert.deepEqual(Object.fromEntries(new URLSearchParams(request.body)), {
    grant_type:'authorization_code', redirect_uri:config.redirectUri, code:'a+b&c',
  });
  assert.equal(request.redirect, 'error');
  assert.equal(request.cache, 'no-store');
  assert.ok(request.signal instanceof AbortSignal);
});

test('OAuth rejeita credenciais inválidas, escopos incompletos e concessões excessivas', async () => {
  for (const overrides of [
    {scope:'pins:read'}, {scope:'boards:read,pins:read,pins:write'}, {scope:undefined},
    {token_type:'basic'}, {access_token:'secret\n'}, {access_token:'a'.repeat(2401)},
    {expires_in:0}, {expires_in:'123'},
  ]) {
    const {api} = mock({...auth,...overrides});
    await assert.rejects(api.exchange('code'), expectStatus(502));
  }
});

test('pagina pastas públicas e filtra metadados e caminhos não utilizáveis', async () => {
  const {api, calls} = mock({items:[
    {id:'123', name:'  Museus  ', privacy:'PUBLIC', owner:{username:'not-exposed'}},
    {id:'456', name:'Privado', privacy:'SECRET'}, {id:'../', name:'Incerto'}, {id:'999',name:' '},
  ], bookmark}, {items:[], bookmark:null});
  assert.deepEqual(await api.boards('token'), {boards:[{id:'123',name:'Museus'}],bookmark});
  assert.deepEqual(await api.boards('token', bookmark), {boards:[]});
  assert.equal(calls.length, 2);
  assert.equal(calls[0].url.origin + calls[0].url.pathname, 'https://api.pinterest.com/v5/boards');
  assert.equal(calls[0].url.searchParams.get('privacy'), 'PUBLIC');
  assert.equal(calls[0].url.searchParams.has('bookmark'), false);
  assert.equal(calls[1].url.searchParams.get('bookmark'), bookmark);
});

test('pins da conta e da pasta usam mídia compatível, origem canônica e dados efêmeros mínimos', async () => {
  const {api,calls} = mock({items:[
    {...pin, is_owner:true, link:'https://outside.example', description:'não repassar'},
    {...pin,id:'2',media:{media_type:'video',images:media.images}},
    {...pin,id:'3',media:{media_type:'image',images:{'600x':{url:'https://invalid.example/out.jpg'}}}},
    {...pin,id:'4',media:{media_type:'image',images:{'600x':{url:'https://i.pinimg.com/animated.gif'}}}},
    {...pin,id:'10',privacy:'SECRET'}, {...pin,id:'11',pin_type:'PRIVATE'}, {...pin,id:'5',media:null}, {...pin,id:'invalid'}, {...pin, id:'6', is_removable:true},
  ],bookmark}, {items:[
    {...pin,id:'7',title:null,media:{media_type:'multiple_images',items:[{item_type:'image'},{item_type:'image',images:media.images}]}},
    {...pin,id:'8',is_owner:false,parent_pin_id:'678'},
    {...pin,id:'9',media:{media_type:'multiple_images',items:[{item_type:'image'}]}},
  ]});
  assert.deepEqual(await api.pins('token'), {
    references:[{id:pin.id,title:'Cores',originUrl:'https://www.pinterest.com/pin/12345678901234567890/',previewUrl:image}],
    bookmark,
  });
  assert.deepEqual(await api.pins('token','123',bookmark), {
    references:[
      {id:'7',title:'Pin do Pinterest',originUrl:'https://www.pinterest.com/pin/7/',previewUrl:image},
      {id:'8',title:'Cores',originUrl:'https://www.pinterest.com/pin/8/',previewUrl:image},
    ],
  });
  assert.equal(calls[0].url.pathname, '/v5/pins');
  assert.equal(calls[0].url.searchParams.get('include_protected_pins'), 'false');
  assert.equal(calls[1].url.pathname, '/v5/boards/123/pins');
  assert.equal(calls[1].url.searchParams.get('bookmark'), bookmark);
  for (const request of calls) {
    assert.equal(request.url.origin, 'https://api.pinterest.com');
    assert.equal(request.url.href.includes('token'),false);
    assert.equal(request.method, 'GET');
    assert.equal(request.headers.get('authorization'), 'Bearer token');
    assert.equal(request.url.searchParams.get('page_size'), '12');
    assert.equal(request.redirect, 'error');
    assert.equal(request.cache, 'no-store');
    assert.ok(request.signal instanceof AbortSignal);
  }
});

test('pasta preserva prévias utilizáveis de sequências e informa descartes no estudo', async () => {
  const {api} = mockFor({...config, includeMetadata:true}, {items:[
    {...pin,media:{media_type:'multiple_images',items:[null,{item_type:'video'},{item_type:'image',images:media.images}]}},
    {...pin,id:'2',media:{media_type:'video'}},
  ]});
  const result = await api.pins('token','3');
  assert.equal(result.skipped,1);
  assert.equal(result.references[0].previewUrl,image);
});

test('a negativa de acesso a dados pessoais difere de sessão expirada e escopo insuficiente', async () => {
  for (const [status, data, reason] of [
    [403, {code:6410, message:'credential'}, 'pinner_data_access_denied'],
    [403, {message:'PINNER_DATA_ACCESS_DENIED'}, 'pinner_data_access_denied'],
    [403, {message:'credential'}, undefined],
    [401, {code:3, message:'credential'}, 'insufficient_scope'],
  ]) {
    const {api,calls} = mock(Response.json(data, {status}));
    await assert.rejects(api.boards('token'), e => expectStatus(403)(e) && e.reason === reason);
    assert.equal(calls.length,1);
  }
});

test('metadados do ensaio são limitados, opcionais e desligados por padrão', async () => {
  const payload = {items:[{...pin, description:'x'.repeat(1002),alt_text:'Foto', link:'https://example.org'}]};
  const visible = (await mock(payload).api.pins('token')).references[0];
  assert.deepEqual(Object.keys(visible).sort(), ['id', 'originUrl', 'previewUrl', 'title']);
  const {api} = mockFor({...config, includeMetadata:true},payload);
  const annotated = (await api.pins('token')).references[0];
  assert.deepEqual(annotated, {...visible,description:'x'.repeat(1000),alt_text:'Foto'});
});

test('escopos secretos não habilitam consultas', async () => {
  const {api,calls} = mock({...auth,scope:'boards:read pins:read boards:read_secret pins:read_secret'});
  assert.equal(calls.length,0);
  await assert.rejects(api.exchange('code'), expectStatus(502));
  assert.equal(calls.length,1);
});

test('rejeita pasta ou cursor inválido antes do fetch', async () => {
  const {api, calls} = mock();
  await assert.rejects(api.pins('token','123/../other'), expectStatus(400));
  await assert.rejects(api.pins('token',''), expectStatus(400));
  await assert.rejects(api.boards('token','a'.repeat(2049)), expectStatus(400));
  await assert.rejects(api.boards('token','a b'), expectStatus(400));
  assert.equal(calls.length, 0);
});

test('erros, limite de taxa e resposta inválida encerram a consulta sem repetição nem vazamento', async () => {
  for (const [payload,status] of [
    [Response.json({message:'credential'}, {status:401}),401],
    [Response.json({message:'credential'}, {status:429}),429],
    [Response.json({message:'credential'}, {status:500}),502],
    [new Response('credential',{headers:{'content-type':'application/json'}}),502],
    [{items:'credential'},502], [{items:[],bookmark:' '},502],
    [{items:Array(13).fill(pin)},502], [{items:[],oversized:'x'.repeat(1024*1024)},502],
  ]) {
    const {api,calls} = mock(payload);
    await assert.rejects(api.pins(auth.access_token),expectStatus(status));
    assert.equal(calls.length, 1);
  }
  const api = createPinterestApi(config, async () => {throw new Error('credential');});
  await assert.rejects(api.exchange('code'),expectStatus(502));
});
