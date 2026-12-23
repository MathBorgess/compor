import test from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {once} from 'node:events';
import {mkdir,readFile} from 'node:fs/promises';
import {Readable} from 'node:stream';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {chromium} from 'playwright-core';
import sharp from 'sharp';
import {atelieMareWorkspace} from '../lib/atelie-mare-workspace.ts';
import {ateliePng,atelieSvg,reopenAtelieSvg} from '../lib/atelie-mare-proof.ts';

const projectId='11111111-1111-4111-8111-111111111111';
const baseline='Oficina para iniciantes', title='Comece pela argila';
const browserPath=process.env.BROWSER_EXECUTABLE_PATH;
const evidence=process.env.COMPOR_MARE_SCREENSHOTS;

test('provas: cartazes variam só na cor; edição SVG mantém o raster e os fatos', async()=>{
  const [one,two,banner,edited]=await Promise.all(
    [['poster1',baseline],['poster2',baseline],['banner',baseline],['poster1',title]].map(([proof,heading])=>atelieSvg('A',heading,proof)));
  assert.equal(one.replaceAll('#a1442f','#375c54'),two);
  const data=svg=>/href="data:image\/jpeg;base64,([^"]+)"/.exec(svg)?.[1];
  const font=await readFile(new URL('../public/studio/dm-sans-bold.ttf',import.meta.url));
  assert.ok(one.includes(`base64,${font.toString('base64')}) format("truetype");font-weight:700`));
  assert.match(one,/<g font-family="DM Sans"/);
  assert.ok(data(one));
  assert.equal(data(one),data(banner));
  assert.match(one,/xMidYMid meet/);
  assert.match(banner,/xMidYMid slice/);
  assert.equal(edited.replace(/<text id="titulo"[\s\S]*?<\/text>/,'TITLE'),one.replace(/<text id="titulo"[\s\S]*?<\/text>/,'TITLE'));
  assert.deepEqual(await reopenAtelieSvg(edited),{choice:'A',title,proof:'poster1'});
  assert.equal(await reopenAtelieSvg(edited.replace('R$ 180','R$ 190')),null);
  const rasters=await Promise.all(['poster1','poster2'].map(async proof=>
    sharp(await ateliePng('A',baseline,proof)).removeAlpha().raw().toBuffer({resolveWithObject:true})));
  assert.deepEqual(rasters[0].info,rasters[1].info);
  const {width,height,channels}=rasters[0].info;
  assert.deepEqual([width,height,channels],[1080,1350,3]);
  let changed=0;
  for(let i=0;i<rasters[0].data.length;i+=3){
    if(rasters[0].data[i]===rasters[1].data[i]&&rasters[0].data[i+1]===rasters[1].data[i+1]&&rasters[0].data[i+2]===rasters[1].data[i+2])continue;
    changed++;
    const y=Math.floor(i/(width*3)),x=(i/3)%width;
    assert.ok(y<13||(y>1170&&y<1240&&x<330),`pixel fora do destaque: ${x},${y}`);
  }
  assert.ok(changed>1080*13);
  console.log(`Diff: ${changed} pixels mudaram só na barra e no preço; 0 fora das áreas de destaque.`);
  const glyphMetrics=(left,top,right,bottom,isInk)=>{
    let min=right,max=left,ink=0;
    for(let y=top;y<bottom;y++)for(let x=left;x<right;x++)if(isInk(x,y)){
      min=Math.min(min,x);max=Math.max(max,x);ink++;
    }
    assert.ok(ink>0);
    return {width:max-min+1,ink};
  };
  const rasterMetrics=(left,top,right,bottom,color)=>glyphMetrics(left,top,right,bottom,(x,y)=>{
    const i=(y*width+x)*channels;
    return color.every((value,n)=>rasters[0].data[i+n]===value);
  });
  const fontMetrics=async(text,size,weight)=>{
    const fontfile=fileURLToPath(new URL(`../public/studio/dm-sans-${weight}.ttf`,import.meta.url));
    const font=`DM Sans${weight==='bold'?' Bold':''} ${size}`;
    const {data,info}=await sharp({text:{text,font,fontfile,dpi:72,rgba:true}}).raw().toBuffer({resolveWithObject:true});
    return glyphMetrics(0,0,info.width,info.height,(x,y)=>data[(y*info.width+x)*4+3]===255);
  };
  for(const [caption,size,actual] of [[baseline,57,rasterMetrics(70,125,1016,210,[48,35,30])],['R$ 180',47,rasterMetrics(70,1170,350,1240,[161,68,47])]]){
    const bold=await fontMetrics(caption,size,'bold'),regular=await fontMetrics(caption,size,'regular');
    // No preço, o peso altera a área opaca mesmo quando a largura difere por apenas um pixel.
    assert.ok(Math.abs(actual.width-bold.width)<=3,caption);
    assert.ok(Math.abs(actual.ink-bold.ink)<bold.ink*.05,caption);
    assert.ok(actual.ink>regular.ink*1.15,`Controle negativo DM Sans regular: ${caption}`);
  }
});

