import test from 'node:test';
import assert from 'node:assert/strict';
import {existsSync} from 'node:fs';
import {createServer} from 'node:http';
import {fileURLToPath} from 'node:url';
import {build} from 'esbuild';
import {chromium} from 'playwright-core';
const browserPath=process.env.BROWSER_EXECUTABLE_PATH;
const user='00000000-0000-4000-8000-000000000001',project='00000000-0000-4000-8000-000000000003';
const source=`
import {useState} from 'react';
import {createRoot} from 'react-dom/client';
import ReferenceExploration from './studio/reference-exploration.tsx';
import {useExplorationLoop} from './studio/use-exploration-loop.ts';
import {createStudioState} from './lib/studio-state.ts';
function FirstBatch(){const [connected,setConnected]=useState(false),[enabled,setEnabled]=useState(true),[state]=useState(()=>createStudioState({userId:'${user}',projectId:'${project}'}));const loop=useExplorationLoop({userId:'${user}',projectId:'${project}',state,getState:()=>state,hasApiKey:connected,getApiKey:()=>connected?'sk-synthetic-xxxxxxxxxxxxxxxxxxxxxxxxxxxxxx':'',isAuthenticated:()=>true,enabled,idea:'Uma oficina nova, ainda sem briefing'});return <><button onClick={()=>setConnected(true)}>Conectar chave de teste</button><button onClick={()=>setEnabled(false)}>Sair das referências</button><button onClick={loop.resume}>Pedir mais propostas</button><output id="exploration-status">{loop.status}</output></>;}
function Demo(){const [userId,setUser]=useState('${user}'),[projectId,setProject]=useState('${project}'),[epoch,setEpoch]=useState(0);return <>
<button onClick={()=>setProject('00000000-0000-4000-8000-000000000004')}>Outro projeto</button>
<button onClick={()=>setUser('00000000-0000-4000-8000-000000000002')}>Outra conta</button>
<button onClick={()=>setUser('${user}')}>Conta inicial</button>
<button onClick={()=>setEpoch(x=>x+1)}>Sair e entrar</button>
<FirstBatch/><ReferenceExploration key={epoch} userId={userId} projectId={projectId}/>
</>};createRoot(document.getElementById('root')).render(<Demo/>);`;
async function fixture(t,{holdFirst=false,connected=false,clock=false}={}) {
  const result=await build({stdin:{contents:source,loader:'jsx',resolveDir:fileURLToPath(new URL('../',import.meta.url))},bundle:true,write:false,format:'esm',platform:'browser',target:'es2022',jsx:'automatic',loader:{'.css':'empty'},define:{'process.env.NODE_ENV':'"test"'}});
  const server=createServer((req,res)=>{if(req.url==='/fixture.js'){res.setHeader('content-type','text/javascript');res.end(result.outputFiles[0].text);}else{res.setHeader('content-type','text/html');res.end('<main id="root"></main><script type="module" src="/fixture.js"></script>');}});
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));const origin=`http://127.0.0.1:${server.address().port}`;
  const browser=await chromium.launch({executablePath:browserPath,headless:true});
  t.after(async()=>{await browser.close();server.closeAllConnections();await new Promise(resolve=>server.close(resolve));});
  const page=await browser.newPage();page.setDefaultTimeout(8000);
  const accesses=[],unexpected=[],generations=[];let release;
  const gate=new Promise(resolve=>{release=resolve;});
  await page.route('**/*',async route=>{
    const request=route.request(),url=new URL(request.url());
    if(url.pathname==='/api/studio/explorations/status')return route.fulfill({json:{status:'active'}});
    if(url.pathname==='/api/studio/explorations/resume')return route.fulfill({json:{status:'not_paused'}});
    if(url.pathname.endsWith('/signals'))return route.fulfill({json:{signals:[]}});
    if(url.pathname==='/api/studio/explorations'){
      const body=request.postDataJSON();generations.push(body);return route.fulfill({json:{status:'completed',requestId:body.requestId}});
    }
    if(url.pathname==='/api/studio/pinterest/status'){
      accesses.push(request.postDataJSON());
      if(holdFirst&&accesses.length===1)await gate;
      const json=connected?{available:true,connected:true,sessionId:'00000000-0000-4000-8000-000000000003',expiresAt:Date.now()+60000}:{available:true,connected:false};
      return route.fulfill({json});
    }
    if(url.pathname==='/api/studio/pinterest/pins'&&connected){
      const title=request.postDataJSON().projectId===project?'Em cerâmica':'Outro projeto';
      return route.fulfill({json:{references:[{id:'1',title,originUrl:'https://www.pinterest.com/pin/1/',previewUrl:'https://i.pinimg.com/236x/1.png'}]}});
    }
    if(connected&&url.hostname==='i.pinimg.com')return route.fulfill({status:204});
    if(url.pathname.startsWith('/api/')||url.origin!==origin){unexpected.push(url.href);return route.abort();}
    return route.continue();
  });
  t.after(()=>assert.deepEqual(unexpected,[]));
  if(clock)await page.clock.install();
  await page.goto(origin);return {page,accesses,release,generations};
}
const options={skip:!browserPath||!existsSync(browserPath),timeout:30000};

