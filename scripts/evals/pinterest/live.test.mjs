import assert from 'node:assert/strict';
import test from 'node:test';
import {once} from 'node:events';
import {createRequire} from 'node:module';
import {evaluationServer} from './live.mjs';
import {sample} from './sample.mjs';

const require=createRequire(new URL('../../../apps/web/package.json',import.meta.url));
const {chromium}=require('playwright-core');

test('amostra pública entre pastas, sem duplicatas ou credenciais no CDN',async()=>{
  const routes=[];
  const pin=(n)=>({id:String(n),previewUrl:'https://i.pinimg.com/600x/'+n+'.jpg',title:'abc'});
  const api={
    async boards(){return {boards:[{id:'a'},{id:'b'}]};},
    async pins(_token,id,bookmark){
      routes.push([id,bookmark]);
      return {references:[pin(1),pin(id==='a'?2:3),{...pin(4),previewUrl:'https://invalid.local/private'}],bookmark:'one'};
    },
  };
  const {entries,coverage}=await sample(api,'fake',async(url,opts)=>{
    assert.equal(opts.headers.authorization,undefined);
    assert.equal(opts.redirect,'error');
    assert.equal(new URL(url).host,'i.pinimg.com');
    return new Response('fixture',{headers:{'Content-Type':'image/jpeg'}});
  },3);
  assert.equal(entries.length,3);
  assert.equal(coverage.apiReads,4);
  assert.equal(coverage.morePages,true);
  assert.deepEqual(routes,[['a',undefined],['b',undefined],['a','one']]);
});

test('Chrome aceita formulário local com origem, valida estado e só processa um retorno',async(t)=>{
  let exchanges=0;
  const server=evaluationServer({
    clientId:'1',
    adapter:()=>({
      authorize(state){return root+'api/studio/pinterest/callback?code=fixture&state='+state;},
      async exchange(code){exchanges++;assert.equal(code,'fixture');return {accessToken:'fake'};},
    }),
    runSample:async()=>({entries:[{link:'https://www.pinterest.com/pin/1/',preview:'https://i.pinimg.com/600x/1.jpg'}],coverage:{}}),
    evaluate:async()=>({retained:[0],summary:{},positions:{literal:[0]}}),
  });
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  t.after(()=>server.close());
  const browser=await chromium.launch({executablePath:process.env.BROWSER_EXECUTABLE_PATH || chromium.executablePath()});
  t.after(()=>browser.close());
  const page=await browser.newPage();
  const root='http://localhost:'+server.address().port+'/';
  await page.route('https://i.pinimg.com/**',route=>route.abort());
  await page.goto(root);
  await page.locator('input').fill('only-a-fake-value');
  await page.getByRole('button').click();
  await page.getByText('Em parte',{exact:true}).click({timeout:3000});
  await page.getByText('Comparar métodos').click();
  assert.equal(await page.locator('tbody td').last().innerText(),'1.000');
  assert.equal(page.url(),root);
  assert.equal(exchanges,1);
});

test('página vazia com próxima página e pasta repetida não desviam para pins de autoria',async()=>{
  const reads=[];
  const {entries,coverage}=await sample({
    async boards(_,cursor){
      reads.push(cursor);
      return cursor ? {boards:[{id:'a'},{id:'a'}]} : {boards:[],bookmark:'second'};
    },
    async pins(_,id){assert.equal(id,'a');return {references:[],skipped:2};},
  },'test');
  assert.deepEqual(reads,[undefined,'second']);
  assert.equal(coverage.apiReads,3);
  assert.equal(coverage.skipped,2);
  assert.equal(coverage.morePages,false);
  assert.equal(entries.length,0);
  const empty=await sample({async boards(){return {boards:[]};}},'test');
  assert.equal(empty.coverage.apiReads,1);
  assert.equal(empty.coverage.boards,0);
  assert.equal(empty.entries.length,0);
});

test('a negativa de leitura da conta é distinta de amostra vazia e não dispara inferência',async t=>{
  const {PinterestError}=await import('../../../apps/web/lib/pinterest-api.ts');
  for (const denied of [true,false]) {
    const reports=[];
    let evaluated=false;
    const server=evaluationServer({
      clientId:'1',clientSecret:'never-disclose',report:result=>reports.push(result),
      adapter:()=>({
        authorize(state){return root+'api/studio/pinterest/callback?code=private&state='+state;},
        async exchange(){return {accessToken:'never-disclose'};},
        async boards(){if(denied)throw new PinterestError(403,'pinner_data_access_denied');return {boards:[]};},
      }),
      evaluate:async()=>{evaluated=true;},
    });
    server.listen(0,'127.0.0.1');
    await once(server,'listening');
    t.after(()=>server.close());
    const host='localhost:'+server.address().port;
    const root='http://'+host+'/';
    const start=await fetch(root);
    const cookie=start.headers.get('set-cookie').split(';')[0];
    const auth=await fetch(root+'connect',{method:'POST',redirect:'manual',headers:{cookie,origin:'http://'+host},body:new URLSearchParams()});
    const end=await fetch(auth.headers.get('location'),{headers:{cookie}});
    assert.equal(end.status,denied?403:422);
    const html=await end.text();
    assert.match(html,denied?/aprovação do aplicativo/:/Nenhuma pasta pública/);
    assert.equal(evaluated,false);
    assert.doesNotMatch(html+JSON.stringify(reports),/never-disclose|code=private/);
    if(denied)assert.equal(reports.at(-1).reason,'pinner_data_access_denied');
    else assert.equal(reports.at(-1).coverage.boards,0);
  }
});
