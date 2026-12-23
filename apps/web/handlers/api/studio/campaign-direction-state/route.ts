import {createSupabaseCampaignStore} from '@compor/remote-mcp/campaign-direction';
import {resolveSupabaseActor} from '../../../../lib/agent-auth.ts';
import {campaignDirectionStateRoute} from '../../../../lib/campaign-direction-state-route.ts';
import {authClient,authConfig} from '../../../../lib/supabase.ts';
import {cookies} from '../../../../lib/pages-request-cookies.ts';
import {createExplorationImageStore} from '../../../../lib/exploration-image-store.ts';
import {atelieMareWorkspace} from '../../../../lib/atelie-mare-workspace.ts';

function composition(auth:NonNullable<ReturnType<typeof authConfig>>){
  return {
    appOrigin:auth.app,resolveActor:async()=>resolveSupabaseActor(await authClient(auth)),
    store:createSupabaseCampaignStore({url:auth.service,anonKey:auth.key}),
  };
}
const unavailable=()=>Response.json({status:'unavailable'},{status:503,headers:{'Cache-Control':'no-store'}});
const soulName=(userId:string)=>`compor-mare-soul-${userId}`;
function workspace(auth:NonNullable<ReturnType<typeof authConfig>>){
  return atelieMareWorkspace({...composition(auth),
    images:process.env.COMPOR_PRIVATE_IMAGES_ENABLED==='true'?createExplorationImageStore(auth):undefined,
    soul:{
    async read({userId}){
      try{
        const entry=(await cookies()).get(soulName(userId));
        if(!entry||entry.value.length>3000)return null;
        const value=JSON.parse(Buffer.from(entry.value,'base64url').toString('utf8'));
        return typeof value?.text==='string'&&value.text.length<=500&&typeof value.active==='boolean'?
          {text:value.text,active:value.active}:null;
      }catch{return null;}
    },
    async write({userId},soul){
      (await cookies()).set(soulName(userId),Buffer.from(JSON.stringify(soul)).toString('base64url'),{
        path:'/api/studio/campaign-direction-state',httpOnly:true,secure:auth.app.startsWith('https:'),sameSite:'strict',maxAge:86400*90,
      });
    },
  }});
}

export async function GET(request:Request){
  const auth=authConfig();
  return auth?workspace(auth)(request):unavailable();
}

export async function POST(request:Request){
  const auth=authConfig();
  if(!auth)return unavailable();
  return /^application\/json(?:\s*;|$)/i.test(request.headers.get('content-type')??'')?
    campaignDirectionStateRoute(composition(auth))(request):workspace(auth)(request);
}
