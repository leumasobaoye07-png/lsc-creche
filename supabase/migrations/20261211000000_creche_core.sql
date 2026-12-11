-- =====================================================================
-- LSC Crèche — core schema, RLS, release logic
-- Target: Supabase (Postgres 15+). pgcrypto lives in schema "extensions".
-- Pickup model:
--   * Guardians: rotating TOTP code (RFC 6238, SHA1, 30s, 6 digits) shown
--     in the PIN-locked app as QR + digits. Secret never leaves the server
--     except to its own holder via get_my_pickup_secret().
--   * Approved alternate collectors: single-use static code sent by SMS,
--     stored only as a bcrypt hash.
--   * No code alone releases a child: collector must be active, in-window,
--     on the child's family, and photo-confirmed by staff.
--   * 5 failed attempts per attendance locks release -> CSL fallback only.
-- =====================================================================

create extension if not exists pgcrypto with schema extensions;
create schema if not exists private;
revoke all on schema private from public, anon, authenticated;

-- ---------- enums ----------
create type public.app_role        as enum ('parent','staff','deputy_csl','csl','admin');
create type public.collector_kind  as enum ('guardian','permanent','one_off');
create type public.collector_status as enum ('active','suspended');
create type public.request_status  as enum ('pending','approved','rejected','expired','cancelled');
create type public.token_method    as enum ('totp','static');
create type public.release_method  as enum ('qr','code','fallback');
create type public.notify_channel  as enum ('push','sms','both');

-- ---------- users & roles ----------
create table public.app_users (
  user_id    uuid primary key references auth.users(id) on delete cascade,
  role       public.app_role not null default 'parent',
  full_name  text not null,
  phone      text not null unique,
  active     boolean not null default true,
  created_at timestamptz not null default now()
);

-- ---------- families ----------
create table public.families (
  id         uuid primary key default gen_random_uuid(),
  name       text not null,
  created_by uuid not null references auth.users(id),
  created_at timestamptz not null default now()
);

create table public.family_members (
  family_id uuid not null references public.families(id) on delete cascade,
  user_id   uuid not null references auth.users(id) on delete cascade,
  is_primary boolean not null default false,
  primary key (family_id, user_id)
);
create unique index one_primary_per_family on public.family_members(family_id) where is_primary;

create table public.children (
  id               uuid primary key default gen_random_uuid(),
  family_id        uuid not null references public.families(id) on delete cascade,
  full_name        text not null,
  dob              date not null,
  photo_path       text,
  allergies        text,
  medical_notes    text,
  consent_signed_at timestamptz,         -- NDPA consent; check-in blocked without it
  active           boolean not null default true,
  created_at       timestamptz not null default now()
);
create index on public.children(family_id);

-- Everyone allowed to collect is a collector row (guardians included).
create table public.collectors (
  id                uuid primary key default gen_random_uuid(),
  family_id         uuid not null references public.families(id) on delete cascade,
  guardian_user_id  uuid references auth.users(id),     -- set for kind='guardian'
  kind              public.collector_kind not null,
  full_name         text not null,
  phone             text not null,
  relationship      text not null,
  photo_path        text,
  status            public.collector_status not null default 'active',
  valid_from        timestamptz not null default now(),
  valid_to          timestamptz,                         -- required for one_off
  approved_by       uuid references auth.users(id),
  approved_at       timestamptz,
  created_at        timestamptz not null default now(),
  constraint guardian_has_user check (kind <> 'guardian' or guardian_user_id is not null),
  constraint one_off_has_end  check (kind <> 'one_off' or valid_to is not null),
  constraint non_guardian_approved check (kind = 'guardian' or approved_by is not null)
);
create index on public.collectors(family_id);
create unique index one_guardian_row on public.collectors(family_id, guardian_user_id) where kind = 'guardian';

