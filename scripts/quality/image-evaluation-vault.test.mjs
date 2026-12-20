import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {PGlite} from '@electric-sql/pglite';

const migration=new URL('../../supabase/migrations/20261220094748_image_evaluation_vault.sql',import.meta.url);
const openrouter='sk-or-v1-'+'synthetic-reference-'.repeat(2);
const gemini='AIza'+'synthetic-image-'.repeat(2);
const lookup='select public.compor_evaluation_openrouter_key() as router, public.compor_evaluation_gemini_key() as gemini';

test('as duas RPCs fixas do Vault admitem somente service_role e não expõem a tabela',async t=>{
  const db=new PGlite();
  t.after(()=>db.close());
  await db.exec(
    "create role anon; create role authenticated; create role service_role; create role outsider; create schema auth;"+
    "create function auth.role() returns text language sql stable as $$select nullif(current_setting('request.jwt.claim.role',true),'')$$;"+
    "grant usage on schema auth,public to public; grant execute on function auth.role() to public;"
  );
  await db.exec(await readFile(migration,'utf8'));
  const claim=role=>db.query("select set_config('request.jwt.claim.role',$1,false)",[role]);
  const denied=sql=>assert.rejects(db.query(sql),error=>error.code==='42501');
  const functions=['public.compor_evaluation_openrouter_key','public.compor_evaluation_gemini_key'];
  const columns=await db.query("select proname,pronargs,prosecdef,proconfig from pg_catalog.pg_proc where proname in ('compor_evaluation_openrouter_key','compor_evaluation_gemini_key')");
  assert.equal(columns.rows.length,2);
  for(const row of columns.rows){
    assert.equal(row.pronargs,0);
    assert.equal(row.prosecdef,true);
    assert.deepEqual(row.proconfig,['search_path=""']);
  }
  for(const role of ['anon','authenticated','outsider']){
    await db.exec('set role '+role);
    await claim('service_role');
    for(const fn of functions)await denied('select '+fn+'()');
    await db.exec('reset role');
  }
  await db.exec('set role service_role');
  for(const jwtRole of ['','anon','authenticated']){
    await claim(jwtRole);
    for(const fn of functions)await denied('select '+fn+'()');
  }
  await claim('service_role');
  const check=async(router,gemini)=>assert.deepEqual((await db.query(lookup)).rows,[{router,gemini}]);
  await check(null,null);
  await db.exec('reset role; create schema vault; create table vault.secrets(name text,decrypted_secret text); create view vault.decrypted_secrets as select * from vault.secrets');
  const provision=async(name,secret)=>{
    await db.exec('reset role');
    await db.query('insert into vault.secrets values ($1,$2)',[name,secret]);
    await db.exec('set role service_role');
  };
  await provision('COMPOR_CIN_OPENAI',openrouter);
  await check(null,null);
  await provision('OPENROUTER_API_KEY',openrouter);
  await check(openrouter,null);
  await provision('GEMINI_API_KEY',gemini);
  await check(openrouter,gemini);
  await denied('select * from vault.decrypted_secrets');
  await provision('GEMINI_API_KEY',gemini);
  await check(openrouter,null);
  await provision('OPENROUTER_API_KEY',openrouter);
  await check(null,null);

  await db.exec('reset role; truncate vault.secrets');
  await provision('OPENROUTER_API_KEY',gemini);
  await provision('GEMINI_API_KEY',openrouter);
  await check(null,null);
  await db.exec('reset role; truncate vault.secrets');
  await provision('OPENROUTER_API_KEY',openrouter+'\n');
  await provision('GEMINI_API_KEY','AQ.'+'x'.repeat(510));
  await check(null,null);
  await db.exec('reset role; truncate vault.secrets');
  const alternate='AQ.'+'synthetic-image-'.repeat(2);
  await provision('GEMINI_API_KEY',alternate);
  await check(null,alternate);
  await db.exec('reset role; drop view vault.decrypted_secrets; create view vault.decrypted_secrets as select name,(1/0)::text as decrypted_secret from vault.secrets; set role service_role');
  await check(null,null);
});
