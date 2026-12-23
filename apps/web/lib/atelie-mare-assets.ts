import {campaignRequestSchema, campaignTitles, type CampaignRequest, type CampaignResult,
  type CampaignTitle} from '@compor/remote-mcp/campaign-direction';
import {ateliePng, atelieSvg, prepareAtelieTypography, routeNames, type Proof, type ProofMedia} from './atelie-mare-proof.ts';
import {headers, html, type ProofRevision} from './atelie-mare-view.ts';

export type Run = (input:CampaignRequest)=>Promise<CampaignResult>;
export function proofOf(result:CampaignResult):ProofRevision|undefined {
  if(result.status!=='found'||result.contract.review!=='approved')return;
  const ws=result.contract.workspace;
  if(ws?.choice==='A'||ws?.choice==='B')return {choice:ws.choice,title:ws.title,imageId:ws.imageId,version:result.version};
}

const attachment=(value:BodyInit,type:string,filename?:string)=>new Response(value,{headers:{...headers,'Content-Type':type,
  ...(filename?{'Content-Disposition':`attachment; filename="${filename}"`}:{}),
  ...(type==='image/svg+xml'?{'Content-Security-Policy':"default-src 'none'; style-src 'unsafe-inline'; font-src data:; img-src data:; sandbox"}:{}),
}});
export async function portableSvg(choice:'A'|'B',title:CampaignTitle,proof:Proof,filename?:string,source?:ProofMedia){
  const started=performance.now();
  const response=attachment(await atelieSvg(choice,title,proof,source),'image/svg+xml',filename);
  response.headers.set('Server-Timing',`svg;dur=${(performance.now()-started).toFixed(1)}`);
  return response;
}


export async function pinnedProof(projectId:string,version:number,run:Run){
  const request=campaignRequestSchema.safeParse({op:'proof',projectId,version});
  if(!request.success)return;
  const proof=proofOf(await run(request.data));
  return proof?.version===version?proof:undefined;
}

type MediaFor=(proof:ProofRevision)=>Promise<ProofMedia|undefined>;

// All three download formats must describe the proof on the page that supplied the link.
export async function serveAsset(params:URLSearchParams, projectId:string, run:Run,mediaFor:MediaFor) {
  const asset=params.get('asset');
  const unavailable=()=>html('<h1>Prova indisponível</h1>',404);
  if(!asset||params.getAll('asset').length!==1)return unavailable();
  if(asset==='example'||asset==='example-txt'){
    const access=await run({op:'read',projectId});
    if(access.status!=='found'&&access.status!=='absent')return unavailable();
    if(asset==='example-txt')return attachment('Ateliê Maré\nOficina para iniciantes · R$ 180\n','text/plain; charset=utf-8','exemplo-atelie-mare.txt');
    return attachment(new Uint8Array(await ateliePng('A',campaignTitles[0],'poster1')),'image/png');
  }
  const raw=params.get('version');
  if(!raw||params.getAll('version').length!==1||!/^[1-9][0-9]{0,9}$/.test(raw))return unavailable();
  const proofVersion=await pinnedProof(projectId,Number(raw),run);
  if(!proofVersion)return unavailable();
  const {choice,title:approvedTitle,version}=proofVersion;
  if(asset==='markdown')return attachment(`# Ateliê Maré\n\nContrato criativo aprovado · v${version}\n\n- Oficina para iniciantes\n- R$ 180\n- Sem data, horário, local ou vagas. Não inventar.\n- Ref 2: omitir data. Ref 3: manter o aro inteiro. O contrato prevalece.\n- Rota: ${routeNames[choice]}\n- Título da prova: ${approvedTitle}\n`,'text/markdown; charset=utf-8','atelie-mare.md');
  const selected=/^(poster1|poster2|banner)(?:-(png|svg|reopen-(A|B)))?$/.exec(asset);
  if(!selected)return unavailable();
  const proof=selected[1] as Proof;
  const reopeningExample=selected[3]&&params.get('original')==='example';
  const source=reopeningExample?undefined:await mediaFor(proofVersion);
  if(selected[2]==='png')return attachment(new Uint8Array(await ateliePng(choice,approvedTitle,proof,source)),
    'image/png',`atelie-mare-${proof}.png`);
  if(selected[2]==='svg')return portableSvg(choice,approvedTitle,proof,`atelie-mare-${proof}.svg`,source);
  // Preview the same self-contained document as the editable export. Only
  // the allowlisted local previews can change the title or route here.
  const title=campaignTitles.find(title=>title===params.get('title'))??approvedTitle;
  const route=selected[3]==='A'||selected[3]==='B'?selected[3]:choice;
  prepareAtelieTypography();
  return portableSvg(route,title,proof,undefined,source);
}
