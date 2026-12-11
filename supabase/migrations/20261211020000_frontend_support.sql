-- =====================================================================
-- LSC Crèche — frontend support
-- * Phone numbers come from auth.users (OTP-verified), never from the client.
-- * ensure_profile(): first sign-in creates an app_users row (role=parent).
--   Admin then promotes staff/CSL from the Admin screen.
-- * door_roster(): one call for the door tablet.
-- * Realtime on attendance + collector_requests (RLS applies).
-- Bootstrap first admin once, after they sign in:
--   update public.app_users set role = 'admin' where phone = '234XXXXXXXXXX';
-- =====================================================================

create or replace function private.verified_phone() returns text
language sql stable security definer set search_path = public as $$
  select nullif(phone, '') from auth.users where id = auth.uid()
$$;

create or replace function public.ensure_profile(p_full_name text) returns public.app_users
language plpgsql security definer set search_path = public as $$
declare v_phone text; r public.app_users;
begin
  if auth.uid() is null then raise exception 'not authenticated'; end if;
  v_phone := private.verified_phone();
  if v_phone is null then raise exception 'phone not verified'; end if;
  if coalesce(length(trim(p_full_name)), 0) < 3 then raise exception 'full name required'; end if;
  insert into public.app_users(user_id, role, full_name, phone)
    values (auth.uid(), 'parent', trim(p_full_name), v_phone)
    on conflict (user_id) do update set full_name = excluded.full_name
    returning * into r;
  return r;
end $$;

-- Replace register_family: phone taken from verified auth record.
create or replace function public.register_family(p_family_name text, p_full_name text,
  p_phone text, p_relationship text, p_photo_path text default null) returns uuid
language plpgsql security definer set search_path = public as $$
declare fid uuid; v_phone text;
begin
  if auth.uid() is null then raise exception 'not authenticated'; end if;
  v_phone := coalesce(private.verified_phone(), p_phone);
  if exists (select 1 from public.family_members where user_id = auth.uid()) then
    raise exception 'already registered to a family';
  end if;
  insert into public.app_users(user_id, role, full_name, phone)
    values (auth.uid(), 'parent', p_full_name, v_phone)
    on conflict (user_id) do nothing;
  insert into public.families(name, created_by) values (p_family_name, auth.uid()) returning id into fid;
  insert into public.family_members(family_id, user_id, is_primary) values (fid, auth.uid(), true);
  insert into public.collectors(family_id, guardian_user_id, kind, full_name, phone, relationship, photo_path)
    values (fid, auth.uid(), 'guardian', p_full_name, v_phone, p_relationship, p_photo_path);
  return fid;
end $$;

-- Guardian photo is set after the family folder exists.
create or replace function public.set_my_guardian_photo(p_path text) returns void
language sql security definer set search_path = public as $$
  update public.collectors set photo_path = p_path
   where guardian_user_id = auth.uid() and kind = 'guardian'
     and split_part(p_path, '/', 1)::uuid = family_id
$$;

-- Admin role management (no self-demotion lockout).
create or replace function public.admin_set_role(p_user_id uuid, p_role public.app_role) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'forbidden: admin only'; end if;
  if p_user_id = auth.uid() and p_role <> 'admin' then raise exception 'cannot demote yourself'; end if;
  if p_role = 'csl' and exists (select 1 from public.app_users where role = 'csl' and user_id <> p_user_id and active) then
    raise exception 'a CSL already exists; demote them first';
  end if;
  update public.app_users set role = p_role where user_id = p_user_id;
end $$;

-- Door tablet: every active child with today's status and family collectors.
create or replace function public.door_roster()
returns table(child_id uuid, child_name text, dob date, photo_path text, allergies text, medical_notes text,
              family_id uuid, family_name text, consent boolean,
              attendance_id uuid, checked_in_at timestamptz, checked_out_at timestamptz,
              release_locked boolean, collectors jsonb)
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_staff() then raise exception 'forbidden'; end if;
  return query
  select ch.id, ch.full_name, ch.dob, ch.photo_path, ch.allergies, ch.medical_notes,
         f.id, f.name, ch.consent_signed_at is not null,
         a.id, a.checked_in_at, a.checked_out_at, coalesce(a.release_locked, false),
         coalesce((select jsonb_agg(jsonb_build_object('id', c.id, 'full_name', c.full_name, 'kind', c.kind,
                     'relationship', c.relationship, 'phone', c.phone, 'photo_path', c.photo_path,
                     'valid_to', c.valid_to) order by c.kind, c.full_name)
                   from public.collectors c
                   where c.family_id = f.id and c.status = 'active'
                     and now() >= c.valid_from and (c.valid_to is null or c.valid_to > now())), '[]'::jsonb)
  from public.children ch
  join public.families f on f.id = ch.family_id
  left join public.attendance a on a.child_id = ch.id and a.session_id = public.open_session_id()
  where ch.active
  order by ch.full_name;
end $$;

revoke execute on function public.ensure_profile(text), public.set_my_guardian_photo(text),
  public.admin_set_role(uuid, public.app_role), public.door_roster() from public, anon;
grant execute on function public.ensure_profile(text), public.set_my_guardian_photo(text),
  public.admin_set_role(uuid, public.app_role), public.door_roster() to authenticated;

-- Staff need the open session row to show status.
drop policy if exists ses_read on public.sessions;
create policy ses_read on public.sessions for select using (public.is_staff());

-- Realtime (Supabase creates this publication; guard for other envs).
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    alter publication supabase_realtime add table public.attendance, public.collector_requests;
  end if;
end $$;
