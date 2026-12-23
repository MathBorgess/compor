import test from 'node:test';
import assert from 'node:assert/strict';
import {readExplorationSignals} from '../lib/exploration-feedback.ts';
import {parallelExplorationContext} from '../lib/parallel-exploration-context.ts';
import {createStudioState} from '../lib/studio-state.ts';

const projectId='00000000-0000-4000-8000-000000000001';
const pieceId='00000000-0000-4000-8000-000000000002';
const generated='/api/studio/explorations/signals';

test('a exploração só consulta sinais de imagens geradas, incluindo a peça quando indicada',async()=>{
  for(const piece of ['references',pieceId]){
    const calls=[],completions=[];
    const stop=new AbortController();
    const fetchApi=(path,options)=>{
      const {method,headers,body,signal}=options;
      assert.equal(method,'POST');
      assert.deepEqual(headers,{'content-type':'application/json'});
      assert.equal(signal,stop.signal);
      calls.push([path,JSON.parse(body)]);
      return new Promise(resolve=>completions.push(()=>resolve(Response.json({signals:[]}))));
    };
    const result=readExplorationSignals(projectId,piece,fetchApi,stop.signal);
    const expected=[
      [generated,{projectId,scope:'account'}],
      ...(piece!=='references'?[[generated,{projectId,scope:'project',pieceId:piece}]]:[]),
    ];
    assert.deepEqual(calls,expected);
    for(const complete of completions.reverse())complete();
    assert.deepEqual(await result,[]);
  }
});

test('um retorno inválido ou cancelamento interrompe a leitura inteira',async()=>{
  const fetchInvalid=async (_path,init)=>Response.json(JSON.parse(init.body).scope==='project'?{signals:[{}]}:{signals:[]});
  await assert.rejects(readExplorationSignals(projectId,pieceId,fetchInvalid));
  const stop=new AbortController();
  const cancelled=()=>new Promise((_resolve,reject)=>stop.signal.addEventListener('abort',()=>reject(stop.signal.reason),{once:true}));
  const result=readExplorationSignals(projectId,'references',cancelled,stop.signal);
  stop.abort();
  await assert.rejects(result,{name:'AbortError'});
});

test('o plano preserva comentários das imagens geradas e deixa o histórico do Pinterest fora do pedido',async()=>{
  const userId='00000000-0000-4000-8000-000000000003';
  const state=createStudioState({userId,projectId});
  const signal={id:userId,projectId,action:'comment',supersedes:null,createdAt:'2026-11-06T10:00:00Z'};
  const calls=[];
  const context=await parallelExplorationContext(state,projectId,'references','Cartaz',async path=>{
    calls.push(path);
    const feedback=path===generated
      ? {...signal,comment:'Usar mais contraste',imageId:pieceId,plan:null}
      : {...signal,comment:'Comentário de um pin antigo',originUrl:'https://www.pinterest.com/pin/123/',board:'behance/advertising'};
    return Response.json({signals:[feedback]});
  });
  assert.deepEqual(calls,[generated]);
  assert.deepEqual(context.feedback,[{action:'comment',comment:'Usar mais contraste',composition:'',contrast:''}]);
});
