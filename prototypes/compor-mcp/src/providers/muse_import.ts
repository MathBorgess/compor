import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';

const READ_TOOLS = new Set(['list_workspaces', 'search', 'board_content', 'card_content']);
const WRITE_TOOLS = new Set([
  'note_create', 'url_create', 'card_create', 'board_create', 'chain_create',
  'card_move', 'card_gather', 'note_update', 'chain_update', 'delete', 'undelete',
]);
const ID_RE = /^[A-Za-z0-9_-]{1,128}$/;
const MAX_MESSAGE_BYTES = 16 * 1024 * 1024;
const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
const MAX_TEXT = 2000;
const MAX_TITLE = 160;
const DEFAULT_LIMIT = 50;
const MAX_LIMIT = 200;
const TIMEOUT_MS = 5000;

export type MuseErrorCode =
  | 'consent_required' | 'invalid_id' | 'not_installed' | 'not_running' | 'mcp_disabled'
  | 'incompatible_server' | 'not_found' | 'parse_failure' | 'oversize' | 'unavailable'
  | 'not_approved' | 'unsupported_media';

export class MuseError extends Error {
  readonly code: MuseErrorCode;
  constructor(code: MuseErrorCode, message: string) {
    super(message);
    this.code = code;
  }
}

type RecordValue = Record<string, unknown>;
export type ToolDescriptor = { name: string; inputSchema: { properties: RecordValue } };
export type ToolContent = { type: string; text?: string; data?: string; mimeType?: string };
export type ToolResult = { content: ToolContent[]; structuredContent?: unknown; isError: boolean };

export interface AllumeClient {
  listTools(): Promise<ToolDescriptor[]>;
  callTool(name: string, args: Record<string, string | number>): Promise<ToolResult>;
  close(): void;
}

export type MuseConsent = { source: 'muse'; scope: 'read_only'; boardId: string; grantedAt: string };

export type MuseCandidate =
  | { kind: 'image'; cardId: string; title: string | null; mimeType: string | null }
  | { kind: 'link'; cardId: string; title: string | null; url: string; handoff: 'pinterest' | 'behance' | null }
  | { kind: 'note'; cardId: string; title: string | null; text: string; untrusted: true };

export type MuseBoardImport = {
  boardId: string;
  candidates: MuseCandidate[];
  skipped: number;
  writeToolsVisible: boolean;
  provenance: {
    source: 'muse';
    app: 'allume';
    transport: 'local_stdio';
    boardId: string;
    retrievedAt: string;
    usage: 'preview_only';
    generationAuthority: false;
  };
};

export type ImportResult = { ok: true; value: MuseBoardImport } | { ok: false; error: MuseErrorCode };
export type ImageResult =
  | { ok: true; cardId: string; mimeType: string; bytes: Buffer; sha256: string }
  | { ok: false; error: MuseErrorCode };

const isRecord = (value: unknown): value is RecordValue =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

function text(value: unknown, max: number): string | null {
  if (typeof value !== 'string') return null;
  const clean = value.replace(/\p{Cc}+/gu, ' ').trim();
  return clean ? clean.slice(0, max) : null;
}

function classifyRpcError(message: string): MuseErrorCode {
  if (/disabled/i.test(message)) return 'mcp_disabled';
  if (/not running|connection|connect/i.test(message)) return 'not_running';
  if (/not found|unknown (board|card)/i.test(message)) return 'not_found';
  return 'unavailable';
}

