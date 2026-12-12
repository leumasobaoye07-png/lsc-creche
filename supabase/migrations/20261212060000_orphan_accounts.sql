-- Auth user for a phone that never finished sign-up (no app_users profile,
-- no family). Such a shell blocks re-using the number. Service role only.
create or replace function public.admin_orphan_for_phone(p_phone text) returns uuid
language sql stable security definer set search_path = public as $$
  select u.id from auth.users u
  where (u.phone = p_phone or u.phone = '+' || p_phone)
    and not exists (select 1 from public.app_users a where a.user_id = u.id)
    and not exists (select 1 from public.family_members m where m.user_id = u.id)
  limit 1
$$;
revoke all on function public.admin_orphan_for_phone(text) from public, anon, authenticated;
grant execute on function public.admin_orphan_for_phone(text) to service_role;
