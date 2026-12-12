-- =====================================================================
-- Account migration.
-- * admin_move_family: move a person's family (children, collectors,
--   history) to another existing account, e.g. demo number -> real number.
-- * admin_change_phone_db: DB side of a phone-number change (the
--   admin-user edge function changes the auth phone first).
-- * Staff may also be parents: request_staff_access no longer refuses
--   accounts that have a family (the app has a parent/staff view switch).
-- Service role only; the admin-user edge function checks the caller.
-- =====================================================================

create or replace function public.admin_move_family(p_from uuid, p_to uuid) returns int
language plpgsql security definer set search_path = public as $$
declare t public.app_users; n int := 0; f uuid;
begin
  if p_from = p_to then raise exception 'Pick a different account'; end if;
  select * into t from public.app_users where user_id = p_to;
  if not found then raise exception 'Target account has not finished sign-up'; end if;
  if exists (select 1 from public.family_members where user_id = p_to) then
    raise exception 'Target account already has a family';
  end if;
  for f in select family_id from public.family_members where user_id = p_from loop
    update public.family_members set user_id = p_to where family_id = f and user_id = p_from;
    update public.families set created_by = p_to where id = f and created_by = p_from;
    update public.collectors set guardian_user_id = p_to, phone = t.phone, full_name = t.full_name
     where family_id = f and guardian_user_id = p_from;
    update public.collector_requests set requested_by = p_to where family_id = f and requested_by = p_from;
    update public.absences set reported_by = p_to where reported_by = p_from;
    n := n + 1;
  end loop;
  if n = 0 then raise exception 'That person has no family to move'; end if;
  return n;
end $$;

create or replace function public.admin_change_phone_db(p_user uuid, p_phone text) returns void
language plpgsql security definer set search_path = public as $$
declare old text;
begin
  select phone into old from public.app_users where user_id = p_user;
  update public.app_users set phone = p_phone where user_id = p_user;
  update public.collectors set phone = p_phone where guardian_user_id = p_user;
  update private.signin_codes set revoked_at = now() where phone in (old, p_phone) and used_at is null and revoked_at is null;
end $$;

-- Phone in use by anyone else (auth or app)?
create or replace function public.admin_phone_taken(p_phone text, p_except uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from auth.users where (phone = p_phone or phone = '+' || p_phone) and id <> p_except)
      or exists (select 1 from public.app_users where phone = p_phone and user_id <> p_except)
$$;

revoke all on function public.admin_move_family(uuid, uuid), public.admin_change_phone_db(uuid, text),
  public.admin_phone_taken(text, uuid) from public, anon, authenticated;
grant execute on function public.admin_move_family(uuid, uuid), public.admin_change_phone_db(uuid, text),
  public.admin_phone_taken(text, uuid) to service_role;

-- Staff can be parents too.
create or replace function public.request_staff_access(p_full_name text) returns void
language plpgsql security definer set search_path = public as $$
declare me public.app_users; was timestamptz;
begin
  me := public.ensure_profile(p_full_name);
  if me.role <> 'parent' then return; end if;
  select staff_requested_at into was from public.app_users where user_id = auth.uid();
  update public.app_users set staff_requested_at = coalesce(was, now()) where user_id = auth.uid();
  if was is null then
    insert into public.notification_outbox(kind, to_user_id, to_phone, channel, payload)
    select 'staff_request', u.user_id, null, 'push', jsonb_build_object('name', me.full_name, 'phone', me.phone, 'at', now())
    from public.app_users u where u.active and u.role in ('admin', 'csl', 'deputy_csl');
  end if;
end $$;
