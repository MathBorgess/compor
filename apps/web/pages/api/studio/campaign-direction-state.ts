import {createSupabaseCampaignStore} from '@compor/remote-mcp/campaign-direction';
import {resolveSupabaseActor} from '../../../lib/agent-auth.ts';
import {campaignDirectionStateRoute} from '../../../lib/campaign-direction-state-route.ts';
import {pagesRoute} from '../../../lib/pages-route-adapter.ts';
import {authClient,authConfig} from '../../../lib/supabase.ts';

export const config={api:{bodyParser:false}};
export default pagesRoute('/api/studio/campaign-direction-state',{
  async POST(request) {
    const auth=authConfig();
    if(!auth)return Response.json({status:'unavailable'},{status:503,headers:{'Cache-Control':'no-store'}});
    return campaignDirectionStateRoute({
      appOrigin:auth.app,resolveActor:async()=>resolveSupabaseActor(await authClient(auth)),
      store:createSupabaseCampaignStore({url:auth.service,anonKey:auth.key}),
    })(request);
  },
});
