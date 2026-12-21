-- SCRUM-89: a generated selection remains in the revisioned mirror, but its
-- contribution to exploration travels in the signed text context only.
-- Validate provenance against the FULL selection, including generated sources.
-- Compare attachments against the remaining ordered entries, including [].
-- Artwork keeps its previous policy. Existing snapshots remain readable, but
-- a legacy exploration snapshot with generated attachments fails dispatch.
create function public.reference_snapshot_matches_selection(
  p_owner uuid, p_project uuid, p_state jsonb, p_piece uuid, p_purpose text, p_entries jsonb
) returns boolean
language sql stable set search_path='' as $$
  with selection as (
    select public.reference_effective_entries(p_state,p_piece) as entries
  )
  select public.reference_selected_sources_valid(p_owner,p_project,p_state,entries)
    and p_entries = case
      when p_purpose in ('parallel','replacement')
        then jsonb_path_query_array(entries,'$[*] ? (@.inputOrigin != "generated")')
      when p_purpose = 'artwork' then entries
    end
  from selection;
$$;
revoke all on function public.reference_snapshot_matches_selection(uuid,uuid,jsonb,uuid,text,jsonb)
  from public,anon,authenticated;

-- Replace only the selection checks of 20261117000037. Preserve RPC signatures,
-- privileges, session and revision checks, owner lock and consent validation.
create or replace function public.create_reference_snapshot(p_project_id uuid,p_piece_id uuid,p_request_id uuid,p_batch_id uuid,p_purpose text,p_selection_revision bigint,p_manifest_json text,p_consent_id uuid,p_consent_secret text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare v_owner uuid:=auth.uid(); v_session uuid; v_row public.reference_authority_snapshots%rowtype; v_mirror public.reference_selection_mirrors%rowtype; v_external boolean;v_manifest jsonb;v_digest text;v_entries jsonb;
begin
  if v_owner is null or p_request_id is null or p_project_id is null or p_selection_revision is null or p_selection_revision<0 or p_selection_revision>9007199254740991
    or p_manifest_json is null or octet_length(p_manifest_json)>65536 or p_purpose is null or p_purpose not in ('parallel','replacement','artwork')
    or (p_purpose='artwork') is distinct from (p_batch_id is null)
    then raise exception 'invalid request' using errcode='22023'; end if;
  v_manifest:=p_manifest_json::jsonb;
  if v_manifest->>'version' not in ('1','2') or jsonb_typeof(v_manifest->'entries') is distinct from 'array' or jsonb_array_length(v_manifest->'entries')>20 then raise exception 'invalid manifest' using errcode='22023';end if;
  v_entries:=coalesce((select jsonb_agg(public.reference_source_record(jsonb_build_object('id',x->'id','inputOrigin',x->'inputOrigin','source',coalesce(x->'source','null'::jsonb)))-'generatedImageId' order by n) from jsonb_array_elements(v_manifest->'entries') with ordinality t(x,n)),'[]'::jsonb);
  v_digest:=encode(sha256(convert_to('compor-visual-input-v'||(v_manifest->>'version'),'UTF8')||decode('00','hex')||convert_to(p_manifest_json,'UTF8')),'hex');
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(v_owner::text,0));
  if not exists(select 1 from public.projects where id=p_project_id and owner_id=v_owner) then return jsonb_build_object('status','not_found'); end if;
  select * into v_row from public.reference_authority_snapshots where owner_id=v_owner and request_id=p_request_id;
  if found then
    if v_row.project_id<>p_project_id or v_row.piece_id is distinct from p_piece_id or v_row.batch_id is distinct from p_batch_id or v_row.purpose<>p_purpose
      or v_row.selection_revision<>p_selection_revision or v_row.manifest_digest<>v_digest or v_row.entries<>v_entries or v_row.consent_id is distinct from p_consent_id
      then return jsonb_build_object('status','conflict'); end if;
    return jsonb_build_object('status','existing','snapshot',public.reference_snapshot_record(v_row));
  end if;
  if not exists(select 1 from public.projects where id=p_project_id and owner_id=v_owner and deleted_at is null)
    or (p_piece_id is not null and not exists(select 1 from public.project_posts where project_id=p_project_id and piece_id=p_piece_id and deleted_at is null))
    then return jsonb_build_object('status','not_found'); end if;
  v_session:=public.current_reference_session();if v_session is null then return jsonb_build_object('status','unavailable'); end if;
  select * into v_mirror from public.reference_selection_mirrors where owner_id=v_owner and project_id=p_project_id;
  if not found or v_mirror.revision<>p_selection_revision then return jsonb_build_object('status','conflict'); end if;
  if public.reference_snapshot_matches_selection(
      v_owner,p_project_id,v_mirror.state,p_piece_id,p_purpose,v_entries
  ) is not true then return jsonb_build_object('status','conflict'); end if;
  v_external:=exists(select 1 from jsonb_array_elements(v_entries) x where x->>'inputOrigin'='external');
  if (v_external and not public.reference_consent_valid(v_owner,v_session,p_consent_id,p_consent_secret)) or (not v_external and p_consent_id is not null) then return jsonb_build_object('status','unauthorized'); end if;
  insert into public.reference_authority_snapshots(owner_id,request_id,project_id,piece_id,batch_id,purpose,selection_revision,manifest_digest,entries,consent_id,auth_session_id)
    values(v_owner,p_request_id,p_project_id,p_piece_id,p_batch_id,p_purpose,p_selection_revision,v_digest,v_entries,p_consent_id,v_session) returning * into v_row;
  return jsonb_build_object('status','created','snapshot',public.reference_snapshot_record(v_row));
end $$;

create or replace function public.check_reference_authority(p_project_id uuid,p_piece_id uuid,p_request_id uuid,p_batch_id uuid,p_purpose text,p_manifest_digest text,p_consent_secret text) returns boolean
language plpgsql security definer set search_path='' as $$
declare v_owner uuid:=auth.uid(); v_session uuid; v_row public.reference_authority_snapshots%rowtype; v_mirror public.reference_selection_mirrors%rowtype;
begin
  if v_owner is null then return false; end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(v_owner::text,0));
  v_session:=public.current_reference_session();if v_session is null then return false; end if;
  if not exists(select 1 from public.projects where id=p_project_id and owner_id=v_owner and deleted_at is null)
    or (p_piece_id is not null and not exists(select 1 from public.project_posts where project_id=p_project_id and piece_id=p_piece_id and deleted_at is null)) then return false; end if;
  select * into v_row from public.reference_authority_snapshots where owner_id=v_owner and project_id=p_project_id and request_id=p_request_id
    and piece_id is not distinct from p_piece_id and batch_id is not distinct from p_batch_id and purpose=p_purpose and manifest_digest=p_manifest_digest and auth_session_id=v_session;
  if not found then return false; end if;
  select * into v_mirror from public.reference_selection_mirrors where owner_id=v_owner and project_id=p_project_id and revision=v_row.selection_revision;
  if not found or public.reference_snapshot_matches_selection(
      v_owner,p_project_id,v_mirror.state,p_piece_id,p_purpose,v_row.entries
  ) is not true then return false; end if;
  return v_row.consent_id is null or public.reference_consent_valid(v_owner,v_session,v_row.consent_id,p_consent_secret);
end $$;
