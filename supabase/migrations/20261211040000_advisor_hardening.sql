-- Security advisor fixes after first deploy.
-- 1. Pin search_path on helper functions.
alter function private.totp_valid(bytea, text) set search_path = pg_catalog, public;
alter function public.ping()                    set search_path = pg_catalog;
alter function public.is_staff()                set search_path = public;
alter function public.is_csl()                  set search_path = public;
alter function public.is_admin()                set search_path = public;

-- 2. pg_net out of public (functions stay in schema "net").
drop extension if exists pg_net;
create extension pg_net with schema extensions;

-- 3. Supabase's auto-RLS event-trigger helper must not be callable via the API.
do $$
begin
  if exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
             where n.nspname = 'public' and p.proname = 'rls_auto_enable') then
    revoke execute on function public.rls_auto_enable() from public, anon, authenticated;
  end if;
end $$;
