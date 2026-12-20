import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {readFile} from 'node:fs/promises';
import {setTimeout as delay} from 'node:timers/promises';
import {databaseSql} from '../../scripts/quality/fixtures/exploration-parallel-db.mjs';

const container=process.env.COMPOR_CAMPAIGN_PG_CONTAINER;
if(!container?.startsWith('compor-campaign-sql-'))throw Error('Use an exclusively task-owned local container.');
const database=`campaign_proof_${process.pid}`,id=n=>`87000000-0000-4000-8000-${String(n).padStart(12,'0')}`;
const owner=id(1),other=id(2),project=id(3),otherProject=id(4),session=id(5),otherSession=id(6);
const quote=value=>`'${String(value).replaceAll("'","''")}'`;
const claims=(user,sessionId)=>JSON.stringify({sub:user,session_id:sessionId,exp:Math.floor(Date.now()/1000)+3600});
const actor=(user=owner,sessionId=session)=>`set role authenticated;set request.jwt.claim.sub=${quote(user)};set request.jwt.claims=${quote(claims(user,sessionId))};`;
const facts={brand:'Ateliê Maré',offer:'Oficina para iniciantes',price:'R$ 180'};
const command=(n,expectedVersion=0,review='approved')=>({op:'review_contract',commandId:id(n),expectedVersion,facts,review});
const rpc=(operation,scope=project)=>`select public.execute_campaign_direction('${scope}',${quote(JSON.stringify(operation))}::jsonb);`;

function connection(db=database){
  const child=spawn('docker',['exec','-i',container,'sh','-c','PGPASSWORD="$POSTGRES_PASSWORD" exec psql -XqAt -v ON_ERROR_STOP=1 -U postgres -d "$1"','psql',db],{stdio:['pipe','pipe','pipe']});
  let output='',error='';
  const listeners=[];
  child.stdout.on('data',chunk=>{output+=chunk;for(const listener of listeners)listener(output);});
  child.stderr.on('data',chunk=>{error+=chunk;});
  const done=new Promise((resolve,reject)=>{
    child.on('error',reject);child.on('close',code=>code===0?resolve(output):reject(Error(error||`psql ${code}`)));
  });
  function wait(marker){return new Promise((resolve,reject)=>{
    const timer=setTimeout(()=>reject(Error('barrier timeout')),10000);
    const check=text=>{if(text.includes(marker)){clearTimeout(timer);resolve();}};
    listeners.push(check);check(output);done.catch(error=>{clearTimeout(timer);reject(error);});
  });}
  return {child,done,wait};
}
function sql(query,db){const c=connection(db);c.child.stdin.end(query);return c.done;}
const result=text=>JSON.parse(text.trim().split('\n')[0]);