-- ---------- sessions & attendance ----------
create table public.sessions (
  id         uuid primary key default gen_random_uuid(),
  day        date not null default current_date,
  label      text not null default 'Day',
  opened_by  uuid not null references auth.users(id),
  opened_at  timestamptz not null default now(),
  closed_by  uuid references auth.users(id),
  closed_at  timestamptz
);
create unique index one_open_session on public.sessions((true)) where closed_at is null;

create table public.attendance (
  id                        uuid primary key default gen_random_uuid(),
  session_id                uuid not null references public.sessions(id),
  child_id                  uuid not null references public.children(id),
  checked_in_at             timestamptz not null default now(),
  checked_in_by             uuid not null references auth.users(id),
  checked_out_at            timestamptz,
  released_to_collector_id  uuid references public.collectors(id),
  released_by               uuid references auth.users(id),
  release_method            public.release_method,
  verification              jsonb,
  release_locked            boolean not null default false,
  unique (session_id, child_id)
);
create index on public.attendance(child_id);

create table public.pickup_tokens (
  id            uuid primary key default gen_random_uuid(),
  attendance_id uuid not null references public.attendance(id) on delete cascade,
  collector_id  uuid not null references public.collectors(id),
  method        public.token_method not null,
  code_hash     text,                    -- static only (bcrypt)
  issued_at     timestamptz not null default now(),
  expires_at    timestamptz not null,
  used_at       timestamptz,
  revoked_at    timestamptz,
  unique (attendance_id, collector_id),
  constraint static_has_hash check (method <> 'static' or code_hash is not null)
);

-- TOTP secrets: private schema, never exposed through the API.
create table private.pickup_secrets (
  token_id uuid primary key references public.pickup_tokens(id) on delete cascade,
  secret   bytea not null
);

create table public.release_attempts (
  id            uuid primary key default gen_random_uuid(),
  attendance_id uuid not null references public.attendance(id),
  collector_id  uuid references public.collectors(id),
  attempted_by  uuid not null references auth.users(id),
  allowed       boolean not null,
  reason        text not null,
  at            timestamptz not null default now()
);
create index on public.release_attempts(attendance_id);

-- ---------- change-of-collector requests ----------
create table public.collector_requests (
  id             uuid primary key default gen_random_uuid(),
  family_id      uuid not null references public.families(id),
  requested_by   uuid not null references auth.users(id),
  kind           public.collector_kind not null check (kind in ('permanent','one_off')),
  full_name      text not null,
  phone          text not null,
  relationship   text not null,
  photo_path     text not null,          -- mandatory: staff photo-match at the door
  valid_from     timestamptz not null default now(),
  valid_to       timestamptz,
  reason         text not null,
  status         public.request_status not null default 'pending',
  decided_by     uuid references auth.users(id),
  decided_at     timestamptz,
  decision_note  text,
  created_collector_id uuid references public.collectors(id),
  created_at     timestamptz not null default now(),
  constraint one_off_end check (kind <> 'one_off' or valid_to is not null)
);
create index on public.collector_requests(status);

-- ---------- forms (config-driven; Forms 6 & 13 unconfirmed) ----------
create table public.form_templates (
  code       text primary key,
  title      text not null,
  schema     jsonb not null default '{}'::jsonb,
  confirmed  boolean not null default false,
  active     boolean not null default true
);
insert into public.form_templates(code, title, confirmed) values
  ('6',  'Accident & Injury Report (UNCONFIRMED)', false),
  ('13', 'Incident & Security Report (UNCONFIRMED)', false);

create table public.incident_reports (
  id            uuid primary key default gen_random_uuid(),
  form_code     text not null references public.form_templates(code),
  child_id      uuid references public.children(id),
  session_id    uuid references public.sessions(id),
  payload       jsonb not null,
  reported_by   uuid not null references auth.users(id),
  reported_at   timestamptz not null default now(),
  parent_ack_by uuid references auth.users(id),
  parent_ack_at timestamptz
);

