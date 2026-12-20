-- Keep the reservation contract of 00033. A distinct request may retire the
-- local wait for a stored image, even if delivery to the chat never started.
-- Neither a lookup nor a replay of the same request can start a new turn.
create or replace function public.reserve_studio_turn(p_project_id uuid,p_request_id uuid,p_input_digest text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  v_owner uuid := auth.uid();
  v_existing public.studio_turns%rowtype;
  v_attempt uuid;
  v_previous uuid;
begin
  if v_owner is null or p_request_id is null or p_input_digest is null or p_input_digest !~ '^[0-9a-f]{64}$'
    then raise exception 'unavailable' using errcode='42501'; end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(v_owner::text,0));
  perform 1 from public.projects where id=p_project_id and owner_id=v_owner for no key update;
  if not found then return jsonb_build_object('status','not_found'); end if;
  select * into v_existing from public.studio_turns where request_id=p_request_id;
  if found then
    if v_existing.owner_id<>v_owner or v_existing.project_id<>p_project_id or v_existing.input_digest<>p_input_digest
      then return jsonb_build_object('status','conflict'); end if;
    return jsonb_build_object('status','existing','turn',to_jsonb(v_existing));
  end if;
  if exists(select 1 from public.projects where id=p_project_id and deleted_at is not null)
    then return jsonb_build_object('status','not_found'); end if;

  select request_id,attempt_id into v_previous,v_attempt from public.studio_turns
    where project_id=p_project_id and owner_id=v_owner and state in ('starting','running','action_required','unknown');
  if found then
    if current_setting('transaction_isolation') <> 'read committed'
      or exists (select 1 from public.studio_turns where project_id=p_project_id and request_id<>v_previous
                 and state in ('starting','running','action_required','unknown'))
      then return jsonb_build_object('status','busy'); end if;
    -- Both a late reservation and a result submission must lock the attempt.
    perform 1 from public.agent_attempts where id=v_attempt and owner_id=v_owner
      and project_id=p_project_id and state='started' for update;
    if not found then return jsonb_build_object('status','busy'); end if;
    perform 1 from public.studio_turns where request_id=v_previous and attempt_id=v_attempt
      and state='action_required' for update;
    if not found then return jsonb_build_object('status','busy'); end if;
    if (public.inspect_studio_attempts(p_project_id,v_previous,null,null) #>> '{post,status}') is distinct from 'stored'
      or exists (select 1 from public.studio_action_submissions where request_id=v_previous and state in ('sending','unknown'))
      or exists (select 1 from public.image_tool_reservations r
        join public.image_tool_executions e on e.reservation_id=r.id
        join public.image_tool_result_submissions s on s.execution_id=e.id
        where r.agent_attempt_id=v_attempt and s.state in ('sending','unknown'))
      then return jsonb_build_object('status','busy'); end if;
  end if;

  insert into public.agent_attempts(owner_id,project_id,idempotency_key) values(v_owner,p_project_id,p_request_id)
    on conflict(owner_id,idempotency_key) do nothing returning id into v_attempt;
  if v_attempt is null then return jsonb_build_object('status','conflict'); end if;
  if v_previous is not null then
    -- Only the chat ended without a confirmed reply. Keep the completed
    -- execution, its object and the version link available for recovery.
    update public.studio_turns set state='failed',updated_at=clock_timestamp()
      where request_id=v_previous returning attempt_id into v_existing.attempt_id;
    perform public.finish_agent_attempt(p_project_id,v_existing.attempt_id,'unknown');
    update public.usage_measurements set state='unknown',ended_at=clock_timestamp()
      where owner_id=v_owner and project_id=p_project_id and attempt_id=v_existing.attempt_id
        and part='agent' and part_id=v_existing.attempt_id and state='started';
  end if;
  insert into public.studio_turns(request_id,owner_id,project_id,attempt_id,input_digest)
    values(p_request_id,v_owner,p_project_id,v_attempt,p_input_digest) returning * into v_existing;
  return jsonb_build_object('status','reserved','turn',to_jsonb(v_existing));
end $$;
