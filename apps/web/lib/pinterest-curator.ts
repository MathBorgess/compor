import {z} from 'zod';
import {pinPreviewSchema} from './reference-exploration-contract.ts';
import type {createPinterestApi, PinterestPin} from './pinterest-api.ts';
import {visualCues, visualIntent} from './pinterest-intent.ts';

type Library = Pick<ReturnType<typeof createPinterestApi>, 'boards' | 'pins'>;
type Selection = {query:string; boardId?:string; anchors?:string[]};
const maxImages = 32, maxPages = 4, maxPreviewBytes = 512 * 1024;
const curationMs = 21_000, responseReserveMs = 1_000;
const score = z.number().min(-1.00001).max(1.00001);
const matchFloor = 0.22; // Exploratory cutoff for the pinned CLIP weights, not a probability.
const requestOptions = {credentials:'omit', redirect:'error', cache:'no-store'} as const;
export class SelectionChanged extends Error {}

async function bounded(response:Response, limit:number) {
  if (!response.ok || !response.body) throw Error();
  const chunks:Uint8Array[] = [], reader = response.body.getReader();
  let size = 0;
  try {
    for (;;) {
      const {done, value} = await reader.read();
      if (done) return Buffer.concat(chunks);
      size += value.length;
      if (size > limit) throw Error();
      chunks.push(value);
    }
  } finally { await reader.cancel().catch(() => {}); }
}

async function preview(url:string, fetchApi:typeof fetch, signal:AbortSignal) {
  if (!pinPreviewSchema.safeParse(url).success) return null;
  try {
    const res = await fetchApi(url, {...requestOptions, headers:{accept:'image/jpeg,image/png'},
      signal:AbortSignal.any([signal, AbortSignal.timeout(3500)])});
    if (res.status !== 200 || !/^image\/(jpeg|png)(;|$)/i.test(res.headers.get('content-type') ?? '')) {
      await res.body?.cancel();
      return null;
    }
    const data = await bounded(res, maxPreviewBytes);
    return data.length ? data : null;
  } catch {
    signal.throwIfAborted();
    return null;
  }
}

async function candidates(api:Library, token:string, boardId:string|undefined, signal:AbortSignal) {
  const page = boardId ? {boards:[{id:boardId}], bookmark:undefined} : await api.boards(token, undefined, signal);
  const ids = [...new Set(page.boards.map(item => item.id))];
  let partial = Boolean(page.bookmark) || ids.length > maxPages;
  const queue = ids.slice(0, maxPages).map(id => ({id, cursor:undefined as string|undefined, seen:new Set<string>()}));
  const groups = new Map<string, PinterestPin[]>();
  for (let budget = maxPages; budget && queue.length;) {
    signal.throwIfAborted();
    const batch = queue.splice(0, budget);
    budget -= batch.length;
    const pages = await Promise.all(batch.map(b => api.pins(token, b.id, b.cursor, {signal,reportSkipped:true})));
    pages.forEach(({references, bookmark, skipped}, i) => {
      const b = batch[i];
      groups.set(b.id, [...(groups.get(b.id) ?? []), ...references]);
      if (skipped) partial = true;
      if (!bookmark) return;
      if (b.seen.has(bookmark)) {partial = true; return;}
      b.seen.add(bookmark);
      queue.push({...b, cursor:bookmark});
    });
  }
  // Interleave boards before truncating so a full first page can't starve later boards.
  const pins = new Map<string, PinterestPin>(), urls = new Set<string>();
  for (let i = 0; i < maxPages * 12; i++) {
    for (const group of groups.values()) {
      const pin = group[i];
      if (!pin || pins.has(pin.id) || urls.has(pin.previewUrl)) continue;
      pins.set(pin.id, pin);
      urls.add(pin.previewUrl);
    }
  }
  return {items:[...pins.values()].slice(0, maxImages), partial:partial || !!queue.length || pins.size > maxImages};
}

