import {spawn} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {pinPreviewSchema} from '../../../apps/web/lib/reference-exploration-contract.ts';

async function preview(url, fetchApi) {
  if (!pinPreviewSchema.safeParse(url).success) return null;
  const r = await fetchApi(url, {
    headers: {accept:'image/jpeg,image/png'}, credentials:'omit', redirect:'error',
    cache:'no-store', signal: AbortSignal.timeout(6000),
  });
  const mime = r.headers.get('content-type')?.split(';')[0].trim();
  if (!r.body || r.status !== 200 || !['image/png','image/jpeg'].includes(mime)) {
    await r.body?.cancel();
    return null;
  }
  let total = 0;
  const chunks = [];
  for await (const chunk of r.body) {
    total += chunk.length;
    if (total > 2 * 1024 * 1024) return null;
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString('base64');
}

// No term-dependent prefilter. All methods share the same sample, including untitled pins.
export async function sample(api, token, fetchApi=fetch, maxPages=4) {
  const started = performance.now();
  if (!Number.isInteger(maxPages) || maxPages < 1 || maxPages > 4) throw Error('invalid budget');
  const seen = new Set(), urls = new Set(), items = [];
  // Only a board feed establishes saved-Pin coverage. /pins lists authored Pins.
  const queue = [], boardIds = new Set(), boardCursors = new Set();
  let cursor, boardPages = 0, skipped = 0;
  do {
    const collection = await api.boards(token, cursor);
    boardPages++;
    for (const {id} of collection.boards) {
      if (!boardIds.has(id)) queue.push({id, cursors:new Set()});
      boardIds.add(id);
    }
    cursor = collection.bookmark;
    if (!cursor || boardCursors.has(cursor)) break;
    boardCursors.add(cursor);
  } while (queue.length < maxPages && boardPages < 2);
  let pages = 0, duplicates = 0;
  const visited = new Set();
  while (queue.length && pages < maxPages) {
    const current = queue.shift();
    const result = await api.pins(token, current.id, current.bookmark);
    visited.add(current.id);
    skipped += result.skipped ?? 0;
    pages++;
    for (const pin of result.references) {
      if (seen.has(pin.id) || urls.has(pin.previewUrl)) {duplicates++; continue;}
      seen.add(pin.id);
      urls.add(pin.previewUrl);
      items.push(pin);
    }
    if (result.bookmark && !current.cursors.has(result.bookmark)) {
      current.cursors.add(result.bookmark);
      queue.push({...current,bookmark:result.bookmark});
    }
  }
  const entries = [];
  for (let i = 0; i < items.length; i += 4) {
    const group = items.slice(i, i+4);
    const images = await Promise.all(group.map(p => preview(p.previewUrl, fetchApi).catch(() => null)));
    group.forEach((p, j) => {
      if (images[j]) entries.push({
        title: p.title === 'Pin do Pinterest' ? '' : p.title,
        caption: [p.alt_text, p.description].filter(Boolean).join(' '),
        image: images[j], link:p.originUrl, preview:p.previewUrl,
      });
    });
  }
  return {entries, coverage: {pages, boardPages, apiReads:boardPages+pages, boards:visited.size, morePages:Boolean(cursor || queue.length), skipped, uniqueCompatible:items.length,
    duplicates, fetched:entries.length, sampleMs: Math.round(performance.now()-started)}};
}

export async function infer(entries, python, model) {
  // No access token, IDs or URLs in the worker. No credentials in its environment.
  const script = fileURLToPath(new URL('./evaluate.py', import.meta.url));
  const worker = spawn(python, ['-B',script,model], {
    env:{PATH:'/usr/bin:/bin',TOKENIZERS_PARALLELISM:'false'}, stdio:['pipe','pipe','ignore'], timeout:120000,
  });
  let data = '';
  const done = new Promise((resolve,reject) => {
    worker.on('error', reject);
    worker.on('close', code => code === 0 ? resolve() : reject(Error('evaluation failed')));
    worker.stdin.on('error', reject);
    worker.stdout.on('data', piece => {data += piece; if (data.length > 32000) worker.kill();});
  });
  worker.stdin.end(JSON.stringify(entries.map(({title,caption,image})=>({title,caption,image}))));
  await done;
  return JSON.parse(data);
}
