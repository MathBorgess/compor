import test from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {once} from 'node:events';
import {mkdir,readFile} from 'node:fs/promises';
import {Readable} from 'node:stream';
import {join} from 'node:path';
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
  const glyphBounds=(left,top,right,bottom,color)=>{
    const points=[];
    for(let y=top;y<bottom;y++)for(let x=left;x<right;x++){
      const i=(y*width+x)*channels;
      if(color.every((value,n)=>rasters[0].data[i+n]===value))points.push(x);
    }
    return Math.max(...points)-Math.min(...points)+1;
  };
  const glyphWidth=async(text,size,fontName,fontfile)=>{
    const {data,info}=await sharp({text:{text,font:`${fontName} ${size}`,fontfile,rgba:true}}).raw().toBuffer({resolveWithObject:true});
    const points=[];
    for(let y=0;y<info.height;y++)for(let x=0;x<info.width;x++)if(data[(y*info.width+x)*4+3]===255)points.push(x);
    return Math.max(...points)-Math.min(...points)+1;
  };
  const dm=new URL('../public/studio/dm-sans-bold.ttf',import.meta.url).pathname;
  for(const [caption,size,width] of [[baseline,57,glyphBounds(70,125,1016,210,[48,35,30])],['R$ 180',47,glyphBounds(70,1170,350,1240,[161,68,47])]]){
    assert.ok(Math.abs(width-await glyphWidth(caption,size,'DM Sans Bold',dm))<=3);
    assert.ok(Math.abs(width-await glyphWidth(caption,size,'DejaVu Sans Bold'))>3);
  }
});

