import {authClient,authConfig} from '../../../lib/supabase.ts';
import {resolveSupabaseActor,type Actor} from '../../../lib/agent-auth.ts';
import {createSupabaseReferenceOnboarding,type createReferenceOnboarding} from '../../../lib/reference-onboarding.ts';
import {onboardingAction} from '../../../lib/reference-onboarding-contract.ts';

const noStore = {'Cache-Control':'no-store'};
const json = (value:unknown,status=200) => Response.json(value,{status,headers:noStore});

export function createReferenceOnboardingHandler({appOrigin,resolveActor,service}:{
  appOrigin:string; resolveActor:()=>Promise<Actor|null>; service:ReturnType<typeof createReferenceOnboarding>;
}) {
  return async (request:Request) => {
    if (request.method==='POST' && request.headers.get('origin')!==appOrigin) return json({error:'invalid_origin'},403);
    try {
      const actor = await resolveActor();
      if (!actor) return json({error:'authentication_required'},401);
      if (request.method==='GET') return json(await service.getReferenceOnboardingStatus(actor));
      if (request.method!=='POST') return json({error:'method_not_allowed'},405);
      const input = onboardingAction.safeParse(await request.json().catch(()=>null));
      if (!input.success) return json({error:'invalid_action'},400);
      const action = input.data;
      if (action.action==='connect_provider') return json(await service.connectProvider(actor,action.provider));
      if (action.action==='approve_collection') return json(await service.approveCollection(actor,action.connectionId,action.externalId));
      return json(await service.startSoulDraft(actor));
    } catch {
      return json({error:'onboarding_unavailable'},503);
    }
  };
}

async function handle(request:Request) {
  const config = authConfig();
  if (!config || process.env.COMPOR_REFERENCE_ONBOARDING_ENABLED!=='true') return json({error:'onboarding_unavailable'},503);
  return createReferenceOnboardingHandler({
    appOrigin:config.app,resolveActor:async()=>resolveSupabaseActor(await authClient(config)),service:createSupabaseReferenceOnboarding(config),
  })(request);
}

export const GET = handle;
export const POST = handle;