test('designer percorre Ateliê Maré, edita e reabre a prova no Chromium', {skip:!browserPath,timeout:60000},async t=>{
  const revisions=[],approvals=new Map(),receipts=new Map();
  let soul=null,variantWrites=0;
  const store={async execute(_context,input){
    const latest=revisions.at(-1);
    if(input.op==='read')return latest?{status:'found',...latest}:{status:'absent'};
    if(input.op==='history')return {status:'history',projectId,revisions:[...revisions].reverse().slice(0,30).map(({version,contract})=>({version,contract}))};
    if(input.op==='receipt')return receipts.get(input.commandId)??{status:'absent'};
    if(input.op==='proof'||input.op==='approvals'||input.op==='approve_variant'){
      const requested=input.op==='approve_variant'?input.expectedVersion:input.version;
      if(input.op==='approve_variant'&&requested!==latest?.version)return {status:'conflict',currentVersion:revisions.length};
      const proof=revisions.findLast(({version,contract})=>(requested===undefined||version===requested)&&
        contract.review==='approved'&&['A','B'].includes(contract.workspace?.choice));
      if(!proof)return {status:input.op==='approve_variant'?'invalid':'absent'};
      if(input.op==='proof')return {status:'found',...proof};
      const {version}=proof,approved=approvals.get(version)??new Set();
      if(input.op==='approvals')return {status:'approvals',projectId,version,proofs:[...approved].sort()};
      variantWrites++;
      approved.add(input.proof);
      approvals.set(version,approved);
      return {status:'approved_variant',projectId,version,proof:input.proof};
    }
    if(input.op!=='review_contract')return {status:'invalid'};
    if(receipts.has(input.commandId))return receipts.get(input.commandId);
    if(input.expectedVersion!==revisions.length)return {status:'conflict',currentVersion:revisions.length};
    const workspace={choice:'C',title:baseline,font:'suggested',undoTitle:null,...latest?.contract.workspace};
    const action=input.action;
    if(action?.kind==='choose')workspace.choice=action.choice;
    if(action?.kind==='font')workspace.font=action.status;
    if(action?.kind==='title'){workspace.undoTitle=workspace.title;workspace.title=action.title;}
    if(action?.kind==='undo'){workspace.title=workspace.undoTitle;workspace.undoTitle=null;}
    const next={version:revisions.length+1,projectId,contract:{facts:input.facts,review:input.review,workspace,
      omissions:['date','time','location','spots'],conflicts:{hierarchyDate:'omit_date',counterexampleCrop:'preserve_rim'}}};
    revisions.push(next);
    const receipt={status:'applied',commandId:input.commandId,...next};
    receipts.set(input.commandId,receipt);
    return receipt;
  }};
  const server=createServer(async(req,res)=>{
    try{
      if(req.url.startsWith('/studio/')){
        const allowed=/^\/studio\/(dm-sans-(regular|bold)\.ttf|DM-Sans-OFL\.txt|brand-symbol\.svg)$/.exec(req.url);
        if(!allowed){res.writeHead(404).end();return;}
        if(allowed[1]==='brand-symbol.svg')res.setHeader('Content-Type','image/svg+xml');
        res.end(await readFile(new URL('../public/studio/'+allowed[1],import.meta.url)));return;
      }
      const output=await handler(new Request(origin+req.url,{method:req.method,headers:req.headers,
        ...(req.method==='POST'?{body:Readable.toWeb(req),duplex:'half'}:{})}));
      res.writeHead(output.status,Object.fromEntries(output.headers));
      res.end(Buffer.from(await output.arrayBuffer()));
    }catch{res.writeHead(500).end();}
  });
  server.listen(0,'127.0.0.1');await once(server,'listening');
  t.after(()=>new Promise(resolve=>{server.close(resolve);server.closeAllConnections();}));
  const origin=`http://127.0.0.1:${server.address().port}`;
  const handler=atelieMareWorkspace({appOrigin:origin,resolveActor:async()=>({userId:'owner',token:'fixture'}),store,
    soul:{async read(){return soul;},async write(_actor,value){soul=value;}}});
  const browser=await chromium.launch({executablePath:browserPath,args:['--no-sandbox']});
  t.after(()=>browser.close());
  const context=await browser.newContext({viewport:{width:1280,height:1000},acceptDownloads:true});
  const page=await context.newPage();
  const workspaceUrl=origin+'/api/studio/campaign-direction-state?projectId='+projectId;
  const open=()=>page.goto(workspaceUrl);
  const click=async(name,tab=page)=>{
    await tab.getByRole('button',{name,exact:true}).click();
    if(name!=='Baixar SVG com título editado')
      await tab.locator('#mare-feedback[data-pending]').waitFor({state:'detached'});
  };
  const visible=async text=>page.getByText(text,{exact:true}).waitFor();
  const variantNames=['Aprovar cartaz 01','Aprovar cartaz 02','Aprovar banner'];
  const assertApprovals=async count=>{
    const statuses=await page.locator('#provas .variant-status').allTextContents();
    assert.deepEqual([...(approvals.get(revisions.length)??[])],['poster1','poster2','banner'].slice(0,count));
    assert.equal(statuses.length,variantNames.length);
    for(const [index,name] of variantNames.entries()){
      const button=page.getByRole('button',{name,exact:true});
      assert.equal(await button.getAttribute('aria-pressed'),String(index<count),name);
      assert.equal(await button.isDisabled(),index<count,name);
      assert.equal(statuses[index].trim(),index<count?'Peça aprovada':'Aprovação pendente',name);
    }
  };
  const assertFeedbackVisible=async section=>{
    const desktop=page.viewportSize();
    for(const viewport of [desktop,{width:390,height:844}]){
      await page.setViewportSize(viewport);
      const panel=page.locator('#'+section);
      await panel.evaluate(element=>element.scrollIntoView({block:'center'}));
      const feedback=page.locator('body > main + #mare-feedback[role="status"]'),main=page.locator('main');
      const message=feedback.locator('span').first();
      assert.notEqual((await message.textContent()).trim(),'');
      const box=await main.boundingBox(),bar=await feedback.boundingBox(),text=await message.boundingBox();
      const location=`#${section}, ${viewport.width}px`;
      assert.ok(bar.height>0&&bar.y>=box.y+box.height&&bar.y+bar.height<=viewport.height,location);
      assert.ok(text.height>0&&text.y>=bar.y&&text.y+text.height<=viewport.height,location);
      assert.ok(text.x>=0&&text.x+text.width<=viewport.width,location);
      assert.ok(await main.evaluate(el=>el.scrollWidth<=el.clientWidth),location);
      if(await page.locator('#mare-recover').isVisible()){
        const recover=await page.locator('#mare-recover').boundingBox();
        assert.ok(recover.y>=bar.y&&recover.y+recover.height<=viewport.height,location);
        if(evidence)await page.screenshot({path:join(evidence,`feedback-${viewport.width}.png`)});
      }
    }
    await page.setViewportSize(desktop);
  };
  const shot=async(section,name)=>{
    if(!evidence)return;
    await mkdir(evidence,{recursive:true});
    const element=page.locator('#'+section);
    await element.scrollIntoViewIfNeeded();
    await element.locator('img').evaluateAll(images=>Promise.all(images.map(image=>image.decode())));
    const viewport=page.viewportSize(),size=await element.boundingBox();
    if(size.height>viewport.height-150)await page.setViewportSize({...viewport,height:Math.ceil(size.height)+150});
    await element.screenshot({path:join(evidence,name+'.png')});
    await page.setViewportSize(viewport);
  };
  await open();
  await visible('Nunca cortar o aro.');
  await shot('referencias','01-curadoria');
  await click('Começar manualmente');
  const preferences=page.getByLabel('Preferências pessoais');
  await preferences.fill('Gosto de textura tátil.');
  await page.route(workspaceUrl,async route=>{
    const response=await route.fetch();
    await preferences.fill('Gosto de textura tátil e luz natural.');
    await route.fulfill({response});
  },{times:1});
  await click('Salvar edição manual');
  assert.equal(soul.text,'Gosto de textura tátil.');
  assert.equal(await preferences.inputValue(),'Gosto de textura tátil e luz natural.');
  await page.route(workspaceUrl,route=>route.abort('failed'),{times:1});
  await click('Salvar edição manual');
  await click('Consultar versão');
  assert.equal(await preferences.inputValue(),'Gosto de textura tátil e luz natural.');
  await page.locator('#soul details summary').click();
  assert.equal(await page.locator('#soul details p').textContent(),soul.text);
  await click('Ativar SOUL');
  await visible('SOUL pessoal · ativo');
  await shot('soul','02-soul');
  await click('Salvar rascunho');await click('Aprovar contrato');
  await shot('contrato','03-contrato');
  await click('Selecionar DM Sans');await click('Conferi a OFL · liberar para uso');
  await click('B · Ofício frontal');
  await visible('Matéria em Foco');
  await assertFeedbackVisible('rotas');
  await assertApprovals(0);
  await page.route(workspaceUrl,async route=>{
    const response=await route.fetch({maxRedirects:0});
    assert.equal(response.status(),303);
    await route.abort('failed');
  },{times:1});
  await click(variantNames[0]);
  assert.ok(await page.locator('#mare-recover').isVisible());
  await assertFeedbackVisible('provas');
  await click('Consultar versão');
  assert.equal(await page.locator('#mare-feedback span').textContent(),`Peça aprovada na v${revisions.length}.`);
  assert.equal(variantWrites,1);
  await assertApprovals(1);
  const selectedRoute=page.locator('#route-choices [aria-pressed=true]');
  assert.equal(await selectedRoute.getAttribute('value'),'B');
  assert.equal(await selectedRoute.getByText('Selecionada').count(),1);
  assert.equal(await page.locator('#route-choices article[data-selected]').count(),1);
  assert.equal(await page.getByRole('link',{name:'Avançar para provas (05)'}).getAttribute('href'),'#provas');
  await click('C · Rejeitar premissa');
  await visible('Sem rota ativa · C rejeita a premissa e suspende as provas.');
  assert.equal(await selectedRoute.getAttribute('value'),'C');
  assert.equal(await page.locator('[data-mare-export], [data-mare-proof], .variant-status').count(),0);
  assert.equal((await page.request.get(workspaceUrl+'&asset=poster1-svg&version='+revisions.length)).status(),404);
  await page.getByText('Histórico · últimas 30 revisões',{exact:true}).click();
  await click('Retomar Matéria em Foco');
  await visible('Matéria em Foco');
  assert.equal(revisions.at(-1).contract.review,'approved');
  await assertApprovals(0);
  await click('A · Acolhimento frontal');
  await page.getByText('Histórico · últimas 30 revisões',{exact:true}).click();
  await shot('rotas','04-rotas');
  await assertFeedbackVisible('provas');
  const proofRevision=revisions.length;
  for(const [index,name] of variantNames.entries()){
    await click(name);
    await assertApprovals(index+1);
    assert.equal(revisions.length,proofRevision);
  }
  await page.reload();
  await assertApprovals(3);
  await shot('provas','05-provas');
  await page.getByLabel('Proposta de título').selectOption(title);
  await click('Prévia do agente simulado');
  await visible('Antes e depois · somente o título');
  await shot('editar','06-edicao');
  await click('Aplicar só o título');
  assert.equal(revisions.at(-1).contract.workspace.title,title);
  await assertApprovals(0);
  await click('Desfazer só o título');assert.equal(revisions.at(-1).contract.workspace.title,baseline);
  await assertApprovals(0);
  const exportLink=page.getByRole('link',{name:'SVG editável',exact:true}).first();
  const original=await (await page.request.get(new URL(await exportLink.getAttribute('href'),origin).href)).body();
  const svgPage=await page.context().newPage();
  await svgPage.goto('data:image/svg+xml;base64,'+original.toString('base64'));
  assert.deepEqual(await svgPage.evaluate(async()=>{
    const faces=await document.fonts.load('700 57px "DM Sans"');
    const title=document.querySelector('#titulo');
    const embedded=title.getBBox().width;
    title.setAttribute('font-family','monospace');
    return [faces.map(face=>face.status),embedded!==title.getBBox().width];
  }),[['loaded'],true]);
  await svgPage.close();
  await page.getByLabel('SVG exportado pelo Ateliê').setInputFiles({name:'atelie.svg',mimeType:'image/svg+xml',buffer:original});
  await click('Reabrir e conferir');await visible('Título original: Oficina para iniciantes');
  await assertFeedbackVisible('editar');
  await shot('editar','07-reabertura-svg');
  const upload=page.getByLabel('SVG exportado pelo Ateliê');
  const failedName='outra <prova>.svg';
  await upload.setInputFiles({name:failedName,mimeType:'image/svg+xml',buffer:original});
  await page.route(workspaceUrl,route=>route.fulfill({status:503}),{times:1});
  await click('Reabrir e conferir');
  assert.equal(await page.locator('#editar [role=alert]').textContent(),
    'Não foi possível abrir “'+failedName+'”. Tente novamente.');
  assert.equal(await page.getByRole('heading',{name:/^Prévia anterior ·/}).count(),1);
  assert.equal(await page.getByRole('heading',{name:/^SVG reaberto ·/}).count(),0);
  const portable=page.locator('#editar button[value=portable]');
  assert.equal(await portable.innerText(),'Baixar SVG da prévia anterior com título editado');
  await click('Reabrir e conferir');
  assert.equal(await portable.innerText(),'Baixar SVG com título editado');
  assert.equal(await page.locator('#editar [role=alert]:visible').count(),0);
  assert.equal(await page.getByRole('heading',{name:/^SVG reaberto ·/}).count(),1);
  await page.getByLabel('Novo título portátil').selectOption(title);
  const [download]=await Promise.all([page.waitForEvent('download'),click('Baixar SVG com título editado')]);
  assert.deepEqual(await reopenAtelieSvg(await readFile(await download.path(),'utf8')),{choice:'A',title,proof:'poster1'});
  const markdown=await (await page.request.get(new URL(await page.getByRole('link',{name:'Baixar contrato Markdown'}).getAttribute('href'),origin).href)).text();
  assert.match(markdown,/R\$ 180/);assert.doesNotMatch(markdown,/Gosto de textura/);
  const approvedVersion=revisions.at(-1).version;
  const exportLinks=async(tab,version)=>{
    const links=new Map();
    for(const asset of ['poster1-svg','poster1-png','markdown']){
      const link=tab.locator(`a[data-mare-export][href*="asset=${asset}"]`);
      const url=new URL(await link.getAttribute('href'),origin);
      assert.equal(url.searchParams.get('version'),String(version),asset);
      links.set(asset,url.href);
    }
    return links;
  };
  const fetchAsset=async url=>{
    const response=await page.request.get(url);
    assert.equal(response.status(),200,url);
    return response.body();
  };
  const links=await exportLinks(page,approvedVersion);
  const previewUrl=new URL(await page.locator('#provas img').first().getAttribute('src'),origin);
  assert.equal(previewUrl.searchParams.get('version'),String(approvedVersion));
  assert.ok((await fetchAsset(previewUrl.href)).equals(original),'prévia idêntica ao SVG exportado');
  for(const [asset,url] of links){
    assert.equal((await page.request.get(url+'&version='+approvedVersion)).status(),404,asset);
  }
  const expected=new Map([['poster1-svg',original],['poster1-png',await ateliePng('A',baseline,'poster1')],['markdown',Buffer.from(markdown)]]);
  await click('Reabrir como rascunho');
  const draftVersion=revisions.at(-1).version;
  assert.equal(draftVersion,approvedVersion+1);
  for(const [asset,url] of links){
    assert.ok((await fetchAsset(url)).equals(expected.get(asset)),asset);
    for(const suffix of ['', '&version=0', '&version='+draftVersion,'&version='+approvedVersion+'x']){
      const invalid=workspaceUrl+'&asset='+asset+suffix;
      assert.equal((await page.request.get(invalid)).status(),404,invalid);
    }
  }
  assert.match(markdown,new RegExp('aprovado · v'+approvedVersion));
  await visible('Exportações do contrato aprovado · v'+approvedVersion+'.');
  assert.equal(await page.getByRole('button',{name:'Aplicar só o título'}).count(),0);
  await page.getByLabel('SVG exportado pelo Ateliê').setInputFiles({name:'atelie.svg',mimeType:'image/svg+xml',buffer:original});
  await click('Reabrir e conferir');await visible('Título original: Oficina para iniciantes');
  await page.getByLabel('Novo título portátil').selectOption(title);
  const [draftDownload]=await Promise.all([page.waitForEvent('download'),click('Baixar SVG com título editado')]);
  assert.deepEqual(await reopenAtelieSvg(await readFile(await draftDownload.path(),'utf8')),{choice:'A',title,proof:'poster1'});
  assert.equal(revisions.at(-1).version,draftVersion);

  // A última prova válida sai do histórico exibido enquanto outra sessão registra rascunhos.
  for(let i=0;i<30;i++){
    const result=await store.execute(null,{op:'review_contract',projectId,commandId:crypto.randomUUID(),
      expectedVersion:revisions.length,facts:revisions.at(-1).contract.facts,review:'draft'});
    assert.equal(result.status,'applied');
  }
  await open();
  await visible('Exportações do contrato aprovado · v'+approvedVersion+'.');
  assert.equal(await page.locator('#rota-historico li').count(),30);
  assert.deepEqual(await exportLinks(page,approvedVersion),links);

  // As URLs já exibidas na primeira aba continuam apontando aos mesmos bytes.
  const second=await context.newPage();
  await second.goto(workspaceUrl);
  await click('Aprovar contrato',second);
  await click('B · Ofício frontal',second);
  await second.getByLabel('Proposta de título').selectOption(title);
  await click('Prévia do agente simulado',second);
  await click('Aplicar só o título',second);
  assert.equal(revisions.at(-1).contract.workspace.choice,'B');
  assert.equal(revisions.at(-1).contract.workspace.title,title);
  const updated=await exportLinks(second,revisions.length);
  for(const [asset,url] of links){
    const previous=expected.get(asset);
    assert.ok(!(await fetchAsset(updated.get(asset))).equals(previous),asset+' mudou na segunda aba');
    assert.ok((await fetchAsset(url)).equals(previous),asset+' preservado na primeira aba');
  }
  await click('Reabrir como rascunho',second);
  await click('C · Rejeitar premissa',second);
  assert.equal(await second.locator('[data-mare-export], [data-mare-proof]').count(),0);
  await click('Aprovar contrato',second);
  await click('Reabrir como rascunho',second);
  assert.equal(await second.locator('[data-mare-export], [data-mare-proof]').count(),0);
  await second.close();
});

