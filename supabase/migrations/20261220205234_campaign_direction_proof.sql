-- A review of a variant is independent of the contract review. It does not
-- create a new contract revision or transfer to a subsequent revision.
create table public.campaign_variant_approvals (
  project_id uuid not null,
  version integer not null,
  owner_id uuid not null references auth.users(id),
  proof text not null check (proof in ('poster1','poster2','banner')),
  approved_at timestamptz not null default clock_timestamp(),
  primary key (project_id, version, owner_id, proof),
  foreign key (project_id, version) references public.campaign_direction_revisions(project_id, version) on delete cascade
);

alter table public.campaign_variant_approvals enable row level security;
revoke all on public.campaign_variant_approvals from public, anon, authenticated;

create or replace function public.execute_campaign_direction(p_project_id uuid, p_operation jsonb)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_actor uuid := auth.uid();
  v_session uuid := public.current_reference_session();
  v_op text := p_operation->>'op';
  v_command_id uuid;
  v_requested jsonb;
  v_expected integer;
  v_version integer;
  v_previous public.campaign_direction_revisions%rowtype;
  v_contract jsonb;
  v_workspace jsonb;
  v_action jsonb;
  v_title text;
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
  if v_op in ('proof','approvals','approve_variant') then
    if v_op = 'approve_variant' then
      if (p_operation - array['op','expectedVersion','proof']) <> '{}' or
          coalesce(p_operation->>'proof','') not in ('poster1','poster2','banner') then
        return '{"status":"invalid"}';
      end if;
      v_requested := p_operation->'expectedVersion';
    else
      if (p_operation - array['op','version']) <> '{}' then return '{"status":"invalid"}'; end if;
      v_requested := p_operation->'version';
    end if;
    if v_op <> 'proof' or v_requested is not null then
      if jsonb_typeof(v_requested) is distinct from 'number' or
          v_requested::text !~ '^[1-9][0-9]{0,9}$' then return '{"status":"invalid"}'; end if;
      if v_requested::text::bigint > 2147483647 then return '{"status":"invalid"}'; end if;
      v_expected := v_requested::text::integer;
    end if;

    -- The project lock above also serializes review_contract and approve_variant.
    if v_op = 'approve_variant' then
      select coalesce(max(version),0) into v_version from public.campaign_direction_revisions where project_id = p_project_id;
      if v_version <> v_expected then return jsonb_build_object('status','conflict','currentVersion',v_version); end if;
    end if;

    -- A pinned download never falls back to a newer proof. The history window
    -- is a UI limit, not a limit on the lifetime of an approved revision.
    select version, contract into v_version, v_contract from public.campaign_direction_revisions
      where project_id = p_project_id and (v_expected is null or version = v_expected)
        and contract->>'review' = 'approved' and contract#>>'{workspace,choice}' in ('A','B')
      order by version desc limit 1;
    if not found then
      if v_op = 'approve_variant' then return '{"status":"invalid"}'; end if;
      return '{"status":"absent"}';
    end if;
    if v_op = 'proof' then
      return jsonb_build_object('status','found','projectId',p_project_id,'version',v_version,'contract',v_contract);
    end if;
    if v_op = 'approvals' then
      return jsonb_build_object('status','approvals','projectId',p_project_id,'version',v_version,'proofs',(
        select coalesce(jsonb_agg(proof order by proof),'[]') from public.campaign_variant_approvals
        where project_id = p_project_id and version = v_version and owner_id = v_actor
      ));
    end if;
    insert into public.campaign_variant_approvals (project_id,version,owner_id,proof)
      values (p_project_id,v_version,v_actor,p_operation->>'proof') on conflict do nothing;
    return jsonb_build_object('status','approved_variant','projectId',p_project_id,'version',v_version,'proof',p_operation->>'proof');
  end if;
  if p_operation = '{"op":"history"}' then
    return jsonb_build_object('status','history','projectId',p_project_id,'revisions',(
      select coalesce(jsonb_agg(jsonb_build_object('version',version,'contract',contract) order by version desc),'[]')
      from (select version,contract from public.campaign_direction_revisions
        where project_id=p_project_id order by version desc limit 30) recent
    ));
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
  if (p_operation - array['op','commandId','expectedVersion','facts','review','action']) <> '{}' or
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
  select contract->'workspace' into v_workspace from public.campaign_direction_revisions
    where project_id = p_project_id and version = v_version;
  v_workspace := coalesce(v_workspace, '{"choice":"C","font":"suggested","title":"Oficina para iniciantes","undoTitle":null}'::jsonb);
  v_action := p_operation->'action';
  if p_operation ? 'action' then
    if p_operation->>'review' is distinct from (select contract->>'review' from public.campaign_direction_revisions
        where project_id = p_project_id and version = v_version) or jsonb_typeof(v_action) is distinct from 'object'
    then return '{"status":"invalid"}'; end if;
    if v_action = '{"kind":"undo"}' and jsonb_typeof(v_workspace->'undoTitle') = 'string' then
      v_workspace := v_workspace || jsonb_build_object('title',v_workspace->'undoTitle','undoTitle',null);
    elsif v_action->>'kind' = 'choose' and v_action-array['kind','choice']='{}' and v_action->>'choice' in ('A','B','C') then
      v_workspace := v_workspace || jsonb_build_object('choice',v_action->'choice');
    elsif v_action->>'kind' = 'font' and v_action-array['kind','status']='{}' and
        ((v_workspace->>'font'='suggested' and v_action->>'status'='selected') or
         (v_workspace->>'font'='selected' and v_action->>'status'='cleared')) then
      v_workspace := v_workspace || jsonb_build_object('font',v_action->'status');
    elsif v_action->>'kind' = 'title' and v_action-array['kind','title']='{}' and jsonb_typeof(v_action->'title')='string'
        and p_operation->>'review'='approved' and v_workspace->>'choice' in ('A','B') then
      v_title := v_action->>'title';
      if v_title not in ('Oficina para iniciantes','Sua primeira peça em argila','Um primeiro encontro com a argila','Comece pela argila')
          or v_title = v_workspace->>'title' then return '{"status":"invalid"}'; end if;
      v_workspace := v_workspace || jsonb_build_object('title',v_title,'undoTitle',v_workspace->'title');
    else return '{"status":"invalid"}';
    end if;
  end if;
  if p_operation ? 'action' or exists(select 1 from public.campaign_direction_revisions
      where project_id=p_project_id and version=v_version and contract ? 'workspace') then
    v_contract := v_contract || jsonb_build_object('workspace',v_workspace);
  end if;
  insert into public.campaign_direction_revisions values (p_project_id,v_version+1,v_command_id,p_operation,v_contract);
  return jsonb_build_object('status','applied','projectId',p_project_id,'commandId',v_command_id,
    'version',v_version+1,'contract',v_contract);
end $$;
