// Run manually against the isolated local Supabase stack migrated through 00057.
// COMPOR_RECOVERY_PG_CONTAINER=supabase_db_compor-recovery-... node supabase/tests/studio_attempt_recovery_concurrency.mjs
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';

const container = process.env.COMPOR_RECOVERY_PG_CONTAINER;
if (!/^supabase_db_compor-recovery-[a-z0-9][a-z0-9_-]*$/i.test(container ?? '')) {
  throw Error('Set COMPOR_RECOVERY_PG_CONTAINER to the isolated local recovery database container.');
}

function connection() {
  const child = spawn('docker', [
    '--context', 'colima', 'exec', '-i', container,
    'psql', '-XqAt', '-v', 'ON_ERROR_STOP=1', '-h', '/var/run/postgresql', '-U', 'postgres', '-d', 'postgres',
  ], { stdio: ['pipe', 'pipe', 'pipe'], timeout: 30000 });
  let output = '';
  let error = '';
  child.stdout.on('data', chunk => { output += chunk; });
  child.stderr.on('data', chunk => { error += chunk; });
  // Observe early failures while waiting for the other transaction's barrier.
  const done = new Promise(resolve => {
    child.on('error', cause => resolve({ error: cause }));
    child.stdin.on('error', cause => { error += cause.message; });
    child.on('close', code => resolve(code === 0
      ? { value: output.trim() }
      : { error: Error(error || 'psql exited ' + code) }));
  });
  return {
    input: child.stdin,
    async ready() {
      for (let i = 0; i < 200; i++) {
        if (output.includes('holder-ready')) return;
        const result = await Promise.race([done, delay(25)]);
        if (result) throw result.error ?? Error('Holder exited before the barrier');
      }
      throw Error('Holder did not reach the barrier');
    },
    async result() {
      const outcome = await done;
      if (outcome.error) throw outcome.error;
      return outcome.value;
    },
  };
}

function start(query) {
  const session = connection();
  session.input.end(query);
  return session;
}
const sql = query => start(query).result();
const [owner, project, piece, firstRequest, secondRequest] = Array.from({ length: 5 }, () => randomUUID());
const digest = 'a'.repeat(64);
const asOwner = `
  begin isolation level read committed;
  set local lock_timeout = '15s';
  set local statement_timeout = '20s';
  set local idle_in_transaction_session_timeout = '20s';
  set local role authenticated;
  set local "request.jwt.claim.sub" = '${owner}';
  set local "request.jwt.claims" = '{"role":"authenticated","sub":"${owner}"}';
`;

async function race(first, second) {
  const name = 'recovery-' + randomUUID();
  const holder = connection();
  let contender;
  let observed = false;
  try {
    holder.input.write(`${asOwner} set local application_name = '${name}-first';
      ${first}
      select 'holder-ready';\n`);
    await holder.ready();
    contender = start(`${asOwner} set local application_name = '${name}-second';
      ${second}
      commit;`);
    // Only commit once PostgreSQL itself reports the contender waiting on
    // this transaction. Elapsed time alone is not evidence of serialization.
    await sql(`do $barrier$ begin
      for i in 1..200 loop
        perform pg_stat_clear_snapshot();
        if exists (
          select 1 from pg_stat_activity w
          join pg_stat_activity h on h.pid = any(pg_blocking_pids(w.pid))
          where h.application_name = '${name}-first' and w.application_name = '${name}-second'
            and w.wait_event_type = 'Lock' and h.datname = current_database() and w.datname = current_database()
        ) then return; end if;
        perform pg_sleep(0.025);
      end loop;
      raise exception 'contender did not block on the first transaction';
    end $barrier$;`);
    observed = true;
  } finally {
    holder.input.end(observed ? 'commit;\n' : 'rollback;\n');
    if (!observed) await Promise.allSettled([holder.result(), contender?.result()]);
  }
  const [left, right] = await Promise.all([holder.result(), contender.result()]);
  return [left.replace('holder-ready', '').trim(), right];
}

async function prepare(request) {
  const attempt = await sql(`${asOwner}
    select public.reserve_studio_turn('${project}', '${request}', '${digest}') #>> '{turn,attempt_id}';
    do $$ begin
      if not public.set_studio_turn_state('${project}', '${request}', 'action_required', 'turn_${request}')
        then raise exception 'could not prepare turn'; end if;
    end $$;
    commit;`);
  assert.match(attempt, /^[0-9a-f-]{36}$/);
  return {
    close: `select public.close_unsubmitted_studio_attempt('${project}', '${request}')->>'status';`,
    reserve: `public.reserve_image_tool_call('${project}', '${piece}', 1, '${attempt}',
      'sess_${request}', 'turn_${request}', 'exec_${request}')`,
    state: `select jsonb_build_array(t.state, a.state,
      exists(select 1 from public.studio_unsubmitted_closures where request_id = t.request_id),
      (select count(*) from public.image_tool_reservations r where r.agent_attempt_id = a.id))
      from public.studio_turns t join public.agent_attempts a on a.id = t.attempt_id
      where t.owner_id = '${owner}' and t.project_id = '${project}' and t.request_id = '${request}';`,
  };
}

await sql(`begin;
  do $$ begin
    if to_regprocedure('public.close_unsubmitted_studio_attempt(uuid,uuid)') is null
      then raise exception 'migration 00057 is required'; end if;
  end $$;
  insert into auth.users(id) values ('${owner}');
  insert into public.projects(id, owner_id, title) values ('${project}', '${owner}', 'Recovery concurrency fixture');
  insert into public.piece_versions(project_id, piece_id, version, content) values ('${project}', '${piece}', 1, '{}');
  commit;`);
try {
  const closing = await prepare(firstRequest);
  const lateReservation = `do $$ begin
    perform ${closing.reserve};
    raise exception 'late reservation accepted';
  exception when insufficient_privilege then
    if sqlerrm <> 'reservation unavailable' then raise; end if;
  end $$;
  select 'denied';`;
  assert.deepEqual(await race(closing.close, lateReservation), ['closed', 'denied']);
  assert.deepEqual(JSON.parse(await sql(closing.state)), ['failed', 'unknown', true, 0]);
  console.log('PASS closure first. The blocked reservation was denied and no image was reserved.');

  const reserving = await prepare(secondRequest);
  assert.deepEqual(await race(`select state from ${reserving.reserve} where is_new;`, reserving.close),
    ['reserved', 'unverified']);
  assert.deepEqual(JSON.parse(await sql(reserving.state)), ['action_required', 'started', false, 1]);
  console.log('PASS reservation first. The blocked closure preserved the reservation and turn.');
} finally {
  // Only committed synthetic rows with this run's IDs are removed.
  const requests = `('${firstRequest}', '${secondRequest}')`;
  await sql(`begin;
    set local lock_timeout = '5s';
    delete from public.studio_unsubmitted_closures c using public.studio_turns t
      where c.request_id = t.request_id and t.request_id in ${requests}
        and t.owner_id = '${owner}' and t.project_id = '${project}';
    delete from public.image_tool_reservations where owner_id = '${owner}' and project_id = '${project}'
      and piece_id = '${piece}' and call_id = 'exec_${secondRequest}';
    delete from public.studio_turns where owner_id = '${owner}' and project_id = '${project}' and request_id in ${requests};
    delete from public.agent_attempts where owner_id = '${owner}' and project_id = '${project}' and idempotency_key in ${requests};
    delete from public.piece_versions where project_id = '${project}' and piece_id = '${piece}' and version = 1;
    delete from public.projects where owner_id = '${owner}' and id = '${project}';
    delete from auth.users where id = '${owner}';
    commit;`);
}
