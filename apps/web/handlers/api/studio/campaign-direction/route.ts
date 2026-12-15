import {authClient, authConfig} from '../../../../lib/supabase.ts';
import {ownsSupabaseProject, resolveSupabaseActor} from '../../../../lib/agent-auth.ts';
import {withWebOpenAiCredential} from '../../../../lib/web-openai-credential.ts';
import {campaignDirectionHandlers} from '../../../../lib/campaign-direction-route.ts';
import {createCampaignDirectionProvider} from '../../../../lib/campaign-direction-provider.ts';
import {readCampaignReference} from '../../../../lib/campaign-reference-reader.ts';

export const maxDuration = 90;
const unavailable = () => Response.json({error: 'campaign_unavailable'}, {status: 503, headers: {'Cache-Control': 'no-store'}});

function handlers(config: NonNullable<ReturnType<typeof authConfig>>) {
  return campaignDirectionHandlers({
    appOrigin: config.app,
    actor: async () => resolveSupabaseActor(await authClient(config)),
    ownsProject: (actor, projectId) => ownsSupabaseProject({config, actor, projectId}),
  }, {readReference: readCampaignReference, generate: createCampaignDirectionProvider()});
}

export async function PUT(request: Request) {
  const config = authConfig();
  return config ? handlers(config).read(request) : unavailable();
}

export async function POST(request: Request) {
  const config = authConfig();
  if (!config) return unavailable();
  return withWebOpenAiCredential(request, config, {bodyLimit: 2 * 1024 * 1024, keyLocation: 'separate'},
    prepared => handlers(config).generate(prepared.request, prepared.apiKey, prepared.actor));
}
