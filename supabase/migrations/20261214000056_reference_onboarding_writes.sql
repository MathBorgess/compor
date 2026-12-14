create function public.confirm_reference_connection(p_owner uuid, p_provider text, p_grant text)
returns uuid language sql security definer set search_path = '' as $$
  insert into public.user_provider_connections (owner_id, provider, status, scopes, grant_version)
    select p_owner, p_provider, 'active', array['read','analyze_metadata'], p_grant
    where p_provider in ('pinterest_oauth','browser_clipper')
    returning id
$$;
revoke all on function public.confirm_reference_connection(uuid,text,text) from public, anon, authenticated;
grant execute on function public.confirm_reference_connection(uuid,text,text) to service_role;

create function public.record_approved_reference_collection(
  p_owner uuid, p_connection uuid, p_grant text, p_external text, p_title text, p_visibility text, p_items jsonb
) returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_provider text;
  v_collection uuid;
begin
  select provider into strict v_provider from public.user_provider_connections
    where id = p_connection and owner_id = p_owner and status = 'active'
      and grant_version = p_grant and 'read' = any(scopes)
    for share;
  if jsonb_typeof(p_items) is distinct from 'array' or jsonb_array_length(p_items) > 100 then
    raise exception 'invalid_reference_selection';
  end if;
  insert into public.approved_collections (owner_id, connection_id, provider, external_id, title, visibility, approval_state)
    values (p_owner,p_connection,v_provider,p_external,p_title,p_visibility,'approved')
    on conflict (connection_id, external_id) do update set updated_at = now()
      where approved_collections.approval_state = 'approved'
    returning id into strict v_collection;
  insert into public.approved_reference_items
    (owner_id, collection_id, connection_id, provider, external_id, source_url, storage_mode,
      digest, grant_version, selection, approved_at, attributes_json)
    select p_owner,v_collection,p_connection,v_provider,i.external_id,i.source_url,
      case when v_provider = 'pinterest_oauth' then 'live_pointer' else 'user_snapshot' end,
      i.digest,p_grant,i.selection,now(),i.attributes_json
    from jsonb_to_recordset(p_items) as i(external_id text,source_url text,digest text,selection text,attributes_json jsonb)
    on conflict (collection_id, external_id) do update set
      digest = excluded.digest, grant_version = excluded.grant_version, selection = excluded.selection,
      approved_at = excluded.approved_at, updated_at = now(), attributes_json = excluded.attributes_json;
  return v_collection;
end;
$$;
revoke all on function public.record_approved_reference_collection(uuid,uuid,text,text,text,text,jsonb) from public, anon, authenticated;
grant execute on function public.record_approved_reference_collection(uuid,uuid,text,text,text,text,jsonb) to service_role;

create function public.save_reference_bootstrap_draft(p_record jsonb, p_markdown text)
returns text language plpgsql security definer set search_path = '' as $$
declare
  v_owner uuid := auth.uid();
  v_version text := 'soul-bootstrap-001';
  v_claim jsonb;
  v_evidence jsonb;
  v_digest text := encode(sha256(convert_to(p_markdown,'UTF8')),'hex');
begin
  if v_owner is null then raise exception 'authentication_required'; end if;
  perform pg_advisory_xact_lock(hashtextextended('reference-bootstrap:' || v_owner::text,0));
  if exists (select 1 from public.user_soul_documents where owner_id = v_owner and status = 'active') then
    return 'ready';
  end if;
  if exists (select 1 from public.user_soul_documents where owner_id = v_owner and status = 'draft') then
    return 'existing';
  end if;
  if (p_record->>'ownerId') is distinct from v_owner::text or p_record ? 'parent'
    or (p_record->>'status') is distinct from 'draft' or (p_record->>'version') is distinct from v_version
    or (p_record->>'policyVersion') is distinct from 'bootstrap-v1'
    or p_markdown is null or char_length(p_markdown) > 300000
    or (p_record->>'markdownDigest') is distinct from v_digest
    or jsonb_typeof(p_record->'claims') is distinct from 'array'
    or jsonb_array_length(p_record->'claims') not between 1 and 100 then
    raise exception 'invalid_bootstrap_draft';
  end if;
  for v_claim in select value from jsonb_array_elements(p_record->'claims') loop
    if (v_claim->>'state') is distinct from 'hypothesis'
      or jsonb_typeof(v_claim->'evidence') is distinct from 'array'
      or jsonb_array_length(v_claim->'evidence') not between 1 and 32 then
      raise exception 'invalid_bootstrap_claim';
    end if;
    for v_evidence in select value from jsonb_array_elements(v_claim->'evidence') loop
      if (v_evidence->>'kind') is distinct from 'reference' or (v_evidence->>'polarity') is distinct from 'support' then
        raise exception 'invalid_bootstrap_evidence';
      end if;
      perform 1 from public.approved_reference_items i
        join public.approved_collections c on c.id = i.collection_id
        join public.user_provider_connections p on p.id = i.connection_id
        where i.id = (v_evidence->>'id')::uuid and i.owner_id = v_owner
          and i.digest = v_evidence->>'digest' and i.grant_version = v_evidence->>'grantVersion'
          and i.approved_at = (v_evidence->>'observedAt')::timestamptz
          and c.approval_state = 'approved' and p.status = 'active' and p.grant_version = i.grant_version
          and p.scopes @> array['read','analyze_metadata'] and i.selection <> 'counterexample'
          and i.attributes_json @> jsonb_build_array(jsonb_build_object('dimension',v_claim->>'context','value',v_claim->>'statement'))
        for share of i,c,p;
      if not found then raise exception 'invalid_bootstrap_evidence'; end if;
    end loop;
  end loop;
  insert into public.user_soul_documents (owner_id,version,policy_version,status,record_json,markdown,markdown_digest)
    values (v_owner,v_version,'bootstrap-v1','draft',p_record,p_markdown,v_digest);
  return 'created';
end;
$$;
revoke all on function public.save_reference_bootstrap_draft(jsonb,text) from public, anon, authenticated;
grant execute on function public.save_reference_bootstrap_draft(jsonb,text) to authenticated;
