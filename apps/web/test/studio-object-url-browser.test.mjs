import test from 'node:test';
import assert from 'node:assert/strict';
import {existsSync} from 'node:fs';
import {createServer} from 'node:http';
import {fileURLToPath} from 'node:url';
import {build} from 'esbuild';
import {chromium} from 'playwright-core';
const browserPath=process.env.BROWSER_EXECUTABLE_PATH||'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';

test('URL segue válida em StrictMode, troca de imagem e é liberada ao desmontar',{skip:!existsSync(browserPath)},async t=>{
 const bundled=await build({stdin:{resolveDir:process.cwd(),sourcefile:'object-url-fixture.tsx',loader:'tsx',contents:`
  import React,{StrictMode,Activity,useState} from 'react';import {createRoot} from 'react-dom/client';import {useObjectUrl} from './studio/use-object-url.ts';
  const create=URL.createObjectURL.bind(URL),revoke=URL.revokeObjectURL.bind(URL);window.live=new Set();window.activeRevokes=[];window.created=[];
  URL.createObjectURL=value=>{const url=create(value);window.live.add(url);window.created.push(url);return url;};
  URL.revokeObjectURL=url=>{if([...document.images].some(image=>image.src===url))window.activeRevokes.push(url);window.live.delete(url);revoke(url);};
  const data=Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4AWJiYGBgAAAAAP//XRcpzQAAAAZJREFUAwAADwADJDd96QAAAABJRU5ErkJggg=='),c=>c.charCodeAt(0)),first=new Blob([data],{type:'image/png'}),second=new Blob([data],{type:'image/png'});
  function Screen(){const [blob,setBlob]=useState(first),url=useObjectUrl(blob);return <><button onClick={()=>setBlob(second)}>Trocar</button><button onClick={()=>setBlob(null)}>Limpar</button><button onClick={()=>setBlob(first)}>Restaurar</button>{url&&<img src={url} alt="Imagem"/>}</>;}
  function App(){const [mode,setMode]=useState('visible');return <><button onClick={()=>setMode('hidden')}>Ocultar</button><button onClick={()=>setMode('visible')}>Exibir</button><Activity mode={mode}><Screen/></Activity></>;}
  window.root=createRoot(document.getElementById('root'));window.root.render(<StrictMode><App/></StrictMode>);
 `},bundle:true,write:false,format:'esm',platform:'browser',target:'es2022',define:{'process.env.NODE_ENV':'"development"'}});
 const server=createServer((request,response)=>{if(request.url==='/fixture.js'){response.setHeader('Content-Type','text/javascript');response.end(bundled.outputFiles[0].text);}else response.end('<!doctype html><div id="root"></div><script type="module" src="/fixture.js"></script>');});await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));t.after(()=>{server.closeAllConnections();return new Promise(resolve=>server.close(resolve));});
 const browser=await chromium.launch({executablePath:browserPath,headless:true});t.after(()=>browser.close());const page=await browser.newPage();await page.goto(`http://127.0.0.1:${server.address().port}`);
 const image=page.getByRole('img',{name:'Imagem'});await image.waitFor();const original=await image.getAttribute('src');await page.getByRole('button',{name:'Ocultar'}).click();await image.waitFor({state:'hidden'});await page.waitForTimeout(100);assert.equal(await page.evaluate(url=>window.live.has(url),original),true,'efeitos suspensos preservam URL ainda presente no DOM');await page.getByRole('button',{name:'Exibir'}).click();await image.waitFor();const resumed=await image.getAttribute('src');await page.getByRole('button',{name:'Trocar'}).click();await page.waitForFunction(old=>document.querySelector('img')?.src!==old,resumed);await page.waitForFunction(old=>!window.live.has(old),resumed);
 assert.deepEqual(await page.evaluate(()=>window.activeRevokes),[],'nenhum URL ainda renderizado foi revogado');await page.getByRole('button',{name:'Limpar'}).click();await image.waitFor({state:'detached'});await page.waitForFunction(()=>window.live.size===0);await page.getByRole('button',{name:'Restaurar'}).click();await image.waitFor();await page.evaluate(()=>window.root.unmount());await page.waitForFunction(()=>window.live.size===0);
 const result=await page.evaluate(()=>({created:window.created.length,activeRevokes:window.activeRevokes}));assert(result.created>=2);assert.deepEqual(result.activeRevokes,[]);
});