await sql(`create database ${database};`,'postgres');
try {
  const boot=(await databaseSql()).replace('create role anon; create role authenticated;',()=>`do $$begin
    if not exists(select 1 from pg_roles where rolname='anon') then create role anon;end if;
    if not exists(select 1 from pg_roles where rolname='authenticated') then create role authenticated;end if;
  end$$;`);
  await sql(boot);
  await sql(`create table auth.sessions(id uuid primary key,user_id uuid,not_after timestamptz);
    create function auth.jwt() returns jsonb language sql stable as $$select current_setting('request.jwt.claims',true)::jsonb$$;`);
  for(const file of ['20261117000034_exploration_revocable_intents.sql','20261117000035_exploration_revocation_epoch.sql',
    '20261117000036_exploration_parallel_review.sql','20261117000037_reference_authority.sql','20261220000059_campaign_direction.sql'])
    await sql(await readFile(new URL(`../migrations/${file}`,import.meta.url),'utf8'));
  await sql(`insert into auth.users values ('${owner}'),('${other}');
    insert into auth.sessions(id,user_id) values ('${session}','${owner}'),('${otherSession}','${other}');
    insert into public.projects(id,owner_id) values ('${project}','${owner}'),('${otherProject}','${other}');`);
  const execute=async(op,user=owner,sessionId=session,scope=project)=>result(await sql(actor(user,sessionId)+rpc(op,scope)));
  assert.deepEqual(await execute({op:'read'}),{status:'absent'});
  assert.deepEqual(await execute({...command(21),facts:{...facts,price:'R$ 190'}}),{status:'invalid'});
  assert.deepEqual(await execute({...command(21),facts:{...facts,date:'amanhã'}}),{status:'invalid'});
  const holder=connection();
  holder.child.stdin.write(`begin;${actor()}${rpc(command(21))}select 'campaign-lock-held';\n`);
  let contender;
  try {
    await holder.wait('campaign-lock-held');
    contender=sql(`${actor()}set application_name='campaign-cas-contender';${rpc(command(22))}`);
    contender.catch(()=>{});
    let blocked=false;
    for(let i=0;i<100&&!blocked;i++){
      blocked=(await sql("select count(*) from pg_stat_activity where application_name='campaign-cas-contender' and wait_event_type='Lock';")).trim()==='1';
      if(!blocked)await delay(10);
    }
    assert.equal(blocked,true);
  } finally {holder.child.stdin.end('commit;\n');}
  const applied=result(await holder.done);
  assert.equal(applied.status,'applied');
  assert.deepEqual(result(await contender),{status:'conflict',currentVersion:1});
  assert.equal((await execute(command(22,1,'draft'))).version,2);
  assert.deepEqual(await execute(command(21)),applied);
  const receipt={op:'receipt',commandId:id(21)};
  assert.deepEqual(await execute(receipt),applied);
  assert.deepEqual(await execute(command(21,0,'draft')),{status:'command_conflict'});
  assert.deepEqual(await execute(receipt,other,otherSession),{status:'not_found'});
  assert.deepEqual(await execute(command(21),other,otherSession),{status:'not_found'});
  assert.deepEqual(await execute(receipt,owner,session,otherProject),{status:'not_found'});
  await assert.rejects(sql(actor()+"select * from public.campaign_direction_revisions;"),/permission denied/);
  await sql(`delete from auth.sessions where id='${session}';`);
  assert.deepEqual(await execute(receipt),{status:'revoked'});
  assert.deepEqual(await execute(command(21)),{status:'revoked'});
  assert.equal((await sql('select count(*) from public.campaign_direction_revisions;')).trim(),'2');
  console.log('PASS: CAS concorrente, recibo original, comando divergente, fatos, isolamento e revogação da sessão.');

  await sql(await readFile(new URL('../migrations/20261220000060_atelie_mare_workspace.sql',import.meta.url),'utf8'));
  await sql(`insert into auth.sessions(id,user_id) values ('${session}','${owner}');`);
  assert.deepEqual(await execute(receipt),applied);
  const action=(n,version,action)=>({...command(n,version),action});
  assert.equal((await execute(command(23,2))).version,3);
  assert.equal((await execute(action(24,3,{kind:'choose',choice:'A'}))).contract.workspace.choice,'A');
  assert.equal((await execute(action(25,4,{kind:'choose',choice:'B'}))).contract.workspace.choice,'B');
  assert.equal((await execute(action(26,5,{kind:'font',status:'cleared'}))).status,'invalid');
  assert.equal((await execute(action(26,5,{kind:'font',status:'selected'}))).contract.workspace.font,'selected');
  assert.equal((await execute(action(27,6,{kind:'font',status:'cleared'}))).contract.workspace.font,'cleared');
  assert.equal((await execute(action(28,7,{kind:'title',title:'Oficina · R$ 190'}))).status,'invalid');
  assert.equal((await execute(action(28,7,{kind:'title',title:'Comece pela argila'}))).contract.workspace.title,'Comece pela argila');
  assert.equal((await execute(action(29,8,{kind:'undo'}))).contract.workspace.title,'Oficina para iniciantes');
  assert.equal((await execute(action(30,9,{kind:'choose',choice:'C'}))).contract.workspace.choice,'C');
  assert.deepEqual((await execute({op:'history'})).revisions.slice(0,7).map(row=>row.contract.workspace.choice),['C','B','B','B','B','B','A']);
  assert.deepEqual(await execute({op:'history'},other,otherSession),{status:'not_found'});
  console.log('PASS: histórico A/B/C, fonte, edição limitada, desfazer e compatibilidade dos recibos antigos.');
} finally {await sql(`drop database ${database} with (force);`,'postgres');}
