import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { getDefaultEnvironment } from '@modelcontextprotocol/sdk/client/stdio.js';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import { importBehanceReference } from '../providers/behance_import.js';
import { connectAllume, importMuseBoard, MuseError } from '../providers/muse_import.js';
import {
  importPublicPinterestBoardByUrl, parsePinterestUrl, PINTEREST_READ_ONLY_SCOPES, PinterestImportClient,
  type PinterestConnectionSession,
} from '../providers/pinterest_import.js';
import { sanitize_external_metadata } from '../security/text_sanitizer.js';

const boardId = z.string().regex(/^[A-Za-z0-9_-]{1,128}$/);
const url = z.string().max(2000);
const sourceInput = z.discriminatedUnion('source', [
  z.strictObject({ source: z.literal('pinterest'), url, limit: z.int().min(1).max(12).default(6), consent: z.literal(true) }),
  z.strictObject({ source: z.literal('behance'), url, consent: z.literal(true) }),
  z.strictObject({ source: z.literal('muse'), boardId, limit: z.int().min(1).max(20).default(10), consent: z.literal(true) }),
]);
type Input = z.infer<typeof sourceInput>;

export interface ReferenceSourceOptions {
  livePublic?: boolean;
  pinterestSession?: PinterestConnectionSession;
  allume?: { command: string; boardId: string };
}

export function referenceSourceOptions(env: NodeJS.ProcessEnv): ReferenceSourceOptions {
  const accessToken = env.PINTEREST_ACCESS_TOKEN?.trim();
  const now = new Date().toISOString();
  return {
    livePublic: env.COMPOR_POC_LIVE_PUBLIC === 'true',
    pinterestSession: accessToken ? {
      access_token: accessToken, token_type: 'Bearer', scopes: [...PINTEREST_READ_ONLY_SCOPES],
      connected_at: now, expires_at: env.PINTEREST_TOKEN_EXPIRES_AT ?? '',
    } : undefined,
    allume: env.COMPOR_ALLUME_COMMAND && env.COMPOR_ALLUME_BOARD_ID
      ? { command: env.COMPOR_ALLUME_COMMAND, boardId: env.COMPOR_ALLUME_BOARD_ID } : undefined,
  };
}

const fixture = (path: string) => new URL(`../../test/fixtures/${path}`, import.meta.url);
const safety = { usage: 'preview_only', generationAuthority: false, untrusted: true } as const;
const publicDemoBoard = 'https://www.pinterest.com/compor-demo/editorial/';
const publicDemoPin = 'https://www.pinterest.com/pin/4711/';
const demoBehance = 'https://www.behance.net/gallery/123456';
const demoMuse = 'board_moodboard';

function captureLink(origin: string, value: string, rawTitle?: string | null) {
  const { untrusted_external_caption: { title } } = sanitize_external_metadata({ title: rawTitle });
  return { kind: 'link', value, origin, ...(title ? { title: title.slice(0, 160) } : {}) } as const;
}

function reply(data: Record<string, unknown>, isError = false) {
  return { ...(isError ? { isError } : {}), structuredContent: data, content: [{ type: 'text' as const, text: JSON.stringify(data) }] };
}

async function pinterest(input: Extract<Input, { source: 'pinterest' }>, options: ReferenceSourceOptions) {
  const source = 'pinterest';
  let parsed: ReturnType<typeof parsePinterestUrl>;
  try { parsed = parsePinterestUrl(input.url); }
  catch { return reply({ source, code: 'invalid_url' }, true); }
  const live = parsed.kind === 'board' ? options.livePublic : Boolean(options.pinterestSession);
  const mode = live ? 'live' : 'fixture';
  if (!live && parsed.canonicalUrl !== (parsed.kind === 'board' ? publicDemoBoard : publicDemoPin)) {
    return reply({ source, mode, code: 'fixture_only', examples: [publicDemoBoard, publicDemoPin] }, true);
  }
  const fetchFixture: typeof fetch = async endpoint => {
    if (endpoint === 'https://www.pinterest.com/compor-demo/editorial.rss') {
      return new Response(await readFile(fixture('pinterest/board.rss'), 'utf8'));
    }
    if (endpoint === 'https://api.pinterest.com/v5/pins/4711') {
      return Response.json({
        id: '4711', title: 'Cartaz editorial (fixture)',
        media: { images: { '400x300': { url: 'https://i.pinimg.com/236x/example.jpg' } } },
      });
    }
    throw new Error('Unexpected Pinterest fixture request');
  };
  const fetchFn = live ? undefined : fetchFixture;
  try {
    const raw = parsed.kind === 'board'
      ? await importPublicPinterestBoardByUrl({ boardUrl: parsed.canonicalUrl, limit: input.limit, fetchThumbnail: false, fetchFn })
      : [await new PinterestImportClient({
          session: options.pinterestSession ?? {
            access_token: 'fixture', token_type: 'Bearer', scopes: [], connected_at: '', expires_at: '9999-01-01T00:00:00Z',
          },
          fetchFn,
        }).importPin({ pinId: parsed.pinId, fetchThumbnail: false })];
    return reply({ source, mode, ...safety, candidates: raw.map(pin => ({
      previewUrl: pin.preview_url,
      capture: captureLink(`${source}:${mode}`, pin.origin_url, pin.raw_title),
    })) });
  } catch {
    return reply({ source, mode, code: 'pinterest_unavailable' }, true);
  }
}

