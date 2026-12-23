import {createCipheriv, createDecipheriv, randomBytes, randomUUID, createHmac, timingSafeEqual} from 'node:crypto';
import {z} from 'zod';
import type {Actor} from './agent-auth.ts';

export const pinterestPath = '/api/studio/pinterest';
const names = {pending: 'compor-pin-state', access: 'compor-pin-session'};
type Kind = keyof typeof names;
const claims = z.object({sub: z.uuid(), session_id: z.uuid()});
const envelope = z.strictObject({
  projectId: z.uuid(), expires: z.int().positive(), value: z.string().regex(/^[!-~]{1,2400}$/),
  sessionId: z.uuid(), boardKey: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
});

// Only use the exact JWT authenticated by resolveSupabaseActor. A token refresh keeps
// its session_id, whereas signing in again (even as the same user) creates a new one.
export function verifiedSessionId(actor: Actor) {
  try {
    const parts = actor.token.split('.');
    if (parts.length !== 3) return null;
    const payload = claims.parse(JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8')));
    return payload.sub === actor.userId ? payload.session_id : null;
  } catch { return null; }
}

export function setPinterestCookie(response: Response, origin: string, kind: Kind, value = '', maxAge = 0) {
  const secure = origin.startsWith('https://') ? '; Secure' : '';
  response.headers.append('Set-Cookie',
    `${names[kind]}=${value}; Path=${pinterestPath}; Max-Age=${maxAge}; HttpOnly; SameSite=Lax${secure}`);
  return response;
}

export function pinterestSession(
  request: Request, origin: string, actor: Actor, sessionId: string,
  provider: {clientId: string; key: Buffer}, now: () => number,
) {
  const aad = (kind: Kind) => Buffer.from(JSON.stringify([
    'pinterest.v1', kind, origin, provider.clientId, actor.userId, sessionId,
  ]));
  function issue(response: Response, kind: Kind, projectId: string, value: string, maxAge: number) {
    const data = envelope.parse({projectId, value, expires: now() + maxAge * 1000,
      sessionId: randomUUID(), boardKey: randomBytes(32).toString('base64url')});
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', provider.key, iv);
    cipher.setAAD(aad(kind));
    const encrypted = Buffer.concat([iv, cipher.update(JSON.stringify(data)), cipher.final(), cipher.getAuthTag()]);
    const encoded = encrypted.toString('base64url');
    if (encoded.length > 3800) throw Error('Invalid cookie size');
    return setPinterestCookie(response, origin, kind, encoded, maxAge);
  }
  function read(kind: Kind) {
    const prefix = names[kind] + '=';
    const cookies = request.headers.get('cookie')?.split(';').map(item => item.trim()).filter(item => item.startsWith(prefix));
    if (cookies?.length !== 1) return null;
    const raw = cookies[0].slice(prefix.length);
    if (!/^[A-Za-z0-9_-]{40,3800}$/.test(raw)) return null;
    try {
      const data = Buffer.from(raw, 'base64url');
      if (data.toString('base64url') !== raw) return null;
      const decipher = createDecipheriv('aes-256-gcm', provider.key, data.subarray(0, 12));
      decipher.setAAD(aad(kind));
      decipher.setAuthTag(data.subarray(-16));
      const buffer = Buffer.concat([decipher.update(data.subarray(12, -16)), decipher.final()]);
      const parsed = envelope.parse(JSON.parse(buffer.toString('utf8')));
      return parsed.expires > now() ? parsed : null;
    } catch { return null; }
  }
  return {issue, read};
}

// Only accept boards returned by the account listing for this exact connection.
// There is no persistent list of boards or shared signing key between grants.
export function boardHandle(id: string, key: string) {
  return id + '.' + createHmac('sha256', key).update(id).digest('base64url');
}

export function verifiedBoardId(handle: string, key: string) {
  const id = handle.split('.')[0];
  const expected = Buffer.from(boardHandle(id, key));
  const supplied = Buffer.from(handle);
  return supplied.length === expected.length && timingSafeEqual(supplied, expected) ? id : null;
}
