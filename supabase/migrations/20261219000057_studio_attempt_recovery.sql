-- A failed turn alone cannot prove that image dispatch was prevented.
-- The immutable request identifies its owner, project and attempt via studio_turns.
create table public.studio_unsubmitted_closures (
  request_id uuid primary key references public.studio_turns(request_id),
  closed_at timestamptz not null default clock_timestamp()
);
alter table public.studio_unsubmitted_closures enable row level security;
revoke all on public.studio_unsubmitted_closures from public, anon, authenticated, service_role;

create index image_tool_reservations_attempt_idx on public.image_tool_reservations(agent_attempt_id);

-- One snapshot, including work in other projects of this account. This read
-- deliberately does not call image_account_hold, which can expire other work.
create function public.inspect_studio_attempts(
  p_project_id uuid, p_request_id uuid, p_batch_id uuid, p_intent_id uuid
) returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_owner uuid := auth.uid();
  v_post jsonb;
  v_references jsonb;
  v_turn record;
  v_image record;
  v_status text;
begin
  if v_owner is null or not exists (
    select 1 from public.projects where id = p_project_id and owner_id = v_owner and deleted_at is null
  ) then return jsonb_build_object('post', null, 'references', null); end if;

  if p_request_id is not null then
    select t.request_id, t.project_id, t.turn_id, t.state, a.id as attempt_id, a.state as attempt_state
      into v_turn
      from public.studio_turns t
      join public.projects p on p.id = t.project_id and p.owner_id = t.owner_id and p.deleted_at is null
      join public.agent_attempts a on a.id = t.attempt_id and a.owner_id = t.owner_id
        and a.project_id = t.project_id and a.idempotency_key = t.request_id
      where t.request_id = p_request_id and t.owner_id = v_owner;
    if found then
      v_post := jsonb_build_object('projectId', v_turn.project_id, 'requestId', p_request_id);
      v_status := 'unverified';
      -- Every execution has a reservation. Never pick a winner among multiple
      -- calls or infer the asset from a version created around the same time.
      select count(*) over () as reservation_count, r.project_id, r.owner_id, r.turn_id,
          r.piece_id, r.piece_version, r.state as reservation_state, e.state, e.asset_id,
          e.lease_expires_at, e.id as execution_id
        into v_image
        from public.image_tool_reservations r
        left join public.image_tool_executions e on e.reservation_id = r.id and e.owner_id = r.owner_id
        where r.agent_attempt_id = v_turn.attempt_id
        limit 1;
      if not found then
        if v_turn.state = 'failed' and v_turn.attempt_state = 'unknown'
          and exists (select 1 from public.studio_unsubmitted_closures where request_id = p_request_id)
        then v_status := 'closed';
        elsif v_turn.state = 'unknown' or v_turn.attempt_state = 'unknown' or exists (
          select 1 from public.studio_action_submissions s where s.request_id = p_request_id and s.state = 'unknown'
        ) then v_status := 'uncertain';
        elsif v_turn.attempt_state = 'started' then
          if v_turn.state in ('starting', 'running') or exists (
            select 1 from public.studio_action_submissions s where s.request_id = p_request_id and s.state = 'sending'
          ) then v_status := 'active';
          elsif v_turn.state = 'action_required' and v_turn.turn_id is not null then
            v_status := 'unsubmitted';
          end if;
        end if;
      elsif v_image.reservation_count = 1 and v_image.owner_id = v_owner
        and v_image.project_id = v_turn.project_id and v_image.turn_id = v_turn.turn_id
        and not exists (
          select 1 from public.project_posts where project_id = v_turn.project_id
            and piece_id = v_image.piece_id and deleted_at is not null
        )
      then
        if v_image.state = 'completed' and exists (
          select 1 from public.piece_versions v
          join storage.objects o on o.bucket_id = 'compor-project-images'
            and o.name = v_owner::text || '/' || v.project_id::text || '/' || v.piece_id::text
              || '/' || v.version::text || '/' || v_image.asset_id::text || '.png'
          left join public.piece_version_images link on link.project_id = v.project_id
            and link.piece_id = v.piece_id and link.version = v.version
          where v.project_id = v_turn.project_id and v.piece_id = v_image.piece_id
            and v.version = v_image.piece_version and (link.asset_id is null or link.asset_id = v_image.asset_id)
        ) then
          -- The private object can precede delivery of the tool result.
          v_status := 'stored';
          v_post := v_post || jsonb_build_object('pieceId', v_image.piece_id,
            'version', v_image.piece_version, 'assetId', v_image.asset_id);
          -- The file is readable even when reserve_studio_turn still has to
          -- refuse a distinct request in this project. Keep that receipt live.
          if v_turn.state in ('starting', 'running', 'unknown')
            or (v_turn.state = 'action_required' and (
              v_turn.attempt_state <> 'started' or exists (
                select 1 from public.studio_action_submissions s
                where s.request_id = p_request_id and s.state in ('sending', 'unknown')
              ) or exists (
                select 1 from public.image_tool_result_submissions s
                where s.execution_id = v_image.execution_id and s.state in ('sending', 'unknown')
              )
            )) then
            v_post := v_post || jsonb_build_object('deliveryPending', true);
          end if;
        elsif v_image.state = 'running' and v_image.lease_expires_at > statement_timestamp() then
          v_status := 'active';
        elsif v_image.state in ('unknown', 'running') or v_image.reservation_state = 'unknown' then
          v_status := 'uncertain';
        elsif v_image.state is null and v_turn.attempt_state = 'started' then
          v_status := 'active';
        end if;
      end if;
      v_post := v_post || jsonb_build_object('status', v_status);
    end if;
  end if;

  if p_batch_id is not null and p_intent_id is not null then
    select jsonb_build_object('projectId', i.project_id, 'batchId', i.batch_id,
        'intentId', i.id, 'conversationId', coalesce(i.piece_id::text, 'references'),
        'status', case
          when plan.state = 'unknown' or b.state = 'unknown' or exists (
            select 1 from public.exploration_images e
            where e.owner_id = v_owner and e.batch_id = i.batch_id and e.state = 'unknown'
          ) then 'uncertain'
          when plan.state in ('starting', 'running') or b.state = 'running' or exists (
            select 1 from public.exploration_intents live
            where live.owner_id = v_owner and live.batch_id = i.batch_id and live.state = 'active'
          ) then 'active'
          when plan.state = 'completed' and plan.piece_id is not distinct from i.piece_id
            and i.state = 'revoked' and rev.revocation_epoch > i.epoch
            and b.id is null and not exists (
              select 1 from public.exploration_images e where e.owner_id = v_owner and e.batch_id = i.batch_id
            ) then 'archivable'
          when plan.state = 'completed' and plan.piece_id is not distinct from i.piece_id
            and b.state = 'completed' and b.piece_id is not distinct from i.piece_id
            and b.closed_at is null and not exists (
              select 1 from public.exploration_images e
              where e.owner_id = v_owner and e.batch_id = i.batch_id and e.state in ('running', 'unknown')
            ) and 3 = (
              select count(*) from public.exploration_batch_slots s
              join public.exploration_images e on e.id = s.current_image_id
                and e.parallel_batch_id = s.batch_id and e.batch_position = s.position
                and e.prompt_digest = s.prompt_digest and e.state = 'completed'
              join storage.objects o on o.bucket_id = 'compor-exploration-images'
                and o.name = v_owner::text || '/' || i.project_id::text || '/' || e.id::text || '.png'
              where s.batch_id = b.id and e.owner_id = v_owner and e.project_id = i.project_id
            ) then 'completed'
          else 'unverified'
        end)
      into v_references
      from public.exploration_intents i
      join public.projects p on p.id = i.project_id and p.owner_id = i.owner_id and p.deleted_at is null
      left join public.exploration_intent_revocations rev on rev.owner_id = i.owner_id
        and rev.project_id = i.project_id and rev.intent_id = i.id
      left join public.exploration_planning_attempts plan on plan.batch_id = i.batch_id
        and plan.owner_id = i.owner_id and plan.project_id = i.project_id
      left join public.exploration_batches b on b.id = i.batch_id
        and b.owner_id = i.owner_id and b.project_id = i.project_id
      where i.owner_id = v_owner and i.id = p_intent_id and i.batch_id = p_batch_id and i.purpose = 'batch';
  end if;
  return jsonb_build_object('post', v_post, 'references', v_references);