test('a abertura sem conexão só consulta a sessão, sem histórico, RSS, prévias ou IA',options,async t=>{
  const {page,accesses,generations}=await fixture(t);
  await page.getByRole('button',{name:'Conectar Pinterest'}).waitFor();
  assert.deepEqual(accesses,[{projectId:project}]);
  assert.deepEqual(generations,[]);
  assert.equal(await page.getByRole('searchbox').count(),0);
  assert.equal(await page.locator('.reference-results').count(),0);
});

test('revalida acesso ao trocar projeto, conta ou sessão sem carregar sugestões antigas',options,async t=>{
  const {page,accesses}=await fixture(t);
  const result=page.getByRole('button',{name:'Conectar Pinterest'});
  await result.waitFor();
  for(const [name,count] of [['Outro projeto',2],['Outra conta',3],['Conta inicial',4],['Sair e entrar',5]]){
    await page.getByRole('button',{name,exact:true}).click();
    await result.waitFor();
    await assertEventually(()=>accesses.length===count);
  }
  assert.notEqual(accesses[0].projectId,accesses[1].projectId);
});

test('trocar o projeto enquanto a consulta está pendente aborta a resposta antiga',options,async t=>{
  const {page,accesses,release}=await fixture(t,{holdFirst:true,connected:true});
  try{
    await assertEventually(()=>accesses.length===1);
    const aborted=page.waitForEvent('requestfailed',request=>request.url().endsWith('/pinterest/status'));
    await page.getByRole('button',{name:'Outro projeto'}).click();
    assert.equal((await aborted).postDataJSON().projectId,project);
    await page.getByLabel('Selecionar pin: Outro projeto').waitFor();
  }finally{release();}
  assert.equal(await page.getByLabel('Selecionar pin: Em cerâmica').count(),0);
});

test('a sessão vencida remove a prévia e a seleção antes da revalidação',options,async t=>{
  const {page}=await fixture(t,{connected:true,clock:true});
  await page.getByLabel('Selecionar pin: Em cerâmica').check();
  await page.route('**/api/studio/pinterest/status',route=>route.fulfill({json:{available:true,connected:false}}));
  await page.clock.fastForward(61000);
  await page.getByRole('button',{name:'Conectar Pinterest'}).waitFor();
  assert.equal(await page.getByRole('checkbox').count(),0);
});

async function assertEventually(predicate){const until=Date.now()+5000;while(!predicate()){if(Date.now()>until)throw Error('consulta esperada não observada');await new Promise(resolve=>setTimeout(resolve,25));}}
test('primeiro lote começa somente com ideia e chave e conserva três imagens e espera visível',options,async t=>{
  const {page,generations}=await fixture(t);
  assert.equal(generations.length,0);
  await page.getByRole('button',{name:'Conectar chave de teste'}).click();
  await page.locator('#exploration-status').filter({hasText:/Próximo lote em/}).waitFor();
  assert.equal(generations.length,3);assert.deepEqual(generations.map(item=>item.batch.position),[1,2,3]);
  assert.equal(new Set(generations.map(item=>item.batch.id)).size,1);
  assert.ok(generations.every(item=>item.prompt.includes('"ideia":"Uma oficina nova, ainda sem briefing"')&&item.prompt.includes('"oferta":""')));
  await page.getByRole('button',{name:'Sair das referências'}).click();
  await page.locator('#exploration-status').filter({hasText:'Exploração disponível na tela de referências.'}).waitFor();
  assert.equal(generations.length,3);
});

test('lote sequencial aguarda pedido explícito depois dos 15 segundos',options,async t=>{
 const {page,generations}=await fixture(t);
 await page.clock.install();await page.clock.pauseAt(new Date(Date.now()+1000));
 await page.getByRole('button',{name:'Conectar chave de teste'}).click();
 await page.locator('#exploration-status').filter({hasText:/Próximo lote em/}).waitFor();
 assert.equal(generations.length,3);
 await page.clock.fastForward(15000);
 await page.locator('#exploration-status').filter({hasText:'Lote concluído. Peça mais propostas para gerar outro.'}).waitFor();
 await page.clock.fastForward(30000);assert.equal(generations.length,3);
 await page.getByRole('button',{name:'Pedir mais propostas'}).click();
 await assertEventually(()=>generations.length===6);
 assert.equal(generations.length,6);
});
