import test from 'node:test';
import assert from 'node:assert/strict';
import {deflateSync} from 'node:zlib';
import {evaluateImage,imageEvaluationSpec,validateImageEvaluationInput} from '@compor/images-api/evaluation';

const openrouter = {provider:'openrouter',apiKey:'sk-or-v1-'+'x'.repeat(32)};
const google = {provider:'gemini',apiKey:'AIza'+'y'.repeat(35)};
const failure = status => ({status,retryAutomatically:false});
const input = (profile,change={}) => ({
  profile,authorizeGeneration:true,aspectRatio:'4:5',prompt:'Oficina de cerâmica',images:[],...change,
});

// Tiny compressed files with real profile dimensions and chunk checksums.
function chunk(type,data=Buffer.alloc(0)) {
  const bytes=Buffer.alloc(12+data.length);
  bytes.writeUInt32BE(data.length);
  bytes.write(type,4);
  data.copy(bytes,8);
  let crc=0xffffffff;
  for(const byte of bytes.subarray(4,-4)){
    crc ^= byte;
    for(let bit=0;bit<8;bit++)crc=(crc>>>1)^((crc&1)?0xedb88320:0);
  }
  bytes.writeUInt32BE((crc^0xffffffff)>>>0,bytes.length-4);
  return bytes;
}
function png(width,height) {
  const header=Buffer.alloc(13);
  header.writeUInt32BE(width,0);
  header.writeUInt32BE(height,4);
  header[8]=8;
  return Buffer.concat([Buffer.from('89504e470d0a1a0a','hex'),chunk('IHDR',header),
    chunk('IDAT',deflateSync(Buffer.alloc((width+1)*height))),chunk('IEND')]).toString('base64');
}
const images = [256,300].map(edge=>({mime:'image/png',data:png(edge,edge)}));
const generated = png(896,1120), story = png(756,1344), googleFeed = png(895,1120);
const orData = {b64_json:generated,media_type:'image/png'};
const orResponse = (provider='Meta',change={})=>Response.json({
  data:[orData],usage:{prompt_tokens:34,completion_tokens:1120,total_tokens:1154,cost:0.01},...change,
},{headers:{'X-Provider-Name':provider}});
const output = data=>({type:'model_output',content:[{type:'image',mime_type:'image/png',data}]});
const googleResponse = (change={})=>Response.json({
  status:'completed',model:'gemini-nano-banana-3',steps:[{type:'thought'},output(googleFeed)],
  usage:{total_input_tokens:70,total_output_tokens:1120,total_tokens:1250},...change,
});

test('OpenRouter fixa o modelo, operador, perfil, anexos e um PNG privado sem fallback',async()=>{
  for(const [profile,model,operator,name] of [
    ['muse','meta/muse-image-2','meta','Meta'],
    ['flux','black-forest-labs/flux-3-1-image','black-forest-labs','Black Forest Labs'],
    ['seedream','bytedance-seed/seedream-5-5','seed','Seed'],
  ]){
    const calls=[];
    const result=await evaluateImage(input(profile,{images}),{credential:openrouter,fetch:async(url,options)=>{
      calls.push({url,...options});return orResponse(name);
    }});
    assert.equal(calls.length,1);
    const [request]=calls,body=JSON.parse(request.body);
    assert.equal(request.url,'https://openrouter.ai/api/v1/images');
    assert.equal(request.method,'POST');
    assert.equal(request.headers.Authorization,'Bearer '+openrouter.apiKey);
    assert.equal(request.headers['x-goog-api-key'],undefined);
    assert.equal(request.redirect,'error');
    assert.equal(request.cache,'no-store');
    assert.equal(request.credentials,'omit');
    assert.ok(!request.body.includes(openrouter.apiKey));
    assert.deepEqual(body,{
      model,prompt:'Oficina de cerâmica',n:1,aspect_ratio:'4:5',resolution:'1K',output_format:'png',
      response_format:'b64_json',provider:{only:[operator],allow_fallbacks:false,data_collection:'deny'},
      ...(profile==='flux'?{quality:'low'}:{}),
      input_references:images.map(image=>({type:'image_url',image_url:{url:'data:image/png;base64,'+image.data}})),
    });
    assert.deepEqual(result,{
      status:'completed',retryAutomatically:false,profile,provider:'openrouter',model,
      imageBase64:generated,mediaType:'image/png',width:896,height:1120,
      usage:{inputTokens:34,outputTokens:1120,totalTokens:1154,costUsd:0.01},
    });
  }
});

