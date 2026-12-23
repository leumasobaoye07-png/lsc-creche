-- Samuel (sole admin) is also the CSL. One account, one role, so an admin can
-- now "hold" the CSL post: CSL powers, CSL alerts and the CSL title, while
-- keeping admin. Only one CSL at a time, counting holders.

alter table public.app_users add column if not exists holds_csl boolean not null default false;
alter table public.app_users drop constraint if exists app_users_holds_csl_admin;
alter table public.app_users add constraint app_users_holds_csl_admin check (not holds_csl or role = 'admin');

-- Only an admin (or the service role / SQL) may change holds_csl.
create or replace function private.guard_holds_csl() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.holds_csl is distinct from old.holds_csl and auth.uid() is not null and not public.is_admin() then
    raise exception 'forbidden: only an admin can change who holds the CSL post';
  end if;
  return new;
end $$;
drop trigger if exists guard_holds_csl on public.app_users;
create trigger guard_holds_csl before update on public.app_users
  for each row execute function private.guard_holds_csl();

create or replace function public.is_csl() returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce(
    public.my_role() in ('deputy_csl', 'csl')
    or exists (select 1 from public.app_users where user_id = auth.uid() and role = 'admin' and holds_csl and active),
    false)
$$;

create or replace function private.notify_csl(p_kind text, p_payload jsonb) returns void
language sql security definer set search_path = public as $$
  insert into public.notification_outbox(kind, to_user_id, to_phone, channel, payload)
  select p_kind, u.user_id, u.phone, 'push', p_payload
  from public.app_users u
  where u.active and (u.role in ('csl', 'deputy_csl') or (u.role = 'admin' and u.holds_csl))
$$;

create or replace function private.csl_taken(p_except uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.app_users
                 where active and user_id <> p_except and (role = 'csl' or (role = 'admin' and holds_csl)))
$$;

create or replace function public.admin_set_role(p_user_id uuid, p_role app_role) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'forbidden: admin only'; end if;
  if p_user_id = auth.uid() and p_role <> 'admin' then raise exception 'cannot demote yourself'; end if;
  if p_role = 'csl' and private.csl_taken(p_user_id) then
    raise exception 'a CSL already exists; demote them first';
  end if;
  update public.app_users set role = p_role, holds_csl = (holds_csl and p_role = 'admin') where user_id = p_user_id;
end $$;

-- Admin turns "I am also the CSL" on/off for an admin account.
create or replace function public.admin_set_holds_csl(p_user_id uuid, p_on boolean) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'forbidden: admin only'; end if;
  if p_on and not exists (select 1 from public.app_users where user_id = p_user_id and role = 'admin') then
    raise exception 'only an admin can also hold the CSL post';
  end if;
  if p_on and private.csl_taken(p_user_id) then raise exception 'a CSL already exists; demote them first'; end if;
  update public.app_users set holds_csl = p_on where user_id = p_user_id;
  insert into public.audit_log(actor_id, action, entity, entity_id)
    values (auth.uid(), case when p_on then 'holds_csl_on' else 'holds_csl_off' end, 'app_users', p_user_id::text);
end $$;
revoke all on function public.admin_set_holds_csl(uuid, boolean) from public, anon;
grant execute on function public.admin_set_holds_csl(uuid, boolean) to authenticated;

create or replace function public.decide_staff_request(p_user_id uuid, p_role app_role) returns void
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
  if p_role = 'csl' and private.csl_taken(p_user_id) then
    raise exception 'a CSL already exists; demote them first';
  end if;
  update public.app_users set role = p_role, staff_requested_at = null where user_id = p_user_id;
  perform private.notify('staff_approved', p_user_id, null, 'push', jsonb_build_object('role', p_role, 'at', now()));
end $$;

-- Message bubbles: an admin holding the CSL post is labelled "CSL".
create or replace function public.message_senders(p_family uuid)
returns table(user_id uuid, full_name text, role app_role)
language sql stable security definer set search_path = public as $$
  select distinct u.user_id, u.full_name, case when u.role = 'admin' and u.holds_csl then 'csl'::app_role else u.role end
  from public.messages m join public.app_users u on u.user_id = m.sender_id
  where m.family_id = p_family
    and (public.is_messenger() or (p_family in (select public.my_family_ids()) and not m.from_creche))
$$;
