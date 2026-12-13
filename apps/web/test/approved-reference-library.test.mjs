import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import test from 'node:test';
import {createApprovedReferenceLibrary} from '../lib/approved-reference-library.ts';
import {createApprovedReferenceSearch} from '../lib/approved-reference-store.ts';
import {triageProfile} from '../lib/taste-triage.ts';
import {createEmptySoul,runTasteRsiStep} from '../lib/taste-rsi.ts';

const uuid = n => `00000000-0000-4000-8000-${String(n).padStart(12,'0')}`;
const at = '2026-12-13T12:00:00Z';
const hash = value => createHash('sha256').update(value).digest('hex');
const query = {query:'',limit:10};
const ownerId = uuid(1);
const otherId = uuid(2);

function seed(library,n,actorId,provider='browser_clipper') {
  const owned = {ownerId:actorId,provider,createdAt:at,updatedAt:at};
  const connection = {...owned,id:uuid(n),status:'active',scopes:['read','analyze_metadata'],grantVersion:'one',revokedAt:null};
  const collection = {...owned,id:uuid(n+1),connectionId:connection.id,externalId:'123',title:'Repertório',
    visibility:'private',approvalState:'approved',syncedAt:null};
  const pin = provider === 'pinterest_oauth';
  const item = {...owned,id:uuid(n+2),connectionId:connection.id,collectionId:collection.id,
    externalId:'456',sourceUrl:pin?'https://www.pinterest.com/pin/456/':'https://www.behance.net/gallery/456/',
    storageMode:pin?'live_pointer':'user_snapshot',title:pin?'':'Editorial',tags:pin?[]:['paleta'],
    visualSummary:pin?'':'Paleta quente',digest:hash(`reference-${n}`),grantVersion:'one',selection:'selected',
    attributesJson:[{dimension:'palette',value:'quente'}],approvedAt:at};
  library.upsertConnection(connection);
  library.approveCollection(collection);
  library.upsertItem(item);
  return {connection,collection,item};
}

test('Pinterest stores only a live pointer and approved annotations; an extension can record a snapshot',async()=>{
  const library = createApprovedReferenceLibrary();
  const {item} = seed(library,10,ownerId,'pinterest_oauth');
  assert.throws(()=>library.upsertItem({...item,storageMode:'user_snapshot'}));
  assert.throws(()=>library.upsertItem({...item,visualSummary:'cached metadata'}));
  assert.throws(()=>library.upsertItem({...item,snapshot:{body:'cached raw payload'}}));
  assert.throws(()=>library.upsertItem({...item,attributesJson:[{dimension:'palette',value:'quente',payload:'raw'}]}));
  const extension = seed(library,20,ownerId);
  let resolved = 0;
  const result = await library.searchApprovedReferences(ownerId,{...query,query:'editorial'},{async liveResolver(pointer){
    resolved++;
    assert.equal(pointer.id,item.id);
    assert.equal(pointer.ownerId,ownerId);
    return {title:'Editorial ao vivo',tags:[],visualSummary:'',previewUrl:'https://i.pinimg.com/preview.jpg'};
  }});
  assert.equal(resolved,1);
  assert.deepEqual(result.items.map(row=>row.referenceId),[item,extension.item].map(row=>`approved:${row.id}`));
  assert.equal(result.items[0].previewUrl,'https://i.pinimg.com/preview.jpg');
  assert.equal(result.retrievalOnly,true);
  assert.equal(result.authorizesGenerationInput,false);
  assert.equal((await library.searchApprovedReferences(ownerId,query)).items[0].title,'');
});

test('only the owner sees active grants and approved collections, including during a pending live resolution',async()=>{
  const library = createApprovedReferenceLibrary({now:()=>at});
  const own = seed(library,10,ownerId,'pinterest_oauth');
  const other = seed(library,20,otherId);
  assert.deepEqual((await library.searchApprovedReferences(ownerId,query)).items.map(item=>item.referenceId),[`approved:${own.item.id}`]);
  assert.equal(library.revokeCollection(otherId,own.collection.id),false);
  assert.throws(()=>library.upsertItem({...own.item,ownerId:otherId}));
  const result = await library.searchApprovedReferences(ownerId,query,{async liveResolver(){
    library.revokeCollection(ownerId,own.collection.id);
    return {title:'Revogada',tags:[],visualSummary:''};
  }});
  assert.deepEqual(result.items,[]);
  assert.deepEqual((await library.searchApprovedReferences(ownerId,query)).items,[]);
  assert.equal(library.revokeConnection(otherId,other.connection.id),true);
  assert.deepEqual((await library.searchApprovedReferences(otherId,query)).items,[]);
  assert.throws(()=>library.buildTriageInputFromLibrary(otherId,{jobId:'job',connectionId:other.connection.id,collectionIds:[other.collection.id],limit:1}),
    /connection_unavailable/);
  const rotated = seed(library,30,ownerId);
  library.upsertConnection({...rotated.connection,grantVersion:'two'});
  assert.deepEqual((await library.searchApprovedReferences(ownerId,query)).items,[]);
  await assert.rejects(library.searchApprovedReferences(ownerId,{query:'',limit:21}));
});

