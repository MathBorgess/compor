import sharp from 'sharp';
import {createExplorationImageRoute} from '../lib/exploration-image-route.ts';
import {createExplorationImageStore} from '../lib/exploration-image-store.ts';
import test from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:https';
import {createServer as socketServer,request as httpRequest} from 'node:http';
import {execFileSync,spawn} from 'node:child_process';
import {once} from 'node:events';
import {createHash,randomUUID} from 'node:crypto';
import {carouselPlanJson} from '../lib/carousel-plan-json.ts';
import {carouselPlanFor} from '../lib/studio-carousel-client.ts';
import {mkdtemp,readFile,readdir,rm,mkdir,writeFile} from 'node:fs/promises';
import {homedir} from 'node:os';
import {join} from 'node:path';
import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {StreamableHTTPClientTransport} from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import {chromium} from 'playwright-core';
import {stopApp,waitForApp} from './wait-for-app.mjs';

const enabled=process.env.COMPOR_MARE_LOCAL_E2E==='true';
const db='supabase_db_compor-exploracao-local';
const apiPort=54321;
const appPath='/api/studio/campaign-direction-state';
const facts={brand:'Ateliê Maré',offer:'Oficina para iniciantes',price:'R$ 180'};
const title='Comece pela argila';
const uuid=/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/;
const psql=query=>execFileSync('docker',['exec',db,'psql','-XAt','-v','ON_ERROR_STOP=1','-U','postgres','-d','postgres','-c',query],{
  encoding:'utf8',stdio:['ignore','pipe','pipe'],
}).trim();

