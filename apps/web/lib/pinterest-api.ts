import {Buffer} from 'node:buffer';
import {z} from 'zod';
import {pinPreviewSchema} from './reference-exploration-contract.ts';

// Server only. The optional metadata is for an in-memory evaluation, never the UI.
export type PinterestPin = {
  id: string; title: string; originUrl: string; previewUrl: string;
  description?: string; alt_text?: string;
};
type Config = {clientId: string; clientSecret: string; redirectUri: string; includeMetadata?: boolean};
const apiBase = 'https://api.pinterest.com/v5/';
const scopes = ['boards:read', 'pins:read'];
const pageSize = 12;
const id = z.string().regex(/^[0-9]{1,32}$/);
const cursor = z.string().regex(/^[!-~]{1,2048}$/);
const bearer = z.string().regex(/^[!-~]{1,2400}$/);
const grant = z.object({
  token_type: z.string().regex(/^bearer$/i), access_token: bearer,
  expires_in: z.int().positive(), scope: z.string(),
});
const page = z.object({
  items: z.array(z.unknown()).max(pageSize),
  bookmark: cursor.nullish(),
});
const board = z.object({
  id, name: z.string().trim().min(1).max(300),
  privacy: z.literal('PUBLIC').optional(), is_ads_only: z.literal(false).optional(),
});
const images = z.record(z.string(), z.unknown());
const frame = z.object({item_type: z.literal('image'), images});
const pin = z.object({
  id, title: z.string().nullish(), is_removable: z.literal(false).nullish(),
  description: z.string().nullish(), alt_text: z.string().nullish(),
  privacy: z.literal('PUBLIC').optional(),
  pin_type: z.string().refine(value => value !== 'PRIVATE').optional(),
  media: z.union([
    z.object({media_type: z.literal('image'), images}),
    z.object({media_type: z.literal('multiple_images'), items: z.array(z.unknown())}),
  ]),
});
const preview = z.object({url: pinPreviewSchema});

function toPin(value: unknown, includeMetadata: boolean): PinterestPin[] {
  const parsed = pin.safeParse(value);
  if (!parsed.success) return [];
  const {id, title, media, description, alt_text} = parsed.data;
  const frames = media.media_type === 'image' ? [media.images] : media.items.flatMap(item => {
    const parsed = frame.safeParse(item);
    return parsed.success ? [parsed.data.images] : [];
  });
  for (const images of frames) {
    for (const size of ['600x', '400x300', '1200x', '150x150']) {
      const result = preview.safeParse(images[size]);
      if (result.success) return [{
        id, originUrl: `https://www.pinterest.com/pin/${id}/`,
        title: title?.trim().slice(0, 300) || 'Pin do Pinterest', previewUrl: result.data.url,
        ...(includeMetadata && description ? {description: description.slice(0, 1000)} : {}),
        ...(includeMetadata && alt_text ? {alt_text: alt_text.slice(0, 1000)} : {}),
      }];
    }
  }
  return [];
}

export class PinterestError extends Error {
  readonly status: number;
  readonly reason?: 'pinner_data_access_denied' | 'insufficient_scope';
  constructor(status: number, reason?: PinterestError['reason']) {
    super('pinterest_unavailable');
    this.status = status;
    this.reason = reason;
  }
}

async function readJson(response: Response): Promise<unknown> {
  const type = response.headers.get('content-type')?.split(';')[0].trim().toLowerCase();
  if (![200, 401, 403].includes(response.status) || !response.body || type !== 'application/json') {
    await response.body?.cancel().catch(() => {});
    throw new PinterestError([401, 403, 429].includes(response.status) ? response.status : 502);
  }
  if (response.status === 200) return readBody(response.body);
  const error = z.object({code:z.number().optional(), message:z.string().optional()})
    .safeParse(await readBody(response.body).catch(() => null));
  if (response.status === 403 && error.success &&
      (error.data.code === 6410 || error.data.message === 'PINNER_DATA_ACCESS_DENIED')) {
    throw new PinterestError(403, 'pinner_data_access_denied');
  }
  if (response.status === 401 && error.success && error.data.code === 3) {
    throw new PinterestError(403, 'insufficient_scope');
  }
  throw new PinterestError(response.status);
}