/** Minimal MCP client over stdio (newline-delimited JSON-RPC) that only calls Allume read tools. */
export async function connectAllume(options: {
  command: string;
  args?: string[];
  env?: NodeJS.ProcessEnv;
  timeoutMs?: number;
}): Promise<AllumeClient> {
  const timeoutMs = options.timeoutMs ?? TIMEOUT_MS;
  const child = spawn(options.command, options.args ?? ['mcp'], {
    env: options.env ?? process.env,
    stdio: ['pipe', 'pipe', 'ignore'],
  });
  const pending = new Map<number, { resolve: (value: unknown) => void; reject: (error: MuseError) => void }>();
  let nextId = 1;
  let buffer = '';
  let failure: MuseError | null = null;

  const fail = (error: MuseError) => {
    failure ??= error;
    for (const entry of pending.values()) entry.reject(failure);
    pending.clear();
    child.kill();
  };
  child.on('error', (error: NodeJS.ErrnoException) =>
    fail(new MuseError(error.code === 'ENOENT' ? 'not_installed' : 'unavailable', 'Allume helper failed to start.')));
  child.on('exit', () => fail(new MuseError('unavailable', 'Allume helper exited.')));
  child.stdin.on('error', () => fail(new MuseError('unavailable', 'Allume helper closed stdin.')));
  child.stdout.setEncoding('utf8');
  child.stdout.on('data', (chunk: string) => {
    buffer += chunk;
    if (Buffer.byteLength(buffer) > MAX_MESSAGE_BYTES) return fail(new MuseError('oversize', 'MCP message too large.'));
    let newline;
    while ((newline = buffer.indexOf('\n')) >= 0) {
      const line = buffer.slice(0, newline).trim();
      buffer = buffer.slice(newline + 1);
      if (!line) continue;
      let message: unknown;
      try { message = JSON.parse(line); } catch { return fail(new MuseError('parse_failure', 'Invalid JSON-RPC line.')); }
      if (!isRecord(message) || typeof message.id !== 'number') continue;
      const entry = pending.get(message.id);
      if (!entry) continue;
      pending.delete(message.id);
      if (isRecord(message.error)) {
        const detail = typeof message.error.message === 'string' ? message.error.message : '';
        entry.reject(new MuseError(classifyRpcError(detail), 'Allume returned an error.'));
      } else entry.resolve(message.result);
    }
  });

  const send = (payload: RecordValue) => child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', ...payload })}\n`);
  const request = (method: string, params: RecordValue): Promise<unknown> => {
    if (failure) return Promise.reject(failure);
    const id = nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        pending.delete(id);
        reject(new MuseError('unavailable', `Allume did not answer ${method} in time.`));
      }, timeoutMs);
      timer.unref();
      pending.set(id, {
        resolve: value => { clearTimeout(timer); resolve(value); },
        reject: error => { clearTimeout(timer); reject(error); },
      });
      send({ id, method, params });
    });
  };

  try {
    await request('initialize', {
      protocolVersion: '2025-06-18',
      capabilities: {},
      clientInfo: { name: 'compor-muse-poc', version: '0.0.0' },
    });
    send({ method: 'notifications/initialized' });
  } catch (error) {
    child.kill();
    throw error;
  }

  return {
    async listTools() {
      const result = await request('tools/list', {});
      if (!isRecord(result) || !Array.isArray(result.tools)) throw new MuseError('incompatible_server', 'Invalid tools/list.');
      return result.tools.flatMap((tool): ToolDescriptor[] => {
        if (!isRecord(tool) || typeof tool.name !== 'string') return [];
        const schema = isRecord(tool.inputSchema) && isRecord(tool.inputSchema.properties) ? tool.inputSchema.properties : {};
        return [{ name: tool.name, inputSchema: { properties: schema } }];
      });
    },
    async callTool(name, args) {
      if (!READ_TOOLS.has(name)) throw new MuseError('consent_required', `Tool ${name} is outside the read-only allowlist.`);
      const result = await request('tools/call', { name, arguments: args });
      if (!isRecord(result) || !Array.isArray(result.content)) throw new MuseError('parse_failure', 'Invalid tools/call result.');
      const content = result.content.filter(isRecord).map((item): ToolContent => ({
        type: typeof item.type === 'string' ? item.type : 'unknown',
        ...(typeof item.text === 'string' ? { text: item.text } : {}),
        ...(typeof item.data === 'string' ? { data: item.data } : {}),
        ...(typeof item.mimeType === 'string' ? { mimeType: item.mimeType } : {}),
      }));
      return { content, structuredContent: result.structuredContent, isError: result.isError === true };
    },
    close() { child.stdin.end(); child.kill(); },
  };
}

function argName(tool: ToolDescriptor | undefined, candidates: string[]): string | null {
  return candidates.find(name => tool && Object.hasOwn(tool.inputSchema.properties, name)) ?? null;
}

function payload(result: ToolResult): unknown {
  if (result.isError) {
    const detail = result.content.map(item => item.text ?? '').join(' ');
    throw new MuseError(classifyRpcError(detail), 'Allume tool returned an error.');
  }
  if (result.structuredContent !== undefined) return result.structuredContent;
  const body = result.content.find(item => item.type === 'text')?.text;
  if (!body) throw new MuseError('parse_failure', 'Empty tool result.');
  try { return JSON.parse(body); } catch { throw new MuseError('parse_failure', 'Tool result is not JSON.'); }
}

function safeLink(input: unknown): { url: string; handoff: 'pinterest' | 'behance' | null } | null {
  if (typeof input !== 'string' || input.length > 2048 || /[\s\p{Cc}\\]/u.test(input)) return null;
  let url: URL;
  try { url = new URL(input); } catch { return null; }
  if (url.protocol !== 'https:' || url.username || url.password || url.port) return null;
  url.hash = '';
  const host = url.hostname.toLowerCase();
  const matches = (domain: string) => host === domain || host.endsWith(`.${domain}`);
  const handoff = matches('pinterest.com') || host === 'pin.it' ? 'pinterest' : matches('behance.net') ? 'behance' : null;
  return { url: url.href, handoff };
}

function toCandidate(card: unknown): MuseCandidate | null {
  if (!isRecord(card)) return null;
  const cardId = typeof card.id === 'string' && ID_RE.test(card.id) ? card.id : null;
  const kind = typeof card.type === 'string' ? card.type : typeof card.kind === 'string' ? card.kind : null;
  if (!cardId || !kind) return null;
  const title = text(card.title, MAX_TITLE);
  if (kind === 'image') {
    const mimeType = typeof card.mime_type === 'string' && /^image\/[a-z0-9.+-]+$/.test(card.mime_type) ? card.mime_type : null;
    return { kind: 'image', cardId, title, mimeType };
  }
  if (kind === 'url') {
    const link = safeLink(card.url);
    return link ? { kind: 'link', cardId, title, ...link } : null;
  }
  if (kind === 'note') {
    const body = text(card.body ?? card.text, MAX_TEXT);
    return body ? { kind: 'note', cardId, title, text: body, untrusted: true } : null;
  }
  return null;
}