test('designer percorre Ateliê Maré, edita e reabre a prova no Chromium', {skip:!browserPath,timeout:60000},async t=>{
  const revisions=[];
  let soul=null;
  const store={async execute(_context,input){
    const latest=revisions.at(-1);
    if(input.op==='read')return latest?{status:'found',...latest}:{status:'absent'};
    if(input.op==='history')return {status:'history',revisions:[...revisions].reverse(),projectId};
    if(input.expectedVersion!==revisions.length)return {status:'conflict',currentVersion:revisions.length};
    const workspace={choice:'C',title:baseline,font:'suggested',undoTitle:null,...latest?.contract.workspace};
    const action=input.action;
    if(action?.kind==='choose')workspace.choice=action.choice;
    if(action?.kind==='font')workspace.font=action.status;
    if(action?.kind==='title'){workspace.undoTitle=workspace.title;workspace.title=action.title;}
    if(action?.kind==='undo'){workspace.title=workspace.undoTitle;workspace.undoTitle=null;}
    const next={version:revisions.length+1,projectId,contract:{facts:input.facts,review:input.review,workspace}};
    revisions.push(next);
    return {status:'applied',...next};
  }};
  const server=createServer(async(req,res)=>{
    try{
      if(req.url.startsWith('/studio/')){
        const allowed=/^\/studio\/(dm-sans-(regular|bold)\.ttf|DM-Sans-OFL\.txt)$/.exec(req.url);
        if(!allowed){res.writeHead(404).end();return;}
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
  const open=()=>page.goto(origin+'/api/studio/campaign-direction-state?projectId='+projectId);
  const click=async name=>{
    await page.getByRole('button',{name,exact:true}).click();
    if(name!=='Baixar SVG com título editado')
      await page.locator('#mare-feedback[data-pending]').waitFor({state:'detached'});
  };
  const visible=async text=>page.getByText(text,{exact:true}).waitFor();
  const assertFeedbackBelow=async section=>{
    const desktop=page.viewportSize();
    for(const viewport of [desktop,{width:390,height:844}]){
      await page.setViewportSize(viewport);
      const panel=page.locator('#'+section);
      await panel.evaluate(element=>element.scrollIntoView({block:'center'}));
      const feedback=page.locator('#mare-feedback');
      assert.notEqual(await feedback.locator('span').textContent(),'');
      const box=await panel.boundingBox();
      assert.ok((await feedback.boundingBox()).y>=box.y+box.height,
        `Feedback must not overlap #${section} at ${viewport.width}px`);
    }
    await page.setViewportSize(desktop);
  };
  const shot=async(section,name)=>{
    if(!evidence)return;
    await mkdir(evidence,{recursive:true});
    const element=page.locator('#'+section);
    await element.scrollIntoViewIfNeeded();
    await element.locator('img').evaluateAll(images=>Promise.all(images.map(image=>image.decode())));
    await element.screenshot({path:join(evidence,name+'.png')});
  };
  await open();
  await visible('Nunca cortar o aro.');
  await shot('referencias','01-curadoria');
  await click('Começar manualmente');
  await page.getByLabel('Preferências pessoais').fill('Gosto de textura tátil.');
  await click('Salvar edição manual');
  await click('Ativar SOUL');
  await visible('SOUL pessoal · ativo');
  await shot('soul','02-soul');
  await click('Salvar rascunho');await click('Aprovar contrato');
  await shot('contrato','03-contrato');
  await click('Selecionar DM Sans');await click('Conferi a OFL · liberar para uso');
  await click('B · Ofício frontal');
  await visible('Matéria em Foco');
  const selectedRoute=page.locator('#route-choices [aria-pressed=true]');
  assert.equal(await selectedRoute.getAttribute('value'),'B');
  assert.equal(await selectedRoute.getByText('Selecionada').count(),1);
  assert.equal(await page.locator('#route-choices article[data-selected]').count(),1);
  assert.equal(await page.getByRole('link',{name:'Avançar para provas (05)'}).getAttribute('href'),'#provas');
  await click('C · Rejeitar premissa');
  await visible('Sem rota ativa · C rejeita a premissa e suspende as provas.');
  assert.equal(await selectedRoute.getAttribute('value'),'C');
  assert.equal((await page.request.get(origin+'/api/studio/campaign-direction-state?projectId='+projectId+'&asset=poster1-svg')).status(),404);
  await page.getByText('Histórico · últimas 30 revisões',{exact:true}).click();
  await click('Retomar Matéria em Foco');
  await visible('Matéria em Foco');
  assert.equal(revisions.at(-1).contract.review,'approved');
  await click('A · Acolhimento frontal');
  await page.getByText('Histórico · últimas 30 revisões',{exact:true}).click();
  await shot('rotas','04-rotas');
  await assertFeedbackBelow('provas');
  await shot('provas','05-provas');
  await page.getByLabel('Proposta de título').selectOption(title);
  await click('Prévia do agente simulado');
  await visible('Antes e depois · somente o título');
  await shot('editar','06-edicao');
  await click('Aplicar só o título');
  assert.equal(revisions.at(-1).contract.workspace.title,title);
  await click('Desfazer só o título');assert.equal(revisions.at(-1).contract.workspace.title,baseline);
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
  await click('Reabrir e conferir');await visible('Arte reaberta: Mesa Aberta · Oficina para iniciantes');
  await assertFeedbackBelow('editar');
  await shot('editar','07-reabertura-svg');
  await page.getByLabel('Novo título portátil').selectOption(title);
  const [download]=await Promise.all([page.waitForEvent('download'),click('Baixar SVG com título editado')]);
  assert.deepEqual(await reopenAtelieSvg(await readFile(await download.path(),'utf8')),{choice:'A',title,proof:'poster1'});
  const markdown=await (await page.request.get(new URL(await page.getByRole('link',{name:'Baixar contrato Markdown'}).getAttribute('href'),origin).href)).text();
  assert.match(markdown,/R\$ 180/);assert.doesNotMatch(markdown,/Gosto de textura/);
  const approvedVersion=revisions.at(-1).version;
  await click('Reabrir como rascunho');
  const draftVersion=revisions.at(-1).version;
  assert.equal(draftVersion,approvedVersion+1);
  const draftAssets=origin+'/api/studio/campaign-direction-state?projectId='+projectId+'&asset=';
  for(const asset of ['poster1-svg','poster1-png','markdown'])
    assert.equal((await page.request.get(draftAssets+asset)).status(),200,asset);
  assert.match(await (await page.request.get(draftAssets+'markdown')).text(),new RegExp('aprovado · v'+approvedVersion));
  await visible('Exportações da versão aprovada v'+approvedVersion+'.');
  assert.equal(await page.getByRole('button',{name:'Aplicar só o título'}).count(),0);
  await page.getByLabel('SVG exportado pelo Ateliê').setInputFiles({name:'atelie.svg',mimeType:'image/svg+xml',buffer:original});
  await click('Reabrir e conferir');await visible('Arte reaberta: Mesa Aberta · Oficina para iniciantes');
  await page.getByLabel('Novo título portátil').selectOption(title);
  const [draftDownload]=await Promise.all([page.waitForEvent('download'),click('Baixar SVG com título editado')]);
  assert.deepEqual(await reopenAtelieSvg(await readFile(await draftDownload.path(),'utf8')),{choice:'A',title,proof:'poster1'});
  assert.equal(revisions.at(-1).version,draftVersion);
});