test('PNG e SVG usam a exploração da revisão, sem cache compartilhado nem fallback',async()=>{
  const ids=['11111111-2222-4333-8444-555555555555','22222222-2222-4333-8444-555555555555'];
  const colors=['#0055ff','#00cc33'];
  let missing=false;
  const handler=atelieMareWorkspace({
    resolveActor:async()=>({userId:projectId,token:'local'}),
    store:{execute:async(_actor,{version})=>({status:'found',projectId,version,
      contract:{review:'approved',workspace:{title,choice:'A',imageId:ids[version-1]}}})},
    images:{read:async(_actor,scope,id)=>{
      assert.equal(scope,projectId);
      if(missing)throw Error("unavailable");
      const png=await sharp({create:{width:128,height:128,channels:3,background:colors[ids.indexOf(id)]}}).png().toBuffer();
      return new Response(png);
    }},
  });
  const get=(version,format)=>handler(new Request('http://localhost/?projectId='+projectId+'&asset=poster1-'+format+'&version='+version));
  for(const version of [2,1]){
    const svg=await (await get(version,'svg')).text();
    const png=Buffer.from(await (await get(version,'png')).arrayBuffer());
    for(const bytes of [png,Buffer.from(svg)]){
      const pixel=await sharp(bytes).extract({left:540,top:645,width:1,height:1}).removeAlpha().raw().toBuffer();
      assert.ok(version===1?pixel[2]>245:pixel[1]>190, 'a cor da mídia deve acompanhar a revisão');
    }
  }
  missing=true;
  assert.equal((await get(1,'png')).status,503);
});

