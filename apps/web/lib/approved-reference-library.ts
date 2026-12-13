import * as z from './schema.ts';
import {digest, id, triageInputSchema, type TriageInput} from './taste-rsi-contract.ts';

const provider = z.enum(['pinterest_oauth', 'browser_clipper', 'local_mcp']);
const storageMode = z.enum(['live_pointer', 'user_snapshot']);
const scope = z.enum(['read', 'analyze_metadata', 'analyze_pixels', 'generation']);
const timestamp = z.iso.datetime({offset:true});
const metadata = (max:number) => z.string().check(z.maxLength(max),
  z.refine(value => !/[\x00-\x1f\x7f]|(?:data|blob):|\bsk-[\w-]+/i.test(value)));
const externalId = metadata(200).check(z.minLength(1));
const attributes = z.array(z.strictObject({
  dimension:id, value:metadata(300).check(z.minLength(1), z.refine(value => value === value.trim() && !value.includes('://'))),
})).check(z.maxLength(12));
const httpsUrl = z.string().check(z.maxLength(1000), z.refine(value => {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && !url.username && !url.password && url.href === value && !/[?#\s]/.test(value);
  } catch { return false; }
}));
const details = {title:metadata(300), tags:z.array(metadata(80)).check(z.maxLength(12)), visualSummary:metadata(300)};
const owned = {id:z.uuid(), ownerId:z.uuid(), provider, createdAt:timestamp, updatedAt:timestamp};

export const providerConnectionSchema = z.strictObject({
  ...owned, status:z.enum(['active', 'revoked', 'expired']), scopes:z.array(scope).check(z.maxLength(4)),
  grantVersion:id, revokedAt:z.nullable(timestamp),
}).check(z.refine(connection => (connection.status === 'revoked') === (connection.revokedAt !== null)));
export const approvedCollectionSchema = z.strictObject({
  ...owned, connectionId:z.uuid(), externalId, title:metadata(300), visibility:z.enum(['private', 'public']),
  approvalState:z.enum(['approved', 'revoked']), syncedAt:z.nullable(timestamp),
});
export const approvedReferenceItemSchema = z.strictObject({
  ...owned, collectionId:z.uuid(), connectionId:z.uuid(), externalId, sourceUrl:httpsUrl, storageMode, ...details,
  digest, grantVersion:id, selection:z.enum(['saved', 'selected', 'counterexample']), attributesJson:attributes,
  approvedAt:timestamp,
}).check(z.refine(item => item.provider !== 'pinterest_oauth' || (
  item.storageMode === 'live_pointer' && !item.title && !item.tags.length && !item.visualSummary &&
  /^[0-9]{1,100}$/.test(item.externalId) && item.sourceUrl === `https://www.pinterest.com/pin/${item.externalId}/`
)));
export const approvedLibrarySearchQuerySchema = z.strictObject({
  query:metadata(160), limit:z.number().check(z.int(), z.minimum(1), z.maximum(20)),
});
const resultItem = z.strictObject({
  referenceId:z.string().check(z.refine(value => value.startsWith('approved:') && z.uuid().safeParse(value.slice(9)).success)),
  provider, storageMode, sourceUrl:httpsUrl, ...details, previewUrl:z.optional(httpsUrl),
}).check(z.refine(item => item.provider !== 'pinterest_oauth' || item.storageMode === 'live_pointer'));
export const approvedLibrarySearchResultSchema = z.strictObject({
  items:z.array(resultItem).check(z.maxLength(20)), retrievalOnly:z.literal(true), authorizesGenerationInput:z.literal(false),
});
const liveDetails = z.strictObject({...details, previewUrl:z.optional(httpsUrl)});

export type ProviderConnection = z.infer<typeof providerConnectionSchema>;
export type ApprovedCollection = z.infer<typeof approvedCollectionSchema>;
export type ApprovedReferenceItem = z.infer<typeof approvedReferenceItemSchema>;
export type ApprovedLibrarySearchQuery = z.infer<typeof approvedLibrarySearchQuerySchema>;
export type ApprovedLibrarySearchResult = z.infer<typeof approvedLibrarySearchResultSchema>;
type LiveResolver = (pointer:Pick<ApprovedReferenceItem, 'id'|'ownerId'|'provider'|'connectionId'|'collectionId'|'externalId'|'sourceUrl'|'grantVersion'>) => Promise<unknown>;
const source = {pinterest_oauth:'pinterest', browser_clipper:'agent_import', local_mcp:'agent_import'} as const;
const byRecency = (a:ApprovedReferenceItem,b:ApprovedReferenceItem) => Date.parse(b.approvedAt)-Date.parse(a.approvedAt) || a.id.localeCompare(b.id);

