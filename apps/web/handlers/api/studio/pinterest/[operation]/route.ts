import {authClient, authConfig} from '../../../../../lib/supabase.ts';
import {ownsSupabaseProject, resolveSupabaseActor} from '../../../../../lib/agent-auth.ts';
import {createPinterestRoute, pinterestProvider} from '../../../../../lib/pinterest-route.ts';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 30;

async function handle(request: Request, {params}: {params: Promise<{operation: string}>}) {
  const config = authConfig();
  if (!config) return Response.json({error: 'unavailable'}, {status: 503, headers: {'Cache-Control': 'no-store'}});
  const {operation} = await params;
  const provider = pinterestProvider(config.app);
  const route = createPinterestRoute({
    appOrigin: config.app,
    provider,
    resolveActor: async () => resolveSupabaseActor(await authClient(config)),
    ownsProject: (actor, projectId) => ownsSupabaseProject({config, actor, projectId}),
  });
  return route(operation, request);
}

export const GET = handle;
export const POST = handle;