end $$;

create function public.close_unsubmitted_studio_attempt(p_project_id uuid, p_request_id uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_owner uuid := auth.uid();
  v_attempt uuid;
  v_status text;
  v_denied jsonb := jsonb_build_object('status', 'unverified', 'requestId', p_request_id);
begin
  -- Reject a transaction snapshot that could predate a concurrent claim.
  if v_owner is null or p_project_id is null or p_request_id is null
    or current_setting('transaction_isolation') <> 'read committed' then return v_denied; end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(v_owner::text, 0));
  perform 1 from public.projects
    where id = p_project_id and owner_id = v_owner and deleted_at is null for no key update;
  if not found then return v_denied; end if;
  -- reserve_image_tool_call locks the attempt and requires started. A racing
  -- insert can still take its project FK lock while we wait here (00016).
  select a.id into v_attempt from public.agent_attempts a
    join public.studio_turns t on t.attempt_id = a.id and t.owner_id = a.owner_id and t.project_id = a.project_id
    where t.request_id = p_request_id and t.project_id = p_project_id and t.owner_id = v_owner
    for update of a;
  if not found then return v_denied; end if;
  -- claim_studio_action requires action_required under this same row lock.
  perform 1 from public.studio_turns
    where request_id = p_request_id and project_id = p_project_id and owner_id = v_owner
      and attempt_id = v_attempt for update;
  if not found then return v_denied; end if;

  -- A new statement after both locks sees claims that committed while waiting.
  v_status := public.inspect_studio_attempts(p_project_id, p_request_id, null, null) #>> '{post,status}';
  if v_status = 'unsubmitted' then
    update public.agent_attempts set state = 'unknown', updated_at = clock_timestamp()
      where id = v_attempt and owner_id = v_owner and project_id = p_project_id and state = 'started';
    if not found then raise exception 'attempt changed' using errcode = '40001'; end if;
    update public.studio_turns set state = 'failed', updated_at = clock_timestamp()
      where request_id = p_request_id and attempt_id = v_attempt and state = 'action_required';
    if not found then raise exception 'turn changed' using errcode = '40001'; end if;
    update public.usage_measurements set state = 'unknown', ended_at = clock_timestamp()
      where owner_id = v_owner and project_id = p_project_id and attempt_id = v_attempt
        and part = 'agent' and part_id = v_attempt and state = 'started';
    insert into public.studio_unsubmitted_closures(request_id) values (p_request_id);
  elsif v_status is distinct from 'closed' then return v_denied;
  end if;
  return jsonb_build_object('status', 'closed', 'requestId', p_request_id);
end $$;

revoke all on function public.inspect_studio_attempts(uuid,uuid,uuid,uuid),
  public.close_unsubmitted_studio_attempt(uuid,uuid) from public, anon, authenticated, service_role;
grant execute on function public.inspect_studio_attempts(uuid,uuid,uuid,uuid),
  public.close_unsubmitted_studio_attempt(uuid,uuid) to authenticated;