test('Nano Banana 3 usa Interactions direta, sem persistência, imagem única e custo não presumido',async()=>{
  for(const [aspectRatio,data] of [['4:5',googleFeed],['9:16',story]]){
    const credential=aspectRatio==='4:5'?google:{provider:'gemini',apiKey:'AQ.'+'x'.repeat(60)};
    const calls=[];
    const result=await evaluateImage(input('gemini',{images,aspectRatio}),{credential,fetch:async(url,options)=>{
      calls.push({url,...options});return googleResponse({steps:[{type:'thought'},output(data)]});
    }});
    assert.equal(calls.length,1);
    const [request]=calls;
    assert.equal(request.url,'https://generativelanguage.googleapis.com/v1beta/interactions');
    assert.equal(request.headers.Authorization,undefined);
    assert.equal(request.headers['x-goog-api-key'],credential.apiKey);
    assert.equal(request.headers['Api-Revision'],'2026-05-20');
    assert.equal(request.redirect,'error');
    assert.deepEqual(JSON.parse(request.body),{
      model:'gemini-nano-banana-3',store:false,
      input:[{type:'text',text:'Oficina de cerâmica'},...images.map(image=>({type:'image',mime_type:'image/png',data:image.data}))],
      response_format:{type:'image',mime_type:'image/png',background:'opaque',aspect_ratio:aspectRatio,image_size:'1K'},
      generation_config:{thinking_level:'minimal'},
    });
    assert.equal(result.status,'completed');
    assert.equal(result.imageBase64,data);
    assert.deepEqual(result.usage,{inputTokens:70,outputTokens:1120,totalTokens:1250,costUsd:null});
  }
});

test('sem envio quando não há autorização ou há chave de outro operador, URL, conteúdo ou perfil inválido',async()=>{
  const controller=new AbortController();
  controller.abort();
  let calls=0;
  const fetch=async()=>{calls++;return orResponse();};
  const corrupt=Buffer.from(images[0].data,'base64');
  corrupt[32]^=1;
  for(const [value,credential=openrouter,signal] of [
    [input('flare')],[input('toString')],[input('muse',{authorizeGeneration:false})],
    [input('muse',{aspectRatio:'1:1'})],[input('muse',{prompt:'   '})],[input('muse',{prompt:google.apiKey})],
    [input('muse',{model:'other'})],[input('muse',{images:[{mime:'image/png',data:'https://private.test/img'}]})],
    [input('muse',{images:[{mime:'image/jpeg',data:images[0].data}]})],
    [input('muse',{images:[{mime:'image/png',data:corrupt.toString('base64')}]})],
    [input('muse',{images:new Array(11).fill(images[0])})],
    [input('flux',{images:[{mime:'image/png',data:png(255,256)}]})],
    [input('muse'),google],[input('muse'),{provider:'openrouter',apiKey:google.apiKey}],
    [input('gemini'),openrouter],[input('gemini'),{provider:'gemini',apiKey:openrouter.apiKey}],
    [input('muse'),{provider:'openrouter',apiKey:'sk-proj-'+'x'.repeat(30)}],
    [input('gemini'),null],[input('muse'),openrouter,controller.signal],
  ]) assert.deepEqual(await evaluateImage(value,{credential,fetch,signal}),failure('invalid_request'));
  assert.equal(calls,0);
  assert.equal(imageEvaluationSpec('toString'),null);
  assert.equal(imageEvaluationSpec('seedream').maxReferences,10);
  assert.equal(imageEvaluationSpec('gemini').maxReferences,14);
});

test('Google limita referências sem classificação, personagens e objetos separadamente',()=>{
  const objects=new Array(10).fill({...images[0],kind:'object'});
  const characters=new Array(4).fill({...images[1],kind:'character'});
  const allowed=images=>validateImageEvaluationInput(input('gemini',{images}));
  assert.ok(allowed([...characters,...objects]));
  assert.ok(!allowed([...characters,characters[0]]));
  assert.ok(!allowed([...objects,objects[0]]));
  assert.ok(!allowed([...characters,images[0]]));
  assert.ok(!allowed([...objects,...characters,images[0]]));
});

test('falha fechada e sem repetição em erro, redirecionamento, formato inválido ou resposta ambígua',async()=>{
  const corrupt=Buffer.from(generated,'base64');
  corrupt[32]^=1;
  for(const [response,expected='unknown'] of [
    [()=>{throw Error(openrouter.apiKey);}],
    [()=>new Response(null,{status:401}),'credentials_rejected'],
    [()=>new Response(null,{status:403}),'credentials_rejected'],
    ...[302,400,408,429,500,503].map(status=>[()=>new Response(openrouter.apiKey,{status})]),
    [()=>new Response('invalid json')],[()=>orResponse('Seed')],[()=>orResponse('Meta',{model:'other'})],
    [()=>orResponse('Meta',{data:[]})],[()=>orResponse('Meta',{data:[orData,orData]})],
    [()=>orResponse('Meta',{data:[{...orData,url:'https://private.test'}]})],
    [()=>orResponse('Meta',{data:[{...orData,media_type:'image/jpeg'}]})],
    ...[corrupt.toString('base64'),story,png(4,5),generated+'!',openrouter.apiKey].map(b64_json=>[
      ()=>orResponse('Meta',{data:[{...orData,b64_json}]}),
    ]),
  ]){
    let calls=0;
    const result=await evaluateImage(input('muse'),{credential:openrouter,fetch:async()=>{calls++;return response();}});
    assert.deepEqual(result,failure(expected));
    assert.equal(calls,1);
  }
});

