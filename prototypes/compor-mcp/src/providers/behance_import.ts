const PAGE_HOST = 'www.behance.net';
const IMAGE_HOST = 'mir-s3-cdn-cf.behance.net';
const MAX_PAGE_BYTES = 1024 * 1024;
const PAGE_TIMEOUT_MS = 5000;
const RESERVED_HANDLES = new Set([
  'about', 'account', 'assets', 'careers', 'discover', 'explore', 'feed', 'for-you',
  'gallery', 'hire', 'joblist', 'jobs', 'login', 'moodboard', 'moodboards',
  'notifications', 'pro', 'resources', 'search', 'settings', 'signup',
]);

type ReferenceKind = 'project' | 'profile' | 'moodboard';
type SourcePage = { kind: ReferenceKind; id: string; url: string };
type RecordValue = Record<string, unknown>;
type ImportError = 'invalid_url' | 'not_found' | 'blocked' | 'parse_failure' | 'oversize' | 'unavailable';

export type ReferenceCandidate = {
  kind: ReferenceKind;
  title: string;
  coverUrl: string | null;
  imageUrls: string[];
  tags: string[];
  fields: string[];
  provenance: {
    source: 'behance';
    sourceUrl: string;
    author: string | null;
    retrievedAt: string;
    usage: 'preview_only';
    generationAuthority: false;
  };
};

export type ImportResult =
  | { ok: true; candidate: ReferenceCandidate }
  | { ok: false; error: ImportError };

