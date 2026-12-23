import {createHash, randomBytes} from 'node:crypto';
import {z} from 'zod';
import type {Actor} from './agent-auth.ts';
import {createPinterestApi, PinterestError} from './pinterest-api.ts';
import {createPinterestCurator, SelectionChanged} from './pinterest-curator.ts';
import {visualIntent} from './pinterest-intent.ts';
import {boardHandle, verifiedBoardId, pinterestPath, pinterestSession, setPinterestCookie, verifiedSessionId} from './pinterest-session.ts';

const noStore = {'Cache-Control': 'private, no-store', 'Referrer-Policy': 'no-referrer'};
const json = (data: unknown, status = 200) => Response.json(data, {status, headers: noStore});
const project = z.strictObject({projectId: z.uuid()});
const connected = project.extend({sessionId: z.uuid()});
const boards = connected.extend({bookmark: z.string().regex(/^[!-~]{1,2048}$/).optional()});
const pins = boards.extend({boardId: z.string().regex(/^[0-9]{1,32}\.[a-zA-Z0-9_-]{43}$/).optional()});
const curate = connected.extend({
  boardId:pins.shape.boardId,
  query:z.string().trim().min(1).max(320).refine(text => Boolean(visualIntent(text))),
  anchors:z.array(z.string().regex(/^[0-9]{1,32}$/)).min(1).max(6).refine(ids => new Set(ids).size === ids.length).optional(),
});
const schemas = {status: project, disconnect: connected, boards, pins, curate};
type PostOperation = keyof typeof schemas | 'start';
type RequestBody = z.infer<typeof project> & Partial<z.infer<typeof pins> & z.infer<typeof curate>>;

export function pinterestProvider(appOrigin: string, env: NodeJS.ProcessEnv = process.env) {
  const {PINTEREST_CLIENT_ID: clientId, PINTEREST_CLIENT_SECRET: clientSecret, PINTEREST_COOKIE_KEY: secret} = env;
  if (!clientId || !/^\d+$/.test(clientId) || !clientSecret || /\s/.test(clientSecret) || !secret) return null;
  const key = Buffer.from(secret, 'base64');
  if (key.length !== 32 || key.toString('base64') !== secret) return null;
  const redirectUri = appOrigin + pinterestPath + '/callback';
  return {clientId, key, api: createPinterestApi({clientId, clientSecret, redirectUri}), curator:createPinterestCurator(env)};
}

type Dependencies = {
  appOrigin: string;
  resolveActor: () => Promise<Actor | null>;
  ownsProject: (actor: Actor, projectId: string) => Promise<boolean>;
  provider: ReturnType<typeof pinterestProvider>;
  now?: () => number;
};
type Provider = NonNullable<Dependencies['provider']>;
type Session = ReturnType<typeof pinterestSession>;

const pageStyle = `
body{margin:0;background:#eff4f3;color:#172539;font:1rem/1.5 system-ui,sans-serif}
main{max-width:30rem;margin:14vh auto;padding:1.5rem}
strong{font-size:1.125rem;color:#664eb4}
h1{margin:1rem 0 .5rem;font-size:clamp(1.5rem,5vw,2rem);line-height:1.15}
p{margin:0;color:#5b6877}`;
const styleHash = createHash('sha256').update(pageStyle).digest('base64');

// The authorization tab stays on the registered redirect URI. No site scripts,
// subrequests, secondary redirects or reflected OAuth query values.
function resultPage(status: number) {
  const title = status === 200 ? 'Pinterest conectado' : 'Não foi possível conectar o Pinterest';
  const next = status === 200 ? 'para verificar quais pins e pastas estão disponíveis.' : 'para tentar de novo.';
  const html = '<!doctype html><html lang="pt-BR"><meta charset="utf-8">' +
    '<meta name="viewport" content="width=device-width,initial-scale=1">' +
    '<title>' + title + ' · Compor</title><style>' + pageStyle + '</style>' +
    '<main><strong>Compor</strong><h1>' + title + '</h1>' +
    '<p>Feche esta aba e volte ao Compor ' + next + '</p></main></html>';
  return new Response(html, {status, headers: {
    ...noStore, 'Content-Type': 'text/html; charset=utf-8',
    'Content-Security-Policy': `default-src 'none'; style-src 'sha256-${styleHash}'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'`,
    'X-Content-Type-Options': 'nosniff', 'Cross-Origin-Opener-Policy': 'same-origin',
  }});
}

async function inputFor(request: Request, operation: PostOperation): Promise<RequestBody> {
  const form = operation === 'start';
  const mediaType = request.headers.get('content-type')?.split(';')[0].trim().toLowerCase();
  if (!request.body || mediaType !== (form ? 'application/x-www-form-urlencoded' : 'application/json')) throw Error();
  const reader = request.body.getReader(), chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const {done, value} = await reader.read();
      if (done) break;
      size += value.length;
      if (size > 8192) throw Error();
      chunks.push(value);
    }
  } finally { await reader.cancel().catch(() => {}); }
  const text = new TextDecoder('utf-8', {fatal: true}).decode(Buffer.concat(chunks));
  if (form) {
    const params = new URLSearchParams(text);
    const values = Object.fromEntries(params);
    if (params.size !== Object.keys(values).length) throw Error();
    return project.parse(values);
  }
  return schemas[operation].parse(JSON.parse(text));
}