-- ---------- notification outbox (edge function drains it) ----------
create table public.notification_outbox (
  id          bigint generated always as identity primary key,
  kind        text not null,
  to_user_id  uuid references auth.users(id),
  to_phone    text,
  channel     public.notify_channel not null,
  payload     jsonb not null,           -- may hold a one-time code: sender must null it after send
  created_at  timestamptz not null default now(),
  sent_at     timestamptz,
  error       text
);

-- ---------- audit ----------
create table public.audit_log (
  id        bigint generated always as identity primary key,
  actor_id  uuid,
  action    text not null,
  entity    text not null,
  entity_id text,
  before    jsonb,
  after     jsonb,
  at        timestamptz not null default now()
);

-- =====================================================================
-- Helpers
-- =====================================================================
create or replace function public.my_role() returns public.app_role
language sql stable security definer set search_path = public as $$
  select role from public.app_users where user_id = auth.uid() and active
$$;

create or replace function public.is_staff() returns boolean
language sql stable as $$ select coalesce(public.my_role() in ('staff','deputy_csl','csl','admin'), false) $$;

create or replace function public.is_csl() returns boolean
language sql stable as $$ select coalesce(public.my_role() in ('deputy_csl','csl'), false) $$;

create or replace function public.is_admin() returns boolean
language sql stable as $$ select coalesce(public.my_role() = 'admin', false) $$;

create or replace function public.my_family_ids() returns setof uuid
language sql stable security definer set search_path = public as $$
  select family_id from public.family_members where user_id = auth.uid()
$$;

create or replace function public.open_session_id() returns uuid
language sql stable security definer set search_path = public as $$
  select id from public.sessions where closed_at is null limit 1
$$;

create or replace function private.notify(p_kind text, p_user uuid, p_phone text,
  p_channel public.notify_channel, p_payload jsonb) returns void
language sql security definer set search_path = public as $$
  insert into public.notification_outbox(kind, to_user_id, to_phone, channel, payload)
  values (p_kind, p_user, p_phone, p_channel, p_payload)
$$;

-- Notify every guardian of a family (push + SMS fallback).
create or replace function private.notify_family(p_family uuid, p_kind text, p_payload jsonb) returns void
language sql security definer set search_path = public as $$
  insert into public.notification_outbox(kind, to_user_id, to_phone, channel, payload)
  select p_kind, u.user_id, u.phone, 'both', p_payload
  from public.family_members m join public.app_users u on u.user_id = m.user_id
  where m.family_id = p_family
$$;

-- RFC 6238 TOTP, SHA1, 6 digits, 30s step.
create or replace function private.totp_at(p_secret bytea, p_step bigint) returns text
language plpgsql immutable set search_path = extensions, pg_catalog as $$
declare h bytea; o int; bin bigint;
begin
  h := extensions.hmac(int8send(p_step), p_secret, 'sha1');
  o := get_byte(h, 19) & 15;
  bin := ((get_byte(h, o) & 127)::bigint << 24)
       | (get_byte(h, o + 1)::bigint << 16)
       | (get_byte(h, o + 2)::bigint << 8)
       |  get_byte(h, o + 3)::bigint;
  return lpad((bin % 1000000)::text, 6, '0');
end $$;

-- Accept current step ±1 (clock drift, slow scan).
create or replace function private.totp_valid(p_secret bytea, p_code text) returns boolean
language sql stable as $$
  select exists (
    select 1 from generate_series(-1, 1) d
    where private.totp_at(p_secret, floor(extract(epoch from now()) / 30)::bigint + d) = p_code
  )
$$;

-- Generic audit trigger.
create or replace function private.audit() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into public.audit_log(actor_id, action, entity, entity_id, before, after)
  values (auth.uid(), tg_op, tg_table_name,
          coalesce((case when tg_op = 'DELETE' then to_jsonb(old) else to_jsonb(new) end)->>'id', null),
          case when tg_op in ('UPDATE','DELETE') then to_jsonb(old) end,
          case when tg_op in ('INSERT','UPDATE') then to_jsonb(new) end);
  return coalesce(new, old);
end $$;

