import sharp from 'sharp';
import {readFile} from 'node:fs/promises';
import {join} from 'node:path';
import {campaignTitles, type CampaignTitle} from '@compor/remote-mcp/campaign-direction';

export const escapeMarkup=(value:string)=>value.replace(/[&<>"']/g,char=>({
  '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;',
}[char]??char));
export type RouteChoice='A'|'B';
export type Proof='poster1'|'poster2'|'banner';
export const routeNames={A:'Mesa Aberta',B:'Matéria em Foco'} as const;

const art = `<svg xmlns="http://www.w3.org/2000/svg" width="1080" height="750" viewBox="0 0 1080 750">
<defs><linearGradient id="paper" x2="1" y2="1"><stop stop-color="#e5c4a0"/><stop offset="1" stop-color="#86604b"/></linearGradient>
<radialGradient id="clay" cx=".33" cy=".28" r=".78"><stop stop-color="#f3cf9a"/><stop offset=".72" stop-color="#b46b4c"/><stop offset="1" stop-color="#773f31"/></radialGradient>
<filter id="shadow"><feGaussianBlur stdDeviation="26"/></filter>
<filter id="grain"><feTurbulence type="fractalNoise" baseFrequency=".64" numOctaves="3" stitchTiles="stitch" seed="87"/><feColorMatrix type="saturate" values="0"/></filter></defs>
<path fill="url(#paper)" d="M0 0H1080V750H0z"/><path fill="#e8ceae" opacity=".48" d="M0 0H428L221 750H0z"/>
<path d="M0 507 1080 295M0 578 1080 366M0 666 1080 454M0 719 1080 507" stroke="#f9e0bc" opacity=".14" stroke-width="3"/>
<g transform="rotate(-13 565 360)"><ellipse cx="616" cy="455" rx="279" ry="169" fill="#3d1e17" opacity=".53" filter="url(#shadow)"/>
<path d="M294 349Q338 610 563 596Q788 588 837 349z" fill="#84503e" stroke="#683628" stroke-width="4"/>
<ellipse cx="565" cy="345" rx="272" ry="170" fill="#c48762" stroke="#6e4939" stroke-width="5"/>
<ellipse cx="565" cy="345" rx="255" ry="154" fill="url(#clay)" stroke="#f5b88a" stroke-width="6"/>
<ellipse cx="565" cy="352" rx="208" ry="119" fill="none" stroke="#f1c796" opacity=".34" stroke-width="2"/>
<ellipse cx="565" cy="357" rx="168" ry="87" fill="none" stroke="#7a4136" opacity=".34" stroke-width="3"/>
<path d="M345 305Q407 204 552 203M366 380Q412 460 552 477" fill="none" stroke="#fad6a2" opacity=".48" stroke-width="3"/></g>
<path fill="#7f685a" opacity=".24" filter="url(#grain)" d="M0 0H1080V750H0z"/></svg>`;
let media:Promise<string>|undefined;
let typography:Promise<string>|undefined;
const regularFont=join(process.cwd(),'public','studio','dm-sans-regular.ttf');
const boldFont=join(process.cwd(),'public','studio','dm-sans-bold.ttf');
function baseMedia(){
  media??=sharp(Buffer.from(art)).jpeg({quality:87}).toBuffer().then(bytes=>bytes.toString('base64'));
  return media;
}
function embeddedTypography(){
  typography??=Promise.all([readFile(regularFont),readFile(boldFont),readFile(join(process.cwd(),'public','studio','DM-Sans-OFL.txt'))])
    .then(([regular,bold,license])=>
      `<desc>${escapeMarkup(license.toString('utf8'))}</desc><style>@font-face{font-family:"DM Sans";src:url(data:font/ttf;base64,${regular.toString('base64')}) format("truetype");font-weight:400}@font-face{font-family:"DM Sans";src:url(data:font/ttf;base64,${bold.toString('base64')}) format("truetype");font-weight:700}</style>`);
  return typography;
}

type Line={text:string;x:number;y:number;size:number;bold?:boolean;color?:string;spacing?:number};
const brand:Line={text:'ATELIÊ MARÉ',x:70,y:99,size:37,spacing:5};
function layout(choice:RouteChoice,title:CampaignTitle,proof:Proof){
  const banner=proof==='banner', frontal=choice==='A', w=banner?1440:1080,h=banner?640:1350;
  const [x,y,width,height]=banner?[685,0,755,640]:[58,frontal?308:154,964,674];
  const color=proof==='poster2'?'#375c54':'#a1442f';
  const titleWords=title.split(' '), middle=!banner&&titleWords.length<=3?titleWords.length:Math.ceil(titleWords.length/2);
  const titleLines=[titleWords.slice(0,middle).join(' '),titleWords.slice(middle).join(' ')].filter(Boolean);
  const titleY=banner?249:frontal?177:933, lineHeight=banner?65:62;
  const headings:Line[]=titleLines.map((text,i)=>({text,x:banner?62:70,y:titleY+i*lineHeight,size:banner?53:57,bold:true}));
  const footer:Line[]=[
    {text:'Para iniciantes',x:70,y:banner?427:1148,size:30},
    {text:'R$ 180',x:70,y:banner?493:1224,size:47,bold:true,color},
    {text:'ESTUDO • '+routeNames[choice].toUpperCase(),x:70,y:banner?590:1291,size:18,spacing:4},
  ];
  const frame=`<rect width="${w}" height="${h}" fill="#f6ecd9"/><rect x="0" y="0" width="${w}" height="13" fill="${color}"/>`;
  return {w,h,frame,brand,headings,footer,image:`x="${x}" y="${y}" width="${width}" height="${height}" preserveAspectRatio="${banner?'xMidYMid slice':'xMidYMid meet'}"`};
}
const root=(w:number,h:number)=>`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">`;
export type ProofMedia={version:number;jpeg:string};
export async function proofMedia(version:number,bytes:Buffer):Promise<ProofMedia>{
  const source=sharp(bytes,{limitInputPixels:16_000_000});
  const metadata=await source.metadata();
  if(metadata.format!=='png'||(metadata.pages??1)!==1)throw Error('invalid_image');
  const frame=source.autoOrient().flatten({background:'#f6ecd9'}).resize(1080,750,{fit:'inside',withoutEnlargement:true});
  // Keep the portable file within the existing canonical upload limit, including both fonts.
  for(const quality of [90,75]){
    const jpeg=await frame.clone().jpeg({quality}).toBuffer();
    if(jpeg.length<=400_000)return {version,jpeg:jpeg.toString('base64')};
  }
  throw Error('image_too_large');
}

