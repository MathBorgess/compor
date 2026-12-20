import assert from 'node:assert/strict';
import test from 'node:test';
import { createSyntheticDatabase } from '../verification/infra/synthetic-database.mjs';
import { generationFlow, postReferenceScenarios, service } from './fixtures/generation-flow.mjs';

const actor = {userId:'11111111-1111-4111-8111-111111111111', token:'fixture-alice'};
const other = {userId:'22222222-2222-4222-8222-222222222222', token:'fixture-bob'};
const key = 'sb_publishable_fixture';
const tables = new Set(['reserve_exploration_batch_proven','reserve_image_tool_call',
  'declare_image_generation_consent','claim_post_image_execution_proven']);

// A single PGlite connection serializes statements. The local Supabase run
// exercises this same scenario through independent PostgREST connections.
function transport(db, accounts) {
  const objects = new Map();
  let tail = Promise.resolve();
  async function handle(url, {headers, method, body}) {
    assert.equal(url.origin, service);
    assert.equal(headers.apikey, key);
    const who = accounts.find(a => headers.authorization === 'Bearer ' + a.token);
    assert.ok(who);
    await db.query("select set_config('request.jwt.claims',$1,false)", [JSON.stringify({
      role:'authenticated',sub:who.userId,session_id:who.userId,exp:4102444800,
    })]);
    const {pathname, searchParams:q} = url;
    const id = name => q.get(name).slice(3);
    const rows = async (sql, params) => (await db.query(sql, params)).rows;
    if (pathname === '/rest/v1/projects') {
      if (method === 'POST') return Response.json(await rows('insert into projects(title) values ($1) returning id', [JSON.parse(body).title]), {status:201});
      return Response.json(await rows('select id,owner_id from projects where id=$1 and owner_id=$2', [id('id'),id('owner_id')]));
    }
    if (pathname === '/rest/v1/piece_versions') {
      return Response.json(await rows(`select project_id,piece_id,version,json_build_object('owner_id',owner_id) as projects
        from piece_versions join projects on id=project_id where project_id=$1 and piece_id=$2 and version=$3 and owner_id=$4`,
      [id('project_id'),id('piece_id'),id('version'),id('projects.owner_id')]));
    }
    if (pathname === '/rest/v1/exploration_plans') {
      const p = JSON.parse(body);
      await db.query('insert into exploration_plans(image_id,project_id,composition,contrast) values ($1,$2,$3,$4)',
        [p.image_id,p.project_id,p.composition,p.contrast]);
      return Response.json({});
    }
    const object = pathname.match(/^\/storage\/v1\/object\/(?:authenticated\/)?([^/]+)\/(.+)$/);
    if (object) {
      const [,bucket,path] = object;
      if (method === 'POST') {
        assert.equal(headers['x-upsert'], 'false');
        assert.ok(!objects.has(path));
        await db.query('insert into storage.objects(bucket_id,name) values ($1,$2)', [bucket,path]);
        objects.set(path, Buffer.from(body));
        return Response.json({});
      }
      const found = await rows('select name from storage.objects where bucket_id=$1 and name=$2', [bucket,path]);
      return found.length ? new Response(objects.get(path), {headers:{'content-type':'image/png'}}) : new Response(null, {status:404});
    }
    assert.match(pathname, /^\/rest\/v1\/rpc\/[a-z_]+$/);
    const name = pathname.split('/').at(-1), args = Object.entries(JSON.parse(body));
    const params = args.map(([param], i) => {
      assert.match(param, /^p_[a-z_]+$/);
      return param + '=>$' + (i+1);
    });
    const call = 'public.' + name + '(' + params.join(',') + ')';
    const output = await rows(tables.has(name) ? 'select * from ' + call : 'select ' + call + ' as value',
      args.map(([k,v]) => ['p_content','p_state'].includes(k) && typeof v === 'object' ? JSON.stringify(v) : v));
    return Response.json(tables.has(name) ? output : output[0].value);
  }
  return (url, options) => {
    const response = tail.then(() => handle(url, options));
    tail = response.catch(() => {});
    return response;
  };
}

test('novo pedido após descarte gera uma vez por post e três propostas privadas por lote', {timeout:60000}, async t => {
  const db = await createSyntheticDatabase(t);
  assert.deepEqual(postReferenceScenarios, ['same-post','other-post','other-project']);
  const owners = postReferenceScenarios.map((scenario, index) => ({
    userId:'33333333-3333-4333-8333-33333333333' + index, token:'fixture-' + scenario,
  }));
  const accounts = [actor, other, ...owners];
  for (const {userId} of accounts) await db.query('insert into auth.users(id) values ($1)', [userId]);
  await db.exec('create table auth.sessions(id uuid primary key,user_id uuid,not_after timestamptz); insert into auth.sessions(id,user_id) select id,id from auth.users');
  await db.exec('set role authenticated');
  const fetchApi = transport(db, accounts);
  const result = await generationFlow({actor, other, key, fetchApi});
  assert.deepEqual(result, {plans:2, proposals:3, postCalls:3});
  for (const [index, scenario] of postReferenceScenarios.entries()) {
    await t.test('lote revogado no post → ' + scenario, async () => {
      const next = await generationFlow({actor:owners[index], other, key, fetchApi, scenario});
      assert.deepEqual(next, {plans:2, proposals:3, postCalls:0});
    });
  }
  await db.exec('reset role');
  for (const table of ['exploration_images','image_tool_executions']) {
    const {rows} = await db.query('select owner_id, state, count(*)::int as total from ' + table +
      ' group by owner_id, state order by owner_id');
    const expected = table === 'exploration_images' ? [actor, ...owners] : [actor];
    assert.deepEqual(rows, expected.map(a => ({owner_id:a.userId, state:'completed', total:3})));
  }
  assert.equal((await db.query('select count(*)::int as total from storage.objects')).rows[0].total, 15);
});
