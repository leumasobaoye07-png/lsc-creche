-- =====================================================================
-- Permanent record of every pickup person (UI name for "collector").
--
-- * public.pickup_person_events: append-only. A trigger on collectors and
--   collector_requests snapshots every insert / update / delete. No FKs,
--   so nothing (family delete, admin purge) can cascade it away. Update
--   and delete are blocked by trigger for every role, service role too.
-- * Photos: parents may upload and read their family folder but can no
--   longer delete or overwrite photos (record keeping).
-- * public.pickup_person_records(p_family_id): one entry per person with
--   details, every photo ever used, who requested / approved, the
--   timeline, and every pickup / blocked attempt.
--   Admin, CSL, deputy CSL: all families. Parents: own family only.
--   Plain staff: no access (they see live data at release time).
-- =====================================================================

create table if not exists public.pickup_person_events (
  id           bigint generated always as identity primary key,
  at           timestamptz not null default now(),
  family_id    uuid not null,
  family_name  text,
  collector_id uuid,            -- set for collectors rows
  request_id   uuid,            -- set for collector_requests rows
  event        text not null,
  actor        uuid,            -- auth.uid() at the time; null = system
  snapshot     jsonb not null
);
create index if not exists ppe_family on public.pickup_person_events(family_id, at);
create index if not exists ppe_collector on public.pickup_person_events(collector_id) where collector_id is not null;
create index if not exists ppe_request on public.pickup_person_events(request_id) where request_id is not null;

alter table public.pickup_person_events enable row level security;
-- No policies: read only through pickup_person_records().
revoke all on public.pickup_person_events from public, anon, authenticated;

create or replace function private.ppe_immutable() returns trigger
language plpgsql as $$
begin
  raise exception 'Pickup person records are permanent and cannot be changed or deleted';
end $$;
drop trigger if exists ppe_no_change on public.pickup_person_events;
create trigger ppe_no_change before update or delete on public.pickup_person_events
  for each row execute function private.ppe_immutable();
drop trigger if exists ppe_no_truncate on public.pickup_person_events;
create trigger ppe_no_truncate before truncate on public.pickup_person_events
  for each statement execute function private.ppe_immutable();

-- Snapshot collectors changes.
create or replace function private.ppe_collectors() returns trigger
language plpgsql security definer set search_path = public as $$
declare r public.collectors; ev text; fname text;
begin
  r := case when tg_op = 'DELETE' then old else new end;
  if tg_op = 'INSERT' then ev := 'added';
  elsif tg_op = 'DELETE' then ev := 'removed';
  elsif new.status is distinct from old.status then ev := case when new.status = 'suspended' then 'suspended' else 'reactivated' end;
  elsif new.photo_path is distinct from old.photo_path then ev := 'photo_changed';
  elsif new.valid_to is distinct from old.valid_to or new.valid_from is distinct from old.valid_from then ev := 'dates_changed';
  elsif row(new.full_name, new.phone, new.relationship, new.guardian_user_id, new.family_id)
        is distinct from row(old.full_name, old.phone, old.relationship, old.guardian_user_id, old.family_id) then ev := 'details_changed';
  else return null;  -- nothing a person would care about
  end if;
  select name into fname from public.families where id = r.family_id;
  insert into public.pickup_person_events(family_id, family_name, collector_id, event, actor, snapshot)
    values (r.family_id, fname, r.id, ev, auth.uid(), to_jsonb(r));
  return null;
end $$;
drop trigger if exists ppe_collectors on public.collectors;
create trigger ppe_collectors after insert or update or delete on public.collectors
  for each row execute function private.ppe_collectors();