async function image(attributes:string,source?:ProofMedia){
  const size=source?attributes.replace('xMidYMid slice','xMidYMid meet'):attributes;
  return `<image ${size} xmlns:xlink="http://www.w3.org/1999/xlink"${source?` data-version="${source.version}"`:''} xlink:href="data:image/jpeg;base64,${source?.jpeg??await baseMedia()}"/>`;
}
const xmlLine=({text,x,y,size,bold,color,spacing}:Line)=>`<text x="${x}" y="${y}" font-size="${size}"${bold?' font-weight="700"':''}${color?` fill="${color}"`:''}${spacing?` letter-spacing="${spacing}"`:''}>${escapeMarkup(text)}</text>`;
export async function atelieSvg(choice:RouteChoice,title:CampaignTitle,proof:Proof,source?:ProofMedia){
  const design=layout(choice,title,proof);
  const titleMarkup=design.headings.map(({text,x,y})=>`<tspan x="${x}" y="${y}">${escapeMarkup(text)}</tspan>`).join('');
  return `${root(design.w,design.h)}<title>Ateliê Maré — prova de prototipagem</title>${await embeddedTypography()}
${design.frame}${await image(design.image,source)}
<g font-family="DM Sans" fill="#30231e">${xmlLine(design.brand)}
<text id="titulo" data-title="${escapeMarkup(title)}" font-size="${design.headings[0].size}" font-weight="700">${titleMarkup}</text>
${design.footer.map(xmlLine).join('')}</g></svg>`;
}

async function rasterLine({text,x,y,size,bold=false,color='#30231e',spacing=0}:Line){
  const {data,info}=await sharp({text:{
    text:`<span foreground="${color}" letter_spacing="${spacing*1024}">${escapeMarkup(text)}</span>`,
    font:`DM Sans${bold?' Bold':''} ${size}`,fontfile:bold?boldFont:regularFont,dpi:72,rgba:true,
  }}).png().toBuffer({resolveWithObject:true});
  const capHeight=Math.round(size*.73);
  return {input:data,left:x,top:y-Math.min(capHeight,info.height)};
}

// All prototypes use a single fixed brand line. Preparing just this glyph
// layer alongside the first preview amortizes cold font loading for PNG.
// Export works independently on another worker or after a cold start.
let brandLayer:ReturnType<typeof rasterLine>|undefined;
function brandGlyphs(){
  brandLayer??=rasterLine(brand).catch(error=>{brandLayer=undefined;throw error;});
  return brandLayer;
}
export function prepareAtelieTypography(){
  void brandGlyphs().catch(()=>{ /* A later, explicit PNG export still checks the font. */ });
}

async function renderPng(choice:RouteChoice,title:CampaignTitle,proof:Proof,source?:ProofMedia){
  const design=layout(choice,title,proof);
  const background=Buffer.from(`${root(design.w,design.h)}${design.frame}${await image(design.image,source)}</svg>`);
  const glyphs=await Promise.all([brandGlyphs(),...[...design.headings,...design.footer].map(rasterLine)]);
  return sharp(background).composite(glyphs).png().toBuffer();
}

const pngProofs=new Map<string,Promise<Buffer>>();
export function ateliePng(choice:RouteChoice,title:CampaignTitle,proof:Proof,source?:ProofMedia){
  if(source)return renderPng(choice,title,proof,source);
  const key=choice+':'+title+':'+proof;
  const cached=pngProofs.get(key);
  if(cached)return cached;
  const rendered=renderPng(choice,title,proof).catch(error=>{pngProofs.delete(key);throw error;});
  pngProofs.set(key,rendered);
  return rendered;
}

export async function reopenAtelieSvg(input:string,resolve?:(version:number)=>Promise<ProofMedia|undefined>) {
  if(input.length>680_000)return null;
  const title=campaignTitles.find(value=>input.includes(`data-title="${value}"`));
  if(!title)return null;
  const version=/ data-version="([1-9][0-9]{0,9})"/.exec(input)?.[1];
  const source=version?await resolve?.(Number(version)):undefined;
  if(version&&!source)return null;
  for(const choice of ['A','B'] as const)for(const proof of ['poster1','poster2','banner'] as const){
    const canonical=await atelieSvg(choice,title,proof,source);
    if(input.trim()===canonical)return source?{choice,title,proof,version:source.version}:{choice,title,proof};
    // Originals exported before Inkscape 1.1 compatibility used SVG 2 href.
    if(!source&&input.trim()===canonical.replace(' xmlns:xlink="http://www.w3.org/1999/xlink" xlink:href=', ' href='))
      return {choice,title,proof};
  }
  return null;
}