test('approved metadata is triaged into an evidence-linked draft SOUL without activating it',async()=>{
  const library = createApprovedReferenceLibrary();
  const {connection,collection,item} = seed(library,10,ownerId);
  const other = seed(library,20,otherId);
  const args = {jobId:'job',connectionId:connection.id,collectionIds:[collection.id,other.collection.id],limit:5};
  const triage = library.buildTriageInputFromLibrary(ownerId,args);
  assert.deepEqual(triage.job.collections,[collection.id]);
  assert.deepEqual(triageProfile(triage).descriptors.map(row=>row.evidence.id),[item.id]);
  const current = createEmptySoul(ownerId,'taste-policy',at);
  const holdout = [{v:1,id:'heldout',fixtureDigest:hash('heldout'),split:'holdout',task:'taste',inputRef:'holdout-case',
    expected:{outcome:'deliver',factIds:[],referenceIds:['heldout-ref']}}];
  const input = {runId:'run',createdAt:at,current,triage:[triage],feedback:[],holdout};
  const provider = {
    async propose({descriptors,triggerIds}) {
      return {v:1,id:'patch',baseVersion:'soul-001',candidateVersion:'soul-002',triggerIds,review:'pending',changes:[{
        op:'add',claim:{id:'warm_palette',state:'hypothesis',statement:'Prefere paletas quentes.',subject:'creator',
          facet:'visual',context:'general',confidence:0.5,rationale:'Referência escolhida.',evidence:[descriptors[0].evidence]},
      }]};
    },
    async judge({case:testCase,artifacts}) {
      return {v:1,caseId:testCase.id,rubricVersion:'rubric',judgeVersion:'fake',kind:'model',
        artifacts:artifacts.map(item=>item.digest),winner:artifacts[0].claims.length?'A':'B',vetoes:[],
        dimensions:['A','B'].map((arm,i)=>({id:`reference_adherence_${arm}`,score:artifacts[i].claims.length?2:0,evidenceIds:['heldout-ref']}))};
    },
  };
  const result = await runTasteRsiStep(input,provider);
  assert.equal(result.decision,'review_required');
  assert.equal(result.current.record.version,'soul-001');
  assert.equal(result.candidate.record.status,'draft');
  assert.match(result.candidate.markdown,/Prefere paletas quentes/);
  assert.equal(result.candidate.record.claims[0].evidence[0].id,item.id);
  assert.ok(result.candidate.markdown.includes(item.id.replaceAll('-','&#45;')));
  library.revokeCollection(ownerId,collection.id);
  const empty = library.buildTriageInputFromLibrary(ownerId,args);
  assert.deepEqual(empty.items,[]);
  assert.equal((await runTasteRsiStep({...input,triage:[empty]},provider)).decision,'no_proposal');
});

test('database search forwards only the actor JWT and rejects unvalidated results',async()=>{
  const actor = {userId:ownerId,token:'fixture-jwt'};
  const config = {service:'https://supabase.test',key:'fixture-key'};
  const search = createApprovedReferenceSearch(config,async (url,options)=>{
    assert.equal(url.href,'https://supabase.test/rest/v1/rpc/search_approved_references');
    assert.equal(options.headers.authorization,'Bearer fixture-jwt');
    assert.deepEqual(JSON.parse(options.body),{p_query:'',p_limit:10});
    return Response.json([]);
  });
  assert.deepEqual(await search({actor,query}),{items:[],retrievalOnly:true,authorizesGenerationInput:false});
  const invalid = createApprovedReferenceSearch(config,async()=>Response.json([{input_image:'bad'}]));
  await assert.rejects(invalid({actor,query}));
});
