import assert from 'node:assert/strict';
import test from 'node:test';
import {createPinterestCurator,SelectionChanged} from '../lib/pinterest-curator.ts';
import {visualCues} from '../lib/pinterest-intent.ts';

const env = {PINTEREST_CLIP_TOKEN:'k'.repeat(32)};
const item = n => ({id:String(n), title:n===1?'Nike':'Pin do Pinterest',
  previewUrl:'https://i.pinimg.com/600x/'+n+'.png', originUrl:'https://www.pinterest.com/pin/'+n+'/', description:'not-sent'});
const page = (...ids) => ({references:ids.map(item)});
const folders = (...ids) => ({boards:ids.map(id=>({id}))});
const colors = [1,2,3,4];
const small = {boards:async()=>folders('1'),pins:async()=>page(...colors)};
const cues = rows => rows.map((s,i)=>s===null?null:visualCues.map((_,j)=>j===i?0.6:0.1));
function fixture(reply,library=small) {
  const calls=[], batches=[];
  const curator=createPinterestCurator(env,async(url,init)=>{
    assert.equal(init.cache,'no-store');
    assert.equal(init.redirect,'error');
    assert.equal(init.credentials,'omit');
    assert.equal(init.signal.aborted,false);
    if(url.startsWith('https://i.pinimg.com/')) {
      assert.deepEqual(init.headers,{accept:'image/jpeg,image/png'});
      calls.push(url);
      if(url.endsWith('/12.png'))return new Response('bad',{headers:{'content-type':'text/html'}});
      if(url.endsWith('/16.png'))return new Response(new Uint8Array(512*1024+1),{headers:{'content-type':'image/png'}});
      return new Response('synthetic',{headers:{'content-type':'image/png'}});
    }
    assert.equal(url,'http://127.0.0.1:8787/rank');
    assert.equal(init.headers.authorization,'Bearer '+env.PINTEREST_CLIP_TOKEN);
    const body=JSON.parse(init.body);
    assert.doesNotMatch(init.body,/provider-token|not-sent|https:|Nike|Pin do Pinterest/i);
    batches.push(body);
    return reply(body,init.headers);
  });
  return {calls,batches,run:(input={},signal=new AbortController().signal)=>curator(library,'provider-token',{query:'Nike',...input},signal)};
}

test('imagens sem título vencem marca, corte retira sinais fracos e âncoras mudam a ordem sem reaparecer',async()=>{
  const scores=[0.12,0.35,0.32,0.29];
  const {run,batches}=fixture(({anchors})=>Response.json({scores,cues:cues(scores),...anchors?{affinity:[1,1,0.1,0.9]}:{}}));
  const first=await run();
  assert.deepEqual(first.references.map(x=>x.id),['2','3','4']);
  assert.match(batches[0].intent,/runner accelerating/);
  assert.equal(first.references[0].cue,visualCues[1].label);
  assert.deepEqual(first.references.map(x=>Object.keys(x).sort()),Array(3).fill(['cue','id','originUrl','previewUrl','title']));
  assert.equal(first.checked,4);
  assert.equal(first.partial,false);
  const next=await run({anchors:['2']});
  assert.deepEqual(next.references.map(x=>x.id),['4','3']);
  assert.deepEqual(batches[1].anchors,[1]);
  assert.equal(batches[0].anchors,undefined);
  assert.deepEqual(Object.keys(batches[0]).sort(),['cues','images','intent']);
  await assert.rejects(run({anchors:['2','99']}),SelectionChanged);
  assert.equal(batches.length,2);
});

test('limita leituras, alterna pastas, deduplica, limita bytes e sinaliza cobertura parcial',async()=>{
  const read=[];
  const {run,calls,batches}=fixture(({images})=>{
    const scores=images.map(()=>0.31);
    return Response.json({scores,cues:cues(scores)});
  },{
    boards:async()=>folders('1','2','3','4','5'),
    pins:async(_,id)=>{
      read.push(id);
      return {references:[item(1),...Array.from({length:11},(_,i)=>item(Number(id)*10+i))],bookmark:'another'};
    },
  });
  const result=await run();
  assert.deepEqual(read,['1','2','3','4']);
  assert.equal(result.partial,true);
  assert.equal(result.references.length,6);
  assert.equal(new Set(calls).size,32);
  assert.equal(calls.length,32);
  assert.equal(result.checked,30);
  assert.equal(batches[0].images.length,30);
  assert.deepEqual(result.references.slice(0,5).map(x=>x.id),['1','10','20','30','40']);
});