-- Snapshot collector_requests changes.
create or replace function private.ppe_requests() returns trigger
language plpgsql security definer set search_path = public as $$
declare r public.collector_requests; ev text; fname text;
begin
  r := case when tg_op = 'DELETE' then old else new end;
  if tg_op = 'INSERT' then ev := 'requested';
  elsif tg_op = 'DELETE' then ev := 'request_removed';
  elsif new.status is distinct from old.status then
    ev := case new.status when 'approved' then 'approved' when 'rejected' then 'declined'
                          when 'cancelled' then 'request_cancelled' when 'expired' then 'request_expired' else 'request_' || new.status end;
  elsif new.photo_path is distinct from old.photo_path then ev := 'photo_changed';
  else return null;
  end if;
  select name into fname from public.families where id = r.family_id;
  insert into public.pickup_person_events(family_id, family_name, request_id, event, actor, snapshot)
    values (r.family_id, fname, r.id, ev, auth.uid(), to_jsonb(r));
  return null;
end $$;
drop trigger if exists ppe_requests on public.collector_requests;
create trigger ppe_requests after insert or update or delete on public.collector_requests
  for each row execute function private.ppe_requests();

revoke all on function private.ppe_collectors(), private.ppe_requests(), private.ppe_immutable() from public, anon, authenticated;

-- Backfill: one snapshot per existing row, dated when it was created.
insert into public.pickup_person_events(at, family_id, family_name, request_id, event, actor, snapshot)
select r.created_at, r.family_id, f.name, r.id, 'requested', r.requested_by, to_jsonb(r)
from public.collector_requests r left join public.families f on f.id = r.family_id
where not exists (select 1 from public.pickup_person_events e where e.request_id = r.id);

insert into public.pickup_person_events(at, family_id, family_name, request_id, event, actor, snapshot)
select r.decided_at, r.family_id, f.name, r.id,
       case r.status when 'approved' then 'approved' when 'rejected' then 'declined'
                     when 'cancelled' then 'request_cancelled' else 'request_' || r.status end,
       r.decided_by, to_jsonb(r)
from public.collector_requests r left join public.families f on f.id = r.family_id
where r.status <> 'pending' and r.decided_at is not null
  and not exists (select 1 from public.pickup_person_events e where e.request_id = r.id and e.event <> 'requested');

insert into public.pickup_person_events(at, family_id, family_name, collector_id, event, actor, snapshot)
select c.created_at, c.family_id, f.name, c.id, 'added',
       coalesce(c.approved_by, c.guardian_user_id), to_jsonb(c)
from public.collectors c left join public.families f on f.id = c.family_id
where not exists (select 1 from public.pickup_person_events e where e.collector_id = c.id);

-- ---------------------------------------------------------------------
-- Photos: parents can add and view, never delete or overwrite.
-- ---------------------------------------------------------------------
drop policy if exists photos_family_rw on storage.objects;
drop policy if exists photos_family_read on storage.objects;
drop policy if exists photos_family_insert on storage.objects;
create policy photos_family_read on storage.objects for select
  using (bucket_id = 'photos' and (storage.foldername(name))[1]::uuid in (select public.my_family_ids()));
create policy photos_family_insert on storage.objects for insert
  with check (bucket_id = 'photos' and (storage.foldername(name))[1]::uuid in (select public.my_family_ids()));

-- ---------------------------------------------------------------------
-- Read API
-- ---------------------------------------------------------------------
create or replace function public.pickup_person_records(p_family_id uuid default null) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare manager boolean := public.is_csl() or public.is_admin();
        fams uuid[];
        res jsonb;
