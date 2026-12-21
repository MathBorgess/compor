import assert from 'node:assert/strict';
import {execFile} from 'node:child_process';
import {mkdtemp, readFile, rm, stat, symlink, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {promisify} from 'node:util';
import {runInNewContext} from 'node:vm';
import {crc32, deflateSync, inflateSync} from 'node:zlib';
import test from 'node:test';
import {createImageReview} from './image-review.mjs';

function chunk(type,body=Buffer.alloc(0)) {
  const bytes=Buffer.alloc(body.length+12);
  bytes.writeUInt32BE(body.length);
  bytes.write(type,4);
  body.copy(bytes,8);
  bytes.writeUInt32BE(crc32(bytes.subarray(4,-4)),bytes.length-4);
  return bytes;
}
function png(color,width=1) {
  const header=Buffer.alloc(13);
  header.writeUInt32BE(width);
  header.writeUInt32BE(1,4);
  header[8]=8;
  return Buffer.concat([
    Buffer.from('89504e470d0a1a0a','hex'),chunk('IHDR',header),
    chunk('tEXt',Buffer.from('Creator\0provider-secret')),
    chunk('IDAT',deflateSync(Buffer.from([0,color]))),chunk('IEND'),
  ]);
}
async function fixture(t) {
  const dir=await mkdtemp(join(tmpdir(),'compor-blind-'));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  const options={control:join(dir,'Flare.png'),candidate:join(dir,'Muse.png'),out:join(dir,'review'),intent:'process',vary:'distance'};
  await writeFile(options.control,png(10));
  await writeFile(options.candidate,png(20));
  return options;
}

test('CLI cria mapa privado separado e página sem metadados, origens ou dependências externas',async t=>{
  const options=await fixture(t);
  const args=Object.entries(options).flatMap(([key,value])=>['--'+key,value]);
  const run=()=>promisify(execFile)(process.execPath,[fileURLToPath(new URL('./image-review.mjs',import.meta.url)),...args]);
  await run();
  const review=join(options.out,'review.html'), map=join(options.out,'mapping.json');
  assert.equal((await stat(options.out)).mode&0o777,0o700);
  for(const file of [review,map])assert.equal((await stat(file)).mode&0o777,0o600);
  const html=await readFile(review,'utf8'),mapping=JSON.parse(await readFile(map,'utf8'));
  assert.deepEqual(Object.keys(mapping),['A','B']);
  assert.deepEqual(Object.values(mapping).sort(),['candidate','control']);
  assert.doesNotMatch(html,/Flare|Muse|control|candidate|provider-secret|mapping\.json|https?:|file:|fetch\(|localStorage/i);
  assert.ok(!html.includes(options.out));
  assert.match(html,/default-src 'none'/);
  const images=[...html.matchAll(/id="img([AB])" src="data:image\/png;base64,([^"]+)"/g)];
  assert.equal(images.length,2);
  for(const [,letter,b64] of images){
    const data=Buffer.from(b64,'base64');
    assert.ok(!data.includes('provider-secret'));
    const offset=data.indexOf('IDAT');
    const pixels=inflateSync(data.subarray(offset+4,offset+4+data.readUInt32BE(offset-4)));
    assert.equal(pixels[1],mapping[letter]==='control'?10:20);
  }
  await assert.rejects(run());
  assert.equal(await readFile(review,'utf8'),html);
});

test('o roteiro de gesto separa a ação da marca deixada no objeto',async t=>{
  const options=await fixture(t);
  await createImageReview({...options,vary:'gesture'});
  const html=await readFile(join(options.out,'review.html'),'utf8');
  assert.match(html,/Mesmo cobrindo o resultado da ação/);
});

test('recusa URL, symlink, PNG inválido, tamanho excessivo e códigos livres sem criar saída',async t=>{
  const o=await fixture(t);
  const link=o.candidate+'.link.png';
  await symlink(o.control,link);
  for(const change of [
    {control:'https://example.invalid/a.png'},{out:'//remote/folder'},{candidate:'file:///tmp/c.png'},
    {candidate:link},{control:o.candidate},{intent:'</script>'},{vary:'__proto__'},
  ])await assert.rejects(createImageReview({...o,...change}));
  const bad=png(50);
  bad[40]^=1;
  for(const bytes of [Buffer.from('not a PNG'),bad,png(12,2049),Buffer.alloc(8*1024*1024+1)]){
    await writeFile(o.candidate,bytes);
    await assert.rejects(createImageReview(o));
  }
  await assert.rejects(stat(o.out),{code:'ENOENT'});
});

test('intenção só aparece após duas leituras e o parecer mantém a leitura inicial e a escolha cega',async t=>{
  const o=await fixture(t);
  await createImageReview({...o,vary:'explore'});
  const html=await readFile(join(o.out,'review.html'),'utf8');
  assert.match(html,/<form id="review" hidden/);
  assert.match(html,/value="both"/);
  assert.match(html,/value="neither"/);
  const fields=Object.fromEntries([...html.matchAll(/ id="(\w+)"/g)].map(([,id])=>[id,{value:'',focus(){}}]));
  fields.review.hidden=true;
  const answers={choice:'neither',variation:'partial',fidelityA:'yes',fidelityB:'partial',
    criticalA:'no',criticalB:'yes',factsA:'none',factsB:'no',evidenceA:'Gesto',evidenceB:'Data incorreta'};
  let blob,download;
  const document={getElementById:id=>fields[id],querySelectorAll:()=>[],
    createElement:()=>({click(){download=this.download;}})};
  runInNewContext(html.match(/<script>([\s\S]*?)<\/script>/)[1],{
    document,Blob,FormData:class{get(key){return answers[key];}},
    URL:{createObjectURL(value){blob=value;return 'blob:local';}},setTimeout(){},
  });
  const event={preventDefault(){}};
  fields.review.onsubmit(event);
  assert.equal(download,undefined);
  fields.readA.value='Mãos';
  fields.readB.value=' ';
  fields.first.onsubmit(event);
  assert.equal(fields.review.hidden,true);
  assert.equal(fields.brief.textContent,undefined);
  fields.readB.value='Argila';
  fields.first.onsubmit(event);
  assert.equal(fields.review.hidden,false);
  assert.ok(fields.readA.readOnly && fields.readB.readOnly);
  assert.match(fields.brief.textContent,/Mostrar o processo/);
  fields.readA.value='Alterada';
  fields.first.onsubmit(event);
  fields.review.onsubmit(event);
  assert.equal(download,'parecer.json');
  const result=JSON.parse(await blob.text());
  assert.deepEqual(result.firstReading,{A:'Mãos',B:'Argila'});
  assert.equal(result.B.critical,'yes');
  assert.equal(result.B.evidence,'Data incorreta');
  assert.equal(result.choice,'neither');
  assert.doesNotMatch(JSON.stringify(result),/candidate|control|data:image|mapping/i);
});