function httpsUrl(input: unknown): URL | null {
  if (typeof input !== 'string' || input.length > 2048 || !/^https:\/\//i.test(input) || /[\\\s\p{Cc}]/u.test(input)) return null;
  try {
    const url = new URL(input);
    return url.protocol === 'https:' && !url.port && !url.username && !url.password ? url : null;
  } catch {
    return null;
  }
}

export function parseBehanceUrl(input: unknown): SourcePage | null {
  const url = httpsUrl(input);
  if (!url || url.hostname === IMAGE_HOST ||
      !(url.hostname === 'behance.net' || url.hostname.endsWith('.behance.net'))) return null;
  const project = /^\/(gallery|moodboard)\/([1-9]\d{0,19})(?:\/[A-Za-z0-9_%.-]+)?\/?$/.exec(url.pathname);
  const profile = /^\/([A-Za-z0-9_-]{1,80})(?:\/moodboards)?\/?$/.exec(url.pathname);
  const handle = profile?.[1]?.toLowerCase();
  const sourceUrl = `https://${PAGE_HOST}${url.pathname.replace(/\/$/, '')}`;
  if (project?.[2]) return { kind: project[1] === 'gallery' ? 'project' : 'moodboard', id: project[2], url: sourceUrl };
  if (handle && !RESERVED_HANDLES.has(handle)) return { kind: 'profile', id: handle, url: sourceUrl };
  return null;
}

function previewUrl(input: unknown): string | null {
  const url = httpsUrl(input);
  if (url?.hostname !== IMAGE_HOST || !/\.(?:png|jpe?g|webp|gif|avif)$/i.test(url.pathname)) return null;
  url.hash = '';
  return url.href;
}

const ENTITIES: Record<string, string> = { amp: '&', apos: "'", gt: '>', lt: '<', nbsp: ' ', quot: '"' };
function decodeHtml(input: string): string {
  return input.replace(/&(#(?:x[\da-f]+|\d+)|[a-z]+);/gi, (entity, code: string) => {
    if (!code.startsWith('#')) return Object.hasOwn(ENTITIES, code) ? (ENTITIES[code] ?? entity) : entity;
    const hex = code[1]?.toLowerCase() === 'x';
    const value = Number.parseInt(code.slice(hex ? 2 : 1), hex ? 16 : 10);
    return value > 0 && value <= 0x10ffff && !(value >= 0xd800 && value <= 0xdfff)
      ? String.fromCodePoint(value) : entity;
  });
}

function attributes(tag: string): Map<string, string> {
  const result = new Map<string, string>();
  for (const match of tag.matchAll(/([^\s=/"'<>]+)\s*(?:=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g)) {
    const key = match[1]?.toLowerCase();
    if (!key) continue;
    if (!result.has(key)) result.set(key, decodeHtml(match[2] ?? match[3] ?? match[4] ?? ''));
  }
  return result;
}

function record(input: unknown): RecordValue {
  return typeof input === 'object' && input !== null && !Array.isArray(input) ? input as RecordValue : {};
}

function list(input: unknown): unknown[] {
  return Array.isArray(input) ? input : input == null ? [] : [input];
}

function readMetadata(html: string) {
  const meta = new Map<string, string[]>();
  const json: unknown[] = [];
  const tags = /<!--[\s\S]*?(?:-->|$)|<(script|style|textarea|title)(?=[\s/>])((?:"[^"]*"|'[^']*'|[^"'<>])*)>([\s\S]*?)(?:<\/\1\s*>|$)|<(meta|link)(?=[\s/>])((?:"[^"]*"|'[^']*'|[^"'<>])*)>|<\/?[a-z][\w:-]*(?:"[^"]*"|'[^']*'|[^"'<>])*>/gi;
  for (const match of html.matchAll(tags)) {
    const [, rawTextTag, rawTextAttrs, body, metadataTag, metadataAttrs] = match;
    if (rawTextTag?.toLowerCase() === 'script' && rawTextAttrs !== undefined && body !== undefined) {
      const type = attributes(rawTextAttrs).get('type')?.toLowerCase();
      const assignment = type ? null : /^\s*window\.(?:__INITIAL_STATE__|__PRELOADED_STATE__)\s*=\s*(\{[\s\S]*\})\s*;?\s*$/.exec(body);
      if (type !== 'application/ld+json' && type !== 'application/json' && !assignment) continue;
      try { json.push(JSON.parse(assignment?.[1] ?? body) as unknown); } catch {}
    } else if (metadataTag && metadataAttrs !== undefined) {
      const attr = attributes(metadataAttrs);
      const canonical = metadataTag.toLowerCase() === 'link' && attr.get('rel')?.toLowerCase() === 'canonical';
      const key = canonical ? 'canonical' : (attr.get('property') ?? attr.get('name'))?.toLowerCase();
      const value = attr.get(canonical ? 'href' : 'content');
      if (key && value) {
        const values = meta.get(key) ?? [];
        values.push(value);
        meta.set(key, values);
      }
    }
  }
  return { meta, json };
}

const ENTITY_TYPES: Record<ReferenceKind, string[]> = {
  project: ['CreativeWork', 'VisualArtwork', 'ImageGallery', 'Project'],
  profile: ['ProfilePage', 'Person', 'Organization'],
  moodboard: ['CollectionPage', 'ImageGallery', 'ItemList'],
};

function pageEntities(json: unknown[], page: SourcePage): RecordValue[] {
  const entities: RecordValue[] = [];
  const queue = json.map(value => ({ value, depth: 0, named: false }));
  for (let i = 0; i < queue.length && i < 512; i++) {
    const entry = queue[i];
    if (!entry) break;
    const { value, depth, named } = entry;
    if (Array.isArray(value)) {
      for (const item of value.slice(0, 64)) queue.push({ value: item, depth: depth + 1, named });
      continue;
    }
    const node = record(value);
    const declaredUrl = node.url ?? node['@id'];
    const declaredPage = typeof declaredUrl === 'string' ? parseBehanceUrl(declaredUrl) : null;
    const samePage = declaredPage?.kind === page.kind && declaredPage.id === page.id;
    const typed = list(node['@type']).some(type => typeof type === 'string' && ENTITY_TYPES[page.kind].includes(type));
    if (samePage || (declaredUrl == null && (named || typed))) entities.push(node);
    if (depth >= 6 || (declaredPage && !samePage)) continue;
    for (const key of ['@graph', 'props', 'pageProps', 'data', 'initialState', page.kind, 'mainEntity']) {
      if (node[key] != null) {
        queue.push({ value: node[key], depth: depth + 1, named: key === page.kind || (samePage && key === 'mainEntity') });
      }
    }
  }
  return entities;
}

function label(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  return value.replace(/\s+/g, ' ').trim().slice(0, 300) || null;
}

function name(value: unknown): string | null {
  const node = record(value);
  return label(value) ?? label(node.displayName ?? node.display_name ?? node.name ?? node.username);
}

function imageValue(value: unknown): string | null {
  const node = record(value);
  return previewUrl(value) ?? previewUrl(node.contentUrl) ?? previewUrl(node.url) ?? previewUrl(node.src);
}

function unique(values: (string | null)[], limit: number): string[] {
  return [...new Set(values.filter((value): value is string => Boolean(value)))].slice(0, limit);
}

function extractCandidate(html: string, page: SourcePage, retrievedAt: string): ReferenceCandidate | null {
  const { meta, json } = readMetadata(html);
  const entities = pageEntities(json, page);
  const title = entities.map(node => label(node.title ?? node.name)).find(Boolean)
    ?? label(meta.get('og:title')?.[0]) ?? label(meta.get('twitter:title')?.[0]);
  if (!title) return null;

  const author = entities.flatMap(node => [
    ...list(node.author), ...list(node.owner), ...list(node.owners), ...list(node.creator),
    ...(page.kind === 'profile' ? [node.mainEntity, node] : []),
  ]).map(name).find(Boolean) ?? label(meta.get('author')?.[0]) ?? null;
  const covers = unique([
    ...entities.flatMap(node => [node.cover, node.coverImage, node.thumbnailUrl, ...Object.values(record(node.covers))].map(imageValue)),
    ...['og:image', 'og:image:secure_url', 'twitter:image'].flatMap(key => (meta.get(key) ?? []).map(previewUrl)),
    ...entities.flatMap(node => list(node.image).map(imageValue)),
  ], 24);
  const images = entities.flatMap(node => [
    ...list(node.image).map(imageValue),
    ...list(node.modules).flatMap(module => {
      const item = record(module);
      return [imageValue(item), imageValue(item.image), ...list(item.images).map(imageValue)];
    }),
  ]);
  const tags = unique([
    ...entities.flatMap(node => [...list(node.tags), ...list(node.keywords)].flatMap(value =>
      typeof value === 'string' ? value.split(',').map(label) : [name(value)])),
    ...(meta.get('keywords') ?? []).flatMap(value => value.split(',').map(label)),
    ...(meta.get('article:tag') ?? []).map(label),
  ], 40);
  const fields = unique([
    ...entities.flatMap(node => [...list(node.fields), ...list(node.creativeFields)].map(name)),
    ...(meta.get('article:section') ?? []).map(label),
  ], 40);
  const canonical = [...(meta.get('canonical') ?? []), ...(meta.get('og:url') ?? [])]
    .map(parseBehanceUrl).find(value => value?.kind === page.kind && value.id === page.id);
  return {
    kind: page.kind, title, coverUrl: covers[0] ?? null, imageUrls: unique([...covers, ...images], 24), tags, fields,
    provenance: { source: 'behance', sourceUrl: canonical?.url ?? page.url, author, retrievedAt, usage: 'preview_only', generationAuthority: false },
  };
}

async function readPage(response: Response): Promise<{ html: string } | { error: 'oversize' | 'parse_failure' }> {
  if (Number(response.headers.get('content-length')) > MAX_PAGE_BYTES) {
    void response.body?.cancel().catch(() => {});
    return { error: 'oversize' };
  }
  if (!response.body) return { error: 'parse_failure' };
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let html = '', bytes = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return { html: html + decoder.decode() };
      bytes += value.byteLength;
      if (bytes > MAX_PAGE_BYTES) return { error: 'oversize' };
      html += decoder.decode(value, { stream: true });
    }
  } finally {
    void reader.cancel().catch(() => {});
  }
}

export async function importBehanceReference(
  input: unknown,
  { fetchApi = fetch, now = () => new Date() }: { fetchApi?: typeof fetch; now?: () => Date } = {},
): Promise<ImportResult> {
  const page = parseBehanceUrl(input);
  if (!page) return { ok: false, error: 'invalid_url' };
  let response: Response;
  try {
    response = await fetchApi(page.url, {
      headers: { accept: 'text/html, application/xhtml+xml' },
      redirect: 'manual', signal: AbortSignal.timeout(PAGE_TIMEOUT_MS),
    });
  } catch {
    return { ok: false, error: 'unavailable' };
  }
  const status = response.status;
  if (!response.ok || response.redirected || response.type === 'opaqueredirect') {
    void response.body?.cancel().catch(() => {});
    if (status === 404 || status === 410) return { ok: false, error: 'not_found' };
    if (response.redirected || response.type === 'opaqueredirect' || (status >= 300 && status < 400) ||
        [401, 403, 429, 451].includes(status)) return { ok: false, error: 'blocked' };
    return { ok: false, error: 'unavailable' };
  }
  if (!/^(?:text\/html|application\/xhtml\+xml)(?:\s*;|$)/i.test(response.headers.get('content-type') ?? '')) {
    void response.body?.cancel().catch(() => {});
    return { ok: false, error: 'parse_failure' };
  }
  let body: Awaited<ReturnType<typeof readPage>>;
  try { body = await readPage(response); }
  catch { return { ok: false, error: 'unavailable' }; }
  if ('error' in body) return { ok: false, error: body.error };
  const candidate = extractCandidate(body.html, page, now().toISOString());
  return candidate ? { ok: true, candidate } : { ok: false, error: 'parse_failure' };
}
