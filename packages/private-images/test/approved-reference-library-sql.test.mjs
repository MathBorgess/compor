import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import test from 'node:test';
import {PGlite} from '@electric-sql/pglite';

const uuid = n => `00000000-0000-4000-8000-${String(n).padStart(12,'0')}`;
const query = 'select public.search_approved_references($1,$2) as items';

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