test('Gemini rejeita múltiplos passos finais, recusa, texto e dimensões de outra versão',async()=>{
  for(const change of [
    {status:'failed'}, {steps:[]}, {steps:[output(generated)]}, {steps:[output(story)]},
    {steps:[output(googleFeed),output(googleFeed)]},
    {steps:[{type:'model_output',content:[...output(googleFeed).content,...output(googleFeed).content]}]},
    {steps:[{type:'model_output',content:[{type:'text',text:google.apiKey}]}]},
    {steps:[{type:'model_output',content:[{type:'image',mime_type:'image/png',uri:'https://private.test'}]}]},
  ]){
    let calls=0;
    const result=await evaluateImage(input('gemini'),{credential:google,fetch:async()=>{calls++;return googleResponse(change);}});
    assert.deepEqual(result,failure('unknown'));
    assert.equal(calls,1);
  }
});

test('preserva destino e anexos após o início e não estima uso desconhecido',async()=>{
  const operation=input('muse',{images:structuredClone(images)}),credential={...openrouter};
  let request;
  const pending=evaluateImage(operation,{credential,fetch:async(url,options)=>{
    request={url,...options};return orResponse('Meta',{usage:{prompt_tokens:-1,total_tokens:'20',cost:'0.01'}});
  }});
  operation.profile='gemini';
  operation.images.reverse();
  Object.assign(credential,google);
  const result=await pending;
  assert.equal(result.status,'completed');
  assert.equal(request.url,'https://openrouter.ai/api/v1/images');
  assert.equal(request.headers.Authorization,'Bearer '+openrouter.apiKey);
  assert.ok(JSON.parse(request.body).input_references[0].image_url.url.endsWith(images[0].data));
  assert.deepEqual(result.usage,{inputTokens:null,outputTokens:null,totalTokens:null,costUsd:null});
});

test('Story sem anexos omite input_references e uma resposta tardia não sai após o cancelamento',async()=>{
  const controller=new AbortController();
  const calls=[];
  const run=abort=>evaluateImage(input('seedream',{aspectRatio:'9:16'}),{
    credential:openrouter,signal:controller.signal,fetch:async(url,options)=>{
      calls.push({url,...options});
      if(abort)controller.abort();
      return orResponse('Seed',{data:[{b64_json:story,media_type:'image/png'}]});
    },
  });
  assert.equal((await run(false)).status,'completed');
  assert.deepEqual(await run(true),failure('unknown'));
  assert.equal(calls.length,2);
  for(const call of calls){
    const body=JSON.parse(call.body);
    assert.equal(body.aspect_ratio,'9:16');
    assert.equal(Object.hasOwn(body,'input_references'),false);
  }
});

test('a soma de entradas, o tamanho da resposta e o texto da chave são limitados',async()=>{
  const chunk=Buffer.alloc(1024*1024);
  const large=Buffer.concat([Buffer.from(images[0].data,'base64'),chunk]).toString('base64');
  assert.equal(validateImageEvaluationInput(input('muse',{images:[{mime:'image/png',data:large},{mime:'image/png',data:large}]})),false);
  let calls=0;
  const fetch=async()=>{
    calls++;
    return new Response(new ReadableStream({
      start(controller){for(let i=0;i<13;i++)controller.enqueue(chunk);controller.close();},
    }));
  };
  for(const apiKey of ['sk-or-short','sk-or-'+'y'.repeat(507)]){
    assert.deepEqual(await evaluateImage(input('muse'),{credential:{provider:'openrouter',apiKey},fetch}),failure('invalid_request'));
  }
  assert.equal(calls,0);
  assert.deepEqual(await evaluateImage(input('muse'),{credential:openrouter,fetch}),failure('unknown'));
  assert.equal(calls,1);
});

test('examina as dimensões JPEG sem confiar no MIME declarado ou nos marcadores de início e fim',()=>{
  // Structural marker fixture only. Entropy decoding belongs to image intake.
  const bytes=Buffer.from('ffd8ffc0000b080100010001011100ffda0008010100003f0000ffd9','hex');
  const allowed=data=>validateImageEvaluationInput(input('flux',{images:[{mime:'image/jpeg',data}]}));
  assert.ok(allowed(bytes.toString('base64')));
  bytes.writeUInt16BE(255,7);
  assert.ok(!allowed(bytes.toString('base64')));
  assert.ok(!allowed(Buffer.from('ffd8ffe0ffff000000000000000000ffd9','hex').toString('base64')));
});
