import test from 'node:test';
import assert from 'node:assert/strict';
import {parseImageProposal} from '@compor/agents-api/image-proposal';
import {parseStudioAction} from '@compor/agents-api/studio-chat-tools';
import {pendingSchema,readBatchProgress} from '../lib/exploration-batch.ts';
import * as z from '../lib/schema.ts';
import {parseDirection} from '../lib/studio-direction.ts';
import {workflowSchema} from '../lib/studio-domain.ts';
import {readStudioImageHold} from '../lib/studio-image-hold.ts';
import {createStudioState} from '../lib/studio-state.ts';
import {createStudioStorage} from '../lib/studio-storage.ts';
import {createStudioTools} from '../lib/studio-tools.ts';

const v4='abcdefab-cdef-4123-8abc-defabcdefabc';
const v7='ABCDEFAB-CDEF-7123-ABCD-EFABCDEFABCD';
const unrestricted='abcdefab-cdef-f123-0abc-defabcdefabc';
const nil='00000000-0000-0000-0000-000000000000';
const max='ffffffff-ffff-ffff-ffff-ffffffffffff';
const invalid=['', 'not-a-uuid', ` ${v4}`, 42, null, {toString:()=>v4}];

test('o estúdio mantém UUID textual sem restrição de versão ou variante',async()=>{
  const storage=createStudioStorage({indexedDB:null});
  const name='compor_editar_briefing';
  const args={projectId:v4,requestId:v7,revision:0,field:'offer',value:'Teste'};
  const example={description:'Exemplo',referenceId:null};
  const direction=id=>({criteria:[{id,viewpoint:'creator',dimension:'visual',statement:'Teste',example,counterexample:example,provenance:'hypothesis',source:'',tension:''}],decisions:[]});
  const fetchHold=async()=>Response.json({screen:'none'});
  let userId;
  const tools=createStudioTools({getScope:()=>({userId,projectId:v4,revision:0}),handlers:{[name]:()=>({status:'completed'})}});
  for(const id of [v4,v7,unrestricted,nil,max]){
    userId=id;
    assert.deepEqual(parseImageProposal({prompt:'Arte',referenceIds:[id]}).referenceIds,[id]);
    assert.equal(parseStudioAction(name,{...args,requestId:id}).requestId,id);
    assert.equal(createStudioState({userId:id,projectId:v4}).userId,id);
    assert.deepEqual(parseDirection(direction(id)),direction(id));
    assert.deepEqual(await readStudioImageHold(id,fetchHold),{screen:'none'});
    await assert.rejects(storage.load({userId:id,projectId:v4}),{name:'StudioStorageError',message:'studio_storage_unavailable',code:'studio_storage_unavailable'});
    assert.deepEqual(await tools.execute(name,args),{status:'completed',revision:0});
  }
  for(const id of invalid){
    userId=id;
    assert.throws(()=>parseImageProposal({prompt:'Arte',referenceIds:[id]}),{name:'Error',message:'invalid_image_proposal'});
    assert.throws(()=>parseStudioAction(name,{...args,requestId:id}),{name:'Error',message:'invalid_action'});
    assert.throws(()=>createStudioState({userId:id,projectId:v4}),{name:'StudioStateError',message:'invalid_studio_state',code:'invalid_studio_state'});
    assert.throws(()=>parseDirection(direction(id)),{name:'Error',message:'invalid_creative_direction'});
    assert.equal(await readStudioImageHold(id,fetchHold),null);
    await assert.rejects(storage.load({userId:id,projectId:v4}),{name:'StudioStorageError',message:'studio_storage_invalid',code:'studio_storage_invalid'});
    await assert.rejects(tools.execute(name,args),{name:'Error',message:'context_unavailable'});
  }
});

test('lotes mantêm a validação UUID do Zod Mini e os detalhes das falhas',()=>{
  const previousUuid=z.string().check(z.uuid());
  const receipt={status:'not_started',httpStatus:503,requestId:v7,credentialSource:'byok',retryAutomatically:false};
  const marker={projectId:v4,requestId:v7,sequence:0};
  const issues=(id,path)=>{
    const result=previousUuid.safeParse(id);
    assert.equal(result.success,false);
    return result.error.issues.map(issue=>({...issue,path}));
  };
  for(const id of [v4,v7,nil,max]){
    const pending={...marker,projectId:id,batchId:id,position:1,conversationId:id,notStartedReceipt:{...receipt,userId:id}};
    assert.deepEqual(pendingSchema.parse(pending),pending);
  }
  assert.deepEqual(pendingSchema.parse(marker),marker);
  for(const id of [unrestricted,...invalid]){
    const result=pendingSchema.safeParse({...marker,notStartedReceipt:{...receipt,userId:id}});
    assert.equal(result.success,false);
    assert.deepEqual(result.error.issues,issues(id,['notStartedReceipt','userId']));
  }
  const workflow={phase:'ready',view:'posts',aiPreference:'none'};
  assert.deepEqual(workflowSchema.parse({...workflow,selections:{[v7]:1}}).selections,{[v7]:1});
  const badSelection=workflowSchema.safeParse({...workflow,selections:{[unrestricted]:1}});
  assert.equal(badSelection.success,false);
  assert.deepEqual(badSelection.error.issues,[{
    origin:'record',code:'invalid_key',issues:issues(unrestricted,[]),path:['selections',unrestricted],
    message:'Invalid key in record',
  }]);
  const saved={sequence:0,batchId:v4,completed:0,nextAt:null,reviewBatches:[{batchId:v7,imageIds:['']}]};
  assert.throws(()=>readBatchProgress({getItem:()=>JSON.stringify(saved)},'batch','legacy',()=>v4),{
    name:'$ZodError',
    issues:issues('', ['reviewBatches',0,'imageIds',0]),
  });
});
