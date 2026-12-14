import {triageInputSchema, type TriageInput, type TriageOutput} from './taste-rsi-contract.ts';

export const order = (a:string, b:string) => a < b ? -1 : a > b ? 1 : 0;
const weight = {selected:2, counterexample:1, saved:0};

export function triageProfile(input:TriageInput):TriageOutput {
  const {job, grant, items, limit} = triageInputSchema.parse(input);
  const excluded = {unauthorized:0, duplicate:0, missingAttributes:0, sampleLimit:0};
  const allowed = grant?.status === 'granted' && job.status !== 'revoked' &&
    grant.ownerId === job.ownerId && grant.connectionId === job.connectionId &&
    grant.source === job.source && grant.grantVersion === job.grantVersion;
  const scopes = allowed ? job.scopes.filter(scope => grant.scopes.includes(scope)) : [];
  const collections = new Set(allowed ? job.collections.filter(id => grant.collections.includes(id)) : []);
  if (!scopes.includes('read') || !scopes.includes('analyze_metadata') || !collections.size) {
    excluded.unauthorized = items.length;
    return {job:{...job, scopes, collections:[...collections], status:allowed ? 'failed' : 'revoked',
      coverage:{eligible:null, sampled:0, analyzed:0, clusters:0}}, descriptors:[], excluded};
  }
  const eligible = items.filter(item => item.connectionId === job.connectionId &&
    item.grantVersion === job.grantVersion && collections.has(item.collectionId));
  excluded.unauthorized = items.length - eligible.length;
  const buckets = new Map<string, typeof eligible>();
  const seenIds = new Set<string>(), seenDigests = new Set<string>();
  const sorted = eligible.filter(item => {
    if (item.attributes.length) return true;
    excluded.missingAttributes++;
    return false;
  }).sort((a, b) => weight[b.selection] - weight[a.selection] ||
    Date.parse(b.observedAt) - Date.parse(a.observedAt) || order(a.id, b.id) ||
    order(JSON.stringify(a), JSON.stringify(b)));
  for (const item of sorted) {
    if (seenIds.has(item.id) || seenDigests.has(item.digest)) {
      excluded.duplicate++;
      continue;
    }
    seenIds.add(item.id);
    seenDigests.add(item.digest);
    const bucket = buckets.get(item.collectionId) ?? [];
    bucket.push(item);
    buckets.set(item.collectionId, bucket);
  }
  const groups = [...buckets.entries()].sort(([a], [b]) => order(a, b)).map(([, items]) => items);
  const sample = [];
  for (let rank = 0; sample.length < limit && groups.some(group => group.length > rank); rank++) {
    for (const group of groups) {
      if (group[rank]) sample.push(group[rank]);
      if (sample.length === limit) break;
    }
  }
  excluded.sampleLimit = seenIds.size - sample.length;
  const descriptors = sample.map((item):TriageOutput['descriptors'][number] => ({
    v:1, id:item.id, extractorVersion:'metadata-v1', input:'metadata',
    evidence:{kind:'reference', id:item.id, observedAt:item.observedAt, digest:item.digest,
      grantVersion:item.grantVersion, polarity:item.selection === 'counterexample' ? 'counter' : 'support'},
    attributes:item.attributes.map(attribute => ({...attribute, confidence:item.selection === 'saved' ? 0.25 : 0.5})),
  }));
  return {job:{...job, scopes, collections:[...collections], status:job.cursorRef ? 'partial' : 'complete',
    coverage:{eligible:eligible.length, sampled:sample.length, analyzed:descriptors.length, clusters:0}},
    descriptors, excluded};
}
