-- =====================================================================
-- Pending staff approvals. "I'm crèche staff" now records a request on
-- the server, alerts admins and the CSL, and shows up in a queue with
-- Approve / Decline. CSL / deputy can approve as Staff; admin as any role.
-- =====================================================================

alter table public.app_users add column if not exists staff_requested_at timestamptz;
create index if not exists app_users_staff_pending on public.app_users(staff_requested_at) where staff_requested_at is not null;

create or replace function public.request_staff_access(p_full_name text) returns void
language plpgsql security definer set search_path = public as $$
declare me public.app_users; was timestamptz;
begin
  me := public.ensure_profile(p_full_name);
  if me.role <> 'parent' then return; end if;
  if exists (select 1 from public.family_members where user_id = auth.uid()) then
    raise exception 'This account is registered as a parent. Use a different number for staff access.';
  end if;
  select staff_requested_at into was from public.app_users where user_id = auth.uid();
  update public.app_users set staff_requested_at = coalesce(was, now()) where user_id = auth.uid();
  if was is null then
    insert into public.notification_outbox(kind, to_user_id, to_phone, channel, payload)
    select 'staff_request', u.user_id, null, 'push', jsonb_build_object('name', me.full_name, 'phone', me.phone, 'at', now())
    from public.app_users u where u.active and u.role in ('admin', 'csl', 'deputy_csl');
  end if;
end $$;

create or replace function public.cancel_staff_request() returns void
language sql security definer set search_path = public as $$
  update public.app_users set staff_requested_at = null where user_id = auth.uid()
$$;

create or replace function public.pending_staff_requests()
returns table(user_id uuid, full_name text, phone text, requested_at timestamptz)
language plpgsql stable security definer set search_path = public as $$
begin
  if not (public.is_admin() or public.is_csl()) then raise exception 'forbidden'; end if;
  return query select u.user_id, u.full_name, u.phone, u.staff_requested_at
    from public.app_users u
    where u.staff_requested_at is not null and u.role = 'parent' and u.active
    order by u.staff_requested_at;
end $$;

-- p_role null = decline.
create or replace function public.decide_staff_request(p_user_id uuid, p_role public.app_role) returns void
language plpgsql security definer set search_path = public as $$
declare t public.app_users;
begin
  if not (public.is_admin() or public.is_csl()) then raise exception 'forbidden'; end if;
  select * into t from public.app_users where user_id = p_user_id for update;
  if not found or t.staff_requested_at is null or t.role <> 'parent' then raise exception 'No pending request for this person'; end if;

  if p_role is null then
    update public.app_users set staff_requested_at = null where user_id = p_user_id;
    perform private.notify('staff_declined', p_user_id, null, 'push', jsonb_build_object('at', now()));
    insert into public.audit_log(actor_id, action, entity, entity_id) values (auth.uid(), 'staff_declined', 'app_users', p_user_id::text);
    return;
  end if;

  if p_role = 'parent' then raise exception 'Pick a staff role'; end if;
  if not public.is_admin() and p_role <> 'staff' then raise exception 'forbidden: only an admin can grant CSL or admin roles'; end if;
  if p_role = 'csl' and exists (select 1 from public.app_users where role = 'csl' and user_id <> p_user_id and active) then
    raise exception 'a CSL already exists; demote them first';
  end if;
  update public.app_users set role = p_role, staff_requested_at = null where user_id = p_user_id;
  perform private.notify('staff_approved', p_user_id, null, 'push', jsonb_build_object('role', p_role, 'at', now()));
end $$;

-- Changing a role from People also clears any pending request.
create or replace function private.clear_staff_request() returns trigger
language plpgsql set search_path = public as $$
begin
  if new.role <> 'parent' then new.staff_requested_at := null; end if;
  return new;
end $$;
drop trigger if exists app_users_clear_staff_request on public.app_users;
create trigger app_users_clear_staff_request before update of role on public.app_users
  for each row execute function private.clear_staff_request();

revoke all on function public.request_staff_access(text), public.cancel_staff_request(),
  public.pending_staff_requests(), public.decide_staff_request(uuid, public.app_role) from public, anon;
grant execute on function public.request_staff_access(text), public.cancel_staff_request(),
  public.pending_staff_requests(), public.decide_staff_request(uuid, public.app_role) to authenticated;
revoke all on function private.clear_staff_request() from public, anon, authenticated;
