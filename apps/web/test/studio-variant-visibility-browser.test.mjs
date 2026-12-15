import test from 'node:test';
import assert from 'node:assert/strict';
import {existsSync} from 'node:fs';
import {createServer} from 'node:http';
import {fileURLToPath} from 'node:url';
import {build} from 'esbuild';
import {chromium} from 'playwright-core';
import sharp from 'sharp';

const browserPath=process.env.BROWSER_EXECUTABLE_PATH;
const width=1024;
const variants=12;

test('Versões carrega a arte visível e aguarda a rolagem para buscar variantes fora da área visível',{skip:!browserPath||!existsSync(browserPath),timeout:30000},async t=>{
  const bundle=await build({
    stdin:{loader:'jsx',resolveDir:fileURLToPath(new URL('../',import.meta.url)),contents:`
      import {useState} from 'react';
      import {createRoot} from 'react-dom/client';
      import VariantCards from './studio/studio-variant-cards';
      import {readVersionImage} from './lib/piece-version-image';
      import {fetchPrivateImage} from './lib/private-image-fetch';
      import './studio/studio-guided.css';
      import './studio/studio-variant-cards.css';
      const projectId='11111111-1111-4111-8111-111111111111',pieceId='22222222-2222-4222-8222-222222222222';
      const versions=Array.from({length:${variants}},(_,index)=>({
        project_id:projectId,piece_id:pieceId,version:index+1,content:{},
        metadata:index?{baseVersion:1,changedDimension:'style',approval:{status:'unapproved'}}:undefined,
      }));
      async function loadLocal({version}){
        const assetId=await readVersionImage({projectId,pieceId,version});
        return {file:await fetchPrivateImage(new URLSearchParams({projectId,pieceId,version:String(version),assetId}))};
      }
      function Screen(){
        const [open,setOpen]=useState(false),[selected,setSelected]=useState(1);
        return <><button onClick={()=>setOpen(value=>!value)}>Versões</button>
          <aside className="studio-editor-side" style={{height:400}} hidden={!open}>
            <section className="studio-editor-panel guided-versions" aria-label="Versões e variantes deste post" hidden={!open}>
              <VariantCards userId="alice" projectId={projectId} pieceId={pieceId} versions={versions}
                selectedVersion={selected} onOpenVersion={version=>setSelected(version.version)} loadLocal={loadLocal}/>
            </section>
          </aside></>;
      }
      createRoot(document.getElementById('root')).render(<Screen/>);`},
    bundle:true,write:false,format:'esm',platform:'browser',target:'es2022',jsx:'automatic',
    outdir:'variant-visibility-fixture',external:['/studio/*'],define:{'process.env.NODE_ENV':'"production"'},
  });
  const files=Object.fromEntries(bundle.outputFiles.map(file=>[file.path.endsWith('.js')?'/fixture.js':'/fixture.css',file.contents]));
  const pixels=Buffer.alloc(width*1280);
  let seed=1;
  for(let index=0;index<pixels.length;index++){
    seed=(Math.imul(1664525,seed)+1013904223)>>>0;
    pixels[index]=((seed>>>27)+Math.floor(index/width/6))%256;
  }
  const png=await sharp(pixels,{raw:{width,height:1280,channels:1}}).toColourspace('b-w').png().toBuffer();
  const binding=JSON.stringify({assetId:'33333333-3333-4333-8333-333333333333'});
  const reads=[];
  const server=createServer((req,res)=>{
    const url=new URL(req.url,'http://127.0.0.1');
    if(url.pathname in files){
      return res.writeHead(200,{'content-type':url.pathname.endsWith('.js')?'text/javascript':'text/css'}).end(files[url.pathname]);
    }
    if(url.pathname==='/api/piece-version-images'||url.pathname==='/api/images'){
      const art=url.pathname==='/api/images',body=art?png:binding;
      reads.push({art,version:Number(url.searchParams.get('version')),bytes:Buffer.byteLength(body)});
      return res.writeHead(200,{'content-type':art?'image/png':'application/json','cache-control':'no-store'}).end(body);
    }
    res.writeHead(200,{'content-type':'text/html'}).end('<!doctype html><meta charset="utf-8"><link rel="stylesheet" href="/fixture.css"><div id="root"></div><script type="module" src="/fixture.js"></script>');
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  t.after(async()=>{server.closeAllConnections();await new Promise(resolve=>server.close(resolve));});
  const browser=await chromium.launch({executablePath:browserPath,headless:true});
  t.after(()=>browser.close());
  const page=await browser.newPage({viewport:{width:900,height:600}});
  page.setDefaultTimeout(8000);
  const errors=[];
  page.on('pageerror',error=>errors.push(error.message));
  const artwork=version=>page.waitForFunction(({version,width})=>
    document.querySelector(`img[alt="Arte da versão ${version}"]`)?.naturalWidth===width,{version,width});
  await page.goto(`http://127.0.0.1:${server.address().port}`);
  await page.getByRole('button',{name:'Versões',exact:true}).waitFor();
  await page.waitForLoadState('networkidle');
  assert.equal(reads.length,0,'o painel fechado não busca arte');
  await page.getByRole('button',{name:'Versões',exact:true}).click();
  await artwork(1);
  await page.waitForLoadState('networkidle');
  const images=reads.filter(read=>read.art);
  t.diagnostic(JSON.stringify({
    variants,artRequests:images.length,imageBytes:images.reduce((bytes,read)=>bytes+read.bytes,0),
    apiRequests:reads.length,apiBodyBytes:reads.reduce((bytes,read)=>bytes+read.bytes,0),
  }));
  assert.deepEqual(reads.map(read=>read.version),[1,1],'só a variante visível consulta o vínculo e a arte na abertura');
  await page.getByRole('article',{name:'Variante 12',exact:true}).locator('.studio-variant-image').scrollIntoViewIfNeeded();
  await artwork(12);
  assert.equal(reads.filter(read=>read.art&&read.version===12).length,1);
  await page.getByRole('button',{name:'Abrir variante 12',exact:true}).click();
  assert.equal(await page.getByRole('button',{name:'Abrir variante 12',exact:true}).getAttribute('aria-pressed'),'true');
  assert.equal(reads.filter(read=>read.art&&read.version===1).length,1,'rolar e selecionar outra variante não repetem a leitura inicial');
  assert.deepEqual(errors,[]);
});