function checkConsent(consent: MuseConsent | undefined, boardId: string): MuseErrorCode | null {
  if (!ID_RE.test(boardId)) return 'invalid_id';
  if (!consent || consent.source !== 'muse' || consent.scope !== 'read_only' || consent.boardId !== boardId ||
      Number.isNaN(Date.parse(consent.grantedAt))) return 'consent_required';
  return null;
}

const failed = (error: unknown): { ok: false; error: MuseErrorCode } =>
  ({ ok: false, error: error instanceof MuseError ? error.code : 'unavailable' });

/** Reads one board the person authorized and maps its cards to preview-only reference candidates. */
export async function importMuseBoard(options: {
  client: AllumeClient;
  consent?: MuseConsent;
  boardId: string;
  limit?: number;
  now?: () => Date;
}): Promise<ImportResult> {
  const consentError = checkConsent(options.consent, options.boardId);
  if (consentError) return { ok: false, error: consentError };
  try {
    const tools = await options.client.listTools();
    const boardTool = tools.find(tool => tool.name === 'board_content');
    const boardArg = argName(boardTool, ['board_id', 'board', 'id']);
    if (!boardArg) return { ok: false, error: 'incompatible_server' };
    const data = payload(await options.client.callTool('board_content', { [boardArg]: options.boardId }));
    const cards = Array.isArray(data) ? data : isRecord(data) && Array.isArray(data.cards) ? data.cards : null;
    if (!cards) return { ok: false, error: 'parse_failure' };
    const limit = Math.min(Math.max(1, Math.trunc(options.limit ?? DEFAULT_LIMIT)), MAX_LIMIT);
    const candidates = cards.map(toCandidate).filter((card): card is MuseCandidate => card !== null).slice(0, limit);
    return {
      ok: true,
      value: {
        boardId: options.boardId,
        candidates,
        skipped: cards.length - candidates.length,
        writeToolsVisible: tools.some(tool => WRITE_TOOLS.has(tool.name)),
        provenance: {
          source: 'muse',
          app: 'allume',
          transport: 'local_stdio',
          boardId: options.boardId,
          retrievedAt: (options.now ?? (() => new Date()))().toISOString(),
          usage: 'preview_only',
          generationAuthority: false,
        },
      },
    };
  } catch (error) {
    return failed(error);
  }
}

const SIGNATURES: Array<[string, (bytes: Buffer) => boolean]> = [
  ['image/png', b => b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))],
  ['image/jpeg', b => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff],
  ['image/webp', b => b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WEBP'],
];

/** Reads the bytes of one image card only after the person selected it; staging still sanitizes them. */
export async function loadApprovedImage(options: {
  client: AllumeClient;
  consent?: MuseConsent;
  boardId: string;
  cardId: string;
  approvedCardIds: ReadonlySet<string>;
  maxBytes?: number;
}): Promise<ImageResult> {
  const consentError = checkConsent(options.consent, options.boardId);
  if (consentError) return { ok: false, error: consentError };
  if (!ID_RE.test(options.cardId)) return { ok: false, error: 'invalid_id' };
  if (!options.approvedCardIds.has(options.cardId)) return { ok: false, error: 'not_approved' };
  try {
    const tools = await options.client.listTools();
    const cardTool = tools.find(tool => tool.name === 'card_content');
    const cardArg = argName(cardTool, ['card_id', 'card', 'id']);
    if (!cardArg) return { ok: false, error: 'incompatible_server' };
    const args: Record<string, string> = { [cardArg]: options.cardId };
    if (argName(cardTool, ['contents'])) args.contents = 'raw';
    const result = await options.client.callTool('card_content', args);
    if (result.isError) payload(result);
    const image = result.content.find(item => item.type === 'image' && item.data);
    if (!image?.data || !image.mimeType) return { ok: false, error: 'unsupported_media' };
    const maxBytes = options.maxBytes ?? MAX_IMAGE_BYTES;
    if (Math.floor(image.data.length * 3 / 4) > maxBytes + 2) return { ok: false, error: 'oversize' };
    if (!/^[A-Za-z0-9+/]*={0,2}$/.test(image.data)) return { ok: false, error: 'parse_failure' };
    const bytes = Buffer.from(image.data, 'base64');
    if (bytes.byteLength > maxBytes) return { ok: false, error: 'oversize' };
    const signature = SIGNATURES.find(([mime]) => mime === image.mimeType);
    if (!signature || !signature[1](bytes)) return { ok: false, error: 'unsupported_media' };
    return { ok: true, cardId: options.cardId, mimeType: image.mimeType, bytes, sha256: createHash('sha256').update(bytes).digest('hex') };
  } catch (error) {
    return failed(error);
  }
}
