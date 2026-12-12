import { createHash, randomBytes } from 'node:crypto';
import { z } from 'zod';
import type { ReferenceAttribute } from '../staging/ephemeral_store.js';
import {
  buildAspectRationale,
  resolvePreviewThumbnailInMemory,
  type RawProviderCandidate,
} from './base_provider.js';
import { parsePinterestBoardRss } from './curated_pinterest.js';

export const PINTEREST_READ_ONLY_SCOPES = ['boards:read', 'pins:read', 'user_accounts:read'] as const;
const scopeSchema = z.enum(PINTEREST_READ_ONLY_SCOPES);
type PinterestScope = z.infer<typeof scopeSchema>;
const tokenEndpoint = 'https://api.pinterest.com/v5/oauth/token';
const pinIdSchema = z.string().regex(/^[A-Za-z0-9_-]{1,160}$/);
const verifierSchema = z.string().regex(/^[A-Za-z0-9._~-]{43,128}$/);
const bookmarkSchema = z.string().max(4096);
const pageSizeSchema = z.number().int().min(1).max(250);
const reservedPaths = new Set(['pin', 'search', 'ideas', 'oauth', 'settings', 'resource', 'login', 'logout', 'about', 'business', 'today', 'explore']);
const maxResponseBytes = 2 * 1024 * 1024;

export interface PinterestConnectionSession {
  access_token: string;
  token_type: 'Bearer';
  scopes: PinterestScope[];
  expires_at: string;
  connected_at: string;
}

interface OAuthClientOptions {
  clientId: string;
  redirectUri: string;
}

export function buildPinterestAuthorizationRequest({
  clientId,
  redirectUri,
  scopes = PINTEREST_READ_ONLY_SCOPES,
  state = randomBytes(32).toString('base64url'),
  codeVerifier = randomBytes(32).toString('base64url'),
}: OAuthClientOptions & { scopes?: readonly PinterestScope[]; state?: string; codeVerifier?: string }) {
  const validatedScopes = z.array(scopeSchema).min(1).parse(scopes);
  z.string().min(1).parse(state);
  verifierSchema.parse(codeVerifier);
  const code_challenge = createHash('sha256').update(codeVerifier).digest('base64url');
  const code_challenge_method = 'S256' as const;
  const url = new URL('https://www.pinterest.com/oauth/');
  url.search = new URLSearchParams({
    response_type: 'code', client_id: clientId, redirect_uri: redirectUri,
    scope: validatedScopes.join(','), state, code_challenge, code_challenge_method,
  }).toString();
  return { authorization_url: url.href, state, code_verifier: codeVerifier, code_challenge, code_challenge_method, scopes: validatedScopes };
}

async function requestText(fetchFn: typeof globalThis.fetch, url: string, init: RequestInit, label: string) {
  try {
    const response = await fetchFn(url, { ...init, redirect: 'error', signal: AbortSignal.timeout(5000) });
    if (!response.ok || !response.body) throw new Error();
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let result = '';
    let bytes = 0;
    try {
      for (;;) {
        const { value, done } = await reader.read();
        if (done) return result + decoder.decode();
        bytes += value.byteLength;
        if (bytes > maxResponseBytes) throw new Error();
        result += decoder.decode(value, { stream: true });
      }
    } finally {
      await reader.cancel().catch(() => {});
    }
  } catch {
    throw new Error(`Pinterest ${label} request failed.`);
  }
}

async function requestJson<T>(schema: z.ZodType<T>, fetchFn: typeof globalThis.fetch, url: string, init: RequestInit, label: string): Promise<T> {
  const text = await requestText(fetchFn, url, init, label);
  try {
    const payload: unknown = JSON.parse(text);
    return schema.parse(payload);
  } catch {
    throw new Error(`Invalid Pinterest ${label} response.`);
  }
}

const scopeListSchema = z.string().transform(value => value.split(/[,\s]+/).filter(Boolean))
  .pipe(z.array(scopeSchema).min(1));
const bearerTokenSchema = z.string().regex(/^[A-Za-z0-9._~+/=-]+$/);
const tokenResponseSchema = z.object({
  access_token: bearerTokenSchema,
  token_type: z.string().regex(/^Bearer$/i),
  scope: scopeListSchema,
  expires_in: z.number().int().min(1).max(315360000),
});

export async function exchangePinterestAuthorizationCode({
  clientId, clientSecret, redirectUri, code, codeVerifier, fetchFn = globalThis.fetch,
}: OAuthClientOptions & {
  clientSecret: string; code: string; codeVerifier?: string; fetchFn?: typeof globalThis.fetch;
}): Promise<PinterestConnectionSession> {
  const body = new URLSearchParams({ grant_type: 'authorization_code', code, redirect_uri: redirectUri });
  if (codeVerifier !== undefined) body.set('code_verifier', verifierSchema.parse(codeVerifier));
  const token = await requestJson(tokenResponseSchema, fetchFn, tokenEndpoint, {
    method: 'POST',
    headers: {
      Authorization: `Basic ${Buffer.from(`${clientId}:${clientSecret}`).toString('base64')}`,
      'Content-Type': 'application/x-www-form-urlencoded',
      Accept: 'application/json',
    },
    body,
  }, 'token exchange');
  const now = Date.now();
  return {
    access_token: token.access_token,
    token_type: 'Bearer',
    scopes: token.scope,
    connected_at: new Date(now).toISOString(),
    expires_at: new Date(now + token.expires_in * 1000).toISOString(),
  };
}