begin
  if auth.uid() is null then raise exception 'Not signed in'; end if;
  if manager then
    fams := case when p_family_id is null then null else array[p_family_id] end;
  else
    select array_agg(f) into fams from public.my_family_ids() f;
    if fams is null then raise exception 'Only the CSL, admin or the family can see pickup records'; end if;
    if p_family_id is not null then
      if not p_family_id = any(fams) then raise exception 'Not your family'; end if;
      fams := array[p_family_id];
    end if;
  end if;

  with ev as (
    select e.*,
      -- one key per person: collector id, else the collector an approved request created, else the request id
      coalesce(e.collector_id,
               (select (x.snapshot->>'created_collector_id')::uuid from public.pickup_person_events x
                 where x.request_id = e.request_id and x.snapshot->>'created_collector_id' is not null limit 1),
               e.request_id) as pkey
    from public.pickup_person_events e
    where fams is null or e.family_id = any(fams)
  ),
  latest as (   -- newest snapshot per person, collectors rows win over request rows
    select distinct on (pkey) pkey, family_id, family_name, collector_id, snapshot, event, at
    from ev order by pkey, (collector_id is not null) desc, at desc, id desc
  ),
  people as (
    select l.pkey, l.family_id,
      coalesce((select name from public.families where id = l.family_id),
               (select x.family_name from ev x where x.pkey = l.pkey and x.family_name is not null order by x.at desc limit 1)) as family_name,
      l.snapshot as s, l.event as last_event,
      exists (select 1 from public.collectors c where c.id = l.pkey) as live,
      (select min(at) from ev where ev.pkey = l.pkey) as first_at
    from latest l
  )
  select coalesce(jsonb_agg(jsonb_build_object(
    'key', p.pkey,
    'family_id', p.family_id,
    'family_name', p.family_name,
    'full_name', p.s->>'full_name',
    'phone', p.s->>'phone',
    'relationship', p.s->>'relationship',
    'kind', p.s->>'kind',
    'reason', (select x.snapshot->>'reason' from ev x where x.pkey = p.pkey and x.request_id is not null order by x.at limit 1),
    'status', case
       when p.s ? 'guardian_user_id' then   -- a collectors row
         case when not p.live then 'removed'
              when c.status = 'suspended' then 'suspended'
              when c.valid_to is not null and c.valid_to < now() then 'expired'
              else 'active' end
       else p.s->>'status' end,
    'valid_from', coalesce(c.valid_from::text, p.s->>'valid_from'),
    'valid_to', coalesce(c.valid_to::text, p.s->>'valid_to'),
    'first_at', p.first_at,
    'photos', (select coalesce(jsonb_agg(ph order by first_seen), '[]'::jsonb) from (
                 select x.snapshot->>'photo_path' as ph, min(x.at) as first_seen from ev x
                 where x.pkey = p.pkey and x.snapshot->>'photo_path' is not null group by 1) q),
    'requested_by', (select u.full_name from ev x join public.app_users u on u.user_id = x.actor
                     where x.pkey = p.pkey and x.event = 'requested' order by x.at limit 1),
    'approved_by', (select u.full_name from ev x join public.app_users u on u.user_id = x.actor
                    where x.pkey = p.pkey and x.event = 'approved' order by x.at limit 1),
    'timeline', (select coalesce(jsonb_agg(jsonb_build_object('at', x.at, 'event', x.event, 'by', u.full_name,
                                   'note', x.snapshot->>'decision_note') order by x.at, x.id), '[]'::jsonb)
                 from ev x left join public.app_users u on u.user_id = x.actor where x.pkey = p.pkey),
    'pickups', (select coalesce(jsonb_agg(jsonb_build_object('at', a.checked_out_at, 'child', ch.full_name,
                                  'by', u.full_name, 'method', a.release_method, 'verification', a.verification)
                                  order by a.checked_out_at desc), '[]'::jsonb)
                from public.attendance a join public.children ch on ch.id = a.child_id
                left join public.app_users u on u.user_id = a.released_by
                where a.released_to_collector_id = p.pkey and a.checked_out_at is not null),
    'blocked', (select coalesce(jsonb_agg(jsonb_build_object('at', ra.at, 'child', ch.full_name,
                                  'by', u.full_name, 'reason', ra.reason) order by ra.at desc), '[]'::jsonb)
                from public.release_attempts ra join public.attendance a on a.id = ra.attendance_id
                join public.children ch on ch.id = a.child_id
                left join public.app_users u on u.user_id = ra.attempted_by
                where ra.collector_id = p.pkey and not ra.allowed)
  ) order by p.family_name, (p.s->>'kind') = 'guardian' desc, p.s->>'full_name'), '[]'::jsonb)
  into res
  from people p left join public.collectors c on c.id = p.pkey;
  return res;
end $$;

revoke all on function public.pickup_person_records(uuid) from public, anon;
grant execute on function public.pickup_person_records(uuid) to authenticated;