async function readBody(body: ReadableStream<Uint8Array>): Promise<unknown> {
  const reader = body.getReader(), chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const {done, value} = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > 1024 * 1024) throw new PinterestError(502);
      chunks.push(value);
    }
    return JSON.parse(new TextDecoder('utf-8', {fatal: true}).decode(Buffer.concat(chunks)));
  } finally {
    await reader.cancel().catch(() => {});
  }
}

export function createPinterestApi({clientId, clientSecret, redirectUri, includeMetadata = false}: Config, fetchApi: typeof fetch = fetch) {
  async function request(url: URL, init: RequestInit): Promise<unknown> {
    try {
      const response = await fetchApi(url, {
        ...init, cache: 'no-store', redirect: 'error', credentials: 'omit',
        signal: init.signal ? AbortSignal.any([AbortSignal.timeout(8000), init.signal]) : AbortSignal.timeout(8000),
      });
      return await readJson(response);
    } catch (error) {
      if (error instanceof PinterestError) throw error;
      throw new PinterestError(502);
    }
  }

  async function list(path: string, accessToken: string, bookmark?: string, signal?:AbortSignal) {
    if (!bearer.safeParse(accessToken).success) throw new PinterestError(401);
    const url = new URL(path, apiBase);
    url.searchParams.set('page_size', String(pageSize));
    if (bookmark !== undefined) {
      if (!cursor.safeParse(bookmark).success) throw new PinterestError(400);
      url.searchParams.set('bookmark', bookmark);
    }
    const result = page.safeParse(await request(url, {
      method: 'GET', headers: {authorization: `Bearer ${accessToken}`}, signal,
    }));
    if (!result.success) throw new PinterestError(502);
    const {items, bookmark: next} = result.data;
    return {items, ...(next && next !== bookmark ? {bookmark: next} : {})};
  }

  function references(items: unknown[]) {
    return items.flatMap(item => toPin(item, includeMetadata));
  }

  return {
    authorize(state: string) {
      const url = new URL('https://www.pinterest.com/oauth/');
      url.search = new URLSearchParams({
        client_id: clientId, redirect_uri: redirectUri, response_type: 'code', scope: scopes.join(','), state,
      }).toString();
      return url.href;
    },

    async exchange(code: string) {
      const basic = Buffer.from(`${clientId}:${clientSecret}`).toString('base64');
      const result = grant.safeParse(await request(new URL('oauth/token', apiBase), {
        method: 'POST',
        headers: {authorization: `Basic ${basic}`, 'content-type': 'application/x-www-form-urlencoded'},
        body: new URLSearchParams({grant_type: 'authorization_code', redirect_uri: redirectUri, code}),
      }));
      if (!result.success) throw new PinterestError(502);
      const granted = result.data.scope.trim().split(/[, ]+/);
      if (granted.length !== scopes.length || !scopes.every(scope => granted.includes(scope))) throw new PinterestError(502);
      return {accessToken: result.data.access_token, expiresIn: result.data.expires_in};
    },

    async boards(accessToken: string, bookmark?: string, signal?:AbortSignal) {
      const {items, ...pagination} = await list('boards?privacy=PUBLIC', accessToken, bookmark, signal);
      const boards = items.flatMap(item => {
        const result = board.safeParse(item);
        if (!result.success) return [];
        const {id, name} = result.data;
        return [{id, name}];
      });
      return {boards, ...pagination};
    },

    async pins(accessToken: string, boardId?: string, bookmark?: string, options?:{signal:AbortSignal; reportSkipped:boolean}) {
      if (boardId !== undefined && !id.safeParse(boardId).success) throw new PinterestError(400);
      const path = boardId === undefined ? 'pins?include_protected_pins=false' : `boards/${boardId}/pins`;
      const {items, ...pagination} = await list(path, accessToken, bookmark, options?.signal);
      const compatible = references(items);
      return {references: compatible, ...(includeMetadata || options?.reportSkipped ? {skipped:items.length-compatible.length} : {}), ...pagination};
    },
  };
}