async function callback(
  request: Request, actor: Actor, provider: Provider, session: Session, deps: Dependencies,
) {
  const pending = session.read('pending');
  const query = new URL(request.url).searchParams;
  if (!pending || query.getAll('state').length !== 1 || query.get('state') !== pending.value) return resultPage(400);
  const consume = (response: Response) => setPinterestCookie(response, deps.appOrigin, 'pending');
  const code = query.get('code');
  if (query.has('error') || query.getAll('code').length !== 1 || !code || !/^[!-~]{1,4096}$/.test(code)) {
    return consume(resultPage(400));
  }
  try {
    if (!await deps.ownsProject(actor, pending.projectId)) return consume(resultPage(404));
    const {accessToken, expiresIn} = await provider.api.exchange(code);
    if (!Number.isSafeInteger(expiresIn) || expiresIn <= 0) return consume(resultPage(503));
    return consume(session.issue(resultPage(200), 'access', pending.projectId, accessToken, Math.min(3600, expiresIn)));
  } catch { return consume(resultPage(503)); }
}

async function list(
  operation: 'boards' | 'pins' | 'curate', input: RequestBody, provider: Provider, signal:AbortSignal,
  access: NonNullable<ReturnType<Session['read']>>,
) {
  try {
    if (operation === 'boards') {
      const {boards, bookmark} = await provider.api.boards(access.value, input.bookmark);
      return json({boards: boards.map(({id, name}) => ({id: boardHandle(id, access.boardKey), name})), bookmark});
    }
    const boardId = input.boardId ? verifiedBoardId(input.boardId, access.boardKey) : undefined;
    if (boardId === null) return json({error: 'invalid_request'}, 400);
    if (operation === 'curate') {
      if (!provider.curator || !input.query) return json({error:'unavailable'},503);
      return json(await provider.curator(provider.api, access.value, {
        query:input.query, anchors:input.anchors, boardId,
      },signal));
    }
    const {references, bookmark} = await provider.api.pins(access.value, boardId, input.bookmark);
    return json({references: references.map(({id, title, originUrl, previewUrl}) => ({
      id, title, originUrl, previewUrl,
    })), bookmark});
  } catch (error) {
    if (error instanceof SelectionChanged) return json({error:'selection_changed'},422);
    if (error instanceof PinterestError && error.status === 401) {
      // A late response must not erase a newer OAuth grant from another tab.
      return json({error: 'connection_required'}, 401);
    }
    if (error instanceof PinterestError && error.status === 403) return json({error: error.reason ?? 'access_denied'}, 403);
    if (error instanceof PinterestError && error.status === 429) return json({error: 'rate_limit'}, 429);
    return json({error: 'unavailable'}, 503);
  }
}

async function post(
  operation: PostOperation, request: Request, actor: Actor, deps: Dependencies, session: Session | null,
) {
  const {appOrigin, provider} = deps;
  const input = await inputFor(request, operation).catch(() => null);
  if (!input) return json({error: 'invalid_request'}, 400);
  if (!await deps.ownsProject(actor, input.projectId)) return json({error: 'not_found'}, 404);
  const stored = session?.read('access');
  const access = stored?.projectId === input.projectId ? stored : null;
  if (operation === 'status') return json({
    available: Boolean(provider), connected: Boolean(access),
    ...(access && provider?.curator ? {curation:true} : {}),
    ...(access ? {sessionId: access.sessionId, expiresAt: access.expires} : {}),
  });
  if (!provider || !session) return operation === 'start' ? resultPage(503) : json({error: 'unavailable'}, 503);
  if (operation === 'start') {
    const state = randomBytes(32).toString('base64url');
    const response = new Response(null, {status: 303, headers: {...noStore, Location: provider.api.authorize(state)}});
    return session.issue(response, 'pending', input.projectId, state, 600);
  }
  if (!access || input.sessionId !== access.sessionId) {
    return json({error: 'connection_required'}, 401);
  }
  if (operation === 'disconnect') {
    const response = json({available: true, connected: false});
    setPinterestCookie(response, appOrigin, 'pending');
    return setPinterestCookie(response, appOrigin, 'access');
  }
  const response = await list(operation, input, provider, request.signal, access);
  if (access.expires <= (deps.now ?? Date.now)()) return json({error:'connection_required'},401);
  return response;
}

function isOperation(value: string): value is PostOperation | 'callback' {
  return value === 'callback' || value === 'start' || Object.hasOwn(schemas, value);
}

export function createPinterestRoute(deps: Dependencies) {
  return async (operation: string, request: Request) => {
    if (!isOperation(operation)) return json({error: 'not_found'}, 404);
    const isCallback = operation === 'callback';
    if (request.method !== (isCallback ? 'GET' : 'POST')) return json({error: 'method_not_allowed'}, 405);
    if (!isCallback && request.headers.get('origin') !== deps.appOrigin) return json({error: 'invalid_origin'}, 403);
    const failure = (status: number) => isCallback || operation === 'start'
      ? resultPage(status) : json({error: status === 401 ? 'authentication_required' : 'unavailable'}, status);
    try {
      const actor = await deps.resolveActor();
      const sessionId = actor && verifiedSessionId(actor);
      if (!actor || !sessionId) return failure(401);
      const provider = deps.provider;
      const session = provider && pinterestSession(request, deps.appOrigin, actor, sessionId, provider, deps.now ?? Date.now);
      if (isCallback) return provider && session ? await callback(request, actor, provider, session, deps) : failure(503);
      return await post(operation, request, actor, deps, session);
    } catch { return failure(503); }
  };
}
