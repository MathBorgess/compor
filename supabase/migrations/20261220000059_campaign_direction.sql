create table public.campaign_direction_revisions (
  project_id uuid not null references public.projects(id) on delete cascade,
  version integer not null check (version > 0),
  command_id uuid not null,
  operation jsonb not null,
  contract jsonb not null,
  primary key (project_id, version),
  unique (project_id, command_id)
);

alter table public.campaign_direction_revisions enable row level security;
revoke all on public.campaign_direction_revisions from public, anon, authenticated;

create function public.execute_campaign_direction(p_project_id uuid, p_operation jsonb)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_actor uuid := auth.uid();
  v_session uuid := public.current_reference_session();
  v_op text := p_operation->>'op';
  v_command_id uuid;
  v_expected integer;
  v_version integer;
  v_previous public.campaign_direction_revisions%rowtype;
  v_contract jsonb;
  v_facts constant jsonb := '{"brand":"Ateliê Maré","offer":"Oficina para iniciantes","price":"R$ 180"}';
begin
  if v_session is null then return '{"status":"revoked"}'; end if;
  perform 1 from auth.sessions where id = v_session and user_id = v_actor
    and (not_after is null or not_after > clock_timestamp()) for share;
  if not found then return '{"status":"revoked"}'; end if;
  perform 1 from public.projects where id = p_project_id and owner_id = v_actor
    and deleted_at is null for update;
  if not found then return '{"status":"not_found"}'; end if;
  if public.current_reference_session() is null or not exists (
    select 1 from auth.sessions where id = v_session and (not_after is null or not_after > clock_timestamp())
  ) then return '{"status":"revoked"}'; end if;

  if jsonb_typeof(p_operation) is distinct from 'object' or pg_column_size(p_operation) > 4096 then
    return '{"status":"invalid"}';
  end if;
  if v_op = 'read' and p_operation = '{"op":"read"}' then
    select version, contract into v_version, v_contract from public.campaign_direction_revisions
      where project_id = p_project_id order by version desc limit 1;
    if not found then return '{"status":"absent"}'; end if;
    return jsonb_build_object('status','found','projectId',p_project_id,'version',v_version,'contract',v_contract);
  end if;
  if v_op is null or v_op not in ('receipt','review_contract') or
     coalesce(p_operation->>'commandId','') !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$' then
    return '{"status":"invalid"}';
  end if;
  v_command_id := (p_operation->>'commandId')::uuid;
  if v_op = 'receipt' and (p_operation - array['op','commandId']) <> '{}' then
    return '{"status":"invalid"}';
  end if;
  select * into v_previous from public.campaign_direction_revisions
    where project_id = p_project_id and command_id = v_command_id;
  if found then
    if v_op <> 'receipt' and v_previous.operation <> p_operation then return '{"status":"command_conflict"}'; end if;
    return jsonb_build_object('status','applied','projectId',p_project_id,'commandId',v_command_id,
      'version',v_previous.version,'contract',v_previous.contract);
  end if;
  if v_op = 'receipt' then return '{"status":"absent"}'; end if;
  if (p_operation - array['op','commandId','expectedVersion','facts','review']) <> '{}' or
     p_operation->'facts' is distinct from v_facts or
     coalesce(p_operation->>'review','') not in ('approved','draft') or
     jsonb_typeof(p_operation->'expectedVersion') is distinct from 'number' or
     coalesce(p_operation->>'expectedVersion','') !~ '^(0|[1-9][0-9]{0,9})$' then
    return '{"status":"invalid"}';
  end if;
  if (p_operation->>'expectedVersion')::bigint > 2147483646 then return '{"status":"invalid"}'; end if;
  v_expected := (p_operation->>'expectedVersion')::integer;
  select coalesce(max(version),0) into v_version from public.campaign_direction_revisions where project_id = p_project_id;
  if v_version <> v_expected then return jsonb_build_object('status','conflict','currentVersion',v_version); end if;
  v_contract := jsonb_build_object('facts',v_facts,'review',p_operation->'review',
    'omissions',jsonb_build_array('date','time','location','spots'),
    'conflicts',jsonb_build_object('hierarchyDate','omit_date','counterexampleCrop','preserve_rim'));
  insert into public.campaign_direction_revisions values (p_project_id,v_version+1,v_command_id,p_operation,v_contract);
  return jsonb_build_object('status','applied','projectId',p_project_id,'commandId',v_command_id,
    'version',v_version+1,'contract',v_contract);
end $$;

revoke all on function public.execute_campaign_direction(uuid,jsonb) from public, anon;
grant execute on function public.execute_campaign_direction(uuid,jsonb) to authenticated;
