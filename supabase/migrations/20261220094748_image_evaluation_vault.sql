-- Internal image evaluations only. Neither function provisions a secret.
-- Keep both reads fixed and independent: no name or model comes from the caller.
create or replace function public.compor_evaluation_openrouter_key()
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_key text;
begin
  if auth.role() is distinct from 'service_role' then
    raise insufficient_privilege using message = 'not_authorized';
  end if;
  begin
    select s.decrypted_secret into strict v_key
      from vault.decrypted_secrets as s
      where s.name = 'OPENROUTER_API_KEY';
    if pg_catalog.length(v_key) between 20 and 512 and v_key ~ '^sk-or-[A-Za-z0-9_-]+$' then
      return v_key;
    end if;
    return null;
  exception when others then
    -- Absent, ambiguous or unreadable secrets are all unavailable.
    return null;
  end;
end;
$$;
revoke all on function public.compor_evaluation_openrouter_key() from public, anon, authenticated;
grant execute on function public.compor_evaluation_openrouter_key() to service_role;

create or replace function public.compor_evaluation_gemini_key()
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_key text;
begin
  if auth.role() is distinct from 'service_role' then
    raise insufficient_privilege using message = 'not_authorized';
  end if;
  begin
    select s.decrypted_secret into strict v_key
      from vault.decrypted_secrets as s
      where s.name = 'GEMINI_API_KEY';
    if pg_catalog.length(v_key) between 20 and 512 and v_key ~ '^(AIza|AQ[.])[A-Za-z0-9_.-]+$' then
      return v_key;
    end if;
    return null;
  exception when others then
    return null;
  end;
end;
$$;
revoke all on function public.compor_evaluation_gemini_key() from public, anon, authenticated;
grant execute on function public.compor_evaluation_gemini_key() to service_role;
