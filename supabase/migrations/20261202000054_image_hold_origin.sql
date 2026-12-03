-- Keep the existing account-wide hold and expiration rules. Describe its origin
-- using only data already scoped to the authenticated account.
create or replace function public.image_account_hold(p_project_id uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_owner uuid := auth.uid();
  v_hold record;
  v_post_title text;
begin
  if v_owner is null or p_project_id is null or not exists (
    select 1 from public.projects p where p.id = p_project_id and p.owner_id = v_owner and p.deleted_at is null
  ) then return jsonb_build_object('screen', 'none'); end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(v_owner::text, 0));
  perform public.expire_image_work(v_owner);

  select item.* into v_hold
  from (
    select r.project_id, p.title, e.state, e.created_at, r.piece_id, t.request_id, 'post'::text as kind
      from public.image_tool_executions e
      join public.image_tool_reservations r on r.id = e.reservation_id and r.owner_id = e.owner_id
      join public.projects p on p.id = r.project_id and p.owner_id = e.owner_id
      left join public.studio_turns t on t.attempt_id = r.agent_attempt_id and t.project_id = r.project_id and t.owner_id = r.owner_id
      where e.owner_id = v_owner and e.state in ('running', 'unknown') and p.deleted_at is null
    union all
    select e.project_id, p.title, e.state, e.created_at, b.piece_id, null::uuid, 'references'::text
      from public.exploration_images e
      join public.projects p on p.id = e.project_id and p.owner_id = e.owner_id
      left join public.exploration_batches b
        on b.id = e.parallel_batch_id and b.project_id = e.project_id and b.owner_id = e.owner_id
      where e.owner_id = v_owner and e.state in ('running', 'unknown') and p.deleted_at is null
  ) item
  order by item.created_at
  limit 1;
  if not found then return jsonb_build_object('screen', 'none'); end if;
  if v_hold.piece_id is not null then
    select post.name into v_post_title from public.project_posts post
      where post.project_id = v_hold.project_id and post.piece_id = v_hold.piece_id and post.deleted_at is null;
  end if;
  return jsonb_strip_nulls(jsonb_build_object(
    'screen', case when v_hold.state = 'running' then 'running_with_lease' else 'result_unknown' end,
    'projectId', v_hold.project_id,
    'projectTitle', v_hold.title,
    'sameProject', v_hold.project_id = p_project_id,
    'kind', v_hold.kind,
    'pieceId', v_hold.piece_id,
    'postTitle', v_post_title,
    'requestId', v_hold.request_id,
    'startedAt', v_hold.created_at
  ));
end $$;

revoke all on function public.image_account_hold(uuid) from public, anon, authenticated;
grant execute on function public.image_account_hold(uuid) to authenticated;
