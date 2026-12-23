import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {PGlite} from '@electric-sql/pglite';
import {databaseSql} from './fixtures/exploration-parallel-db.mjs';
import {createReferenceAuthorityRoute,referenceConsentSecret} from '../../apps/web/lib/reference-authority-route.ts';
import {createReferenceAuthorityStore} from '../../apps/web/lib/reference-authority-store.ts';
import {parseVisualInputManifest} from '../../packages/agents-api/src/visual-input-contract.mjs';
import {visualInputDigest} from '../../packages/agents-api/src/visual-input.mjs';
const id=n=>`37000000-0000-4000-8000-${String(n).padStart(12,'0')}`;
const actor={userId:id(1),token:'synthetic-user-token'},projectId=id(2),commandId=id(3),consentId=id(4),sessionId=id(5),requestId=id(6),batchId=id(7);
const origin='https://compor.test',config={service:'https://synthetic.supabase.test',key:'synthetic-public-key'};
const request=(value,headers={})=>new Request(`${origin}/api/studio/reference-authority/test`,{method:'POST',headers:{origin,'content-type':'application/json',...headers},body:JSON.stringify(value)});
async function bridge(t){
 const db=new PGlite();t.after(()=>db.close());await db.exec(await databaseSql());
 await db.exec(`create table auth.sessions(id uuid primary key,user_id uuid,not_after timestamptz);create function auth.jwt()returns jsonb language sql stable as $$select coalesce(nullif(current_setting('request.jwt.claims',true),''),'{}')::jsonb$$;grant execute on function auth.jwt()to authenticated;`);
 for(const name of ['20261117000034_exploration_revocable_intents.sql','20261117000035_exploration_revocation_epoch.sql','20261117000036_exploration_parallel_review.sql','20261117000037_reference_authority.sql','20261117000038_reference_selection_fence.sql','20261220205233_exploration_prompt_only.sql'])await db.exec(await readFile(new URL(`../../supabase/migrations/${name}`,import.meta.url),'utf8'));
 await db.query('insert into auth.users values($1)',[actor.userId]);await db.query('insert into auth.sessions(id,user_id)values($1,$2)',[sessionId,actor.userId]);await db.query('insert into projects(id,owner_id)values($1,$2)',[projectId,actor.userId]);await db.query("insert into exploration_images(id,owner_id,project_id,prompt_digest,state) values($1,$2,$3,$4,'completed')",[id(30),actor.userId,projectId,'a'.repeat(64)]);await db.exec('set role authenticated');await db.query("select set_config('request.jwt.claim.sub',$1,false),set_config('request.jwt.claims',$2,false)",[actor.userId,JSON.stringify({sub:actor.userId,session_id:sessionId,exp:Math.floor(Date.now()/1000)+3600})]);
 const calls=[];let loseNext=false;
 const store=createReferenceAuthorityStore(config,async(url,options)=>{assert.equal(options.headers.authorization,`Bearer ${actor.token}`);const name=new URL(url).pathname.split('/').at(-1);assert.match(name,/^[a-z_]+$/);const body=JSON.parse(options.body);calls.push({name,body});const keys=Object.keys(body);for(const key of keys)assert.match(key,/^p_[a-z_]+$/);const args=keys.map(key=>typeof body[key]==='object'&&body[key]!==null?JSON.stringify(body[key]):body[key]);const {rows}=await db.query(`select public.${name}(${keys.map((key,i)=>`${key}=>$${i+1}`).join(',')}) as value`,args);if(loseNext){loseNext=false;throw Error('response lost after commit');}return Response.json(rows[0].value);});
 return{db,store,calls,lose:()=>{loseNext=true;},route:createReferenceAuthorityRoute({appOrigin:origin,enabled:true,resolveActor:async()=>actor,ownsProject:async()=>true,store})};
}
function manifest(reference){
 const original={sha256:'a'.repeat(64),mime:'image/png',byteLength:42};
 return parseVisualInputManifest({version:2,policy:'optimized-v1',externalConsent:reference.inputOrigin==='external',
  entries:[{...reference,ordinal:1,role:'reference',original,transport:{...original,width:1,height:1},transformation:'none'}]});
}

