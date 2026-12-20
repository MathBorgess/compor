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
function baseMedia(){
  media??=sharp(Buffer.from(art)).jpeg({quality:87}).toBuffer().then(bytes=>bytes.toString('base64'));
  return media;
}
function embeddedTypography(){
  typography??=Promise.all(['dm-sans-regular.ttf','dm-sans-bold.ttf','DM-Sans-OFL.txt'].map(file=>
    readFile(join(process.cwd(),'public','studio',file)))).then(([regular,bold,license])=>
    `<desc>${escapeMarkup(license.toString('utf8'))}</desc><style>@font-face{font-family:DM Sans;src:url(data:font/ttf;base64,${regular.toString('base64')})}@font-face{font-family:DM Sans;src:url(data:font/ttf;base64,${bold.toString('base64')});font-weight:700}</style>`);
  return typography;
}

export async function atelieSvg(choice:RouteChoice,title:CampaignTitle,proof:Proof){
  const banner=proof==='banner', frontal=choice==='A', w=banner?1440:1080,h=banner?640:1350;
  const [x,y,width,height]=banner?[685,0,755,640]:[58,frontal?308:154,964,674];
  const color=proof==='poster2'?'#375c54':'#a1442f';
  const titleWords=title.split(' '), middle=!banner&&titleWords.length<=3?titleWords.length:Math.ceil(titleWords.length/2);
  const titleLines=[titleWords.slice(0,middle).join(' '),titleWords.slice(middle).join(' ')].filter(Boolean);
  const titleY=banner?249:frontal?177:933, lineHeight=banner?65:62;
  const titleMarkup=titleLines.map((line,i)=>`<tspan x="${banner?62:70}" y="${titleY+i*lineHeight}">${escapeMarkup(line)}</tspan>`).join('');
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}"><title>Ateliê Maré — prova de prototipagem</title>${await embeddedTypography()}
<rect width="${w}" height="${h}" fill="#f6ecd9"/><rect x="0" y="0" width="${w}" height="13" fill="${color}"/>
<image x="${x}" y="${y}" width="${width}" height="${height}" preserveAspectRatio="${banner?'xMidYMid slice':'xMidYMid meet'}" href="data:image/jpeg;base64,${await baseMedia()}"/>
<g font-family="DM Sans, DejaVu Sans, sans-serif" fill="#30231e">
<text x="70" y="99" font-size="37" letter-spacing="5">ATELIÊ MARÉ</text>
<text id="titulo" data-title="${escapeMarkup(title)}" font-size="${banner?53:57}" font-weight="bold">${titleMarkup}</text>
<text x="70" y="${banner?427:1148}" font-size="30">Para iniciantes</text>
<text x="70" y="${banner?493:1224}" font-size="47" font-weight="bold" fill="${color}">R$ 180</text>
<text x="70" y="${banner?590:1291}" font-size="18" letter-spacing="4">ESTUDO • ${routeNames[choice].toUpperCase()}</text></g></svg>`;
}

export async function ateliePng(choice:RouteChoice,title:CampaignTitle,proof:Proof){
  return sharp(Buffer.from(await atelieSvg(choice,title,proof))).png().toBuffer();
}

export async function reopenAtelieSvg(input:string) {
  if(input.length>680_000)return null;
  const title=campaignTitles.find(value=>input.includes(`data-title="${value}"`));
  if(!title)return null;
  for(const choice of ['A','B'] as const)for(const proof of ['poster1','poster2','banner'] as const){
    if(input.trim()===await atelieSvg(choice,title,proof))return {choice,title,proof};
  }
  return null;
}
