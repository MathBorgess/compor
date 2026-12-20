import { resolveSupabaseActor } from '../../../../lib/agent-auth.ts';
import { authClient, authConfig } from '../../../../lib/supabase.ts';
import { studioAttemptsRoute } from '../../../../lib/studio-attempts-route.ts';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(request: Request) {
  return studioAttemptsRoute(request, authConfig(), async config => resolveSupabaseActor(await authClient(config)));
}
