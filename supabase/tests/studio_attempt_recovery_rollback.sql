-- Only an empty, isolated fixture with the migrations through 00057.
-- PGOPTIONS='-c compor.attempt_recovery_proof=allow-empty-isolated' psql -X -v ON_ERROR_STOP=1 -f ...
begin;
do $$ begin
  if current_setting('compor.attempt_recovery_proof', true) is distinct from 'allow-empty-isolated'
    or exists (select 1 from auth.users) or exists (select 1 from public.projects)
    or exists (select 1 from pg_trigger where tgrelid = 'auth.users'::regclass and not tgisinternal)
  then raise exception 'refusing unguarded database'; end if;
  if has_function_privilege('anon', 'public.inspect_studio_attempts(uuid,uuid,uuid,uuid)', 'EXECUTE')
    or has_function_privilege('anon', 'public.close_unsubmitted_studio_attempt(uuid,uuid)', 'EXECUTE')
    or has_table_privilege('authenticated', 'public.studio_unsubmitted_closures', 'SELECT,INSERT,UPDATE,DELETE')
  then raise exception 'unexpected access'; end if;
end $$;

insert into auth.users(id) values
  ('11111111-1111-4111-8111-111111111111'),
  ('22222222-2222-4222-8222-222222222222');
insert into public.projects(id, owner_id, title) values
  ('33333333-3333-4333-8333-333333333333', '11111111-1111-4111-8111-111111111111', 'Origin'),
  ('44444444-4444-4444-8444-444444444444', '11111111-1111-4111-8111-111111111111', 'Current'),
  ('55555555-5555-4555-8555-555555555555', '22222222-2222-4222-8222-222222222222', 'Unrelated');
insert into public.piece_versions(project_id, piece_id, version, content)
  values ('33333333-3333-4333-8333-333333333333', '66666666-6666-4666-8666-666666666666', 1, '{}');
set local role authenticated;
select set_config('request.jwt.claims', '{"role":"authenticated","sub":"11111111-1111-4111-8111-111111111111"}', true);
do $$
declare
  origin uuid := '33333333-3333-4333-8333-333333333333';
  current_project uuid := '44444444-4444-4444-8444-444444444444';
  foreign_project uuid := '55555555-5555-4555-8555-555555555555';
  piece uuid := '66666666-6666-4666-8666-666666666666';
  request uuid := gen_random_uuid();
  attempt uuid;
  action uuid;
  result jsonb;
  empty_result jsonb := '{"post":null,"references":null}';
  denied jsonb := jsonb_build_object('requestId', request, 'status', 'unverified');
  closed jsonb := jsonb_build_object('requestId', request, 'status', 'closed');
begin
  result := public.reserve_studio_turn(origin, request, repeat('a', 64));
  attempt := (result #>> '{turn,attempt_id}')::uuid;
  perform public.start_usage_measurement_v3(origin, attempt, 'agent', attempt, 'gpt-6.1-terra');
  if public.close_unsubmitted_studio_attempt(origin, request) is distinct from denied
    then raise exception 'starting attempt closed'; end if;
  perform public.set_studio_turn_state(origin, request, 'action_required', 'turn_test');
  result := public.claim_studio_action(origin, request, 'turn_test', 'exec_prior', repeat('a',64), repeat('b',64));
  action := (result->>'id')::uuid;
  if public.close_unsubmitted_studio_attempt(origin, request) is distinct from denied
    then raise exception 'action in flight closed'; end if;
  perform public.finish_studio_action(origin, request, action, 'accepted');
  result := public.inspect_studio_attempts(current_project, request, null, null);
  if result is distinct from jsonb_build_object('references', null, 'post',
      jsonb_build_object('projectId', origin, 'requestId', request, 'status', 'unsubmitted'))
    then raise exception 'wrong scope or excess fields'; end if;
  if public.inspect_studio_attempts(foreign_project, request, null, null) is distinct from empty_result
    or public.close_unsubmitted_studio_attempt(current_project, request) is distinct from denied
    then raise exception 'invalid entry or unrelated project accepted'; end if;
  perform set_config('request.jwt.claims', '{"role":"authenticated","sub":"22222222-2222-4222-8222-222222222222"}', true);
  if public.inspect_studio_attempts(foreign_project, request, null, null) is distinct from empty_result
    or public.close_unsubmitted_studio_attempt(origin, request) is distinct from denied
    then raise exception 'another account could inspect or close'; end if;
  perform set_config('request.jwt.claims', '{"role":"authenticated","sub":"11111111-1111-4111-8111-111111111111"}', true);
  if public.close_unsubmitted_studio_attempt(origin, request) is distinct from closed
    then raise exception 'closure missing'; end if;
  if public.close_unsubmitted_studio_attempt(origin, request) is distinct from closed
    or public.inspect_studio_attempts(origin, request, null, null) #>> '{post,status}' is distinct from 'closed'
    then raise exception 'closure not durable'; end if;
  if public.set_studio_turn_state(origin, request, 'running', 'turn_test')
    or public.claim_studio_action(origin, request, 'turn_test', 'exec_late', repeat('a',64), repeat('b',64))->>'status'
      is distinct from 'unavailable'
    then raise exception 'late action accepted'; end if;
  begin
    perform public.reserve_image_tool_call(origin, piece, 1, attempt, 'sess_test', 'turn_test', 'exec_late');
    raise exception 'late image reservation accepted';
  exception when insufficient_privilege then null;
  end;
  if public.get_studio_turn(origin, request)->>'state' is distinct from 'failed'
    or (select state from public.agent_attempts where id = attempt) is distinct from 'unknown'
    or (select state from public.usage_measurements where attempt_id = attempt) is distinct from 'unknown'
    or exists (select 1 from public.image_tool_reservations where agent_attempt_id = attempt)
    then raise exception 'invalid outcome recorded'; end if;
  if public.reserve_studio_turn(origin, gen_random_uuid(), repeat('b', 64))->>'status' is distinct from 'reserved'
    then raise exception 'project still locked'; end if;
end $$;
reset role;
do $$ begin
  if (select count(*) from public.studio_unsubmitted_closures) <> 1
    or (select count(*) from public.studio_action_submissions where state = 'accepted') <> 1
  then raise exception 'incomplete closure history'; end if;
end $$;
rollback;