async function behance(input: Extract<Input, { source: 'behance' }>, options: ReferenceSourceOptions) {
  const source = 'behance';
  const mode = options.livePublic ? 'live' : 'fixture';
  if (!options.livePublic && input.url !== demoBehance) {
    return reply({ source, mode, code: 'fixture_only', examples: [demoBehance] }, true);
  }
  const fetchApi: typeof fetch | undefined = options.livePublic ? undefined : async () =>
    new Response(await readFile(fixture('behance/project.html'), 'utf8'), { headers: { 'content-type': 'text/html' } });
  const result = await importBehanceReference(input.url, { fetchApi });
  if (!result.ok) return reply({ source, mode, code: result.error }, true);
  const { candidate } = result;
  return reply({ source, mode, ...safety, candidates: [{
    previewUrl: candidate.coverUrl,
    imageUrls: candidate.imageUrls,
    capture: captureLink(`${source}:${mode}`, candidate.provenance.sourceUrl, candidate.title),
  }] });
}

async function muse(input: Extract<Input, { source: 'muse' }>, options: ReferenceSourceOptions) {
  const source = 'muse';
  const mode = options.allume ? 'live' : 'fixture';
  if (input.boardId !== (options.allume?.boardId ?? demoMuse)) {
    return options.allume
      ? reply({ source, mode, code: 'board_not_authorized' }, true)
      : reply({ source, mode, code: 'fixture_only', examples: [demoMuse] }, true);
  }
  try {
    const client = await connectAllume(options.allume
      ? { command: options.allume.command, env: getDefaultEnvironment() }
      : { command: process.execPath, args: [fileURLToPath(fixture('muse/fake-allume.mjs'))], env: getDefaultEnvironment() });
    try {
      const { boardId, limit } = input;
      const result = await importMuseBoard({
        client, boardId, limit, consent: { source, boardId, scope: 'read_only', grantedAt: new Date().toISOString() },
      });
      if (!result.ok) return reply({ source, mode, code: result.error }, true);
      const { candidates, skipped, writeToolsVisible } = result.value;
      return reply({ source, mode, ...safety, boardId, skipped, writeToolsVisible, candidates: candidates.map(card => ({
        cardId: card.cardId,
        kind: card.kind,
        ...(card.kind === 'image' ? { title: card.title, capture: null }
          : card.kind === 'link' ? { handoff: card.handoff, capture: captureLink(`${source}:${mode}:${boardId}`, card.url, card.title) }
            : { capture: { kind: 'text', value: card.text, ...(card.title ? { title: card.title } : {}), origin: `${source}:${mode}:${boardId}` } }),
      })) });
    } finally {
      client.close();
    }
  } catch (error) {
    return reply({ source, mode, code: error instanceof MuseError ? error.code : 'unavailable' }, true);
  }
}

export function registerReferenceSourceTools(server: McpServer, options: ReferenceSourceOptions) {
  server.registerTool('preview_reference_source', {
    description: 'Mostra prévias do Pinterest, Behance ou Muse, sem guardar nem gerar. Peça autorização antes de consultar; envie só os candidatos escolhidos pela pessoa para add_reference.',
    inputSchema: z.strictObject({ request: sourceInput }),
    annotations: { readOnlyHint: true, openWorldHint: true },
  }, ({ request }) => {
    switch (request.source) {
      case 'pinterest': return pinterest(request, options);
      case 'behance': return behance(request, options);
      case 'muse': return muse(request, options);
    }
  });
}