export function parsePinterestUrl(rawUrl: string):
  | { kind: 'pin'; pinId: string; canonicalUrl: string }
  | { kind: 'board'; slug: string; canonicalUrl: string } {
  const match = /^https:\/\/(?:www\.)?pinterest\.com(\/[^?#\\\s]*)?(?:[?#][^\s]*)?$/i.exec(rawUrl);
  if (!match) throw new Error('Expected an HTTPS Pinterest URL without credentials or a port.');
  const path = /^\/([A-Za-z0-9_-]{1,160})\/([A-Za-z0-9_-]{1,160})\/?$/.exec(match[1] ?? '');
  if (!path) throw new Error('Expected a Pinterest pin or board URL.');
  const [, first, second] = path;
  if (!first || !second) throw new Error('Expected a Pinterest pin or board URL.');
  if (first.toLowerCase() === 'pin') {
    return { kind: 'pin', pinId: second, canonicalUrl: `https://www.pinterest.com/pin/${second}/` };
  }
  if (reservedPaths.has(first.toLowerCase())) throw new Error('Reserved Pinterest paths are not board URLs.');
  const slug = `${first}/${second}`.toLowerCase();
  return { kind: 'board', slug, canonicalUrl: `https://www.pinterest.com/${slug}/` };
}

const boardSchema = z.object({
  id: pinIdSchema,
  name: z.string().min(1).max(300),
  description: z.string().max(2000).nullish(),
  privacy: z.string().max(40).optional(),
  pin_count: z.number().int().nonnegative().optional(),
});
export type PinterestBoardSummary = z.infer<typeof boardSchema>;

const pinterestImageUrlSchema = z.string().max(2000)
  .regex(/^https:\/\/i\.pinimg\.com\/[A-Za-z0-9_/-]+\.(?:jpe?g|png|webp)$/i);
const imageSchema = z.object({ url: pinterestImageUrlSchema });
const pinSchema = z.object({
  id: pinIdSchema,
  title: z.string().max(1000).nullish(),
  description: z.string().max(10000).nullish(),
  alt_text: z.string().max(2000).nullish(),
  media: z.object({ images: z.record(z.string(), imageSchema).nullish() }).nullish(),
});
const pageSchema = <T>(item: z.ZodType<T>) => z.object({
  items: z.array(item).max(250),
  bookmark: bookmarkSchema.nullish(),
});

interface ImportOptions {
  aspectFocus?: ReferenceAttribute[];
  targetFormat?: string;
  fetchThumbnail?: boolean;
}

interface PageOptions {
  bookmark?: string;
  pageSize?: number;
}

async function normalizePin(
  pin: { id: string; title?: string | null; description?: string | null; alt_text?: string | null },
  sourceId: string, previewUrl: string, mediaUrl: string,
  options: ImportOptions, fetchFn: typeof globalThis.fetch,
): Promise<RawProviderCandidate> {
  const thumbnail = options.fetchThumbnail === false ? null : await resolvePreviewThumbnailInMemory({ previewUrl, fetchFn });
  return {
    source_id: sourceId,
    origin_url: `https://www.pinterest.com/pin/${pin.id}/`,
    preview_url: previewUrl,
    media_url: mediaUrl,
    raw_title: pin.title ?? '',
    raw_caption: pin.description ?? '',
    raw_alt_text: pin.alt_text ?? undefined,
    aspect_rationale: buildAspectRationale(options.aspectFocus ?? [], options.targetFormat ?? 'instagram_carousel'),
    thumbnail_base64: thumbnail?.thumbnail_base64 ?? null,
    thumbnail_mime_type: thumbnail?.thumbnail_mime_type ?? null,
  };
}

function pinImages(pin: z.infer<typeof pinSchema>) {
  const images = pin.media?.images;
  if (!images) return null;
  const fallback = Object.values(images)[0]?.url;
  if (!fallback) return null;
  return {
    preview: images['150x150']?.url ?? images['400x300']?.url ?? images['600x']?.url ?? fallback,
    media: images['1200x']?.url ?? images['600x']?.url ?? images['400x300']?.url ?? fallback,
  };
}

export class PinterestImportClient {
  private readonly session: PinterestConnectionSession;
  private readonly fetchFn: typeof globalThis.fetch;
  private readonly apiBaseUrl: string;

  constructor({ session, fetchFn = globalThis.fetch, apiBaseUrl = 'https://api.pinterest.com' }: {
    session: PinterestConnectionSession; fetchFn?: typeof globalThis.fetch; apiBaseUrl?: string;
  }) {
    const base = new URL(apiBaseUrl);
    if (base.protocol !== 'https:' || base.username || base.password || base.search || base.hash || !/^\/(?:v5\/?)?$/.test(base.pathname)) {
      throw new Error('Expected an HTTPS base URL for Pinterest API v5.');
    }
    this.session = session;
    this.fetchFn = fetchFn;
    this.apiBaseUrl = `${base.origin}/v5`;
  }

  private async get<T>(schema: z.ZodType<T>, path: string, { bookmark, pageSize }: PageOptions = {}) {
    const expiresAt = Date.parse(this.session.expires_at);
    if (!Number.isFinite(expiresAt) || expiresAt <= Date.now() || !bearerTokenSchema.safeParse(this.session.access_token).success) {
      throw new Error('Pinterest authorization has expired or is invalid.');
    }
    const url = new URL(`${this.apiBaseUrl}${path}`);
    if (bookmark !== undefined) url.searchParams.set('bookmark', bookmarkSchema.parse(bookmark));
    if (pageSize !== undefined) url.searchParams.set('page_size', String(pageSizeSchema.parse(pageSize)));
    return requestJson(schema, this.fetchFn, url.href, {
      method: 'GET',
      headers: { Authorization: `Bearer ${this.session.access_token}`, Accept: 'application/json' },
    }, 'API');
  }

  async listBoards(options: PageOptions = {}) {
    const page = await this.get(pageSchema(boardSchema), '/boards', options);
    return { boards: page.items, bookmark: page.bookmark ?? null };
  }

  async importBoardPins({ boardId, boardSlug, bookmark, pageSize, ...options }: ImportOptions & PageOptions & {
    boardId: string; boardSlug?: string;
  }) {
    const id = pinIdSchema.parse(boardId);
    const page = await this.get(pageSchema(pinSchema), `/boards/${id}/pins`, { bookmark, pageSize });
    const candidates = await Promise.all(page.items.slice(0, pageSize).flatMap(pin => {
      const images = pinImages(pin);
      return images ? [normalizePin(pin, `pinterest_api:${boardSlug ?? id}`, images.preview, images.media, options, this.fetchFn)] : [];
    }));
    return { candidates, bookmark: page.bookmark ?? null };
  }

  async importPin({ pinId, ...options }: ImportOptions & { pinId: string }) {
    const id = pinIdSchema.parse(pinId);
    const pin = await this.get(pinSchema, `/pins/${id}`);
    if (pin.id !== id) throw new Error('Pinterest API returned a different pin.');
    const images = pinImages(pin);
    if (!images) throw new Error('Pinterest pin does not have an available image.');
    return normalizePin(pin, 'pinterest_api', images.preview, images.media, options, this.fetchFn);
  }
}

const rssPinSchema = pinSchema.pick({ id: true, title: true, description: true, alt_text: true }).extend({
  origin_url: z.string().max(1000),
  preview_url: pinterestImageUrlSchema,
  media_url: pinterestImageUrlSchema,
});
const rssDocumentSchema = z.string().regex(/<rss\b[^>]*>[\s\S]*<channel\b[^>]*>[\s\S]*<\/channel>[\s\S]*<\/rss>\s*$/i);

export async function importPublicPinterestBoardByUrl({
  boardUrl, limit = 6, fetchFn = globalThis.fetch, ...options
}: ImportOptions & { boardUrl: string; limit?: number; fetchFn?: typeof globalThis.fetch }): Promise<RawProviderCandidate[]> {
  const board = parsePinterestUrl(boardUrl);
  if (board.kind !== 'board') throw new Error('Public Pinterest import requires a board URL.');
  const count = z.number().int().min(1).max(12).parse(limit);
  const xml = await requestText(fetchFn, `https://www.pinterest.com/${board.slug}.rss`, {
    headers: { Accept: 'application/rss+xml, application/xml, text/xml' },
  }, 'RSS');
  if (!rssDocumentSchema.safeParse(xml).success) throw new Error('Invalid Pinterest RSS response.');
  const pins = new Map<string, z.infer<typeof rssPinSchema>>();
  for (const item of parsePinterestBoardRss(xml)) {
    const pin = rssPinSchema.safeParse(item);
    if (!pin.success || pins.has(pin.data.id)) continue;
    try {
      const origin = parsePinterestUrl(pin.data.origin_url);
      if (origin.kind !== 'pin' || origin.pinId !== pin.data.id) continue;
    } catch {
      continue;
    }
    pins.set(pin.data.id, pin.data);
    if (pins.size === count) break;
  }
  return Promise.all([...pins.values()].map(pin => normalizePin(
    pin, `pinterest_rss:${board.slug}`, pin.preview_url, pin.media_url, options, fetchFn,
  )));
}
