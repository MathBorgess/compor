import test from 'node:test';
import assert from 'node:assert/strict';
import {existsSync} from 'node:fs';
import {createServer} from 'node:http';
import {fileURLToPath} from 'node:url';
import {build} from 'esbuild';
import {chromium} from 'playwright-core';

const browserPath=process.env.BROWSER_EXECUTABLE_PATH;

async function startFixture(t){
  const bundle=await build({
    stdin:{loader:'jsx',resolveDir:fileURLToPath(new URL('../',import.meta.url)),contents:`
      import {useState} from 'react';
      import {createRoot} from 'react-dom/client';
      import StudioEditor from './studio/studio-editor';
      const pieceId='22222222-2222-4222-8222-222222222222';
      const brief={offer:'Oficina',audience:'Designers',action:'Inscrever',direction:'Editorial'};
      const baseDraft=(overrides={})=>({
        pieceId,
        baseVersion:1,
        expectedLatestVersion:1,
        dirty:false,
        approval:{status:'unapproved'},
        content:{headline:'Post salvo',price:'',date:'',caption:'Legenda pronta',captionOrigin:'user'},
        ...overrides,
      });
      const fixtureState={pendingResolve:null,nextMode:'approve'};
      function Screen(){
        const [draft,setDraft]=useState(baseDraft());
        const [hasLocalPreview,setHasLocalPreview]=useState(false);
        const [approvingProp,setApprovingProp]=useState(false);
        window.__approveFixture={
          setDraft:(overrides)=>setDraft(baseDraft(overrides)),
          setHasLocalPreview,
          setApprovingProp,
          setNextMode:(mode)=>{fixtureState.nextMode=mode;},
          resolvePending:()=>{const fn=fixtureState.pendingResolve;fixtureState.pendingResolve=null;fn?.();},
        };
        const onApprove=()=>{
          window.__approveCalls=(window.__approveCalls??0)+1;
          return new Promise(resolve=>{
            fixtureState.pendingResolve=()=>{
              if(fixtureState.nextMode==='approve'){
                setDraft(current=>({...current,approval:{status:'approved',kind:'explicit',sourceVersion:current.baseVersion,at:'2026-12-15T12:00:00.000Z'}}));
              }
              resolve();
            };
          });
        };
        return <StudioEditor
          draft={draft}
          brief={brief}
          hasLocalPreview={hasLocalPreview}
          approving={approvingProp}
          panelRequest={{id:'texts',nonce:1}}
          onApprove={onApprove}
        />;
      }
      createRoot(document.getElementById('root')).render(<Screen/>);`},
    bundle:true,write:false,format:'esm',platform:'browser',target:'es2022',jsx:'automatic',
    outdir:'editor-approve-fixture',external:['/studio/*'],define:{'process.env.NODE_ENV':'"production"'},
  });
  const js=bundle.outputFiles.find(file=>file.path.endsWith('.js')).contents;
  const server=createServer((req,res)=>{
    const url=new URL(req.url,'http://127.0.0.1');
    if(url.pathname==='/fixture.js')return res.writeHead(200,{'content-type':'text/javascript'}).end(js);
    res.writeHead(200,{'content-type':'text/html'}).end('<!doctype html><meta charset="utf-8"><div id="root"></div><script type="module" src="/fixture.js"></script>');
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  t.after(async()=>{server.closeAllConnections();await new Promise(resolve=>server.close(resolve));});
  const browser=await chromium.launch({executablePath:browserPath,headless:true});
  t.after(()=>browser.close());
  const page=await browser.newPage({viewport:{width:900,height:600}});
  page.setDefaultTimeout(5000);
  const errors=[];
  page.on('pageerror',error=>errors.push(error.message));
  await page.goto(`http://127.0.0.1:${server.address().port}`);
  await page.locator('.studio-editor-actions button').waitFor();
  return {page,errors};
}

test('versão já aprovada e limpa exibe ★ Aprovada desabilitada e volta a exigir salvamento quando editada',{skip:!browserPath||!existsSync(browserPath),timeout:30000},async t=>{
  const {page,errors}=await startFixture(t);
  await page.evaluate(()=>window.__approveFixture.setDraft({
    approval:{status:'approved',kind:'explicit',sourceVersion:1,at:'2026-12-15T12:00:00.000Z'},
    dirty:false,
  }));
  const button=page.locator('.studio-editor-actions button');
  assert.equal(await button.textContent(),'★ Aprovada','versão já aprovada deve indicar estado aprovado');
  assert.equal(await button.isDisabled(),true,'versão já aprovada deve manter o botão desabilitado');
  assert.equal(await page.getByText('Salve a versão para aprovar este post.',{exact:true}).count(),0);

  // Com edição local pendente, o botão volta ao rótulo de aprovação desabilitado com aviso de salvar.
  await page.evaluate(()=>window.__approveFixture.setDraft({
    approval:{status:'approved',kind:'explicit',sourceVersion:1,at:'2026-12-15T12:00:00.000Z'},
    dirty:true,
  }));
  assert.equal(await button.textContent(),'Aprovar esta versão');
  assert.equal(await button.isDisabled(),true);
  assert.equal(await page.getByText('Salve a versão para aprovar este post.',{exact:true}).count(),1);

  assert.deepEqual(errors,[]);
});

test('clique duplo em Aprovar esta versão dispara onApprove uma única vez e destrava em caso de falha',{skip:!browserPath||!existsSync(browserPath),timeout:30000},async t=>{
  const {page,errors}=await startFixture(t);
  const button=page.locator('.studio-editor-actions button');
  assert.equal(await button.textContent(),'Aprovar esta versão');
  assert.equal(await button.isEnabled(),true);

  await page.evaluate(()=>{
    window.__approveCalls=0;
    window.__approveFixture.setNextMode('approve');
    const element=document.querySelector('.studio-editor-actions button');
    element.click();
    element.click();
  });
  assert.equal(await page.evaluate(()=>window.__approveCalls),1,'clique duplo não pode disparar dois onApprove');
  assert.equal(await button.textContent(),'Aprovando…','botão deve indicar aprovação em andamento');
  assert.equal(await button.isDisabled(),true,'botão deve ficar desabilitado enquanto aprovação está em andamento');

  await page.evaluate(()=>window.__approveFixture.resolvePending());
  await page.getByRole('button',{name:'★ Aprovada',exact:true}).waitFor();
  assert.equal(await button.isDisabled(),true,'após aprovar, o botão deve permanecer desabilitado');

  // Se onApprove terminar sem aprovar (falha), o botão destrava para nova tentativa.
  await page.evaluate(()=>{
    window.__approveCalls=0;
    window.__approveFixture.setNextMode('noop');
    window.__approveFixture.setDraft({approval:{status:'unapproved'},dirty:false});
  });
  await page.getByRole('button',{name:'Aprovar esta versão',exact:true}).waitFor();
  await button.click();
  await page.getByRole('button',{name:'Aprovando…',exact:true}).waitFor();
  assert.equal(await button.isDisabled(),true);
  await page.evaluate(()=>window.__approveFixture.resolvePending());
  await page.getByRole('button',{name:'Aprovar esta versão',exact:true}).waitFor();
  assert.equal(await button.isEnabled(),true,'após falha na aprovação, o botão volta a ficar habilitado');
  assert.equal(await page.evaluate(()=>window.__approveCalls),1);

  assert.deepEqual(errors,[]);
});
