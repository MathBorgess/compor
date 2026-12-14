import {z} from 'zod';
import type {Actor} from './agent-auth.ts';
import type {AuthConfig} from './supabase.ts';
import {
  approvedCollectionSchema, approvedReferenceItemSchema, createApprovedReferenceLibrary, providerConnectionSchema,
  type ApprovedCollection, type ApprovedReferenceItem, type ProviderConnection,
} from './approved-reference-library.ts';
import {bootstrapSoulDraft} from './taste-rsi.ts';
import type {SoulDocument} from './taste-rsi-contract.ts';
import {onboardingStatus,type OnboardingProvider} from './reference-onboarding-contract.ts';

const soulRows = z.array(z.object({
  version:z.string().regex(/^[A-Za-z0-9_-]{1,100}$/),status:z.enum(['draft','active']),markdown:z.string(),
}));
type State = {
  connections:ProviderConnection[]; collections:ApprovedCollection[];
  items:ApprovedReferenceItem[]; souls:z.infer<typeof soulRows>;
};
type BootstrapResult = 'created'|'existing'|'ready';
type Store = {
  load(actor:Actor):Promise<State>;
  saveDraft(actor:Actor,draft:SoulDocument):Promise<BootstrapResult>;
};
type Connector = {
  connect(actor:Actor,provider:OnboardingProvider):Promise<void>;
  approve(actor:Actor,connection:ProviderConnection,externalId:string):Promise<void>;
};

export class OnboardingUnavailable extends Error {}

export function createReferenceOnboarding({store,appOrigin,connector,now=()=>new Date().toISOString()}:{
  store:Store; appOrigin:string; connector?:Connector; now?:()=>string;
}) {
  async function read(actor:Actor) {
    const state = await store.load(actor);
    const library = createApprovedReferenceLibrary();
    const connections = state.connections.filter(c=>c.ownerId===actor.userId && c.status==='active');
    for (const c of connections) library.upsertConnection(c);
    const eligible = new Map(connections.filter(c=>c.scopes.includes('read')).map(c=>[c.id,c]));
    const collections = state.collections.filter(c=>c.ownerId===actor.userId && c.approvalState==='approved' &&
      eligible.get(c.connectionId)?.provider===c.provider);
    for (const c of collections) library.approveCollection(c);
    const approved = new Map(collections.map(c=>[c.id,c]));
    const items = state.items.filter(i=>i.ownerId===actor.userId && approved.get(i.collectionId)?.connectionId===i.connectionId &&
      approved.get(i.collectionId)?.provider===i.provider && eligible.get(i.connectionId)?.grantVersion===i.grantVersion);
    for (const item of items) library.upsertItem(item);
    const analyze = connections.filter(c=>c.scopes.includes('read') && c.scopes.includes('analyze_metadata'));
    const analyzable = new Set(analyze.map(c=>c.id));
    const analyzableItems = items.filter(i=>analyzable.has(i.connectionId) && i.selection!=='counterexample' && i.attributesJson.length).length;
    const active = state.souls.find(s=>s.status==='active');
    const draft = state.souls.find(s=>s.status==='draft');
    const nextStep = !connections.length ? 'connect_provider' : active ? 'ready' : draft ? 'review_soul_draft' :
      !analyzableItems ? 'approve_collections' : 'start_soul';
    const status = onboardingStatus.parse({
      needsOnboarding:nextStep!=='ready',nextStep,
      activeConnections:connections.map(({id,provider})=>({id,provider})),
      approvedCollections:collections.length,analyzableItems,
      activeSoul:active ? {version:active.version} : null,
      soulDraft:draft ? {version:draft.version,markdown:draft.markdown} : null,
      connectUrl:new URL('/?reference-onboarding=1',appOrigin).href,
    });
    return {status,library,analyze,collections};
  }
  async function getReferenceOnboardingStatus(actor:Actor) {
    return (await read(actor)).status;
  }
  async function connectProvider(actor:Actor,provider:OnboardingProvider) {
    if (!connector) throw new OnboardingUnavailable();
    await connector.connect(actor,provider);
    return getReferenceOnboardingStatus(actor);
  }
  async function approveCollection(actor:Actor,connectionId:string,externalId:string) {
    if (!connector) throw new OnboardingUnavailable();
    const {connections} = await store.load(actor);
    const connection = connections.find(c=>c.ownerId===actor.userId && c.id===connectionId && c.status==='active' && c.scopes.includes('read'));
    if (!connection) throw new OnboardingUnavailable();
    await connector.approve(actor,connection,externalId);
    return getReferenceOnboardingStatus(actor);
  }
  async function startSoulDraft(actor:Actor) {
    const {status,library,analyze,collections} = await read(actor);
    if (status.nextStep!=='start_soul') return status;
    const inputs = analyze.map(c=>library.buildTriageInputFromLibrary(actor.userId,{
      jobId:c.id,connectionId:c.id,collectionIds:collections.filter(x=>x.connectionId===c.id).map(x=>x.id),limit:100,
    }));
    const draft = bootstrapSoulDraft(actor.userId,now(),inputs);
    if (!draft) return {...status,nextStep:'approve_collections' as const};
    await store.saveDraft(actor,draft);
    return getReferenceOnboardingStatus(actor);
  }
  return {getReferenceOnboardingStatus,connectProvider,approveCollection,startSoulDraft};
}

const camel = (key:string) => key.replace(/_([a-z])/g,(_,letter:string)=>letter.toUpperCase());
const rows = z.array(z.record(z.string(),z.unknown()));
const mapped = <T>(value:unknown,schema:{parse(input:unknown):T}) => rows.parse(value).map(row=>
  schema.parse(Object.fromEntries(Object.entries(row).map(([key,value])=>[camel(key),value]))));

export function createSupabaseReferenceOnboarding(config:AuthConfig,fetchApi:typeof fetch=fetch) {
  async function request(actor:Actor,path:string,query:Record<string,string>,body?:object) {
    const url = new URL('/rest/v1/'+path,config.service);
    for (const [key,value] of Object.entries(query)) url.searchParams.set(key,value);
    const response = await fetchApi(url,{
      method:body?'POST':'GET',headers:{apikey:config.key,authorization:`Bearer ${actor.token}`,'content-type':'application/json'},
      body:body&&JSON.stringify(body),cache:'no-store',redirect:'error',signal:AbortSignal.timeout(5000),
    });
    if (!response.ok) throw new OnboardingUnavailable();
    return response.json();
  }
  return createReferenceOnboarding({
    appOrigin:config.app,
    store:{
      async load(actor) {
        const owner_id = 'eq.'+z.uuid().parse(actor.userId);
        const [connections,collections,items,souls] = await Promise.all([
          request(actor,'user_provider_connections',{owner_id,status:'eq.active',order:'id'}),
          request(actor,'approved_collections',{owner_id,approval_state:'eq.approved',order:'id'}),
          request(actor,'approved_reference_items',{owner_id,order:'approved_at.desc,id'}),
          request(actor,'user_soul_documents',{owner_id,select:'version,status,markdown',status:'in.(draft,active)',order:'created_at.desc,id'}),
        ]);
        return {connections:mapped(connections,providerConnectionSchema),collections:mapped(collections,approvedCollectionSchema),
          items:mapped(items,approvedReferenceItemSchema),souls:soulRows.parse(souls)};
      },
      async saveDraft(actor,draft) {
        return z.enum(['created','existing','ready']).parse(await request(actor,'rpc/save_reference_bootstrap_draft',{},
          {p_record:draft.record,p_markdown:draft.markdown}));
      },
    },
  });
}