export function createApprovedReferenceLibrary({now = () => new Date().toISOString()} = {}) {
  const connections = new Map<string,ProviderConnection>();
  const collections = new Map<string,ApprovedCollection>();
  const items = new Map<string,ApprovedReferenceItem>();

  function upsertConnection(input:ProviderConnection) {
    const connection = providerConnectionSchema.parse(input);
    const previous = connections.get(connection.id);
    if (previous && (previous.ownerId !== connection.ownerId || previous.provider !== connection.provider ||
      previous.status === 'revoked' || (previous.grantVersion === connection.grantVersion &&
        ((previous.status !== 'active' && connection.status === 'active') ||
          previous.scopes.slice().sort().join(',') !== connection.scopes.slice().sort().join(','))))) throw Error('invalid_connection_change');
    connections.set(connection.id, connection);
  }

  function approveCollection(input:ApprovedCollection) {
    const collection = approvedCollectionSchema.parse(input);
    const connection = connections.get(collection.connectionId);
    const previous = collections.get(collection.id);
    if (connection?.ownerId !== collection.ownerId || connection.provider !== collection.provider ||
      connection.status !== 'active' || !connection.scopes.includes('read') || collection.approvalState !== 'approved' ||
      (previous && (previous.ownerId !== collection.ownerId || previous.connectionId !== collection.connectionId ||
        previous.externalId !== collection.externalId || previous.approvalState === 'revoked'))) throw Error('invalid_collection_approval');
    collections.set(collection.id, collection);
  }

  function authorized(ownerId:string,item:ApprovedReferenceItem) {
    const connection = connections.get(item.connectionId);
    const collection = collections.get(item.collectionId);
    return item.ownerId === ownerId && connection?.ownerId === ownerId && collection?.ownerId === ownerId &&
      connection.provider === item.provider && collection.provider === item.provider && collection.connectionId === item.connectionId &&
      connection.status === 'active' && connection.scopes.includes('read') && connection.grantVersion === item.grantVersion &&
      collection.approvalState === 'approved';
  }

  function upsertItem(input:ApprovedReferenceItem) {
    const item = approvedReferenceItemSchema.parse(input);
    const previous = items.get(item.id);
    if (!authorized(item.ownerId,item) || (previous && (previous.ownerId !== item.ownerId ||
      previous.collectionId !== item.collectionId || previous.externalId !== item.externalId))) throw Error('invalid_reference_approval');
    items.set(item.id,item);
  }

  function revokeConnection(ownerId:string,connectionId:string) {
    const connection = connections.get(connectionId);
    if (connection?.ownerId !== ownerId || connection.status === 'revoked') return false;
    const at = timestamp.parse(now());
    connections.set(connectionId,{...connection,status:'revoked',revokedAt:at,updatedAt:at});
    return true;
  }

  function revokeCollection(ownerId:string,collectionId:string) {
    const collection = collections.get(collectionId);
    if (collection?.ownerId !== ownerId || collection.approvalState === 'revoked') return false;
    collections.set(collectionId,{...collection,approvalState:'revoked',updatedAt:timestamp.parse(now())});
    return true;
  }

  async function searchApprovedReferences(ownerId:string,input:ApprovedLibrarySearchQuery,{liveResolver}:{liveResolver?:LiveResolver} = {}):Promise<ApprovedLibrarySearchResult> {
    z.uuid().parse(ownerId);
    const {query,limit} = approvedLibrarySearchQuerySchema.parse(input);
    const term = query.trim().toLowerCase();
    const results = [];
    for (const item of [...items.values()].filter(item => authorized(ownerId,item)).sort(byRecency)) {
      if (!authorized(ownerId,item) || items.get(item.id) !== item) continue;
      const {id,provider,connectionId,collectionId,externalId,sourceUrl,storageMode,grantVersion,title,tags,visualSummary} = item;
      let displayed:z.infer<typeof liveDetails> = {title,tags,visualSummary};
      if (storageMode === 'live_pointer' && liveResolver) {
        const raw = await liveResolver({id,ownerId,provider,connectionId,collectionId,externalId,sourceUrl,grantVersion});
        if (raw === null) continue;
        displayed = liveDetails.parse(raw);
      }
      if (!authorized(ownerId,item) || items.get(id) !== item) continue;
      if (term && ![displayed.title,...displayed.tags,displayed.visualSummary,externalId].join(' ').toLowerCase().includes(term)) continue;
      results.push({item,result:{referenceId:`approved:${id}`,provider,storageMode,sourceUrl,...displayed}});
      if (results.length === limit) break;
    }
    return approvedLibrarySearchResultSchema.parse({
      items:results.filter(({item}) => authorized(ownerId,item) && items.get(item.id) === item).map(({result}) => result),
      retrievalOnly:true, authorizesGenerationInput:false,
    });
  }

  function buildTriageInputFromLibrary(ownerId:string,{jobId,connectionId,collectionIds,limit}:{
    jobId:string; connectionId:string; collectionIds:string[]; limit:number;
  }):TriageInput {
    const connection = connections.get(connectionId);
    if (connection?.ownerId !== ownerId || connection.status !== 'active') throw Error('connection_unavailable');
    const approved = [...new Set(collectionIds)].filter(id => {
      const collection = collections.get(id);
      return collection?.ownerId === ownerId && collection.connectionId === connectionId && collection.approvalState === 'approved';
    });
    const grant = {ownerId,connectionId,collections:approved,source:source[connection.provider],scopes:connection.scopes,grantVersion:connection.grantVersion};
    return triageInputSchema.parse({
      job:{...grant,v:1,jobId,status:'queued',coverage:{eligible:null,sampled:0,analyzed:0,clusters:0}},
      grant:{...grant,status:'granted'},limit,
      items:[...items.values()].filter(item => approved.includes(item.collectionId) && authorized(ownerId,item)).map(item => ({
        id:item.id,connectionId,collectionId:item.collectionId,observedAt:item.approvedAt,digest:item.digest,
        grantVersion:item.grantVersion,selection:item.selection,attributes:item.attributesJson,
      })),
    });
  }

  return {upsertConnection,revokeConnection,approveCollection,revokeCollection,upsertItem,searchApprovedReferences,buildTriageInputFromLibrary};
}
