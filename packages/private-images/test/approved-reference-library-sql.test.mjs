import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import test from 'node:test';
import {PGlite} from '@electric-sql/pglite';
import {createHash} from 'node:crypto';

const uuid = n => `00000000-0000-4000-8000-${String(n).padStart(12,'0')}`;
const query = 'select public.search_approved_references($1,$2) as items';

test('onboarding writes require connector authority and bootstrap fences owner, revocation and duplicates',async t=>{
  const db = new PGlite();
  t.after(()=>db.close());
  await db.exec(`create role authenticated; create role anon; create role service_role;
    create schema auth; create table auth.users(id uuid primary key);
    create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
    grant usage on schema auth to authenticated;`);
  for (const file of ['20261213000055_approved_reference_library.sql','20261214000056_reference_onboarding_writes.sql']) {
    await db.exec(await readFile(new URL('../../../supabase/migrations/'+file,import.meta.url),'utf8'));
  }
  const [alice,bob] = [uuid(1),uuid(2)];
  await db.query('insert into auth.users values ($1),($2)',[alice,bob]);
  const connection = 'select public.confirm_reference_connection($1,$2,$3) as id';
  const collection = 'select public.record_approved_reference_collection($1,$2,$3,$4,$5,$6,$7) as id';
  const save = 'select public.save_reference_bootstrap_draft($1,$2) as outcome';
  await db.exec('set role authenticated');
  const authenticate = owner=>db.query("select set_config('request.jwt.claim.sub',$1,false)",[owner]);
  await authenticate(alice);
  await assert.rejects(db.query(connection,[alice,'pinterest_oauth','grant']),{code:'42501'});
  await assert.rejects(db.query(collection,[alice,uuid(3),'grant','b','','private','[]']),{code:'42501'});
  await db.exec('set role service_role');
  const id = (await db.query(connection,[alice,'pinterest_oauth','grant'])).rows[0].id;
  const item = {external_id:'123',source_url:'https://www.pinterest.com/pin/123/',digest:'a'.repeat(64),selection:'selected',
    attributes_json:[{dimension:'palette',value:'warm'}]};
  const recordCollection = owner=>db.query(collection,[owner,id,'grant','b','','private',JSON.stringify([item])]);
  await assert.rejects(recordCollection(bob),{code:'P0002'});
  await recordCollection(alice);
  await db.exec('set role authenticated');
  const itemRow = (await db.query('select id, storage_mode, approved_at::text from public.approved_reference_items')).rows[0];
  assert.equal(itemRow.storage_mode,'live_pointer');
  const markdown = '# SOUL draft';
  const record = {ownerId:alice,status:'draft',version:'soul-bootstrap-001',policyVersion:'bootstrap-v1',
    markdownDigest:createHash('sha256').update(markdown).digest('hex'),claims:[{state:'hypothesis',context:'palette',statement:'warm',
      evidence:[{kind:'reference',polarity:'support',id:itemRow.id,digest:item.digest,grantVersion:'grant',observedAt:itemRow.approved_at}]}]};
  await authenticate(bob);
  await assert.rejects(db.query(save,[record,markdown]),/invalid_bootstrap_draft/);
  await assert.rejects(db.query(save,[{...record,ownerId:bob},markdown]),/invalid_bootstrap_evidence/);
  await authenticate(alice);
  await db.exec("reset role; update public.user_provider_connections set status='expired'; set role authenticated");
  await assert.rejects(db.query(save,[record,markdown]),/invalid_bootstrap_evidence/);
  await db.exec("reset role; update public.user_provider_connections set status='active'; set role authenticated");
  const outcomes = await Promise.all([db.query(save,[record,markdown]),db.query(save,[record,markdown])]);
  assert.deepEqual(outcomes.map(result=>result.rows[0].outcome).sort(),['created','existing']);
  assert.deepEqual((await db.query('select status,parent_version from public.user_soul_documents')).rows,[{status:'draft',parent_version:null}]);
  await authenticate(bob);
  assert.deepEqual((await db.query('select * from public.user_soul_documents')).rows,[]);
});

test('approved library RLS scopes its search by owner, grant version, and collection state',async t=>{
  const db = new PGlite();
  t.after(()=>db.close());
  await db.exec(`create role authenticated; create role anon; create role service_role;
    create schema auth; create table auth.users(id uuid primary key);
    create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
    grant usage on schema auth to authenticated;`);
  await db.exec(await readFile(new URL('../../../supabase/migrations/20261213000055_approved_reference_library.sql',import.meta.url),'utf8'));
  for (const [owner,provider,n] of [[uuid(1),'browser_clipper',10],[uuid(2),'pinterest_oauth',20]]) {
    await db.query('insert into auth.users values ($1)',[owner]);
    await db.query(`insert into public.user_provider_connections (id,owner_id,provider,status,scopes,grant_version)
      values ($1,$2,$3,'active',array['read'],'one')`,[uuid(n),owner,provider]);
    await db.query(`insert into public.approved_collections (id,owner_id,provider,connection_id,external_id,title,visibility,approval_state)
      values ($1,$2,$3,$4,'321','Board','private','approved')`,[uuid(n+1),owner,provider,uuid(n)]);
    const insert = `insert into public.approved_reference_items (id,owner_id,provider,connection_id,collection_id,external_id,
      source_url,storage_mode,digest,grant_version,selection,approved_at,title,attributes_json)
      values ($1,$2,$3,$4,$5,'123',$6,$7,repeat('a',64),'one','selected',now(),$8,$9)`;
    const pin = provider === 'pinterest_oauth';
    const item = [uuid(n+2),owner,provider,uuid(n),uuid(n+1),
      pin?'https://www.pinterest.com/pin/123/':'https://www.behance.net/gallery/123/',pin?'live_pointer':'user_snapshot',
      pin?'':'Editorial','[{"dimension":"palette","value":"warm"}]'];
    await assert.rejects(db.query(insert,item.map((value,i)=>i===8?'[{"snapshot":"raw"}]':value)),{code:'23514'});
    if(pin)await assert.rejects(db.query(insert,item.map((value,i)=>i===6?'user_snapshot':value)),{code:'23514'});
    await db.query(insert,item);
  }
  async function search(owner,term='') {
    await db.exec('set role authenticated');
    try {
      await db.query("select set_config('request.jwt.claim.sub',$1,false)",[owner]);
      return (await db.query(query,[term,20])).rows[0].items.map(row=>row.referenceId);
    } finally { await db.exec('reset role'); }
  }
  assert.deepEqual(await search(uuid(1),'editorial'),[`approved:${uuid(12)}`]);
  assert.deepEqual(await search(uuid(2),'editorial'),[]);
  assert.deepEqual(await search(uuid(2),'123'),[`approved:${uuid(22)}`]);
  await db.query("update public.approved_collections set approval_state='revoked' where id=$1",[uuid(11)]);
  await db.query("update public.user_provider_connections set grant_version='two' where id=$1",[uuid(20)]);
  assert.deepEqual(await search(uuid(1)),[]);
  assert.deepEqual(await search(uuid(2)),[]);
  await db.exec('set role anon');
  await assert.rejects(db.query(query,['',20]),{code:'42501'});
});