test('reabrir o SVG de exemplo valida a revisão sem ler a imagem privada atual',async()=>{
  const proof={status:'found',projectId,version:2,
    contract:{review:'approved',workspace:{choice:'A',title,imageId:'11111111-2222-4333-8444-555555555555'}}};
  const requests=[];
  let mediaReads=0;
  const handler=atelieMareWorkspace({
    resolveActor:async()=>({userId:projectId,token:'local'}),
    store:{execute:async(_actor,input)=>{
      requests.push(input);
      return input.version===3?{status:'not_found'}:proof;
    }},
    images:{read:async()=>{mediaReads++;return new Response(null,{status:404});}},
  });
  const get=(asset,version=2,example=true)=>handler(new Request(
    `http://localhost/?projectId=${projectId}&asset=${asset}&version=${version}&title=${encodeURIComponent(baseline)}${example?'&original=example':''}`));
  const reopened=await get('poster1-reopen-B');
  assert.equal(reopened.status,200);
  assert.equal(await reopened.text(),await atelieSvg('B',baseline,'poster1'));
  assert.deepEqual(requests,[{op:'proof',projectId,version:2}]);
  assert.equal((await get('poster1-reopen-B',1)).status,404);
  assert.equal((await get('poster1-reopen-B',3)).status,404);
  assert.equal(mediaReads,0);

  assert.equal((await get('poster1-reopen-B',2,false)).status,503);
  for(const asset of ['poster1','poster1-svg','poster1-png'])assert.equal((await get(asset)).status,503);
  assert.equal(mediaReads,4);
});