test('uma escolha na quinta pasta pode ser usada ao abrir a pasta fora da amostra geral',async()=>{
  const visited=[];
  const {run,batches}=fixture(({images})=>{
    const scores=images.map(()=>0.31);
    return Response.json({scores,cues:cues(scores),affinity:[1,0.8]});
  },{
    boards:async()=>folders('1','2','3','4','5'),
    pins:async(_,id)=>{
      visited.push(id);
      return id==='5'?page(51,52):page(id);
    },
  });
  await assert.rejects(run({anchors:['51']}),SelectionChanged);
  assert.deepEqual(visited,['1','2','3','4']);
  assert.equal(batches.length,0);
  const refined=await run({boardId:'5',anchors:['51']});
  assert.deepEqual(visited,['1','2','3','4','5']);
  assert.deepEqual(batches[0].anchors,[0]);
  assert.deepEqual(refined.references.map(pin=>pin.id),['52']);
});

test('uma pasta restringe a consulta, cursors repetidos param e páginas vazias não viram erro',async()=>{
  const read=[];
  const {run}=fixture(()=>assert.fail(),{boards:()=>assert.fail(),pins:async(_,id,cursor)=>{
    read.push([id,cursor]);return {references:[],bookmark:'repeated'};
  }});
  assert.deepEqual(await run({boardId:'42'}),{references:[],partial:true,checked:0});
  assert.deepEqual(read,[['42',undefined],['42','repeated']]);
});

test('abstenção difere de erro de infraestrutura, lote inválido ou resposta de outra dimensão',async()=>{
  const scores=[0.1,null,0.18,0.19];
  assert.deepEqual(await fixture(()=>Response.json({scores,cues:cues(scores)})).run(),{references:[],partial:true,checked:3});
  for(const body of [{scores:[0.4],cues:[]},{scores,cues:cues(scores),leak:'forbidden'},{scores,cues:[[],[],[],[]]},
    {scores:[0,0,0,3],cues:cues(scores)},{scores:Array(4).fill(null),cues:Array(4).fill(null)}]){
    await assert.rejects(fixture(()=>Response.json(body)).run());
  }
  await assert.rejects(fixture(()=>new Response(null,{status:422})).run({anchors:['1']}),SelectionChanged);
  await assert.rejects(fixture(()=>new Response(null,{status:503})).run());
  const bad={...item(2),previewUrl:'https://example.org/foto.png'};
  const {run,calls}=fixture(()=>assert.fail(),{...small,pins:async()=>({references:[bad]})});
  await assert.rejects(run());
  assert.equal(calls.length,0);
  for(const conf of [{},{PINTEREST_CLIP_TOKEN:'short'},{...env,PINTEREST_CLIP_PORT:'1234@evil.test'},{...env,PINTEREST_CLIP_PORT:'65536'}]){
    assert.equal(createPinterestCurator(conf),null);
  }
});

test('o prazo do CLIP começa antes da leitura das pastas e preserva tempo para responder',async t=>{
  const start=1_800_000_000_000;
  t.mock.timers.enable({apis:['Date'],now:start});
  const {run,batches}=fixture((_,headers)=>{
    assert.equal(headers['x-compor-deadline-ms'],String(start+20_000));
    const scores=colors.map(()=>0.31);
    return Response.json({scores,cues:cues(scores),affinity:[1,0.1,0.2,0.3]});
  },{...small,boards:async()=>{t.mock.timers.tick(4500);return folders('1');}});
  assert.equal((await run({anchors:['1']})).checked,4);
  assert.equal(batches.length,1);
});

test('uma leitura que esgota o prazo do CLIP não envia as prévias para a fila',async t=>{
  t.mock.timers.enable({apis:['Date'],now:1_800_000_000_000});
  const {run,batches}=fixture(()=>assert.fail(),{
    ...small,pins:async()=>{t.mock.timers.tick(20_000);return page(1,2);},
  });
  await assert.rejects(run({anchors:['1']}));
  assert.equal(batches.length,0);
});

test('cancelamento interrompe a leitura e evita o envio ao classificador',async()=>{
  const cancel=new AbortController();
  const {run,calls}=fixture(()=>assert.fail(),{...small,pins:async()=>{cancel.abort();return page(1);}});
  await assert.rejects(run({},cancel.signal));
  assert.equal(calls.length,0);
});