test('HTTP → adapter → real SQL preserves CAS receipts and canonical snapshots for uploads and generated selections',async t=>{
 const f=await bridge(t);
 const upload={id:id(20),inputOrigin:'local-upload',source:null};
 const generated={id:id(21),inputOrigin:'generated',source:{projectId,imageId:id(30)}};
 const state={version:1,references:[upload,generated],projectReferenceIds:[upload.id,generated.id],posts:[]};
 const write={op:'write',projectId,commandId,expectedRevision:0,state};
 f.lose();
 const uncertain=await f.route('selection',request(write));
 assert.equal(uncertain.status,503);
 assert.equal((await uncertain.json()).status,'unknown');
 assert.deepEqual(f.calls.map(c=>c.name),['write_reference_selection']);
 assert.deepEqual(await(await f.route('selection',request({op:'receipt',projectId,commandId}))).json(),{status:'applied',commandId,revision:1});
 const read=await(await f.route('selection',request({op:'read',projectId}))).json();
 for(const [i,{inputOrigin,source}] of state.references.entries()){
  assert.equal(read.state.references[i].sourceDigest,createHash('sha256').update('compor-reference-source-v1\0').update(JSON.stringify({inputOrigin,source})).digest('hex'));
 }
 assert.equal(JSON.stringify(read).includes(generated.source.imageId),false);
 // Generated references remain selected, but only the local upload is sent as pixels.
 const visualInput=manifest(upload);
 const snapshot={op:'create',projectId,conversationId:'references',requestId,batchId,purpose:'parallel',selectionRevision:1,visualInput};
 const created=await f.route('snapshot',request(snapshot));
 assert.equal(created.status,200);
 assert.equal((await created.json()).snapshot.manifestDigest,visualInputDigest(visualInput));
 const scope={projectId,conversationId:'references',requestId,batchId,purpose:'parallel',manifestDigest:visualInputDigest(visualInput),consentSecret:null};
 assert.equal(await f.store.check(actor,scope),true);
 assert.equal((await f.route('snapshot',request({...snapshot,requestId:id(9),consentId}))).status,403);
 assert.equal((await f.route('snapshot',request({...snapshot,requestId:id(10),visualInput:manifest({...upload,id:id(99)})}))).status,409);
 const change={...write,commandId:id(11),state:{...state,projectReferenceIds:[generated.id]}};
 assert.equal((await f.route('selection',request(change))).status,409);
 assert.equal((await f.route('selection',request({...change,expectedRevision:1}))).status,200);
 assert.equal(await f.store.check(actor,scope),false);
 assert.equal((await(await f.route('snapshot',request({op:'read',projectId,requestId}))).json()).status,'found');
 const textOnly={...snapshot,selectionRevision:2,requestId:id(12),visualInput:{...visualInput,entries:[]}};
 assert.equal((await f.route('snapshot',request(textOnly))).status,200);
 assert.equal(await f.store.check(actor,{...scope,requestId:id(12),manifestDigest:visualInputDigest(textOnly.visualInput)}),true);
 await f.db.exec('reset role');
 assert.equal((await f.db.query('select count(*)::int as count from exploration_planning_attempts')).rows[0].count,0);
});

test('historical Pinterest records remain readable and revocable without authorizing new selection or dispatch',async t=>{
 const f=await bridge(t),source={originUrl:'https://www.pinterest.com/pin/synthetic/',board:'synthetic/board'};
 const pin={id:id(20),inputOrigin:'external',source};
 const state={version:1,references:[pin],projectReferenceIds:[pin.id],posts:[]};
 const command={projectId,commandId,expectedRevision:0,state};
 assert.equal((await f.route('selection',request({op:'write',...command}))).status,410);
 assert.deepEqual(f.calls.map(c=>c.name),['get_reference_selection']);
 // Seed the records once held by an older release. The web route cannot create them.
 assert.equal((await f.store.write(actor,command)).status,'applied');
 const read=await(await f.route('selection',request({op:'read',projectId}))).json();
 assert.equal(JSON.stringify(read).includes(source.originUrl),false);
 const granted=await(await f.route('consent',request({op:'grant',consentId}))).json();
 const secret=referenceConsentSecret(granted.capability);
 const visualInput=manifest(pin);
 const scope={projectId,conversationId:'references',requestId,batchId,purpose:'parallel'};
 const old={...scope,selectionRevision:1,consentId,manifestJson:JSON.stringify(visualInput)};
 assert.equal((await f.store.snapshot(actor,{...old,consentSecret:null})).status,'unauthorized');
 const saved=await f.store.snapshot(actor,{...old,consentSecret:secret});
 assert.equal(saved.status,'created');
 assert.equal(saved.snapshot.manifestDigest,visualInputDigest(visualInput));
 const proof={...scope,manifestDigest:saved.snapshot.manifestDigest,consentSecret:secret};
 assert.equal(await f.store.check(actor,proof),false);
 assert.equal(await f.store.check(actor,{...proof,consentSecret:null}),false);
 const create={op:'create',...scope,requestId:id(8),selectionRevision:1,consentId,visualInput};
 assert.equal((await f.route('snapshot',request(create,{'x-compor-reference-consent':granted.capability}))).status,410);
 const sqlAllowed=async()=> (await f.db.query("select check_reference_authority($1,null,$2,$3,'parallel',$4,$5) as allowed",[projectId,requestId,batchId,proof.manifestDigest,secret])).rows[0].allowed;
 assert.equal(await sqlAllowed(),true);
 assert.equal((await f.route('consent',request({op:'revoke',consentId}))).status,200);
 assert.equal(await sqlAllowed(),false);
 assert.equal((await f.store.snapshot(actor,{...old,requestId:id(11),consentSecret:secret})).status,'unauthorized');
 assert.equal((await(await f.route('snapshot',request({op:'read',projectId,requestId}))).json()).status,'found');
 const deselect={op:'write',projectId,commandId:id(10),expectedRevision:1,state:{...state,projectReferenceIds:[]}};
 assert.equal((await f.route('selection',request(deselect))).status,200);
 assert.equal((await f.route('selection',request({...deselect,commandId:id(12),expectedRevision:2,state}))).status,410);
});

test('a fenced selection command remains fenced through HTTP and cannot commit on late arrival',async t=>{
 const f=await bridge(t),command={projectId,commandId};
 const selection=op=>f.route('selection',request({op,...command}));
 assert.deepEqual(await(await selection('receipt')).json(),{status:'absent'});
 f.lose();
 assert.equal((await selection('fence')).status,503);
 assert.deepEqual(await(await selection('receipt')).json(),{status:'fenced',commandId});
 const state={version:1,references:[],projectReferenceIds:[],posts:[]};
 assert.equal((await f.route('selection',request({op:'write',...command,expectedRevision:0,state}))).status,409);
 assert.equal((await(await f.route('selection',request({op:'read',projectId}))).json()).revision,0);
});