do $$
declare t text;
begin
  foreach t in array array['app_users','families','family_members','children','collectors',
                           'sessions','attendance','collector_requests','incident_reports','form_templates']
  loop
    execute format('create trigger audit_%1$s after insert or update or delete on public.%1$s
                    for each row execute function private.audit()', t);
  end loop;
end $$;

-- =====================================================================
-- RPCs — parent side
-- =====================================================================

-- First-time registration after phone-OTP sign-in.
create or replace function public.register_family(p_family_name text, p_full_name text,
  p_phone text, p_relationship text, p_photo_path text default null) returns uuid
language plpgsql security definer set search_path = public as $$
declare fid uuid;
begin
  if auth.uid() is null then raise exception 'not authenticated'; end if;
  if exists (select 1 from public.family_members where user_id = auth.uid()) then
    raise exception 'already registered to a family';
  end if;
  insert into public.app_users(user_id, role, full_name, phone)
    values (auth.uid(), 'parent', p_full_name, p_phone)
    on conflict (user_id) do nothing;
  insert into public.families(name, created_by) values (p_family_name, auth.uid()) returning id into fid;
  insert into public.family_members(family_id, user_id, is_primary) values (fid, auth.uid(), true);
  insert into public.collectors(family_id, guardian_user_id, kind, full_name, phone, relationship, photo_path)
    values (fid, auth.uid(), 'guardian', p_full_name, p_phone, p_relationship, p_photo_path);
  return fid;
end $$;

-- Returns the holder's own TOTP secret (base64) for the child's open attendance.
create or replace function public.get_my_pickup_secret(p_attendance_id uuid)
returns table(token_id uuid, secret_b64 text, expires_at timestamptz)
language sql security definer set search_path = public as $$
  select t.id, encode(s.secret, 'base64'), t.expires_at
  from public.pickup_tokens t
  join private.pickup_secrets s on s.token_id = t.id
  join public.collectors c on c.id = t.collector_id
  join public.attendance a on a.id = t.attendance_id
  where t.attendance_id = p_attendance_id
    and c.guardian_user_id = auth.uid()
    and t.method = 'totp'
    and t.revoked_at is null and t.used_at is null
    and t.expires_at > now()
    and a.checked_out_at is null
$$;

-- =====================================================================
-- RPCs — staff side
-- =====================================================================
create or replace function public.open_session(p_label text default 'Day') returns uuid
language plpgsql security definer set search_path = public as $$
declare sid uuid;
begin
  if not public.is_staff() then raise exception 'forbidden'; end if;
  insert into public.sessions(label, opened_by) values (p_label, auth.uid()) returning id into sid;
  return sid;
end $$;

create or replace function public.check_in(p_child_id uuid) returns uuid
language plpgsql security definer set search_path = public, extensions as $$
declare sid uuid; aid uuid; ch record; exp timestamptz; g record; tid uuid; code text;
begin
  if not public.is_staff() then raise exception 'forbidden'; end if;
  sid := public.open_session_id();
  if sid is null then raise exception 'no open session'; end if;
  select * into ch from public.children where id = p_child_id and active;
  if not found then raise exception 'child not found or inactive'; end if;
  if ch.consent_signed_at is null then raise exception 'consent not signed'; end if;

  insert into public.attendance(session_id, child_id, checked_in_by)
    values (sid, p_child_id, auth.uid()) returning id into aid;

  exp := (current_date + 1)::timestamptz;    -- hard ceiling; close_session revokes earlier
  for g in select id from public.collectors
           where family_id = ch.family_id and kind = 'guardian' and status = 'active'
  loop
    insert into public.pickup_tokens(attendance_id, collector_id, method, expires_at)
      values (aid, g.id, 'totp', exp) returning id into tid;
    insert into private.pickup_secrets(token_id, secret) values (tid, gen_random_bytes(20));
  end loop;

  -- Approved non-guardian collectors in window: one-time static code by SMS.
  for g in select id, phone, full_name, valid_to from public.collectors
           where family_id = ch.family_id and kind <> 'guardian' and status = 'active'
             and now() >= valid_from and (valid_to is null or valid_to > now())
  loop
    code := lpad((floor(random() * 1000000))::int::text, 6, '0');
    insert into public.pickup_tokens(attendance_id, collector_id, method, code_hash, expires_at)
      values (aid, g.id, 'static', crypt(code, gen_salt('bf', 8)), least(coalesce(g.valid_to, exp), exp))
      returning id into tid;
    perform private.notify('collector_code', null, g.phone, 'sms',
      jsonb_build_object('token_id', tid, 'code', code, 'name', g.full_name, 'child', ch.full_name));
  end loop;

  perform private.notify_family(ch.family_id, 'check_in',
    jsonb_build_object('child', ch.full_name, 'attendance_id', aid, 'at', now()));
  return aid;
end $$;

-- Pure check + logged attempt. Does not release.
create or replace function public.verify_release(p_attendance_id uuid, p_collector_id uuid, p_code text)
returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare a record; c record; t record; s bytea; ok boolean := false; why text; fails int;
        v_col uuid; v_tid uuid; v_aid uuid;
begin
  if not public.is_staff() then raise exception 'forbidden'; end if;

  select at.*, ch.family_id into a
  from public.attendance at join public.children ch on ch.id = at.child_id
  where at.id = p_attendance_id;
  if found then v_aid := a.id; end if;
  if v_aid is null then why := 'attendance not found';
  elsif a.checked_out_at is not null then why := 'already released';
  elsif a.release_locked then why := 'locked: too many failed attempts, CSL fallback required';
  else
    select * into c from public.collectors where id = p_collector_id;
    if found and c.family_id = a.family_id then v_col := c.id; end if;
    if v_col is null then why := 'collector not authorised for this child';
    elsif c.status <> 'active' then why := 'collector suspended';
    elsif now() < c.valid_from or (c.valid_to is not null and now() > c.valid_to) then why := 'collector outside valid window';
    else
      select * into t from public.pickup_tokens
       where attendance_id = p_attendance_id and collector_id = p_collector_id
         and revoked_at is null and used_at is null and expires_at > now();
      if found then v_tid := t.id; end if;
      if v_tid is null then why := 'no live pickup token for this collector';
      elsif t.method = 'totp' then
        select secret into s from private.pickup_secrets where token_id = t.id;
        ok := private.totp_valid(s, p_code);
        why := case when ok then 'ok' else 'code mismatch' end;
      else
        ok := crypt(p_code, t.code_hash) = t.code_hash;
        why := case when ok then 'ok' else 'code mismatch' end;
      end if;
    end if;
  end if;

  if v_aid is not null then
    insert into public.release_attempts(attendance_id, collector_id, attempted_by, allowed, reason)
      values (p_attendance_id, v_col, auth.uid(), ok, why);
    if not ok then
      select count(*) into fails from public.release_attempts
       where attendance_id = p_attendance_id and not allowed;
      if fails >= 5 and not a.release_locked then
        update public.attendance set release_locked = true where id = p_attendance_id;
        perform private.notify_family(a.family_id, 'release_locked',
          jsonb_build_object('attendance_id', p_attendance_id));
      end if;
    end if;
  end if;

  return jsonb_build_object('allow', ok, 'reason', why, 'token_id', v_tid);
end $$;

create or replace function public.release_child(p_attendance_id uuid, p_collector_id uuid,
  p_code text, p_photo_confirmed boolean, p_method public.release_method default 'qr') returns jsonb
language plpgsql security definer set search_path = public as $$
declare v jsonb; a record; c record;
begin
  if not public.is_staff() then raise exception 'forbidden'; end if;
  if p_method = 'fallback' then raise exception 'use fallback_release'; end if;
  if not coalesce(p_photo_confirmed, false) then raise exception 'photo match not confirmed'; end if;

  v := public.verify_release(p_attendance_id, p_collector_id, p_code);
  if not (v->>'allow')::boolean then return v; end if;

  update public.pickup_tokens set used_at = now() where id = (v->>'token_id')::uuid;
  update public.pickup_tokens set revoked_at = now()
   where attendance_id = p_attendance_id and used_at is null and revoked_at is null;
  update public.attendance set checked_out_at = now(), released_to_collector_id = p_collector_id,
         released_by = auth.uid(), release_method = p_method,
         verification = jsonb_build_object('method', p_method, 'token_id', v->>'token_id',
                                           'photo_match_by', auth.uid())
   where id = p_attendance_id
   returning * into a;

  select full_name into c from public.collectors where id = p_collector_id;
  perform private.notify_family((select family_id from public.children where id = a.child_id), 'check_out',
    jsonb_build_object('attendance_id', a.id, 'collector', c.full_name, 'at', a.checked_out_at));
  return v;
end $$;

-- Dead phone / lost code / lockout. CSL or deputy only; guardian call mandatory.
create or replace function public.fallback_release(p_attendance_id uuid, p_collector_id uuid,
  p_photo_confirmed boolean, p_guardian_called boolean, p_reason text) returns void
language plpgsql security definer set search_path = public as $$
declare a record; c record;
begin
  if not public.is_csl() then raise exception 'forbidden: CSL or deputy only'; end if;
  if not (coalesce(p_photo_confirmed,false) and coalesce(p_guardian_called,false)) then
    raise exception 'photo match and guardian call are both mandatory';
  end if;
  if coalesce(length(trim(p_reason)),0) < 10 then raise exception 'reason required'; end if;

  select at.*, ch.family_id into a from public.attendance at join public.children ch on ch.id = at.child_id
   where at.id = p_attendance_id and at.checked_out_at is null;
  if not found then raise exception 'attendance not open'; end if;
  select * into c from public.collectors where id = p_collector_id
   and family_id = a.family_id and status = 'active'
   and now() >= valid_from and (valid_to is null or now() <= valid_to);
  if not found then raise exception 'collector not authorised for this child'; end if;

  update public.pickup_tokens set revoked_at = now()
   where attendance_id = p_attendance_id and used_at is null and revoked_at is null;
  update public.attendance set checked_out_at = now(), released_to_collector_id = p_collector_id,
         released_by = auth.uid(), release_method = 'fallback',
         verification = jsonb_build_object('method','fallback','override_by',auth.uid(),
                          'photo_match_by',auth.uid(),'guardian_call_by',auth.uid(),'reason',p_reason)
   where id = p_attendance_id;
  insert into public.release_attempts(attendance_id, collector_id, attempted_by, allowed, reason)
    values (p_attendance_id, p_collector_id, auth.uid(), true, 'CSL fallback: ' || p_reason);
  perform private.notify_family(a.family_id, 'check_out',
    jsonb_build_object('attendance_id', a.id, 'collector', c.full_name, 'at', now(), 'fallback', true));
end $$;

-- CSL decision on a change-of-collector request.
create or replace function public.decide_collector_request(p_request_id uuid, p_approve boolean,
  p_note text default null) returns uuid
language plpgsql security definer set search_path = public, extensions as $$
declare r record; cid uuid; att record; code text; tid uuid;
begin
  if not public.is_csl() then raise exception 'forbidden: CSL or deputy only'; end if;
  select * into r from public.collector_requests where id = p_request_id for update;
  if not found or r.status <> 'pending' then raise exception 'request not pending'; end if;
  if r.requested_by = auth.uid() then raise exception 'cannot decide own request'; end if;

  if not p_approve then
    update public.collector_requests set status='rejected', decided_by=auth.uid(),
           decided_at=now(), decision_note=p_note where id = r.id;
    perform private.notify_family(r.family_id, 'collector_rejected',
      jsonb_build_object('request_id', r.id, 'name', r.full_name, 'note', p_note));
    return null;
  end if;

  insert into public.collectors(family_id, kind, full_name, phone, relationship, photo_path,
                                valid_from, valid_to, approved_by, approved_at)
    values (r.family_id, r.kind, r.full_name, r.phone, r.relationship, r.photo_path,
            r.valid_from, r.valid_to, auth.uid(), now())
    returning id into cid;
  update public.collector_requests set status='approved', decided_by=auth.uid(), decided_at=now(),
         decision_note=p_note, created_collector_id=cid where id = r.id;

  -- Children of this family already checked in today: issue one-time static code by SMS.
  for att in select a.id from public.attendance a join public.children ch on ch.id = a.child_id
             where ch.family_id = r.family_id and a.session_id = public.open_session_id()
               and a.checked_out_at is null
  loop
    code := lpad((floor(random() * 1000000))::int::text, 6, '0');
    insert into public.pickup_tokens(attendance_id, collector_id, method, code_hash, expires_at)
      values (att.id, cid, 'static', crypt(code, gen_salt('bf', 8)),
              least(coalesce(r.valid_to, (current_date + 1)::timestamptz), (current_date + 1)::timestamptz))
      returning id into tid;
    perform private.notify('collector_code', null, r.phone, 'sms',
      jsonb_build_object('token_id', tid, 'code', code, 'name', r.full_name));
  end loop;

  perform private.notify_family(r.family_id, 'collector_approved',
    jsonb_build_object('request_id', r.id, 'name', r.full_name, 'kind', r.kind, 'valid_to', r.valid_to));
  return cid;
end $$;

create or replace function public.close_session() returns void
language plpgsql security definer set search_path = public as $$
declare sid uuid; open_count int;
begin
  if not public.is_csl() then raise exception 'forbidden: CSL or deputy only'; end if;
  sid := public.open_session_id();
  if sid is null then raise exception 'no open session'; end if;
  select count(*) into open_count from public.attendance where session_id = sid and checked_out_at is null;
  if open_count > 0 then raise exception '% child(ren) not yet released', open_count; end if;
  update public.pickup_tokens set revoked_at = now()
   where revoked_at is null and used_at is null
     and attendance_id in (select id from public.attendance where session_id = sid);
  update public.collectors set status = 'suspended'
   where kind = 'one_off' and status = 'active' and valid_to <= now();
  update public.collector_requests set status = 'expired'
   where status = 'pending' and kind = 'one_off' and valid_to <= now();
  update public.sessions set closed_at = now(), closed_by = auth.uid() where id = sid;
end $$;

-- =====================================================================
-- Grants: RPCs callable by signed-in users only (each checks role itself)
-- =====================================================================
revoke execute on all functions in schema public from public, anon;
grant execute on all functions in schema public to authenticated;
revoke all on all functions in schema private from public, anon, authenticated;
revoke all on all tables in schema private from public, anon, authenticated;

-- =====================================================================
-- RLS
-- =====================================================================
alter table public.app_users           enable row level security;
alter table public.families            enable row level security;
alter table public.family_members      enable row level security;
alter table public.children            enable row level security;
alter table public.collectors          enable row level security;
alter table public.sessions            enable row level security;
alter table public.attendance          enable row level security;
alter table public.pickup_tokens       enable row level security;
alter table public.release_attempts    enable row level security;
alter table public.collector_requests  enable row level security;
alter table public.form_templates      enable row level security;
alter table public.incident_reports    enable row level security;
alter table public.notification_outbox enable row level security;   -- no policies: service role only
alter table public.audit_log           enable row level security;

-- app_users
create policy self_read  on public.app_users for select using (user_id = auth.uid() or public.is_staff());
create policy self_upd   on public.app_users for update using (user_id = auth.uid())
  with check (user_id = auth.uid() and role = (select role from public.app_users where user_id = auth.uid()));
create policy admin_all  on public.app_users for all using (public.is_admin()) with check (public.is_admin());

-- families / members
create policy fam_read on public.families for select using (id in (select public.my_family_ids()) or public.is_staff());
create policy fam_upd  on public.families for update using (id in (select public.my_family_ids()));
create policy mem_read on public.family_members for select using (family_id in (select public.my_family_ids()) or public.is_staff());

-- children: parents manage their own; staff read all (25 kids, check-in needs the roster)
create policy ch_read on public.children for select using (family_id in (select public.my_family_ids()) or public.is_staff());
create policy ch_ins  on public.children for insert with check (family_id in (select public.my_family_ids()));
create policy ch_upd  on public.children for update using (family_id in (select public.my_family_ids()))
  with check (family_id in (select public.my_family_ids()));
create policy ch_staff_upd on public.children for update using (public.is_csl()) with check (public.is_csl());

-- collectors: read-only to parents. New collectors only via CSL-approved requests.
create policy col_read on public.collectors for select using (family_id in (select public.my_family_ids()) or public.is_staff());
create policy col_csl  on public.collectors for update using (public.is_csl()) with check (public.is_csl());

-- sessions / attendance
create policy ses_read on public.sessions for select using (public.is_staff());
create policy att_read on public.attendance for select using (
  public.is_staff() or child_id in (select id from public.children where family_id in (select public.my_family_ids())));

-- tokens: metadata only (secret lives in private schema)
create policy tok_read on public.pickup_tokens for select using (
  public.is_staff() or collector_id in (select id from public.collectors where guardian_user_id = auth.uid()));
create policy att_log_read on public.release_attempts for select using (public.is_csl() or public.is_admin());

-- collector requests: parents create & view own; may cancel while pending
create policy req_read on public.collector_requests for select using (
  family_id in (select public.my_family_ids()) or public.is_csl());
create policy req_ins on public.collector_requests for insert with check (
  family_id in (select public.my_family_ids()) and requested_by = auth.uid() and status = 'pending'
  and decided_by is null and created_collector_id is null);
create policy req_cancel on public.collector_requests for update
  using (requested_by = auth.uid() and status = 'pending')
  with check (requested_by = auth.uid() and status = 'cancelled' and decided_by is null);

-- forms & incidents
create policy ft_read  on public.form_templates for select using (auth.uid() is not null);
create policy ft_admin on public.form_templates for all using (public.is_csl() or public.is_admin())
  with check (public.is_csl() or public.is_admin());
create policy inc_read on public.incident_reports for select using (
  public.is_staff() or child_id in (select id from public.children where family_id in (select public.my_family_ids())));
create policy inc_ins on public.incident_reports for insert with check (public.is_staff() and reported_by = auth.uid());

-- audit: CSL/admin read; nobody writes directly; append-only
create policy audit_read on public.audit_log for select using (public.is_csl() or public.is_admin());
revoke update, delete, truncate on public.audit_log from public, anon, authenticated;
revoke update, delete, truncate on public.release_attempts from public, anon, authenticated;

-- Parent acknowledgement of an incident (column-limited via RPC)
create or replace function public.ack_incident(p_id uuid) returns void
language sql security definer set search_path = public as $$
  update public.incident_reports set parent_ack_by = auth.uid(), parent_ack_at = now()
  where id = p_id and parent_ack_at is null
    and child_id in (select id from public.children where family_id in (select public.my_family_ids()))
$$;
revoke execute on function public.ack_incident(uuid) from public, anon;
grant execute on function public.ack_incident(uuid) to authenticated;

-- =====================================================================
-- Storage: private photo bucket, path = <family_id>/<file>
-- =====================================================================
insert into storage.buckets (id, name, public) values ('photos', 'photos', false)
  on conflict (id) do nothing;

create policy photos_family_rw on storage.objects for all
  using (bucket_id = 'photos' and (storage.foldername(name))[1]::uuid in (select public.my_family_ids()))
  with check (bucket_id = 'photos' and (storage.foldername(name))[1]::uuid in (select public.my_family_ids()));
create policy photos_staff_read on storage.objects for select
  using (bucket_id = 'photos' and public.is_staff());
