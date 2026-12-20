import test from 'node:test';
import assert from 'node:assert/strict';
import {existsSync} from 'node:fs';
import {createServer} from 'node:http';
import {build} from 'esbuild';
import {chromium} from 'playwright-core';

const browserPath=process.env.BROWSER_EXECUTABLE_PATH||'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';

test('um pedido novo reconcilia a origem, preserva histórico e só prossegue com prova e epoch atuais',
  {skip:!existsSync(browserPath),timeout:45000},async t=>{
  const bundled=await build({stdin:{resolveDir:process.cwd(),sourcefile:'archive.tsx',loader:'tsx',contents:`
    import React from 'react';
    import {createRoot} from 'react-dom/client';
    import Recovery from './studio/parallel-exploration-recovery.tsx';
    import {useParallelExploration} from './studio/use-parallel-exploration.ts';
    import {createStudioState} from './lib/studio-state.ts';
    import {createParallelJournalFixtureStore} from './test/parallel-exploration-journal-fixture.ts';
    import {validateExplorationPlan} from '@compor/agents-api/exploration-plan-contract';
    const id=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
    const mode=location.search.slice(1);
    const same=mode.startsWith('same')||mode==='conversation';
    const completed=mode.includes('completed')||mode==='seen'||mode==='interrupted';
    const scope={userId:id(1),projectId:id(2),batchId:id(3)};
    const projectId=same?id(2):id(20),conversationId=mode==='conversation'?id(4):'references';
    const context={idea:'Oficina',offer:'',audience:'',goal:'',direction:'',offerFacts:[],accepted:[],rejected:[],feedback:[]};
    const plan=validateExplorationPlan({version:1,items:[1,2,3].map(position=>({
      position,creativePrompt:'ideia '+position,composition:'composição '+position,contrast:'contraste '+position,differenceFromOthers:'diferença '+position,
    }))},context);
    const store=createParallelJournalFixtureStore();
    let old=await store.createBeforePlanning({...scope,conversationId,version:1,planRequestId:id(5),credentialSource:'default',intentId:id(9),expectedEpoch:0,planSubmitted:false,revocationRequested:false,imageIds:[id(6),id(7),id(8)],context,plan:null,stage:'planning',revision:0});
    for(const op of [{kind:'intent_confirmed',epoch:1},{kind:'plan_submitted'},{kind:'planned',plan}]){
      old=await store.updatePreparation(scope.userId,old.revision,op);
    }
    if(completed){
      old=await store.prepareExecution(scope,old.revision);
      if(mode==='seen')await store.update(scope,0,{kind:'observe',observation:{requestId:id(6),position:1,status:'completed',revision:2},now:Date.now(),visible:true});
      if(mode==='completed-lost-revoke')old=await store.updatePreparation(scope.userId,old.revision,{kind:'revoke'});
    }else if(!same&&!mode.endsWith('-post')){
      old=await store.updatePreparation(scope.userId,old.revision,{kind:'revoke'});
      old=await store.updatePreparation(scope.userId,old.revision,{kind:'revoke_confirmed',epoch:2});
    }
    window.historyState=async()=>({
      archived:Boolean(await store.loadArchivedPreparation(scope,old.intentId)),
      pending:(await store.loadPreparation(scope.userId))?.batchId===scope.batchId,
      statuses:(await store.load(scope))?.progress.children.map(item=>item.status),
    });
    window.calls=[];
    let epoch=0;
    window.fetch=async(path,options)=>{
      const body=JSON.parse(options.body);
      window.calls.push({path,body});
      if(mode==='hung-gate'&&path.endsWith('/explorations/status')||mode==='hung-signals'&&path.endsWith('/signals')){
        window.readSignal=options.signal;
        return new Promise(()=>{});
      }
      if(path.endsWith('/intent/epoch'))return Response.json({epoch:epoch++===0?0:7});
      if(path.endsWith('/attempts')){
        if(mode==='lost')return Response.json(null,{status:503});
        if(mode.startsWith('changed')&&window.calls.filter(item=>item.path.endsWith('/attempts')).length>1){
          await store.updatePreparation(scope.userId,old.revision,{kind:'executing'});
        }
        return Response.json({post:null,references:{projectId:mode==='mismatch'?id(30):scope.projectId,
          batchId:scope.batchId,intentId:old.intentId,conversationId,status:mode.startsWith('unknown')?'uncertain':completed?'completed':'archivable'}});
      }
      if(path.endsWith('/intent/state'))return Response.json({state:'revoked',epoch:6,revocationEpoch:2});
      if(path.endsWith('/exploration-batches/status')&&mode==='same-manual'&&body.batchId===scope.batchId)return Response.json({status:'absent',...body});
      if(path.endsWith('/exploration-batches/status'))return Response.json({
        projectId:scope.projectId,batchId:scope.batchId,pieceId:null,state:'completed',completedAt:null,nextAt:null,closedAt:null,
        images:old.imageIds.map((requestId,index)=>({requestId,position:index+1,ordinal:index+1,status:'completed',revision:2,replacesImageId:null})),
      });
      if(path.endsWith('/explorations/status'))return Response.json({status:'active'});
      if(path.endsWith('/signals'))return Response.json({signals:[]});
      if(path.endsWith('/intent'))return Response.json({status:'created',epoch:body.expectedEpoch+1});
      if(path.endsWith('/plan'))return Response.json({status:'completed',retryAutomatically:false,requestId:body.requestId,batchId:body.batchId,plan,planBinding:'synthetic'});
      if(path.endsWith('/execute'))return new Promise(()=>{});
      throw Error('unexpected '+path);
    };
    const state=createStudioState({userId:scope.userId,projectId});
    function Screen(){
      const props={userId:scope.userId,projectId,conversationId:'references',getApiKey:()=>'',isAuthenticated:()=>true,onCompleted:async()=>{}};
      const loop=useParallelExploration({...props,state,getState:()=>state,source:'default',credentialEpoch:0,hasApiKey:true,available:true,visible:true,idea:'Oficina'});
      return <>
        <button disabled={!loop.epochReady||loop.running} onClick={()=>void loop.start()}>Pedir propostas</button>
        <button onClick={()=>void loop.pauseForPost().then(value=>{window.outcome=value;})}>Pausar para o post</button>
        <output>{loop.status}</output>
        {!loop.running&&<Recovery {...props} credentialSource="default" onArchived={loop.onArchived}/>}
      </>;
    }
    createRoot(document.getElementById('root')).render(<Screen/>);
  `},bundle:true,write:false,format:'esm',platform:'browser',target:'es2022'});
  const server=createServer((request,response)=>{
    if(request.url==='/fixture.js'){
      response.setHeader('Content-Type','text/javascript');
      response.end(bundled.outputFiles[0].text);
    }else response.end('<!doctype html><div id="root"></div><script type="module" src="/fixture.js"></script>');
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  t.after(()=>{server.closeAllConnections();return new Promise(resolve=>server.close(resolve));});
  const browser=await chromium.launch({executablePath:browserPath,headless:true});
  t.after(()=>browser.close());
  for(const mode of ['same','same-manual','other','conversation','completed','same-completed','completed-lost-revoke','unknown','seen','lost','mismatch','changed','interrupted',
    'same-post','other-post','completed-post','unknown-post','changed-post','hung-gate','hung-signals']){
    const page=await browser.newPage();
    page.setDefaultTimeout(5000);
    try{
      await page.clock.install();
      await page.goto('http://127.0.0.1:'+server.address().port+'/?'+mode);
      const button=page.getByRole('button',{name:'Pedir propostas'});
      await button.waitFor();
      await page.waitForFunction(()=>!document.querySelector('button').disabled);
      if(!mode.startsWith('same')&&!['lost','mismatch'].includes(mode)){
        const link=page.getByRole('link',{name:mode==='conversation'?'Abrir post de origem':'Abrir projeto de origem'});
        assert.equal(await link.getAttribute('href'),'/projetos/00000000-0000-4000-8000-000000000002'+(mode==='conversation'?'/posts/00000000-0000-4000-8000-000000000004':''));
      }
      await page.clock.pauseAt(new Date(Date.now()+2000));
      const paid=()=>page.evaluate(()=>window.calls.filter(item=>/\/(intent|plan|execute)$/.test(item.path)));
      assert.equal((await paid()).length,0);
      if(mode.endsWith('-post')){
        await page.getByRole('button',{name:'Pausar para o post'}).click();
        await page.waitForFunction(()=>window.outcome!==undefined);
        const expected=mode==='completed-post'?'idle':['unknown-post','changed-post'].includes(mode)?'unconfirmed':'revoked';
        assert.equal(await page.evaluate(()=>window.outcome),expected,mode);
        const recorded=await page.evaluate(()=>window.historyState());
        assert.equal(recorded.archived,false);
        assert.equal(recorded.pending,true);
        assert.equal((await paid()).length,0);
        continue;
      }
      if(mode==='same-manual'){
        await page.getByRole('button',{name:'Verificar encerramento da tentativa'}).click();
        await page.getByText(/Tentativa encerrada e preservada/).waitFor();
        assert.equal((await paid()).length,0);
      }
      await button.click();
      if(mode.startsWith('hung-')){
        await page.waitForFunction(()=>Boolean(window.readSignal));
        await page.clock.fastForward(120000);
        await page.getByText(/A verificação foi pausada após 2 minutos/).waitFor();
        assert.equal(await page.evaluate(()=>window.readSignal.aborted),true);
        assert.equal((await paid()).length,0);
        assert.equal((await page.evaluate(()=>window.historyState())).archived,mode==='hung-signals');
        continue;
      }
      if(mode.includes('completed')||mode==='interrupted'){
        await page.getByText(/Novas propostas em 15s/).waitFor();
        await page.clock.fastForward(14999);
        assert.equal((await paid()).length,0);
        assert.equal((await page.evaluate(()=>window.historyState())).archived,false);
        if(mode==='interrupted'){
          await page.evaluate(()=>{
            Object.defineProperty(document,'visibilityState',{configurable:true,value:'hidden'});
            document.dispatchEvent(new Event('visibilitychange'));
          });
          await page.clock.fastForward(30000);
        }else await page.clock.fastForward(1);
      }
      const expected=['same','same-manual','other','conversation','completed','same-completed','completed-lost-revoke'].includes(mode);
      if(expected){
        await page.waitForFunction(()=>window.calls.some(item=>item.path.endsWith('/execute')),{},{polling:10});
        const active=await paid();
        assert.deepEqual(active.map(item=>item.path.split('/').at(-1)),['intent','plan','execute']);
        assert.equal(active[0].body.expectedEpoch,7);
        assert.notEqual(active[2].body.batchId,'00000000-0000-4000-8000-000000000003');
      }else{
        await page.locator('output').filter({hasText:/Abra o projeto|permanece preservada|Exploração pausada/}).waitFor();
        assert.equal((await paid()).length,0);
        if(['lost','mismatch'].includes(mode))assert.equal(await page.getByRole('link').count(),0);
      }
      const recorded=await page.evaluate(()=>window.historyState());
      assert.equal(recorded.archived,expected,mode);
      assert.equal(recorded.pending,!expected,mode);
      if(mode.includes('completed'))assert.deepEqual(recorded.statuses,['completed','completed','completed']);
    }catch(error){
      throw Error(mode+' '+JSON.stringify(await page.evaluate(()=>[document.body.innerText,window.calls?.map(item=>item.path)])),{cause:error});
    }finally{await page.close();}
  }
});