async function loadPreviews(pins:PinterestPin[], fetchApi:typeof fetch, signal:AbortSignal) {
  const loaded: {pin:PinterestPin; image:string}[] = [];
  let bytes = 0;
  for (let i = 0; i < pins.length; i += 6) {
    signal.throwIfAborted();
    const group = pins.slice(i,i+6);
    const data = await Promise.all(group.map(p => preview(p.previewUrl, fetchApi, signal)));
    data.forEach((buffer,j) => {
      if (!buffer || bytes + buffer.length > 11*1024*1024) return;
      bytes += buffer.length;
      loaded.push({pin:group[j], image:buffer.toString('base64')});
    });
  }
  return loaded;
}

async function rank(
  endpoint:string, secret:string, fetchApi:typeof fetch, signal:AbortSignal,
  deadlineMs:number, images:string[], intent:string, anchors?:number[],
) {
  if (Date.now() >= deadlineMs) throw Error();
  const response = await fetchApi(endpoint, {
    ...requestOptions, method:'POST', signal,
    headers:{'content-type':'application/json', authorization:'Bearer ' + secret,
      'x-compor-deadline-ms':String(deadlineMs)},
    body:JSON.stringify({intent, images, anchors, cues:visualCues.map(cue => cue.prompt)}),
  });
  if (response.status === 422 && anchors) throw new SelectionChanged();
  if (response.status !== 200 || response.headers.get('content-type')?.split(';')[0] !== 'application/json') throw Error();
  const data:unknown = JSON.parse((await bounded(response, 32768)).toString('utf8'));
  const scores = z.array(score.nullable()).length(images.length);
  const result = z.strictObject({
    scores, affinity:anchors ? scores : z.undefined().optional(),
    cues:z.array(z.array(score).length(visualCues.length).nullable()).length(images.length),
  }).parse(data);
  return result.scores.map((similarity,i) => {
    const cue = result.cues[i];
    const affinity = result.affinity?.[i];
    if (similarity === null || !cue || affinity === null) return null;
    const label = visualCues[cue.indexOf(Math.max(...cue))].label;
    // An anchor influences ordering, but cannot make an unrelated item pass the intent cutoff.
    return {i, label, similarity, priority:similarity + (affinity ?? 0) * 0.15};
  });
}

export function createPinterestCurator(env:NodeJS.ProcessEnv, fetchApi:typeof fetch = fetch) {
  const secret = env.PINTEREST_CLIP_TOKEN, port = env.PINTEREST_CLIP_PORT ?? '8787';
  if (!secret || !/^[!-~]{32,256}$/.test(secret) || !/^[1-9]\d{0,4}$/.test(port) || +port > 65535) return null;
  const endpoint = 'http://127.0.0.1:' + port + '/rank';
  return async (api:Library, token:string, input:Selection, requestSignal:AbortSignal) => {
    const cancel = new AbortController();
    // Both processes share the host clock. Count Pinterest reads and the worker queue only once.
    const deadlineMs = Date.now() + curationMs - responseReserveMs;
    const signal = AbortSignal.any([cancel.signal, requestSignal, AbortSignal.timeout(curationMs)]);
    try {
      const {items, partial} = await candidates(api, token, input.boardId, signal);
      const loaded = await loadPreviews(items, fetchApi, signal);
      const anchors = input.anchors?.map(id => loaded.findIndex(row => row.pin.id === id));
      if (anchors?.includes(-1)) throw new SelectionChanged();
      if (items.length && !loaded.length) throw Error();
      if (!loaded.length) return {references:[], checked:0, partial};
      signal.throwIfAborted();
      const results = await rank(endpoint, secret, fetchApi, signal, deadlineMs,
        loaded.map(p => p.image), visualIntent(input.query), anchors);
      signal.throwIfAborted();
      const valid = results.filter(item => item !== null);
      if (!valid.length) throw Error();
      const references = valid.filter(item => item.similarity >= matchFloor && !anchors?.includes(item.i))
        .sort((a,b) => b.priority-a.priority).slice(0,6)
        .map(({i,label}) => {
          const {id,previewUrl,originUrl,title} = loaded[i].pin;
          return {id,previewUrl,originUrl,title,cue:label};
        });
      return {references, checked:valid.length, partial:partial || valid.length !== items.length};
    } finally { cancel.abort(); }
  };
}
