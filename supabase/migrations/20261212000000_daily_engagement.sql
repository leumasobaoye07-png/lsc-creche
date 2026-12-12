-- =====================================================================
-- LSC Crèche — daily engagement (v1.1)
-- * activity_logs: meals, drinks, naps, potty/nappy, mood, observations,
--   medication/health. Staff write; parents read their own children.
--   Medication/health entries alert the family (push, SMS fallback).
-- * absences: parent reports full-day / late / multi-day absence.
-- * Inbox: parents read their own notification history (codes stripped).
-- * announcements: CSL/admin broadcast, push only (no SMS cost).
-- * incident_reports now alert the family (was a known gap).
-- =====================================================================

-- ---------- activity log ----------
create type public.activity_kind as enum
  ('meal','drink','nap','potty','nappy','mood','observation','medication','health');

create table public.activity_logs (
  id         uuid primary key default gen_random_uuid(),
  child_id   uuid not null references public.children(id) on delete cascade,
  session_id uuid references public.sessions(id),
  kind       public.activity_kind not null,
  at         timestamptz not null default now(),
  ended_at   timestamptz,
  details    jsonb not null default '{}'::jsonb,
  note       text check (note is null or length(note) <= 1000),
  logged_by  uuid not null default auth.uid() references auth.users(id),
  created_at timestamptz not null default now(),
  deleted_at timestamptz,
  constraint ended_after check (ended_at is null or ended_at >= at)
);
create index activity_child_at on public.activity_logs(child_id, at desc);
create index activity_session on public.activity_logs(session_id);
alter table public.activity_logs enable row level security;

create policy act_read on public.activity_logs for select using (
  public.is_staff()
  or (deleted_at is null and child_id in (select id from public.children where family_id in (select public.my_family_ids()))));
create policy act_ins on public.activity_logs for insert with check (
  public.is_staff() and logged_by = auth.uid() and deleted_at is null);
create policy act_upd on public.activity_logs for update
  using (public.is_staff() and (logged_by = auth.uid() or public.is_csl() or public.is_admin()))
  with check (public.is_staff());
grant select, insert, update on public.activity_logs to authenticated;

create or replace function private.activity_after_insert() returns trigger
language plpgsql security definer set search_path = public as $$
declare ch record;
begin
  if new.kind in ('medication','health') then
    select full_name, family_id into ch from public.children where id = new.child_id;
    perform private.notify_family(ch.family_id, 'health_note',
      jsonb_build_object('child', ch.full_name, 'kind', new.kind, 'note', left(coalesce(new.note, ''), 120),
                         'details', new.details, 'at', new.at, 'child_id', new.child_id));
  end if;
  return null;
end $$;
create trigger activity_notify after insert on public.activity_logs
  for each row execute function private.activity_after_insert();
create trigger audit_activity_logs after insert or update or delete on public.activity_logs
  for each row execute function private.audit();

-- ---------- absences ----------
create type public.absence_kind as enum ('full_day','late','multi_day');

create table public.absences (
  id          uuid primary key default gen_random_uuid(),
  child_id    uuid not null references public.children(id) on delete cascade,
  kind        public.absence_kind not null,
  start_date  date not null,
  end_date    date not null,
  expected_at time,
  reason      text not null check (length(reason) between 2 and 60),
  note        text check (note is null or length(note) <= 500),
  reported_by uuid not null default auth.uid() references auth.users(id),
  created_at  timestamptz not null default now(),
  cancelled_at timestamptz,
  constraint dates_ok check (end_date >= start_date and end_date - start_date <= 60),
  constraint late_has_time check (kind <> 'late' or expected_at is not null),
  constraint single_day check (kind = 'multi_day' or start_date = end_date)
);
create index absences_child on public.absences(child_id, start_date);
create index absences_dates on public.absences(start_date, end_date) where cancelled_at is null;
alter table public.absences enable row level security;

create policy abs_read on public.absences for select using (
  public.is_staff() or child_id in (select id from public.children where family_id in (select public.my_family_ids())));
create policy abs_ins on public.absences for insert with check (
  reported_by = auth.uid() and cancelled_at is null and start_date >= (now() at time zone 'Africa/Lagos')::date
  and child_id in (select id from public.children where family_id in (select public.my_family_ids())));
grant select, insert on public.absences to authenticated;

create or replace function public.cancel_absence(p_id uuid) returns void
language sql security definer set search_path = public as $$
  update public.absences set cancelled_at = now()
   where id = p_id and cancelled_at is null
     and child_id in (select id from public.children where family_id in (select public.my_family_ids()))