test('Ateliê Maré · Chromium, Supabase local completo e MCP autenticado',{skip:!enabled,timeout:120_000},async t=>{
  const root=new URL('../../../',import.meta.url);
  const cli=process.env.COMPOR_SUPABASE_CLI||'supabase';
  const status=JSON.parse(execFileSync(cli,['status','-o','json'],{cwd:root,encoding:'utf8',stdio:['ignore','pipe','pipe']}));
  assert.equal(status.API_URL,`http://127.0.0.1:${apiPort}`);
  const key=status.PUBLISHABLE_KEY??status.ANON_KEY;
  assert.ok(key,'A pilha local precisa fornecer chave pública');
  const expected=(await readdir(new URL('supabase/migrations/',root))).filter(file=>/^\d{14}_.*\.sql$/.test(file)).map(file=>file.slice(0,14)).sort();
  const applied=psql('select version from supabase_migrations.schema_migrations order by version').split('\n');
  assert.deepEqual(applied,expected);
  t.diagnostic(`Supabase local: ${applied.length} migrações em ordem, última ${applied.at(-1)}`);

  const scratch=await mkdtemp(join(homedir(),'.compor-mare-e2e-'));
  t.after(()=>rm(scratch,{recursive:true,force:true}));
  const pem=join(scratch,'local.crt'),privateKey=join(scratch,'local.key');
  execFileSync('openssl',['req','-x509','-newkey','rsa:2048','-nodes','-days','1','-keyout',privateKey,'-out',pem,
    '-subj','/CN=127.0.0.1','-addext','subjectAltName=IP:127.0.0.1'],{stdio:'ignore'});
  let loseCommand,dispatched=false,unavailableImage;
  const gateway=createServer({key:await readFile(privateKey),cert:await readFile(pem)},async(request,response)=>{
    if(unavailableImage&&request.method==='GET'&&request.url.endsWith('/'+unavailableImage+'.png')){
      response.writeHead(404).end();
      return;
    }
    const rpc=request.url==='/rest/v1/rpc/execute_campaign_direction';
    const chunks=[];
    if(rpc)for await(const chunk of request)chunks.push(chunk);
    const body=rpc?Buffer.concat(chunks):null;
    const loseResponse=loseCommand&&body?.includes(loseCommand);
    const upstream=httpRequest({hostname:'127.0.0.1',port:apiPort,path:request.url,method:request.method,headers:request.headers},result=>{
      if(loseResponse){
        result.resume();
        result.on('end',()=>{dispatched=result.statusCode===200;});
        return;
      }
      response.writeHead(result.statusCode,result.headers);
      result.pipe(response);
    });
    upstream.on('error',()=>{if(!response.headersSent)response.writeHead(502).end();});
    if(body)upstream.end(body);else request.pipe(upstream);
  });
  gateway.listen(0,'127.0.0.1');await once(gateway,'listening');
  t.after(()=>new Promise(resolve=>{gateway.close(resolve);gateway.closeAllConnections();}));
  const probe=socketServer();probe.listen(0,'127.0.0.1');await once(probe,'listening');
  const port=probe.address().port;await new Promise(resolve=>probe.close(resolve));
  const origin=`http://127.0.0.1:${port}`;
  const app=spawn(process.execPath,['node_modules/next/dist/bin/next','dev','-H','127.0.0.1','-p',String(port)],{
    cwd:new URL('../',import.meta.url),stdio:['ignore','pipe','pipe'],
    env:{PATH:process.env.PATH,HOME:process.env.HOME,NEXT_TELEMETRY_DISABLED:'1',NODE_EXTRA_CA_CERTS:pem,
      COMPOR_LOCAL_AUTH_ENABLED:'true',COMPOR_PRIVATE_IMAGES_ENABLED:'true',APP_ORIGIN:origin,SUPABASE_URL:`https://127.0.0.1:${gateway.address().port}`,
      SUPABASE_PUBLISHABLE_KEY:key,COMPOR_TEST_NEXT_DIST_DIR:'.next-mare-local-e2e'},
  });
  let startup='';
  for(const pipe of [app.stdout,app.stderr])pipe.on('data',chunk=>{startup=(startup+chunk).slice(-2000);});
  t.after(()=>stopApp(app));
  await waitForApp({url:origin,child:app,signal:AbortSignal.timeout(30_000),diagnostics:()=>startup});
  const browser=await chromium.launch({executablePath:process.env.BROWSER_EXECUTABLE_PATH,args:['--no-sandbox']});
  t.after(()=>browser.close());
  const desktop={width:1440,height:980},mobile={width:390,height:844};
  const context=await browser.newContext({viewport:desktop,acceptDownloads:true});
  const page=await context.newPage(),tab=await context.newPage();
  await page.addInitScript(()=>{
    let start;
    document.addEventListener('click',event=>{
      if(event.target.closest('button, a[data-mare-export]')){
        start=performance.now();
        window.mareFeedbackMs=null;
      }
    },true);
    const observe=()=>new MutationObserver(()=>{
      if(start!==undefined&&document.querySelector('#mare-feedback span')?.textContent.includes('Aguarde a confirmação.')){
        window.mareFeedbackMs=performance.now()-start;
        start=undefined;
      }
    }).observe(document.body,{childList:true,subtree:true});
    document.addEventListener('DOMContentLoaded',observe,{once:true});
  });
  const signIn=async ctx=>{
    const result=await ctx.request.post(origin+'/auth/sign-in',{headers:{origin},form:{},maxRedirects:0});
    assert.equal(result.status(),303);
    const cookies=(await ctx.cookies(origin)).filter(cookie=>/^sb-127-auth-token(?:\.\d+)?$/.test(cookie.name)).sort((a,b)=>a.name.localeCompare(b.name));
    const raw=cookies.map(cookie=>cookie.value).join('');
    assert.ok(raw.startsWith('base64-'),'Cookie de sessão Supabase local ausente');
    const session=JSON.parse(Buffer.from(raw.slice(7),'base64url').toString('utf8'));
    assert.match(session.user.id,uuid);
    return {id:session.user.id,token:session.access_token};
  };
  const mcp=async token=>{
    const client=new Client({name:'Ateliê Maré local',version:'1.0.0'});
    await client.connect(new StreamableHTTPClientTransport(new URL(origin+'/api/mcp'),{requestInit:{headers:{Authorization:'Bearer '+token}}}));
    t.after(()=>client.close());
    return client;
  };
  const signOut=ctx=>ctx.request.post(origin+'/auth/sign-out',{headers:{origin}});
  const owner=await signIn(context);
  const client=await mcp(owner.token);
  const otherContext=await browser.newContext();
  const other=await signIn(otherContext),otherClient=await mcp(other.token);
  assert.notEqual(owner.id,other.id);
  const tool=(who,name,args)=>who.callTool({name,arguments:args});
  const scoped=async(who,command)=>(await tool(who,'campaign_direction',{command:{projectId,...command}})).structuredContent;
  const projectId=randomUUID(),pieceId=randomUUID();
  psql(`insert into public.projects(id,owner_id,title) values ('${projectId}','${owner.id}','Ateliê Maré — E2E'),(gen_random_uuid(),'${other.id}','Outro projeto — E2E')`);
  const workspace=`${origin}${appPath}?projectId=${projectId}`;
  const click=async(page,name)=>{
    await page.getByRole('button',{name,exact:true}).click();
    if(name!=='Baixar SVG com título editado')
      await page.locator('#mare-feedback[data-pending]').waitFor({state:'detached'});
  };
  const notice=(page,text)=>page.getByText(text,{exact:true}).waitFor();
  const command=(expectedVersion,action,commandId=randomUUID())=>({op:'review_contract',commandId,expectedVersion,facts,review:'approved',action});
  const screens=process.env.COMPOR_MARE_SCREENSHOTS;
  const timings={};
  const breakdown={};
  const responses=[];
  page.on('response',response=>{
    if(new URL(response.url()).pathname===appPath)responses.push(response);
  });
  const measure=async(name,step)=>{
    await page.evaluate(()=>{window.mareFeedbackMs=null;});
    const start=performance.now();
    const requestEpoch=performance.timeOrigin+start;
    const first=responses.length;
    const value=await step();
    timings[name]=Math.round(performance.now()-start);
    const observed=responses.slice(first).filter(response=>response.request().timing().startTime>=requestEpoch);
    const requests=observed.map(response=>response.request().timing())
      .filter(({requestStart,responseStart})=>requestStart>=0&&responseStart>=requestStart);
    const serverTiming=await Promise.all(observed.map(response=>response.headerValue('server-timing')));
    const totalFor=pattern=>{
      const durations=serverTiming.flatMap(header=>pattern.exec(header??'')?.slice(1)??[]);
      return durations.length?Math.round(durations.reduce((total,duration)=>total+Number(duration),0)):null;
    };
    const handlerTotal=totalFor(/workspace;dur=([\d.]+)/);
    breakdown[name]={
      elapsed:timings[name],
      maxRequestToHeaders:requests.length?Math.round(Math.max(...requests.map(
        ({requestStart,responseStart})=>responseStart-requestStart))):null,
      handlerTotal,
      outsideHandler:handlerTotal===null?null:Math.max(0,timings[name]-handlerTotal),
      svgBuild:totalFor(/svg;dur=([\d.]+)/),
      feedback:await page.evaluate(()=>window.mareFeedbackMs==null?null:Number(window.mareFeedbackMs.toFixed(1))),
    };
    return value;
  };
  const decoded=locator=>locator.evaluateAll(images=>Promise.all(images.map(image=>image.decode())));
  const screenshot=async(name,selector)=>{
    if(!screens)return;
    for(const [device,viewport] of Object.entries({desktop,mobile})){
      const directory=join(screens,device);
      await mkdir(directory,{recursive:true});
      await page.setViewportSize(viewport);
      const panel=page.locator(selector);
      await panel.scrollIntoViewIfNeeded();
      await decoded(panel.locator('img:visible'));
      // O main tem rolagem própria. Amplie só a altura da captura para incluir o painel inteiro.
      const extra=await panel.evaluate(async element=>{
        await document.fonts.ready;
        return Math.ceil(element.getBoundingClientRect().height)+32-element.closest('main').clientHeight;
      });
      if(extra>0)await page.setViewportSize({...viewport,height:viewport.height+extra});
      await panel.screenshot({path:join(directory,name+'.png')});
    }
    await page.setViewportSize(desktop);
  };

  await t.test('Web → MCP → Web compartilha a versão e a rota',async()=>{
    assert.equal((await page.goto(workspace)).status(),200);
    await measure('Destravar A/B/C',async()=>{
      await click(page,'Salvar rascunho');
      for(const name of ['A · Acolhimento frontal','B · Ofício frontal','C · Rejeitar premissa'])
        await page.getByRole('button',{name,exact:true}).waitFor();
    });
    await measure('Revisão do contrato',async()=>{
      await click(page,'Aprovar contrato');
      await page.getByRole('heading',{name:'Contrato criativo · aprovado'}).waitFor();
    });
    const initialProof=performance.now();
    assert.equal((await scoped(client,{op:'read'})).version,2);
    assert.equal((await scoped(client,command(2,{kind:'choose',choice:'A'}))).version,3);
    await measure('Retomar Web ← MCP',async()=>{
      await page.reload();await notice(page,'Mesa Aberta');
      await page.getByText('Histórico · últimas 30 revisões').click();
      await page.getByText('v3 · Aprovado · Mesa Aberta · Oficina para iniciantes').waitFor();
    });
    await decoded(page.locator('#provas img').first());
    timings['Primeiro protótipo útil']=Math.round(performance.now()-initialProof);
    await screenshot('01-curadoria','#referencias');
    await screenshot('02-soul','#soul');
    await screenshot('03-contrato','#contrato');
    await screenshot('04-rotas','#rotas');
    await screenshot('05-provas','#provas');
    await page.getByLabel('Proposta de título').selectOption(title);
    await measure('Prévia do título',async()=>{
      await click(page,'Prévia do agente simulado');
      await page.getByRole('button',{name:'Aplicar só o título'}).waitFor();
      await decoded(page.locator('#editar img'));
    });
    await screenshot('06-previa-titulo','#editar');
    await page.goto(workspace);
  });
  await t.test('duas abas e CAS rejeitam versão antiga',async()=>{
    await tab.goto(workspace);
    await measure('Registrar escolha',()=>click(page,'B · Ofício frontal'));
    await screenshot('05-materia-em-foco','#provas');
    await click(tab,'C · Rejeitar premissa');
    await notice(tab,'Outra aba alterou o projeto. Confira a versão atual antes de reaplicar.');
    assert.deepEqual(await scoped(client,command(3,{kind:'choose',choice:'C'})),{status:'conflict',currentVersion:4});
    assert.equal((await scoped(client,{op:'read'})).contract.workspace.choice,'B');
  });
  await t.test('recibo idempotente, reutilização divergente e timeout após despacho',async()=>{
    const edit=command(4,{kind:'choose',choice:'A'});
    const committed=await scoped(client,edit);
    assert.equal(committed.version,5);
    assert.deepEqual(await scoped(client,edit),committed);
    assert.equal((await scoped(client,{...edit,action:{kind:'choose',choice:'B'}})).status,'command_conflict');
    const sent=command(5,{kind:'title',title});
    loseCommand=sent.commandId;
    assert.deepEqual(await scoped(client,sent),{status:'unknown',retryAutomatically:false});
    loseCommand=undefined;
    assert.ok(dispatched,'Supabase confirmou HTTP 200 antes de perder a resposta');
    const receipt=await scoped(client,{op:'receipt',commandId:sent.commandId});
    assert.equal(receipt.version,6);assert.equal(receipt.contract.workspace.title,title);
    assert.deepEqual(await scoped(client,sent),receipt);
  });
  await t.test('R$ 190 e usuário de outro projeto são recusados',async()=>{
    const invalid=await tool(client,'campaign_direction',{command:{projectId,...command(6),facts:{...facts,price:'R$ 190'}}});
    assert.equal(invalid.isError,true);
    const direct=await context.request.post(workspace,{headers:{origin},form:{task:'apply',title:'R$ 190',version:'6',commandId:randomUUID()}});
    assert.equal(direct.status(),400);
    assert.equal((await scoped(client,{op:'read'})).version,6);
    assert.equal((await scoped(otherClient,{op:'read'})).status,'not_found');
    assert.equal((await otherContext.request.get(workspace)).status(),404);
  });
  await t.test('list_piece_versions preserva carrosséis legado e governado',async()=>{
    const frames=[1,2,3].map(position=>({id:randomUUID(),position,role:'Quadro',headline:'Argila',body:'',visualCue:'',assetId:null}));
    const legacy={headline:'Argila',price:'R$ 180',date:'',caption:'Ateliê Maré',captionOrigin:'user',format:'carousel',visualInvariants:'Aro inteiro',frames};
    const planned={...legacy,carouselPlan:{mode:'editorial_art',tokens:{light:'#FAF0E6'},slides:frames.map(({id})=>({frameId:id,layout:'framed_plate',alt:'Argila'}))}};
    // GET /api/pieces checks the render against the plan even when opening a different post.
    const planSha256=createHash('sha256').update(carouselPlanJson(carouselPlanFor(planned))).digest('hex');
    const governed={...planned,carouselRender:{planSha256,frames:frames.map(({id})=>({frameId:id,sha256:'b'.repeat(64),alt:'Argila'}))}};
    psql(`insert into public.piece_versions(project_id,piece_id,version,content) values ('${projectId}','${pieceId}',1,$seed$${JSON.stringify(legacy)}$seed$),('${projectId}','${pieceId}',2,$seed$${JSON.stringify(governed)}$seed$)`);
    const result=await tool(client,'list_piece_versions',{projectId,pieceId});
    assert.deepEqual(result.structuredContent?.versions?.map(row=>row.content),[legacy,governed]);
    const oldContent={headline:'Argila',price:'R$ 180',date:'',caption:'Ateliê Maré',captionOrigin:'user'};
    const save=await tool(client,'save_piece_version',{projectId,pieceId,expectedVersion:2,content:oldContent});
    assert.deepEqual(save.structuredContent,{status:'conflict',currentVersion:2,reason:'carousel_fields_required'});
    const unchanged=await tool(client,'list_piece_versions',{projectId,pieceId});
    assert.deepEqual(unchanged.structuredContent,result.structuredContent);
  });
  await t.test('Markdown, PNG e SVG: exportar, reabrir e editar só o título',async()=>{
    await page.reload();
    const started=performance.now();
    const exportAsset=(name,label)=>measure(label,async()=>{
      const [asset]=await Promise.all([
        page.waitForEvent('download'),page.getByRole('link',{name,exact:true}).first().click(),
      ]);
      return readFile(await asset.path());
    });
    assert.match((await exportAsset('Baixar contrato Markdown','Exportar Markdown')).toString(),/R\$ 180/);
    const png=await exportAsset('PNG plano','Exportar PNG');
    assert.equal(png.subarray(0,8).toString('hex'),'89504e470d0a1a0a');
    const svg=await exportAsset('SVG editável','Exportar SVG');
    await page.getByLabel('SVG exportado pelo Ateliê').setInputFiles({name:'atelie.svg',mimeType:'image/svg+xml',buffer:svg});
    await measure('Reabrir SVG',async()=>{
      await click(page,'Reabrir e conferir');
      await notice(page,'Título original: '+title);
      await decoded(page.locator('#editar img'));
    });
    const reopening=performance.now()-started;
    await screenshot('07-reabertura-svg','#editar');
    const editStarted=performance.now();
    await page.getByLabel('Novo título portátil').selectOption(facts.offer);
    const [download]=await measure('Até iniciar o download editado',()=>Promise.all([
      page.waitForEvent('download'),click(page,'Baixar SVG com título editado'),
    ]));
    const edited=await measure('Completar download editado',async()=>readFile(await download.path(),'utf8'));
    const withoutTitle=text=>text.replace(/<text id="titulo"[\s\S]*?<\/text>/,'TITLE');
    assert.match(edited,/data-title="Oficina para iniciantes"/);
    assert.equal(withoutTitle(edited),withoutTitle(svg.toString('utf8')));
    timings['Exportar, reabrir e editar sem perdas']=Math.round(reopening+performance.now()-editStarted);
    if(screens){
      await writeFile(join(screens,'atelie-mare-original.svg'),svg);
      await writeFile(join(screens,'atelie-mare-titulo-editado.svg'),edited);
    }
  });
  await t.test('feedback pendente, recuperação manual e exportação sem reenvio',async()=>{
    const version=await scoped(client,{op:'read'});
    const selected=facts.offer;
    const select=page.getByLabel('Proposta de título');
    await select.selectOption(selected);
    await page.getByRole('link',{name:'Rotas',exact:true}).click();
    await page.goBack();
    assert.equal(await select.inputValue(),selected);
    await click(page,'Prévia do agente simulado');
    let dispatched=0, release;
    const pause=new Promise(resolve=>{release=resolve;});
    const fail=async route=>{
      if(route.request().method()!=='POST')return route.continue();
      dispatched++;
      await pause;
      await route.abort('failed');
    };
    const workspaceRequest=url=>url.pathname===appPath;
    await page.route(workspaceRequest,fail);
    const apply=page.getByRole('button',{name:'Aplicar só o título'});
    await apply.click();
    await notice(page,'Aplicar só o título… Aguarde a confirmação.');
    await apply.click();
    release();
    await page.getByRole('button',{name:'Consultar versão'}).waitFor();
    assert.equal(await select.inputValue(),selected);
    assert.equal(await page.locator('main').getAttribute('data-mare-version'),String(version.version));
    await apply.click();
    assert.equal(dispatched,1);
    await page.unroute(workspaceRequest,fail);
    await click(page,'Consultar versão');
    await notice(page,'Sem recibo para essa alteração. Confira a versão atual antes de decidir.');
    assert.equal(await select.inputValue(),selected);
    assert.deepEqual(await scoped(client,{op:'read'}),version);
    const [download]=await Promise.all([
      page.waitForEvent('download'),page.getByRole('link',{name:'SVG editável',exact:true}).first().click(),
    ]);
    assert.match((await readFile(await download.path(),'utf8')),/<text id="titulo"/);
    assert.notEqual(await page.evaluate(()=>window.mareFeedbackMs),null);
    await click(page,'Prévia do agente simulado');
    await measure('Atualizar só o título',async()=>{
      await click(page,'Aplicar só o título');
      await notice(page,'Versão '+(version.version+1)+' confirmada.');
    });
    const updated=await scoped(client,{op:'read'});
    assert.equal(updated.version,version.version+1);
    assert.deepEqual(updated.contract,{
      ...version.contract,workspace:{...version.contract.workspace,title:selected,undoTitle:title},
    });
  });
  await t.test('aceite humano por variante fica na revisão aprovada e o MCP apenas o lê',async()=>{
    const {version}=await scoped(client,{op:'read'});
    const approvals=version=>scoped(client,{op:'approvals',version});
    const label='Aprovar cartaz 01';
    const poster=page.getByRole('button',{name:label,exact:true});
    assert.equal(await poster.getAttribute('aria-pressed'),'false');
    const forbidden=await tool(client,'campaign_direction',{command:{
      projectId,op:'approve_variant',expectedVersion:version,proof:'poster1',
    }});
    assert.equal(forbidden.isError,true);
    assert.deepEqual((await approvals(version)).proofs,[]);
    await click(page,label);
    assert.equal(await poster.getAttribute('aria-pressed'),'true');
    assert.deepEqual(await approvals(version),{status:'approvals',projectId,version,proofs:['poster1']});
    assert.equal((await scoped(otherClient,{op:'approvals',version})).status,'not_found');
    await click(page,'B · Ofício frontal');
    assert.equal(await poster.getAttribute('aria-pressed'),'false');
    assert.deepEqual((await approvals(version+1)).proofs,[]);
    assert.deepEqual((await approvals(version)).proofs,['poster1']);
  });
  await t.test('resposta perdida após gravação recupera o recibo sem reenviar o comando',async()=>{
    const {version}=await scoped(client,{op:'read'});
    const workspaceRequest=url=>url.pathname===appPath;
    const sent=[];
    const loseAfterCommit=async route=>{
      const request=route.request();
      if(request.method()!=='POST')return route.continue();
      const body=new URLSearchParams(request.postData());
      if(body.get('task')!=='A')return route.continue();
      sent.push(body.get('commandId'));
      if(sent.length===1)await route.fetch({maxRedirects:0});
      await route.abort('failed');
    };
    await page.route(workspaceRequest,loseAfterCommit);
    try{
      await click(page,'A · Acolhimento frontal');
      await page.getByRole('button',{name:'Consultar versão'}).waitFor();
      assert.equal(await page.locator('main').getAttribute('data-mare-version'),String(version));
      const receipt=await scoped(client,{op:'receipt',commandId:sent[0]});
      assert.equal(receipt.version,version+1);
      assert.equal(receipt.contract.workspace.choice,'A');
      await click(page,'Consultar versão');
      await notice(page,'Comando confirmado na v'+receipt.version+'.');
      assert.equal(await page.locator('main').getAttribute('data-mare-version'),String(receipt.version));
      assert.equal(sent.length,1);
    }finally{await page.unroute(workspaceRequest,loseAfterCommit);}
  });
  await t.test('a mídia da exploração acompanha a revisão nos dois downloads e na edição portátil',async()=>{
    const store=createExplorationImageStore({service:status.API_URL,key});
    const generate=async(_actor,_key,color)=>sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="1080" height="750">
      <defs><linearGradient id="glaze"><stop stop-color="#142132"/><stop offset=".5" stop-color="${color}"/><stop offset="1" stop-color="#142132"/></linearGradient></defs>
      <rect width="1080" height="750" fill="#edd4ac"/><path d="M0 480L1080 330V750H0Z" fill="#d8ac7e"/>
      <ellipse cx="610" cy="600" rx="306" ry="45" fill="#583c32" opacity=".4"/>
      <path d="M419 138Q468 217 357 280C246 348 313 540 406 600Q540 650 674 600C767 540 834 348 723 280Q612 217 661 138Z" fill="url(#glaze)"/>
      <ellipse cx="540" cy="138" rx="121" ry="33" fill="#241c23" stroke="${color}" stroke-width="12"/>
      </svg>`)).png().toBuffer();
    const route=createExplorationImageRoute({appOrigin:origin,store,generate,
      resolveActor:async()=>({userId:owner.id,token:owner.token}),ownsProject:async(_,id)=>id===projectId});
    const ids=[randomUUID(),randomUUID()];
    for(const [index,prompt] of ['#2266ff','#38cc77'].entries()){
      const response=await route.post(new Request(origin+'/api/studio/explorations',{method:'POST',
        headers:{origin,'Content-Type':'application/json','x-compor-openai-key':'sk-'+randomUUID()},
        body:JSON.stringify({projectId,requestId:ids[index],prompt})}));
      assert.equal((await response.json()).status,'completed');
    }
    const choose=async(target,ordinal)=>{
      await target.goto(workspace);
      await target.getByText('Escolher imagem da Exploração').click();
      await decoded(target.locator('#provas details img'));
      if(ordinal===1)await screenshot('08-escolha','#provas');
      await click(target,'Usar imagem · '+ordinal);
      const current=await scoped(client,{op:'proof'});
      assert.equal(current.contract.workspace.imageId,ids[ordinal-1]);
      return current.version;
    };
    const example=await (await page.request.get(new URL(await page.getByRole('link',{name:'SVG editável'}).first().getAttribute('href'),origin).href)).body();
    const first=await choose(page,1);
    const checkRevision=async version=>{
      await notice(page,'Contrato aprovado · Mesa Aberta · v'+version);
      const proofCards=page.locator('#provas .variant-status');
      assert.deepEqual(await proofCards.allTextContents(),Array(3).fill('Aprovação pendente'));
      for(const label of await page.locator('#provas figcaption strong').allTextContents())
        assert.ok(label.endsWith(' · v'+version));
    };
    await checkRevision(first);
    await screenshot('08-imagem','#provas');
    assert.equal(await choose(tab,2),first+1);
    await page.bringToFront();
    const download=async(target,name)=>{
      const [file]=await Promise.all([target.waitForEvent('download'),target.getByRole('link',{name,exact:true}).first().click()]);
      return readFile(await file.path());
    };
    const png=await download(page,'PNG plano'),svg=await download(page,'SVG editável');
    const check=async(bytes,channel)=>{
      const pixel=await sharp(bytes).extract({left:540,top:645,width:1,height:1}).removeAlpha().raw().toBuffer();
      assert.ok(pixel[channel]>185, 'cor da imagem escolhida: '+pixel.toString('hex'));
    };
    await check(png,2);
    await check(svg,2);
    assert.ok(svg.includes('data-version="'+first+'"'));
    assert.ok(svg.includes('xlink:href="data:image/jpeg;base64,'));
    await tab.bringToFront();
    const nextPng=await download(tab,'PNG plano'),nextSvg=await download(tab,'SVG editável');
    await check(nextPng,1);
    await check(nextSvg,1);
    assert.ok(nextSvg.includes('data-version="'+(first+1)+'"'));
    await page.bringToFront();
    await page.reload();
    await checkRevision(first+1);
    await screenshot('08-segunda','#provas');
    await notice(page,'Guarde o SVG original. O Compor não reabre cópias editadas em outro programa.');
    const reopen=async(buffer,name='prova.svg')=>{
      await page.getByLabel('SVG exportado pelo Ateliê').setInputFiles({name,mimeType:'image/svg+xml',buffer});
      await click(page,'Reabrir e conferir');
    };
    await reopen(example,'exemplo.svg');
    const heading=page.locator('#editar h3').last();
    const previous=await heading.textContent();
    assert.match(previous,/^SVG reaberto .*sem versão registrada$/);
    const image=page.getByAltText('Prova portátil reaberta');
    await decoded(image);
    const src=await image.getAttribute('src');
    unavailableImage=ids[0];
    try{
      const [failure]=await Promise.all([
        page.waitForResponse(r=>r.request().method()==='POST'&&r.url().includes(appPath)),
        reopen(svg,'cartaz.svg'),
      ]);
      assert.equal(failure.status(),503);
      await screenshot('10-indisponivel','#editar');
      assert.equal(await heading.textContent(),previous.replace('SVG reaberto','Prévia anterior'));
      assert.equal(await image.getAttribute('src'),src);
      assert.equal(await page.locator('#editar button[value=portable]').innerText(),
        'Baixar SVG da prévia anterior com título editado');
      assert.equal(await page.locator('#editar [role=alert]').innerText(),
        'Não foi possível abrir “cartaz.svg”. A imagem necessária para conferir o SVG está indisponível.');
    }finally{unavailableImage=undefined;}
    await reopen(svg);
    assert.equal(await page.locator('#editar [role=alert]:visible').count(),0);
    await page.getByLabel('Novo título portátil').selectOption({index:0});
    await notice(page,'Projeto atual · v'+(first+1));
    await notice(page,'SVG reaberto · Cartaz 01 · Mesa Aberta · v'+first);
    await screenshot('09-original','#editar');
    const [edited]=await Promise.all([page.waitForEvent('download'),page.getByRole('button',{name:'Baixar cópia da v'+first+' com novo título',exact:true}).click()]);
    const portable=await readFile(await edited.path());
    await check(portable,2);
    assert.equal((await scoped(client,{op:'read'})).version,first+1);
    for(const version of [first,first+1])assert.deepEqual((await scoped(client,{op:'approvals',version})).proofs,[]);
    const unchanged=file=>file.toString().replace(/<text id="titulo"[\s\S]*?<\/text>/,'TITLE');
    assert.notEqual(svg.toString(),portable.toString());
    assert.equal(unchanged(portable),unchanged(svg));
    await reopen(Buffer.from(svg.toString().replace('R$ 180','R$ 190')));
    await notice(page,'SVG não reconhecido. Nenhum arquivo ou contrato foi alterado.');
    if(screens){
      await writeFile(join(screens,'fonte.png'),await generate(null,null,'#2266ff'));
      await writeFile(join(screens,'cartaz.png'),png);
      await writeFile(join(screens,'cartaz.svg'),svg);
      await writeFile(join(screens,'editado.svg'),portable);
      await writeFile(join(screens,'segunda-aba.png'),nextPng);
      await writeFile(join(screens,'segunda-aba.svg'),nextSvg);
    }
  });
  await t.test('o projeto com carrosséis retoma o post do link após falha de leitura e preserva o rascunho',async()=>{
    const story=await context.newPage();
    try{
      const remote=randomUUID(),link=origin+'/projetos/'+projectId+'/posts/'+remote;
      const created=await context.request.post(origin+'/api/posts',{headers:{origin},data:{projectId,pieceId:remote,name:'Oficina auditada'}});
      assert.ok(created.ok());
      const unexpected=[];
      story.on('request',request=>{
        const path=new URL(request.url()).pathname;
        if(request.method()==='POST'&&['/api/posts','/api/studio/chat','/api/images'].includes(path))unexpected.push(path);
      });
      let offline=true;
      await story.route('**/api/pieces?*',route=>offline?route.fulfill({status:503,json:{error:'unavailable'}}):route.continue());
      const button=name=>story.getByRole('button',{name,exact:true});
      const text=story.getByRole('textbox',{name:'O que você quer criar?',exact:true});
      await story.goto(link);
      await button('Tentar novamente').waitFor();
      assert.equal(story.url(),link);
      offline=false;
      const recovered=story.waitForResponse(response=>new URL(response.url()).pathname==='/api/pieces');
      await button('Tentar novamente').click();
      const response=await recovered;
      assert.equal(response.status(),200);
      assert.equal((await response.json()).versions.filter(item=>item.piece_id===pieceId).length,2);
      await text.waitFor();
      assert.equal(story.url(),link);
      await story.getByText(/^Sem histórico local/).waitFor();
      await button('Posts do projeto').click();
      await button('Criar novo post').click();
      await text.fill('Rascunho com argila e torno');
      await story.waitForURL(url=>url.pathname.includes('/posts/')&&url.href!==link);
      const local=story.url();
      await button('Todos os projetos').click();
      await story.getByRole('button',{name:/Ateliê Maré — E2E.*Abrir projeto/}).click();
      await story.waitForURL(local);
      assert.equal(await text.inputValue(),'Rascunho com argila e torno');
      await story.setViewportSize(mobile);
      await story.reload();
      assert.equal(await text.inputValue(),'Rascunho com argila e torno');
      assert.equal(story.url(),local);
      assert.deepEqual(unexpected,[]);
    }finally{await story.close();}
  });
  await t.test('troca de conta e revogação do token antigo',async()=>{
    assert.ok((await signOut(context)).ok());
    const response=await fetch(origin+'/api/mcp',{method:'POST',headers:{Authorization:'Bearer '+owner.token,
      'Content-Type':'application/json',Accept:'application/json, text/event-stream'},body:JSON.stringify({
      jsonrpc:'2.0',id:87,method:'tools/call',params:{name:'campaign_direction',arguments:{command:{op:'read',projectId}}},
    })});
    if(response.status!==401){
      assert.equal(response.status,200);
      assert.equal((await response.json()).result.structuredContent.status,'revoked');
    }
    const newAccount=await signIn(context);
    assert.notEqual(newAccount.id,owner.id);
    assert.equal((await page.goto(workspace)).status(),404);
  });
  const baseline={viewport:desktop,timingsMs:timings,breakdownMs:breakdown};
  t.diagnostic(`Linha de base (uma execução local, ms): ${JSON.stringify(baseline)}`);
  if(screens)await writeFile(join(screens,'baseline.json'),JSON.stringify(baseline,null,2)+'\n');
});
