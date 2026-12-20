// Offline. Use only authorized local PNGs. The output directory must not exist.
// node scripts/verification/image-review.mjs --control a.png --candidate b.png --out review-01 --intent process --vary distance
// Share only review.html. Keep mapping.json private until the reviewer downloads parecer.json.
import { randomInt } from 'node:crypto';
import { constants } from 'node:fs';
import { mkdir, open, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { crc32, deflateSync, inflateSync } from 'node:zlib';
import { validGeneratedPng } from '../../packages/images-api/src/generated-png.mjs';

const intents = {
  show:'Apresentar o assunto principal de forma reconhecível.',
  process:'Mostrar o processo, o gesto e seu efeito no mesmo quadro.',
  invite:'Convidar a pessoa a participar da cena.',
};
const variations = {
  explore:'Explorar ideias diferentes sem perder o assunto.',
  distance:'Variar só a distância da câmera e preservar a cena.',
  light:'Variar só a iluminação e preservar a cena.',
  angle:'Variar só o ângulo da câmera e preservar a cena.',
  gesture:'Variar o gesto na mesma cena. Mesmo cobrindo o resultado da ação, dá para distinguir a postura e o contato com o objeto?',
};
const invalid = () => { throw Error('Entrada inválida para comparação local.'); };

function localPath(value) {
  if (typeof value !== 'string' || !value.trim() || /^(?:[a-z][a-z\d+.-]*:|\/\/)|[\\\0]/i.test(value)) invalid();
  return resolve(value);
}

// Remove text, EXIF, profiles and other ancillary chunks. Repack the original
// filtered scanlines to drop trailing bytes and provider-specific IDAT boundaries.
function anonymousPng(bytes) {
  const keep = [bytes.subarray(0,8)], data = [];
  const color = bytes[25];
  let palette = 0, alpha = false;
  for (let offset=8; offset<bytes.length;) {
    const size = bytes.readUInt32BE(offset);
    const type = bytes.toString('latin1',offset+4,offset+8);
    const end = offset+12+size;
    if (type === 'PLTE') palette = size/3;
    if (type === 'tRNS') {
      if (alpha || !size || (color === 3 ? size > palette : size !== ({0:2,2:6})[color])) invalid();
      alpha = true;
    }
    if (type === 'IHDR' || (type === 'PLTE' && color === 3) || type === 'tRNS') keep.push(bytes.subarray(offset,end));
    if (type === 'IDAT') data.push(bytes.subarray(offset+8,end-4));
    offset = end;
  }
  const compressed = deflateSync(inflateSync(Buffer.concat(data),{maxOutputLength:33*1024*1024}));
  const idat = Buffer.alloc(compressed.length+12);
  idat.writeUInt32BE(compressed.length);
  idat.write('IDAT',4);
  compressed.copy(idat,8);
  idat.writeUInt32BE(crc32(idat.subarray(4,-4)),idat.length-4);
  return Buffer.concat([...keep,idat,bytes.subarray(-12)]);
}

async function readImage(path) {
  if (!/\.png$/i.test(path)) invalid();
  const file = await open(path,constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const stat = await file.stat();
    if (!stat.isFile() || stat.size > 8*1024*1024) invalid();
    const bytes = Buffer.alloc(stat.size+1);
    const {bytesRead} = await file.read(bytes,0,bytes.length,0);
    const png = bytes.subarray(0,bytesRead);
    if (bytesRead !== stat.size || !await validGeneratedPng(png)) invalid();
    const clean = anonymousPng(png);
    if (!await validGeneratedPng(clean)) invalid();
    return clean.toString('base64');
  } finally { await file.close(); }
}

function comparison(letter,image) {
  return `<section>
    <h2>Imagem ${letter}</h2>
    <img id="img${letter}" src="data:image/png;base64,${image}" alt="Proposta ${letter}">
    <button type="button" data-view="${letter}">Ver ${letter} em tamanho integral</button>
    <label>O que você viu primeiro? O que a imagem comunica?
      <textarea id="read${letter}" rows="3" required maxlength="1500"></textarea>
    </label>
  </section>`;
}

function question(name,title,options) {
  return `<label>${title}<select name="${name}" required>
    <option value="">Escolha uma resposta</option>
    ${Object.entries(options).map(([value,label])=>`<option value="${value}">${label}</option>`).join('')}
  </select></label>`;
}

function assessment(letter) {
  return `<section><h3>Imagem ${letter}</h3>
    ${question('fidelity'+letter,'Fidelidade às referências',{yes:'Preserva',partial:'Preserva em parte',no:'Perde a referência',unknown:'Sem fonte para conferir'})}
    ${question('facts'+letter,'Texto e fatos',{yes:'Corretos',no:'Há erro ou invenção',none:'Sem texto ou fatos a conferir',unknown:'Não consegui conferir'})}
    ${question('critical'+letter,'Há erro crítico?',{no:'Não',yes:'Sim'})}
    <label>Que detalhe sustenta sua avaliação?<textarea name="evidence${letter}" rows="3" required maxlength="1500"></textarea></label>
  </section>`;
}

function page(images,intent,vary) {
  return `<!doctype html><html lang="pt-BR"><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'; script-src 'unsafe-inline'; form-action 'none'; base-uri 'none'">
<title>Comparação visual</title>
<style>
*{box-sizing:border-box}[hidden]{display:none!important}body{margin:0 auto;padding:1rem;max-width:900px;background:#f6f6f1;color:#182826;font:1rem/1.5 system-ui}
h1,h2,h3{line-height:1.15;margin:.6rem 0}h2,h3{font-size:1.2rem}h1{letter-spacing:-.035em}
.pair{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,340px),1fr));gap:1rem}
section,aside{background:white;border:1px solid #c6d2cc;border-radius:1rem;padding:1rem}aside{background:#e0eee8;margin:1.4rem 0}
section img{display:block;width:100%;max-width:360px;height:auto;margin:1rem auto}
label{display:block;font-weight:600;margin-top:1rem}
textarea,select,button{display:block;font:inherit;font-weight:400;padding:.65rem;border:1px solid #60746b;border-radius:.5rem}
textarea,select{margin-top:.4rem;width:100%;color:inherit;background:white}textarea{resize:vertical}textarea:read-only{background:#eef1ef}
button{cursor:pointer;background:#124d43;color:white;margin:1rem auto}section button{background:white;color:#124d43}
dialog{max-width:96vw;max-height:96vh;border:none;padding:0;overflow:auto}dialog button{position:sticky;left:8px;top:8px;margin:.4rem}
dialog img{display:block}dialog::backdrop{background:#102220cc}small{display:block;text-align:center}
</style>
<main><h1>Comparação visual</h1>
<p>Observe as duas imagens em largura de até 360 px. Registre sua primeira leitura antes de conhecer a intenção.</p>
<form id="first" autocomplete="off"><div class="pair">${comparison('A',images.A)}${comparison('B',images.B)}</div>
<button id="reveal">Registrar e ver a intenção</button></form>
<form id="review" hidden autocomplete="off">
<aside><h2 id="heading" tabindex="-1">Intenção da peça</h2><p id="brief"></p></aside>
<div class="pair">${assessment('A')}${assessment('B')}</div>
${question('variation',vary==='explore'?'As duas ideias são visualmente distintas?':'A cena foi preservada fora da mudança pedida?',
  {yes:'Sim',partial:'Em parte',no:'Não',unknown:'Não consegui conferir'})}
${question('choice','Qual você usaria?',{A:'A',B:'B',both:'Ambas',neither:'Nenhuma'})}
<button>Baixar parecer JSON</button></form>
<small>As respostas ficam nesta página até o download. Recarregar apaga a avaliação.</small>
<dialog id="zoom"><button id="close">Fechar imagem</button><img id="full" alt=""></dialog></main>
<script>
const el=id=>document.getElementById(id);
for(const button of document.querySelectorAll('[data-view]')) button.onclick=()=>{
  const image=el('img'+button.dataset.view);
  el('full').src=image.src;
  el('full').alt=image.alt;
  el('zoom').showModal();
};
el('close').onclick=()=>el('zoom').close();
let firstReading;
el('first').onsubmit=event=>{
  event.preventDefault();
  if(firstReading)return;
  const fields=[el('readA'),el('readB')];
  for(const field of fields)if(!field.value.trim()){field.focus();return;}
  firstReading={A:fields[0].value.trim(),B:fields[1].value.trim()};
  for(const field of fields)field.readOnly=true;
  el('reveal').hidden=true;
  el('brief').textContent=${JSON.stringify(intents[intent]+' '+variations[vary])};
  el('review').hidden=false;
  el('heading').focus();
};
el('review').onsubmit=event=>{
  event.preventDefault();
  if(!firstReading)return;
  const answers=new FormData(el('review'));
  const assess=letter=>Object.fromEntries(['fidelity','facts','critical','evidence'].map(key=>[key,answers.get(key+letter).trim()]));
  const A=assess('A'),B=assess('B');
  if(!A.evidence||!B.evidence){el('review').elements.namedItem(!A.evidence?'evidenceA':'evidenceB').focus();return;}
  const report={version:1,firstReading,intent:'${intent}',vary:'${vary}',A,B,variation:answers.get('variation'),choice:answers.get('choice')};
  const link=document.createElement('a');
  link.href=URL.createObjectURL(new Blob([JSON.stringify(report,null,2)],{type:'application/json'}));
  link.download='parecer.json';
  link.click();
  setTimeout(()=>URL.revokeObjectURL(link.href),1000);
};
</script></html>`;
}

export async function createImageReview({control,candidate,out,intent,vary}) {
  if (typeof intent !== 'string' || typeof vary !== 'string' || !Object.hasOwn(intents,intent) || !Object.hasOwn(variations,vary)) invalid();
  const folder = localPath(out);
  const first = localPath(control), second = localPath(candidate);
  if (first === second) invalid();
  const controlImage = await readImage(first);
  const candidateImage = await readImage(second);
  const mapping = randomInt(2) ? {A:'control',B:'candidate'} : {A:'candidate',B:'control'};
  const images = {control:controlImage,candidate:candidateImage};
  const html = page({A:images[mapping.A],B:images[mapping.B]},intent,vary);
  await mkdir(folder,{mode:0o700});
  const privateFile = {mode:0o600,flag:'wx'};
  await writeFile(resolve(folder,'mapping.json'),JSON.stringify(mapping)+'\n',privateFile);
  await writeFile(resolve(folder,'review.html'),html,privateFile);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const options = Object.fromEntries(['control','candidate','out','intent','vary'].map(key=>[key,{type:'string'}]));
    const {values} = parseArgs({options});
    await createImageReview(values);
    console.log('Comparação local criada. Reserve o mapa até o fim da avaliação.');
  } catch {
    console.error('Não foi possível montar a avaliação. Confira os dois PNGs locais, a intenção, a variação e o destino novo.');
    process.exitCode=1;
  }
}
