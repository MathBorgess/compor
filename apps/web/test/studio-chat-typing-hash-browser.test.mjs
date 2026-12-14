import test from 'node:test';
import assert from 'node:assert/strict';
import {existsSync} from 'node:fs';
import {createServer} from 'node:http';
import {fileURLToPath} from 'node:url';
import {build} from 'esbuild';
import {chromium} from 'playwright-core';

const browserPath=process.env.BROWSER_EXECUTABLE_PATH||'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const id=n=>`00000000-0000-4000-8000-${String(n).padStart(12,'0')}`;
const user=id(1),project=id(2),piece=id(3),refId=id(4),foreignPiece=id(5),assistantMessageId=id(6),requestId=id(7);

const source=`
import {useRef,useState} from 'react';
import {createRoot} from 'react-dom/client';
import StudioChat from './studio/studio-chat.tsx';
import {createStudioState,createPost,addMessage,addReference} from './lib/studio-state.ts';
import {recordReferenceRound} from './lib/studio-reference-round.ts';
import {rememberQuickReply,quickReplyKey} from './lib/studio-quick-replies.ts';
import {sha256Hex} from './lib/browser-bytes.ts';
import {conversationContext,postContext} from './lib/studio-post-context.ts';
import {offerContext} from './lib/studio-context.ts';

const params=new URLSearchParams(location.search);
const mode=params.get('mode')||'post';
const origStringify=JSON.stringify;
const origDigest=crypto.subtle.digest.bind(crypto.subtle);
const metrics={contextSerializations:0,fingerprintSerializations:0,sha256Calls:0};
window.__metrics=metrics;
window.__resetMetrics=()=>{metrics.contextSerializations=0;metrics.fingerprintSerializations=0;metrics.sha256Calls=0;};

const reference={id:'${refId}',name:'Referência.png',mime:'image/png',size:64,width:4,height:4,source:{originUrl:'https://www.pinterest.com/pin/100001/',board:'behance/typography'}};
let initialState=createPost(createStudioState({userId:'${user}',projectId:'${project}'}),{pieceId:'${piece}'});
initialState=addReference(initialState,reference);
const convId=mode==='workbench'?'references':'${piece}';
if(mode==='workbench'){
  initialState=addMessage(initialState,{id:'${assistantMessageId}',role:'assistant',text:'Posso seguir pela tipografia serifada?',createdAt:'2026-11-15T12:00:00.000Z',conversationId:convId,context:{pieceId:'${piece}',baseVersion:0,expectedLatestVersion:0}});
  const projected=conversationContext(initialState,convId);
  recordReferenceRound(projected);
  const round=JSON.parse(localStorage.getItem('compor-reference-selection:${user}:${project}'));
  const draft=projected.drafts.find(item=>item.pieceId===projected.selection?.pieceId&&item.baseVersion===projected.selection.baseVersion)??null;
  const serialized=origStringify({postContext:projected.selection?postContext(projected,projected.selection.pieceId):undefined,brief:projected.brief,persona:projected.persona,...offerContext(projected),direction:projected.direction,selection:projected.selection,draft,marks:projected.marks,references:projected.references});
  const digest=await sha256Hex(serialized);
  rememberQuickReply(localStorage,quickReplyKey('${user}','${project}',convId),{
    messageId:'${assistantMessageId}',
    requestId:'${requestId}',
    fingerprint:origStringify(projected.references.map(item=>item.id).sort()),
    context:digest,
    epoch:round.epoch,
    reply:{
      version:1,
      kind:'taste_reading',
      reading:'As referências são editoriais.',
      recommendation:'Siga a tipografia serifada.',
      question:'Posso seguir pela tipografia serifada?',
      synthesis:'Tipografia serifada editorial',
      options:[
        {id:'agree',intent:'agree',label:'Concordo'},
        {id:'adjust',intent:'adjust',label:'Quero ajustar'},
      ],
    },
    answer:null,
  });
}

JSON.stringify=function(value,...rest){
  if(value&&typeof value==='object'&&!Array.isArray(value)&&'offerFacts' in value&&'audienceResolution' in value&&'references' in value){
    metrics.contextSerializations++;
  }else if(Array.isArray(value)&&value.length===1&&value[0]==='${refId}'){
    metrics.fingerprintSerializations++;
  }
  return origStringify.call(this,value,...rest);
};
crypto.subtle.digest=function(algorithm,data){
  const name=typeof algorithm==='string'?algorithm:algorithm?.name;
  if(name==='SHA-256')metrics.sha256Calls++;
  return origDigest(algorithm,data);
};

function Fixture(){
  const [state,setState]=useState(initialState);
  const current=useRef(state);
  const tools=useRef({execute:async()=>({status:'completed',revision:1})});
  function change(fn){const next=fn(current.current);current.current=next;setState(next);return next;}
  return <main>
    <button type="button" onClick={()=>change(s=>addMessage(s,{id:crypto.randomUUID(),role:'user',text:'Mensagem do outro post',createdAt:new Date().toISOString(),conversationId:'${foreignPiece}',context:{pieceId:'${foreignPiece}',baseVersion:0,expectedLatestVersion:0}}))}>Outro post</button>
    <button type="button" onClick={()=>change(s=>({...s,brief:{...s.brief,offer:s.brief.offer+' atualizado'}}))}>Mudar brief</button>
    <StudioChat state={state} conversationId={convId} allowReferenceAnalysis={mode==='workbench'} referenceWorkbench={mode==='workbench'} getState={()=>current.current} change={change} flush={async()=>{}} tools={tools} hasApiKey={false} canUseAI={mode==='workbench'} getApiKey={()=>''} loadReference={async()=>null} onUseImage={async()=>true}/>
  </main>;
}
createRoot(document.getElementById('root')).render(<Fixture/>);
`;

