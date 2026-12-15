import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {existsSync} from 'node:fs';
import {createServer} from 'node:http';
import {dirname} from 'node:path';
import {fileURLToPath} from 'node:url';
import {build} from 'esbuild';
import {chromium} from 'playwright-core';
import sharp from 'sharp';
import {createPrivateImageHandler} from '@compor/private-images';
import {createPrivateImageThumbnail} from '../lib/private-image-thumbnail.ts';

const browserPath=process.env.BROWSER_EXECUTABLE_PATH;
const baseline=process.env.COMPOR_CATALOG_BENCH_BASE;
const options={skip:!browserPath||!existsSync(browserPath),timeout:30000};
const webRoot=fileURLToPath(new URL('../',import.meta.url));
const id=n=>`10000000-0000-4000-8000-${String(n).padStart(12,'0')}`;
const [owner,project,asset]=[id(1),id(2),id(3)];
const ids=Array.from({length:36},(_,index)=>id(100+index));

async function fixture(t,base) {
  const bundled=await build({
    stdin:{loader:'jsx',resolveDir:webRoot,contents:`
      import {useState} from 'react';
      import {createRoot} from 'react-dom/client';
      import {ProjectPosts,GuidedArtPreview} from './studio/studio-guided.tsx';
      import {createStudioState} from './lib/studio-state.ts';
      import {readPostThumbnail} from './lib/post-thumbnail.ts';
      import {readVersionImage} from './lib/piece-version-image.ts';
      import {fetchPrivateImage} from './lib/private-image-fetch.ts';
      import './studio/studio-shell.css';
      import './studio/studio-guided.css';
      const projectId='${project}',ids=${JSON.stringify(ids)};
      const state=createStudioState({userId:'${owner}',projectId});
      const versions=ids.map(piece_id=>({piece_id,version:1,content:{}}));
      const posts=ids.map((pieceId,index)=>({projectId,pieceId,name:'Post '+(index+1),deleted:false}));
      async function fullImage(pieceId,version){
        const assetId=await readVersionImage({projectId,pieceId,version});
        return fetchPrivateImage(new URLSearchParams({projectId,pieceId,version:String(version),assetId}));
      }
      const loadThumbnail=${base?'fullImage':'(pieceId,version,signal)=>readPostThumbnail(projectId,pieceId,version,signal)'};
      function Screen(){
        const [open,setOpen]=useState(false),[art,setArt]=useState(null);
        if(open)return art?<GuidedArtPreview image={art}/>:null;
        return <ProjectPosts state={state} versions={versions} posts={posts} hasPreview={()=>false} loadThumbnail={loadThumbnail}
          onOpen={async pieceId=>{setOpen(true);setArt(await fullImage(pieceId,1));}} onNew={()=>{}} onDelete={()=>{}}/>;
      }
      createRoot(document.getElementById('root')).render(<Screen/>);`},
    bundle:true,write:false,format:'esm',platform:'browser',target:'es2022',jsx:'automatic',
    outdir:'/tmp/compor-post-thumbnail-test',external:['/studio/*'],define:{'process.env.NODE_ENV':'"production"'},
    plugins:base?[{name:'catalog-baseline',setup(builder){
      const source=execFileSync('git',['show',`${base}:apps/web/studio/studio-guided.tsx`],{cwd:webRoot,encoding:'utf8'});
      builder.onLoad({filter:/studio-guided\.tsx$/},({path})=>({contents:source,loader:'tsx',resolveDir:dirname(path)}));
    }}]:[],
  });
  const script=bundled.outputFiles.find(file=>file.path.endsWith('.js')).text;
  const css=bundled.outputFiles.find(file=>file.path.endsWith('.css')).text;
  const pixels=Buffer.alloc(1024*1280);
  let seed=1;
  for(let index=0;index<pixels.length;index++){
    seed=(Math.imul(1664525,seed)+1013904223)>>>0;
    pixels[index]=((seed>>>27)+Math.floor(index/1024/6))%256;
  }
  const png=await sharp(pixels,{raw:{width:1024,height:1280,channels:1}}).toColourspace('b-w').png().toBuffer();
  const images=createPrivateImageHandler({
    appOrigin:'https://compor.example',supabaseUrl:'https://project.supabase.co',publishableKey:'sb_publishable_test',
    authenticate:async()=>({userId:owner,token:'test-token'}),createThumbnail:createPrivateImageThumbnail,
    fetch:async url=>url.pathname==='/rest/v1/piece_versions'
      ?Response.json([{project_id:project,piece_id:url.searchParams.get('piece_id').slice(3),version:1,projects:{owner_id:owner}}])
      :new Response(png,{headers:{'content-type':'image/png'}}),
  });
  const requests=[];
  const server=createServer(async(req,res)=>{
    const url=new URL(req.url,'http://127.0.0.1');
    if(url.pathname==='/fixture.js')res.writeHead(200,{'content-type':'text/javascript'}).end(script);
    else if(url.pathname==='/fixture.css')res.writeHead(200,{'content-type':'text/css'}).end(css);
    else if(url.pathname.startsWith('/api/')){
      const response=url.pathname==='/api/images'?await images(new Request(url)):Response.json({assetId:asset});
      const body=Buffer.from(await response.arrayBuffer());
      requests.push({path:url.pathname,pieceId:url.searchParams.get('pieceId'),type:response.headers.get('content-type'),bytes:body.length});
      res.writeHead(response.status,Object.fromEntries(response.headers)).end(body);
    }else res.writeHead(200,{'content-type':'text/html'}).end('<!doctype html><meta name="viewport" content="width=device-width"><link rel="stylesheet" href="/fixture.css"><body class="compor-studio"><div id="root"></div><script type="module" src="/fixture.js"></script>');
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  t.after(async()=>{server.closeAllConnections();await new Promise(resolve=>server.close(resolve));});
  const browser=await chromium.launch({executablePath:browserPath,headless:true});
  t.after(()=>browser.close());
  const page=await browser.newPage({viewport:{width:900,height:600}});
  page.setDefaultTimeout(8000);
  const errors=[];page.on('pageerror',error=>errors.push(error.message));t.after(()=>assert.deepEqual(errors,[]));
  return {page,origin:`http://127.0.0.1:${server.address().port}`,requests};
}

const waitForArtwork=(page,index,width)=>page.waitForFunction(({index,width})=>
  document.querySelectorAll('.studio-project-entry')[index]?.querySelector('img')?.naturalWidth===width,{index,width});

test('catálogo busca miniaturas ao aparecer e reserva o PNG integral para abrir o post',options,async t=>{
  const {page,origin,requests}=await fixture(t);
  await page.goto(origin);
  await waitForArtwork(page,0,512);
  assert.equal(requests.some(request=>request.pieceId===ids.at(-1)),false,'post abaixo da dobra não consulta nem o vínculo');
  assert.equal(requests.some(request=>request.type==='image/png'),false);
  await page.getByRole('button',{name:'Grade do feed (3×)',exact:true}).click();
  assert.equal(await page.locator('.studio-project-grid').getAttribute('data-view'),'feed');
  const last=page.locator('.studio-project-entry').last();
  await last.scrollIntoViewIfNeeded();
  await waitForArtwork(page,ids.length-1,512);
  assert.equal(requests.filter(request=>request.pieceId===ids.at(-1)&&request.type==='image/webp').length,1);
  assert.equal(requests.some(request=>request.type==='image/png'),false);
  await last.getByRole('button',{name:/Abrir post e conversa/}).click();
  await page.waitForFunction(()=>document.querySelector('img[alt="Arte integral do post"]')?.naturalWidth===1024);
  assert.deepEqual(requests.filter(request=>request.type==='image/png').map(request=>request.pieceId),[ids.at(-1)]);
});

test('catálogo carrega miniaturas fora da área visível sem IntersectionObserver',options,async t=>{
  const {page,origin}=await fixture(t);
  await page.addInitScript(()=>{window.IntersectionObserver=undefined;});
  await page.goto(origin);
  await waitForArtwork(page,ids.length-1,512);
  assert.ok(await page.locator('.studio-project-entry').last().evaluate(card=>card.getBoundingClientRect().top>=window.innerHeight));
});

test('benchmark do catálogo: respostas HTTP na abertura sem rolagem',{...options,skip:options.skip||!baseline},async t=>{
  for(const [label,base,width] of [['antes',baseline,1024],['depois',undefined,512]]){
    await t.test(label,async trial=>{
      const {page,origin,requests}=await fixture(trial,base);
      await page.goto(origin);
      await waitForArtwork(page,0,width);
      await page.waitForLoadState('networkidle');
      const images=requests.filter(request=>request.path==='/api/images');
      if(base)assert.equal(images.length,ids.length);
      else assert.ok(images.length>0&&images.length<ids.length);
      trial.diagnostic(JSON.stringify({
        catalogPosts:ids.length,apiRequests:requests.length,fullPng:images.filter(request=>request.type==='image/png').length,
        thumbnails:images.filter(request=>request.type==='image/webp').length,
        imageBytes:images.reduce((total,image)=>total+image.bytes,0),apiBodyBytes:requests.reduce((total,request)=>total+request.bytes,0),
      }));
    });
  }
});