test('Editor compartilha URLs entre a faixa, a arte principal e a grade', {skip:!existsSync(browserPath),timeout:30000}, async t=>{
  const bundle=await build({
    stdin:{
      resolveDir:fileURLToPath(new URL('../',import.meta.url)),
      loader:'tsx',
      contents:`
        import {useState} from 'react';
        import {createRoot} from 'react-dom/client';
        import StudioEditor from './studio/studio-editor.tsx';
        const frames=Array.from({length:10},(_,index)=>({id:'f'+index,position:index+1,role:'',headline:'',body:'',visualCue:'',assetId:null}));
        const draft={pieceId:'piece-1',baseVersion:1,content:{headline:'',price:'',date:'',caption:'',fields:[],frames}};
        function slide(){
          return new Blob(['<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><rect width="10" height="10" fill="red"/></svg>'],{type:'image/svg+xml'});
        }
        const initial=Object.fromEntries(frames.map(frame=>[frame.id,slide()]));
        const root=createRoot(document.getElementById('root'));
        window.unmount=()=>root.unmount();
        function Screen(){
          const [blobs,setBlobs]=useState(initial);
          return <>
            <button onClick={()=>setBlobs({...blobs,f0:slide()})}>Trocar capa</button>
            <StudioEditor draft={draft} brief={{}} format="carousel" frames={frames} frameBlobs={blobs}/>
          </>;
        }
        root.render(<Screen/>);
      `,
    },
    bundle:true,write:false,format:'esm',platform:'browser',target:'es2022',jsx:'automatic',
    define:{'process.env.NODE_ENV':'"production"'},
  });
  const server=createServer((request,response)=>{
    if(request.url==='/fixture.js')return response.writeHead(200,{'Content-Type':'text/javascript'}).end(bundle.outputFiles[0].text);
    response.end('<!doctype html><meta charset="utf-8"><div id="root"></div><script type="module" src="/fixture.js"></script>');
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  t.after(()=>{server.closeAllConnections();return new Promise(resolve=>server.close(resolve));});
  const browser=await chromium.launch({executablePath:browserPath,headless:true});
  t.after(()=>browser.close());
  const results={};
  for(const view of ['normal','grade','troca']){
    const page=await browser.newPage();
    await page.addInitScript(()=>{
      const create=URL.createObjectURL.bind(URL),revoke=URL.revokeObjectURL.bind(URL);
      const live=new Set();
      window.stats={created:0,revoked:0,live:0,invalidRevokes:0};
      URL.createObjectURL=blob=>{
        const url=create(blob);
        live.add(url);
        window.stats.created++;
        window.stats.live=live.size;
        return url;
      };
      URL.revokeObjectURL=url=>{
        if(!live.delete(url)||[...document.images].some(image=>image.src===url))window.stats.invalidRevokes++;
        window.stats.revoked++;
        window.stats.live=live.size;
        revoke(url);
      };
    });
    await page.goto(`http://127.0.0.1:${server.address().port}`);
    const strip=page.locator('.studio-frame-chip-thumb img');
    const grid=page.locator('.studio-frame-grid-preview img');
    const main=page.locator('.studio-post-base');
    const toggle=page.getByRole('button',{name:'Ver grade (10)'});
    const sources=locator=>locator.evaluateAll(images=>images.map(image=>image.src));
    await page.waitForFunction(()=>document.images.length===11&&[...document.images].every(image=>image.naturalWidth));
    const stripUrls=await sources(strip);
    let shared=await main.getAttribute('src')===stripUrls[0];
    if(view!=='normal'){
      await toggle.click();
      await page.waitForFunction(()=>document.images.length===20&&[...document.images].every(image=>image.naturalWidth));
      const gridUrls=await sources(grid);
      shared=gridUrls.every((url,index)=>url===stripUrls[index]);
    }
    if(view==='troca'){
      await page.getByRole('button',{name:'Trocar capa'}).click();
      await page.waitForFunction(old=>{
        const [card]=document.querySelectorAll('.studio-frame-grid-preview img');
        const [thumb]=document.querySelectorAll('.studio-frame-chip-thumb img');
        return card?.src===thumb?.src&&card?.src!==old&&card?.naturalWidth&&thumb?.naturalWidth;
      },stripUrls[0]);
      await page.waitForFunction(()=>window.stats.revoked===1);
      await toggle.click();
      await main.waitFor();
      assert.equal(await main.getAttribute('src'),(await sources(strip))[0]);
      assert.deepEqual(await page.evaluate(()=>({...window.stats})),{created:11,revoked:1,live:10,invalidRevokes:0});
    }
    const beforeUnmount=await page.evaluate(()=>({...window.stats}));
    await page.evaluate(()=>window.unmount());
    await page.waitForFunction(()=>window.stats.live===0);
    const afterUnmount=await page.evaluate(()=>({...window.stats}));
    results[view]={beforeUnmount,afterUnmount,shared};
    t.diagnostic(`${view}: ${JSON.stringify(results[view])}`);
    await page.close();
    if(view==='grade'){
      for(const result of [results.normal,results.grade]){
        assert.deepEqual(result.beforeUnmount,{created:10,revoked:0,live:10,invalidRevokes:0});
        assert.deepEqual(result.afterUnmount,{created:10,revoked:10,live:0,invalidRevokes:0});
        assert.equal(result.shared,true);
      }
    }
  }
  assert.deepEqual(results.troca.afterUnmount,{created:11,revoked:11,live:0,invalidRevokes:0});
});
