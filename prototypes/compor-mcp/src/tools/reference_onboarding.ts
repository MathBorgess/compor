import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {StreamableHTTPClientTransport} from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import type {McpServer} from '@modelcontextprotocol/sdk/server/mcp.js';
import {z} from 'zod';

type Tool = 'get_reference_onboarding_status'|'start_soul_draft';
const summary = z.strictObject({
  needsOnboarding:z.boolean(),nextStep:z.enum(['connect_provider','approve_collections','start_soul','review_soul_draft','ready']),
  connectUrl:z.url(),soulDraft:z.strictObject({version:z.string().regex(/^[A-Za-z0-9_-]{1,100}$/),status:z.literal('draft')}).nullable(),
});

export function referenceOnboardingOptions(env:NodeJS.ProcessEnv,fetchApi:typeof fetch=fetch) {
  try {
    const origin = new URL(env.COMPOR_REFERENCE_ONBOARDING_ORIGIN ?? '');
    const token = env.COMPOR_REFERENCE_ONBOARDING_TOKEN ?? '';
    if (origin.protocol!=='https:' || origin.href!==origin.origin+'/' || !/^[^\s]{1,8192}$/.test(token)) return undefined;
    return async (tool:Tool) => {
      const client = new Client({name:'compor-stdio-onboarding',version:'0.0.0'});
      try {
        await client.connect(new StreamableHTTPClientTransport(new URL('/api/mcp',origin),{
          requestInit:{headers:{authorization:`Bearer ${token}`},redirect:'error'},
          fetch:fetchApi,
        }));
        const result = await client.callTool({name:tool,arguments:tool==='start_soul_draft'?{requestedByUser:true}:{}});
        if (result.isError) throw Error('onboarding_unavailable');
        const value = summary.parse(result.structuredContent);
        if (new URL(value.connectUrl).origin!==origin.origin) throw Error('invalid_onboarding_url');
        return value;
      } finally { await client.close(); }
    };
  } catch { return undefined; }
}

export function registerReferenceOnboardingTools(server:McpServer,call:ReturnType<typeof referenceOnboardingOptions>) {
  async function run(tool:Tool) {
    try {
      if (!call) throw Error('onboarding_unavailable');
      const result = await call(tool);
      return {content:[{type:'text' as const,text:JSON.stringify(result)}],structuredContent:result};
    } catch {
      return {isError:true,content:[{type:'text' as const,text:'Configuração de fontes e SOUL da conta indisponível neste MCP local.'}],
        structuredContent:{status:'unavailable'}};
    }
  }
  server.registerTool('get_reference_onboarding_status',{
    description:'Consulta o estado de fontes e SOUL da conta Compor configurada pelo host. Siga o link para autorizar fontes no navegador.',
    inputSchema:z.strictObject({}),annotations:{readOnlyHint:true,destructiveHint:false},
  },()=>run('get_reference_onboarding_status'));
  server.registerTool('start_soul_draft',{
    description:'Só após pedido explícito, solicita um rascunho a partir das referências já aprovadas na conta. Não ativa o SOUL.',
    inputSchema:z.strictObject({requestedByUser:z.literal(true)}),annotations:{destructiveHint:false,idempotentHint:true},
  },()=>run('start_soul_draft'));
}
