create table public.user_provider_connections (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  provider text not null check (provider in ('pinterest_oauth','browser_clipper','local_mcp')),
  status text not null check (status in ('active','revoked','expired')),
  scopes text[] not null default '{}' check (scopes <@ array['read','analyze_metadata','analyze_pixels','generation']::text[]),
  grant_version text not null check (grant_version ~ '^[A-Za-z0-9_-]{1,100}$'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  revoked_at timestamptz,
  check ((status = 'revoked') = (revoked_at is not null)),
  unique (id, owner_id, provider)
);

create table public.approved_collections (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  connection_id uuid not null,
  provider text not null,
  external_id text not null check (char_length(external_id) between 1 and 200),
  title text not null check (char_length(title) <= 300),
  visibility text not null check (visibility in ('private','public')),
  approval_state text not null check (approval_state in ('approved','revoked')),
  synced_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (connection_id, owner_id, provider) references public.user_provider_connections (id, owner_id, provider) on delete cascade,
  unique (id, owner_id, connection_id, provider),
  unique (connection_id, external_id)
);

create function public.valid_approved_reference_attributes(p_attributes jsonb) returns boolean
language sql immutable set search_path = ''
as $$
  select case when jsonb_typeof(p_attributes) = 'array' then
    jsonb_array_length(p_attributes) <= 12 and not exists (
      select 1 from jsonb_array_elements(p_attributes) attr(value)
      where not (case when jsonb_typeof(value) = 'object' then
        (select count(*) from jsonb_object_keys(value)) = 2 and
        coalesce(jsonb_typeof(value->'dimension') = 'string' and value->>'dimension' ~ '^[A-Za-z0-9_-]{1,100}$', false) and
        coalesce(jsonb_typeof(value->'value') = 'string' and char_length(value->>'value') between 1 and 300 and
          value->>'value' !~* '[:][/][/]|(data|blob):|[[:cntrl:]]', false)
      else false end)
    )
  else false end
$$;
revoke all on function public.valid_approved_reference_attributes(jsonb) from public, anon, authenticated;
grant execute on function public.valid_approved_reference_attributes(jsonb) to service_role;

create table public.approved_reference_items (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  collection_id uuid not null,
  connection_id uuid not null,
  provider text not null,
  external_id text not null check (char_length(external_id) between 1 and 200),
  source_url text not null check (source_url ~ '^https://[^/@?#[:space:]]+(/[^?#[:space:]]*)?$' and char_length(source_url) <= 1000),
  storage_mode text not null check (storage_mode in ('live_pointer','user_snapshot')),
  title text not null default '' check (char_length(title) <= 300),
  tags text[] not null default '{}' check (cardinality(tags) <= 12),
  visual_summary text not null default '' check (char_length(visual_summary) <= 300),
  digest text not null check (digest ~ '^[a-f0-9]{64}$'),
  grant_version text not null check (grant_version ~ '^[A-Za-z0-9_-]{1,100}$'),
  selection text not null check (selection in ('saved','selected','counterexample')),
  attributes_json jsonb not null default '[]' check (public.valid_approved_reference_attributes(attributes_json)),
  approved_at timestamptz not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (collection_id, owner_id, connection_id, provider) references public.approved_collections (id, owner_id, connection_id, provider) on delete cascade,
  unique (collection_id, external_id),
  check (provider <> 'pinterest_oauth' or (
    storage_mode = 'live_pointer' and title = '' and cardinality(tags) = 0 and visual_summary = ''
    and external_id ~ '^[0-9]{1,100}$' and source_url = 'https://www.pinterest.com/pin/' || external_id || '/'
  ))
);
create index approved_reference_items_owner_time on public.approved_reference_items (owner_id, approved_at desc, id);

create table public.user_soul_documents (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  version text not null check (version ~ '^[A-Za-z0-9_-]{1,100}$'),
  parent_version text,
  policy_version text not null check (policy_version ~ '^[A-Za-z0-9_-]{1,100}$'),
  status text not null check (status in ('draft','active','superseded','invalidated')),
  record_json jsonb not null check (jsonb_typeof(record_json) = 'object'),
  markdown text not null,
  markdown_digest text not null check (markdown_digest ~ '^[a-f0-9]{64}$'),
  created_at timestamptz not null default now(),
  unique (owner_id, version),
  foreign key (owner_id, parent_version) references public.user_soul_documents (owner_id, version),
  check (parent_version is distinct from version)
);
create unique index user_soul_documents_active on public.user_soul_documents (owner_id) where status = 'active';

alter table public.user_provider_connections enable row level security;
alter table public.approved_collections enable row level security;
alter table public.approved_reference_items enable row level security;
alter table public.user_soul_documents enable row level security;
revoke all on public.user_provider_connections, public.approved_collections, public.approved_reference_items, public.user_soul_documents from public, anon, authenticated;
grant select on public.user_provider_connections, public.approved_collections, public.approved_reference_items, public.user_soul_documents to authenticated;

create policy approved_connections_read on public.user_provider_connections for select to authenticated using (owner_id = (select auth.uid()));
create policy approved_collections_read on public.approved_collections for select to authenticated using (owner_id = (select auth.uid()));
create policy user_soul_documents_read on public.user_soul_documents for select to authenticated using (owner_id = (select auth.uid()));
create policy approved_reference_items_read on public.approved_reference_items for select to authenticated using (
  owner_id = (select auth.uid()) and exists (
    select 1 from public.approved_collections c
    join public.user_provider_connections p on p.id = c.connection_id and p.owner_id = c.owner_id and p.provider = c.provider
    where c.id = approved_reference_items.collection_id and c.owner_id = approved_reference_items.owner_id
      and c.approval_state = 'approved' and p.status = 'active' and 'read' = any(p.scopes)
      and p.grant_version = approved_reference_items.grant_version
  )
);

create function public.search_approved_references(p_query text, p_limit integer) returns jsonb
language sql stable security invoker set search_path = ''
as $$
  select coalesce(jsonb_agg(result order by approved_at desc, id), '[]'::jsonb)
  from (
    select r.id, r.approved_at, jsonb_build_object(
      'referenceId', 'approved:' || r.id, 'provider', r.provider, 'storageMode', r.storage_mode,
      'sourceUrl', r.source_url, 'title', r.title, 'tags', r.tags, 'visualSummary', r.visual_summary
    ) as result
    from public.approved_reference_items r
    where r.owner_id = (select auth.uid())
      and char_length(p_query) <= 160
      and (trim(p_query) = '' or strpos(lower(concat_ws(' ', r.title, array_to_string(r.tags, ' '), r.visual_summary, r.external_id)), lower(trim(p_query))) > 0)
    order by r.approved_at desc, r.id
    limit greatest(0, least(coalesce(p_limit, 0), 20))
  ) matches
$$;
revoke all on function public.search_approved_references(text, integer) from public, anon, authenticated;
grant execute on function public.search_approved_references(text, integer) to authenticated;
