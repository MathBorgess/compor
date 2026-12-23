import test from 'node:test';
import assert from 'node:assert/strict';
import {existsSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {build} from 'esbuild';
import {chromium} from 'playwright-core';

const executablePath=process.env.BROWSER_EXECUTABLE_PATH;
const options={skip:!executablePath||!existsSync(executablePath),timeout:30000};
const projectId='00000000-0000-4000-8000-000000000003';
const sessionId='00000000-0000-4000-8000-000000000004';
const status=()=>({available:true,connected:true,sessionId,expiresAt:Date.now()+600000});
const pin=id=>({id,title:'Pin '+id,originUrl:`https://www.pinterest.com/pin/${id}/`,previewUrl:`https://i.pinimg.com/236x/${id}.png`});
const host='http://compor.test/';
const entry=`
import {useState} from 'react';
import {createRoot} from 'react-dom/client';
import ReferenceExploration from './studio/reference-exploration.tsx';
function Demo(){
  const [user,change]=useState('a'),[active,toggle]=useState(true);
  return <>
    <button onClick={()=>change('b')}>Outra conta</button>
    <button onClick={()=>toggle(!active)}>Alternar painel</button>
    <ReferenceExploration active={active} userId={user} projectId="${projectId}" intent="Nike"/>
  </>;
}
createRoot(document.getElementById('app')).render(<Demo/>);`;

async function fixture(t,reply) {
  const bundle=await build({stdin:{contents:entry,loader:'tsx',resolveDir:fileURLToPath(new URL('../',import.meta.url))},
    bundle:true,write:false,format:'esm',platform:'browser',target:'es2022',jsx:'automatic',loader:{'.css':'empty'},
    define:{'process.env.NODE_ENV':'"test"'}});
  const browser=await chromium.launch({executablePath,headless:true});
  t.after(()=>browser.close());
  const page=await browser.newPage({viewport:{width:390,height:844}});
  page.setDefaultTimeout(5000);
  const calls=[],unexpected=[];
  page.on('pageerror',error=>unexpected.push(error.message));
  t.after(()=>assert.deepEqual(unexpected,[]));
  await page.route('**/*',async route=>{
    const request=route.request(),url=new URL(request.url());
    if(url.href===host)return route.fulfill({contentType:'text/html',body:'<main id="app"></main><script type="module" src="/demo.js"></script>'});
    if(url.href===host+'studio/controls.svg')return route.fulfill({status:204});
    if(url.pathname==='/demo.js')return route.fulfill({contentType:'text/javascript',body:bundle.outputFiles[0].text});
    if(url.hostname==='i.pinimg.com'&&!request.headers().referer)return route.fulfill({status:204});
    if(url.pathname.startsWith('/api/studio/pinterest/')){
      const op=url.pathname.split('/').at(-1),body=request.postDataJSON();
      calls.push([op,body]);
      return route.fulfill(await reply(op,body));
    }
    unexpected.push(url.href);
    return route.abort();
  });
  await page.goto(host);
  const button=name=>page.getByRole('button',{name,exact:true});
  const check=id=>page.getByLabel('Selecionar pin: Pin '+id,{exact:true});
  return {page,button,calls,check};
}

test('pedido do post traz sugestões só ao solicitar e a seleção refina a busca sem outra mensagem',options,async t=>{
  const {page,button,calls,check}=await fixture(t,(op,body)=>{
    if(op==='status')return {json:{...status(),curation:true}};
    if(op==='boards')return {json:{boards:[{id:'10.pasta',name:'Foto'}]}};
    if(op==='pins')return {json:{references:[pin('2')]}};
    if(op==='disconnect')return {json:{available:true,connected:false}};
    if(body.query==='ausente')return {json:{references:[],partial:false,checked:24}};
    if(body.query==='erro')return {status:503,json:{}};
    if(body.query==='conta')return {status:403,json:{error:'pinner_data_access_denied'}};
    if(body.query==='troca')return {status:422,json:{error:'selection_changed'}};
    return {json:{references:[{...pin(body.anchors?'3':'1'),cue:'Movimento'}],checked:24,partial:true}};
  });
  const field=page.getByRole('searchbox',{name:/Buscar nos salvos/});
  await field.waitFor();
  assert.equal(await field.inputValue(),'Nike');
  assert.deepEqual(calls.map(([op])=>op),['status']);
  await field.press('Enter');
  await page.getByText('Movimento',{exact:true}).waitFor();
  await page.getByText(/24 imagens analisadas.*parcial/).waitFor();
  await check('1').check();
  assert.deepEqual(calls.at(-1),['curate',{projectId,sessionId,query:'Nike'}]);
  await button('Mais como estes').click();
  await check('3').waitFor();
  assert.deepEqual(calls.at(-1),['curate',{projectId,sessionId,query:'Nike',anchors:['1']}]);
  await button('Selecionados (1)').click();
  assert.ok(await check('1').isChecked());
  await button('Pastas').click();
  await button('Foto').click();
  await check('2').waitFor();
  await field.fill('ausente');
  await button('Buscar por imagem').click();
  await page.getByText('Nenhuma correspondência nesta amostra.').waitFor();
  assert.deepEqual(calls.at(-1),['curate',{projectId,sessionId,query:'ausente',boardId:'10.pasta'}]);
  for (const [query,message] of [['erro',/Busca visual indisponível/],['troca',/fora da amostra/],['conta',/ainda não liberou/]]) {
    await field.fill(query);
    if(query==='troca')await button('Mais como estes').click();
    else await field.press('Enter');
    await page.getByRole('alert').filter({hasText:message}).waitFor();
    if (query==='troca') {
      const notice=await page.getByRole('alert').innerText();
      assert.match(notice,/abr[ai].*pasta/i);
      assert.doesNotMatch(notice,/todas as pastas/i);
      assert.deepEqual(calls.at(-1)[1].anchors,['1']);
      await button('Selecionados (1)').waitFor();
    }
    assert.equal(await page.getByText('Nenhuma correspondência nesta amostra.').count(),0);
    assert.equal(await page.locator('.reference-results').count(),0);
  }
  await button('Selecionados (0)').waitFor();
  await button('Encerrar acesso').click();
  await button('Conectar Pinterest').waitFor();
  assert.equal(await field.count(),0);
  assert.deepEqual(await page.evaluate(()=>[localStorage.length,sessionStorage.length]),[0,0]);
});

for (const action of ['encerrar em outra aba','reconectar em outra aba','falhar ao verificar o acesso','cancelar']) {
  test('refinamento ao '+action+' só restaura os pins após confirmar a mesma sessão',options,async t=>{
    const pending=Promise.withResolvers(), refresh=Promise.withResolvers();
    let revalidate=false;
    const {page,button,check,calls}=await fixture(t,(op,body)=>{
      if(op==='status')return revalidate?refresh.promise:{json:{...status(),curation:true}};
      if(op==='boards')return {json:{boards:[{id:'10.pasta',name:'Corrida'}]}};
      if(op==='pins')return {json:{references:[pin('7'),pin('2'),pin('9')]}};
      if(body.anchors)return pending.promise;
      throw Error('Operação inesperada');
    });
    await button('Pastas').click();
    await button('Corrida').click();
    await check('7').check();
    await check('9').check();
    const [query]=await Promise.all([
      page.waitForRequest(request=>request.url().endsWith('/curate')),
      button('Mais como estes').click(),
    ]);
    assert.deepEqual(query.postDataJSON(),{projectId,sessionId,query:'Nike',boardId:'10.pasta',anchors:['7','9']});
    await button('Cancelar busca').waitFor();
    revalidate=true;
    try {
      const [request]=await Promise.all([
        page.waitForRequest(request=>request.url().endsWith('/status')),
        action==='cancelar'?button('Cancelar busca').click():page.evaluate(()=>window.dispatchEvent(new Event('focus'))),
      ]);
      assert.deepEqual(request.postDataJSON(),{projectId});
      await page.locator('[aria-label="Pinterest"][aria-busy="true"]').waitFor();
      assert.equal(await page.getByRole('checkbox').count(),0);
      assert.equal(await button('Selecionados (2)').count(),0);
      const same={...status(),curation:true};
      if(action==='falhar ao verificar o acesso')refresh.resolve({status:503,json:{}});
      else if(action==='encerrar em outra aba')refresh.resolve({json:{available:true,connected:false}});
      else if(action==='reconectar em outra aba')refresh.resolve({json:{...same,sessionId:'00000000-0000-4000-8000-000000000005'}});
      else refresh.resolve({json:same});
      await page.locator('[aria-label="Pinterest"][aria-busy="false"]').waitFor();
      pending.resolve({json:{references:[pin('8')],checked:4,partial:false}});
      assert.equal(await query.response(),null,'a consulta antiga deve ser abortada');
      if(action==='falhar ao verificar o acesso') {
        await page.getByRole('alert').filter({hasText:/confirmar o estado da conexão/}).waitFor();
        revalidate=false;
        await button('Atualizar conexão').click();
        await button('Selecionados (0)').waitFor();
      } else if(action==='encerrar em outra aba') {
        await button('Conectar Pinterest').waitFor();
        assert.equal(await button('Selecionados (2)').count(),0);
      } else if(action==='reconectar em outra aba') {
        await button('Selecionados (0)').click();
        await button('Selecionados (0)').click();
        assert.equal(await page.getByRole('searchbox',{name:/Corrida/}).count(),0);
      } else {
        await button('Selecionados (2)').waitFor();
        await page.getByRole('searchbox',{name:/Corrida/}).waitFor();
        assert.deepEqual(await page.locator('.reference-results h3').allTextContents(),['Pin 7','Pin 2','Pin 9']);
        assert.ok(await check('7').isChecked());
        assert.ok(await check('9').isChecked());
      }
      assert.equal(await page.getByRole('checkbox').count(),action==='cancelar'?3:0);
      assert.equal(await check('8').count(),0);
      assert.equal(calls.filter(([op])=>op==='curate').length,1);
    } finally {
      pending.resolve({json:{references:[],checked:0,partial:false}});
      refresh.resolve({json:{available:true,connected:false}});
    }
  });
}

test('cancelar a curadoria impede que uma resposta tardia recomponha a lista',options,async t=>{
  let complete;
  const delayed=new Promise(resolve=>{complete=resolve;});
  const {page,button,check}=await fixture(t,op=>op==='status'?{json:{...status(),curation:true}}:delayed);
  await button('Buscar por imagem').click();
  await button('Cancelar busca').click();
  await page.locator('[aria-label="Pinterest"][aria-busy="false"]').waitFor();
  complete({json:{references:[pin('1')],checked:1,partial:false}});
  await button('Selecionados (0)').click();
  await button('Selecionados (0)').click();
  assert.equal(await check('1').count(),0);
});

test('OAuth em outra aba, seleção entre pastas e encerramento sem anexos, histórico ou IA',options,async t=>{
  let connected=false;
  const {page,button,calls,check}=await fixture(t,(op,body)=>{
    if(op==='disconnect')connected=false;
    if(op==='status'||op==='disconnect')return {json:connected?status():{available:true,connected:false}};
    if(op==='boards')return {json:body.bookmark?{boards:[{id:'10.pasta',name:'Cartazes'}]}:{boards:[{id:'11.pasta',name:'Capas'}],bookmark:'outras'}};
    return {json:body.boardId?body.bookmark?{references:[pin('2'),pin('3')]}:{references:[pin('2')],bookmark:'mais'}:{references:[pin('1')]}};
  });
  const form=page.locator('form[action="/api/studio/pinterest/start"]');
  await button('Conectar Pinterest').waitFor();
  assert.equal(await form.getAttribute('target'),'_blank');
  assert.equal(await form.getAttribute('method'),'post');
  assert.equal(await form.getAttribute('rel'),'noopener');
  assert.deepEqual(await form.evaluate(element=>Object.fromEntries(new FormData(element))),{projectId});
  assert.deepEqual(calls,[['status',{projectId}]]);
  let startRequest;
  await page.context().route('**/api/studio/pinterest/start',async route=>{
    startRequest=route.request();
    connected=true;
    return route.fulfill({contentType:'text/html',body:'<p>Pinterest conectado</p>'});
  });
  const [authorization]=await Promise.all([page.context().waitForEvent('page'),button('Conectar Pinterest').click()]);
  await authorization.getByText('Pinterest conectado').waitFor();
  assert.equal(await authorization.evaluate(()=>window.opener),null);
  assert.equal(startRequest.method(),'POST');
  assert.equal(startRequest.headers()['content-type'],'application/x-www-form-urlencoded');
  assert.equal(startRequest.postData(),new URLSearchParams({projectId}).toString());
  await authorization.close();
  await page.evaluate(()=>window.dispatchEvent(new Event('focus')));
  await check('1').focus();
  await page.keyboard.press('Space');
  assert.equal(await check('1').isChecked(),true);
  assert.equal(await page.getByText('Ver no Pinterest',{exact:true}).getAttribute('href'),pin('1').originUrl);
  await button('Ampliar referência: Pin 1').click();
  await page.getByRole('dialog',{name:'Pin 1'}).waitFor();
  await page.keyboard.press('Escape');
  await button('Pastas').click();
  await button('Carregar mais').click();
  await button('Cartazes').click();
  await check('2').check();
  await button('Carregar mais').click();
  await check('3').waitFor();
  assert.equal(await page.getByRole('checkbox').count(),2);
  assert.deepEqual(calls.at(-1),['pins',{projectId,sessionId,boardId:'10.pasta',bookmark:'mais'}]);
  await button('Selecionados (2)').click();
  await check('1').click();
  assert.equal(await page.getByRole('checkbox').count(),1);
  assert.equal(await page.locator('textarea').count(),0);
  assert.equal(await button('Anexar ao chat').count(),0);
  assert.deepEqual(await page.evaluate(()=>[localStorage.length,sessionStorage.length]),[0,0]);
  await button('Encerrar acesso').click();
  await button('Atualizar conexão').waitFor();
  assert.deepEqual(calls.at(-1),['disconnect',{projectId,sessionId}]);
  connected=true;
  await button('Atualizar conexão').click();
  await button('Selecionados (0)').waitFor();
});

test('filtro local nos títulos carregados acompanha a paginação sem enviar o termo ao servidor',options,async t=>{
  const {page,button,calls,check}=await fixture(t,(op,body)=>{
    if(op==='status')return {json:status()};
    if(op==='boards')return {json:{boards:[{id:'10.pasta',name:'Cartazes'}]}};
    if(body.boardId)return {json:{references:[pin('8')]}};
    return {json:body.bookmark
      ?{references:[{...pin('7'),title:'Céu azul'},pin('9')]}
      :{references:[pin('1')],bookmark:'outras'}};
  });
  await check('1').check();
  const filter=page.getByLabel('Filtrar pelos títulos já carregados nesta lista');
  await filter.fill('   ');
  assert.equal(await check('1').isVisible(),true);
  await filter.fill('  ceu AZUL  ');
  await filter.press('Enter');
  await page.getByText('Nenhum título carregado corresponde ao filtro.').waitFor();
  assert.deepEqual(calls.map(([op])=>op),['status','pins']);
  await button('Carregar mais').click();
  await page.getByLabel('Selecionar pin: Céu azul').check();
  assert.equal(await page.getByRole('checkbox').count(),1);
  assert.deepEqual(calls.at(-1),['pins',{projectId,sessionId,bookmark:'outras'}]);
  await button('Selecionados (2)').click();
  assert.equal(await page.getByRole('checkbox',{checked:true}).count(),2);
  await button('Pastas').click();
  await button('Cartazes').click();
  await check('8').waitFor();
  assert.equal(await filter.inputValue(),'');
  assert.deepEqual(calls,[
    ['status',{projectId}],['pins',{projectId,sessionId}],['pins',{projectId,sessionId,bookmark:'outras'}],
    ['boards',{projectId,sessionId}],['pins',{projectId,sessionId,boardId:'10.pasta'}],
  ]);
});

test('permissão de leitura negada em pins e pastas mantém a opção de encerrar sem pedir nova conexão',options,async t=>{
  const {page,button,calls}=await fixture(t,op=>{
    if(op==='status')return {json:status()};
    if(op==='disconnect')return {json:{available:true,connected:false}};
    return {status:403,json:{error:'pinner_data_access_denied'}};
  });
  const denied=page.getByRole('alert').filter({hasText:'O Pinterest ainda não liberou a leitura desta conta para o Compor.'});
  await denied.waitFor();
  await button('Pastas').click();
  await page.locator('[aria-label="Pinterest"][aria-busy="false"]').waitFor();
  await denied.waitFor();
  assert.equal(await button('Conectar Pinterest').count(),0);
  await button('Encerrar acesso').click();
  await button('Conectar Pinterest').waitFor();
  assert.deepEqual(calls.map(([op])=>op),['status','pins','boards','disconnect']);
});

test('o acesso termina por revogação e a cota não traz sugestões desconectadas',options,async t=>{
  let deny=429;
  const {page,button,check,calls}=await fixture(t,op=>{
    if(op==='status')return {json:status()};
    if(op==='pins')return {json:{references:[pin('1')]}};
    return {status:deny,json:{}};
  });
  await check('1').check();
  await button('Pastas').click();
  await page.getByRole('alert').filter({hasText:/Limite de consultas/}).waitFor();
  await button('Selecionados (1)').waitFor();
  deny=401;
  await button('Pastas').click();
  await button('Conectar Pinterest').waitFor();
  assert.equal(await check('1').count(),0);
  await button('Atualizar conexão').click();
  await page.locator('[aria-label="Pinterest"][aria-busy="false"]').waitFor();
  assert.equal(calls.at(-1)[0],'status');
  assert.equal(await button('Conectar Pinterest').count(),1);
});

test('fechamento, mudança de conta e reconexão em outra aba limpam a seleção',options,async t=>{
  let connection=status();
  const {page,button,check}=await fixture(t,op=>({json:op==='status'?connection:{references:[pin('1')]}}));
  for(const action of ['Outra conta','Alternar painel','Reconectar']){
    await check('1').check();
    if(action==='Reconectar'){
      connection={...connection,sessionId:'00000000-0000-4000-8000-000000000009'};
      await page.evaluate(()=>window.dispatchEvent(new Event('focus')));
    }else{
      await button(action).click();
      if(action==='Alternar painel')await button(action).click();
    }
    await button('Selecionados (0)').waitFor();
    await check('1').waitFor();
    assert.equal(await check('1').isChecked(),false);
  }
});

test('integração indisponível e origem inválida falham sem catálogo público',options,async t=>{
  let available=false;
  const {page,button}=await fixture(t,op=>({json:op==='status'?available?status():{available,connected:false}:{references:[{...pin('2'),originUrl:pin('7').originUrl}]}}));
  await page.getByText(/Pinterest indisponível/).waitFor();
  available=true;
  await button('Atualizar conexão').click();
  await page.getByRole('alert').waitFor();
  assert.equal(await page.getByRole('checkbox').count(),0);
});

test('a resposta vazia da conta comercial distingue pins de autoria e pastas públicas',options,async t=>{
  const {page,button,calls}=await fixture(t,op=>{
    if(op==='status')return {json:status()};
    if(op==='boards')return {json:{boards:[]}};
    return {json:{references:[]}};
  });
  await page.getByText('Nenhum pin com prévia compatível nesta página.').waitFor();
  await button('Pastas').click();
  await page.getByText('Nenhuma pasta pública disponível nesta página.').waitFor();
  assert.equal(await page.getByRole('alert').count(),0);
  assert.equal(await button('Carregar mais').count(),0);
  assert.deepEqual(calls.map(([op])=>op),['status','pins','boards']);
});