async function setup(t){
  const result=await build({
    stdin:{contents:source,loader:'jsx',resolveDir:fileURLToPath(new URL('../',import.meta.url))},
    alias:{'@compor/agile-deliberation/readiness':fileURLToPath(new URL('../../../packages/agile-deliberation/src/readiness.js',import.meta.url))},
    bundle:true,write:false,format:'esm',platform:'browser',target:'es2022',jsx:'automatic',
    loader:{'.css':'empty'},define:{'process.env.NODE_ENV':'"production"'},
  });
  const server=createServer((req,res)=>{
    if(req.url?.startsWith('/fixture.js')){res.setHeader('Content-Type','text/javascript');res.end(result.outputFiles[0].text);}
    else if(req.url?.endsWith('.svg')){res.setHeader('Content-Type','image/svg+xml');res.end('<svg xmlns="http://www.w3.org/2000/svg"/>');}
    else{res.setHeader('Content-Type','text/html');res.end('<div id="root"></div><script type="module" src="/fixture.js"></script>');}
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const origin=`http://127.0.0.1:${server.address().port}`;
  const browser=await chromium.launch({executablePath:browserPath,headless:true});
  t.after(async()=>{await browser.close();server.closeAllConnections();await new Promise(resolve=>server.close(resolve));});
  const context=await browser.newContext(),page=await context.newPage();
  page.setDefaultTimeout(8000);
  const errors=[];page.on('pageerror',error=>errors.push(error.message));t.after(()=>assert.deepEqual(errors,[]));
  return {page,origin};
}

const options={skip:!existsSync(browserPath),timeout:45000};

test('digitar no chat de post sem respostas rápidas não serializa nem aplica SHA-256 no StudioState',options,async t=>{
  const {page,origin}=await setup(t);
  await page.goto(`${origin}/?mode=post`);
  const input=page.getByLabel('Sua mensagem');
  await input.waitFor();
  await page.waitForTimeout(50);

  const onMount=await page.evaluate(()=>({...window.__metrics}));
  assert.equal(onMount.contextSerializations,0,'montagem sem respostas rápidas e sem análise de referências não serializa contexto');
  assert.equal(onMount.sha256Calls,0,'montagem sem respostas rápidas não executa SHA-256');

  await page.evaluate(()=>window.__resetMetrics());
  await input.click();
  await page.keyboard.type('Ajuste a hierarquia do título.');
  await page.waitForTimeout(50);

  const onTyping=await page.evaluate(()=>({...window.__metrics}));
  assert.equal(onTyping.contextSerializations,0,'digitar no compositor não serializa o contexto do StudioState');
  assert.equal(onTyping.fingerprintSerializations,0,'digitar no compositor não recalcula o fingerprint das referências');
  assert.equal(onTyping.sha256Calls,0,'digitar no compositor não executa SHA-256');

  await page.evaluate(()=>window.__resetMetrics());
  await page.getByRole('button',{name:'Mudar brief'}).click();
  await page.waitForTimeout(50);

  const onBriefChange=await page.evaluate(()=>({...window.__metrics}));
  assert.equal(onBriefChange.contextSerializations,0,'sem respostas rápidas nem análise ativa, mudar brief não serializa contexto');
  assert.equal(onBriefChange.sha256Calls,0,'sem respostas rápidas, mudar brief não executa SHA-256');
});

test('na bancada com resposta rápida ativa, digitar não serializa nem hasheia e mudança de contexto invalida com uma única serialização',options,async t=>{
  const {page,origin}=await setup(t);
  await page.goto(`${origin}/?mode=workbench`);
  const agree=page.getByRole('button',{name:'Concordo',exact:true});
  await agree.waitFor();
  await page.waitForFunction(()=>!document.querySelector('button[disabled]')||Array.from(document.querySelectorAll('button')).some(b=>b.textContent?.startsWith('Concordo')&&!b.disabled));
  assert.equal(await agree.isEnabled(),true,'resposta rápida começa ativa quando o digest inicial coincide');

  await page.evaluate(()=>window.__resetMetrics());
  const input=page.getByLabel('Sua mensagem');
  await input.click();
  await page.keyboard.type('Quero mais respiro na capa.');
  await page.waitForTimeout(50);

  const onTyping=await page.evaluate(()=>({...window.__metrics}));
  assert.equal(onTyping.contextSerializations,0,'digitar com resposta rápida ativa não serializa StudioState');
  assert.equal(onTyping.fingerprintSerializations,0,'digitar com resposta rápida ativa não recalcula fingerprint');
  assert.equal(onTyping.sha256Calls,0,'digitar com resposta rápida ativa não executa SHA-256');
  assert.equal(await agree.isEnabled(),true,'digitar mantém a resposta rápida ativa');

  await page.evaluate(()=>window.__resetMetrics());
  await page.getByRole('button',{name:'Outro post'}).click();
  await page.waitForTimeout(50);

  const onUnrelatedState=await page.evaluate(()=>({...window.__metrics}));
  assert.equal(onUnrelatedState.sha256Calls,0,'mudança fora do contexto de referência não recalcula SHA-256');
  assert.equal(await agree.isEnabled(),true,'mudança em outro post mantém a resposta rápida ativa');

  await page.evaluate(()=>window.__resetMetrics());
  await page.getByRole('button',{name:'Mudar brief'}).click();
  await page.getByRole('complementary',{name:'Decisão atual sobre referências'}).waitFor({state:'detached'});

  const onContextChange=await page.evaluate(()=>({...window.__metrics}));
  assert.equal(onContextChange.contextSerializations,1,'mudança real no contexto serializa StudioState uma única vez');
  assert.equal(onContextChange.sha256Calls,1,'mudança real no contexto recalcula o digest SHA-256 uma única vez');
  assert.match(await page.locator('.studio-chat-messages').textContent()??'',/A seleção ou o contexto mudou depois desta leitura/);
});