$$;
create trigger audit_absences after insert or update or delete on public.absences
  for each row execute function private.audit();

-- ---------- inbox ----------
alter table public.notification_outbox add column read_at timestamptz;
create index outbox_user on public.notification_outbox(to_user_id, id desc) where to_user_id is not null;

create or replace function public.my_notifications(p_limit int default 50)
returns table(id bigint, kind text, payload jsonb, created_at timestamptz, read_at timestamptz)
language sql stable security definer set search_path = public as $$
  select o.id, o.kind, o.payload - 'code', o.created_at, o.read_at
  from public.notification_outbox o
  where o.to_user_id = auth.uid()
  order by o.id desc
  limit least(greatest(coalesce(p_limit, 50), 1), 200)
$$;

create or replace function public.my_unread_count() returns int
language sql stable security definer set search_path = public as $$
  select count(*)::int from public.notification_outbox where to_user_id = auth.uid() and read_at is null
$$;

create or replace function public.mark_notifications_read() returns void
language sql security definer set search_path = public as $$
  update public.notification_outbox set read_at = now() where to_user_id = auth.uid() and read_at is null
$$;

-- ---------- announcements ----------
create table public.announcements (
  id         uuid primary key default gen_random_uuid(),
  title      text not null check (length(title) between 3 and 120),
  body       text not null check (length(body) between 1 and 4000),
  audience   text not null default 'parents' check (audience in ('parents','staff','all')),
  pinned     boolean not null default false,
  created_by uuid not null default auth.uid() references auth.users(id),
  created_at timestamptz not null default now(),
  deleted_at timestamptz
);
create index announcements_recent on public.announcements(created_at desc) where deleted_at is null;
alter table public.announcements enable row level security;

create policy ann_read on public.announcements for select using (
  public.is_csl() or public.is_admin()
  or (deleted_at is null and (audience = 'all'
      or (audience = 'staff' and public.is_staff())
      or (audience = 'parents' and exists (select 1 from public.family_members where user_id = auth.uid())))));
create policy ann_ins on public.announcements for insert with check (
  (public.is_csl() or public.is_admin()) and created_by = auth.uid() and deleted_at is null);
create policy ann_upd on public.announcements for update
  using (public.is_csl() or public.is_admin()) with check (public.is_csl() or public.is_admin());
grant select, insert, update on public.announcements to authenticated;

create or replace function private.announcement_after_insert() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into public.notification_outbox(kind, to_user_id, channel, payload)
  select 'announcement', u.user_id, 'push',
         jsonb_build_object('announcement_id', new.id, 'title', new.title, 'preview', left(new.body, 140))
  from public.app_users u
  where u.active and u.user_id <> new.created_by
    and (new.audience = 'all'
      or (new.audience = 'staff' and u.role <> 'parent')
      or (new.audience = 'parents' and exists (select 1 from public.family_members m where m.user_id = u.user_id)));
  return null;
end $$;
create trigger announcement_notify after insert on public.announcements
  for each row execute function private.announcement_after_insert();
create trigger audit_announcements after insert or update or delete on public.announcements
  for each row execute function private.audit();

-- ---------- incident reports now alert the family ----------
create or replace function private.incident_after_insert() returns trigger
language plpgsql security definer set search_path = public as $$
declare ch record; t text;
begin
  if new.child_id is null then return null; end if;
  select full_name, family_id into ch from public.children where id = new.child_id;
  select title into t from public.form_templates where code = new.form_code;
  perform private.notify_family(ch.family_id, 'incident',
    jsonb_build_object('child', ch.full_name, 'report_id', new.id,
                       'form', regexp_replace(coalesce(t, 'Report'), '\s*\(UNCONFIRMED\)', ''), 'at', new.reported_at));
  return null;
end $$;
create trigger incident_notify after insert on public.incident_reports
  for each row execute function private.incident_after_insert();

-- ---------- grants on new functions ----------
revoke execute on function public.cancel_absence(uuid), public.my_notifications(int),
  public.my_unread_count(), public.mark_notifications_read() from public, anon;
grant execute on function public.cancel_absence(uuid), public.my_notifications(int),
  public.my_unread_count(), public.mark_notifications_read() to authenticated;
revoke all on function private.activity_after_insert(),
  private.announcement_after_insert(), private.incident_after_insert() from public, anon, authenticated;
grant all on public.activity_logs, public.absences, public.announcements to service_role;

-- ---------- realtime ----------
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    alter publication supabase_realtime add table public.activity_logs, public.absences, public.announcements;
  end if;
end $$;
