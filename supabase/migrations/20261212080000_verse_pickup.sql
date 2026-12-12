-- =====================================================================
-- Scripture collector codes.
--
-- Non-guardian collectors no longer get a 6-digit code. Each day, each
-- approved collector is given a random KJV verse (never chosen by the
-- parent). The parent sends it to them. At pickup:
--   1. Collector signs the paper register and says the verse aloud.
--   2. One staff member sees the expected verse and taps Matches or
--      Doesn't match. Doesn't match locks release and alerts the CSL.
--   3. On Matches the parent is alerted at once with Stop / Approve now.
--      Release unlocks after a 2-minute hold (bags are packed meanwhile),
--      or at once if the parent approves. Stop locks release, alerts CSL.
-- Guardians keep the rotating QR / 6-digit TOTP code.
-- =====================================================================

alter type public.release_method add value if not exists 'verse';

create or replace function private.lagos_today() returns date
language sql stable set search_path = public as $$ select (now() at time zone 'Africa/Lagos')::date $$;

create table if not exists private.collector_verses (
  collector_id uuid not null references public.collectors(id) on delete cascade,
  day          date not null,
  verse_id     int  not null references private.verses(id),
  created_at   timestamptz not null default now(),
  primary key (collector_id, day)
);
create index if not exists collector_verses_day on private.collector_verses(day);
revoke all on private.collector_verses from public, anon, authenticated;

-- Today's verse for a collector. Random, not reused by the family for 60 days,
-- and not given to any other collector today (so staff never see two alike).
create or replace function private.collector_verse(p_collector uuid) returns int
language plpgsql security definer set search_path = public as $$
declare v int; fam uuid; d date := private.lagos_today();
begin
  select verse_id into v from private.collector_verses where collector_id = p_collector and day = d;
  if v is not null then return v; end if;
  select family_id into fam from public.collectors where id = p_collector;
  select x.id into v from private.verses x
   where x.id not in (select cv.verse_id from private.collector_verses cv where cv.day = d)
     and x.id not in (select cv.verse_id from private.collector_verses cv
                        join public.collectors c on c.id = cv.collector_id
                       where c.family_id = fam and cv.day > d - 60)
   order by random() limit 1;
  if v is null then select id into v from private.verses order by random() limit 1; end if;
  insert into private.collector_verses(collector_id, day, verse_id) values (p_collector, d, v)
    on conflict (collector_id, day) do nothing;
  select verse_id into v from private.collector_verses where collector_id = p_collector and day = d;
  return v;
end $$;
revoke all on function private.collector_verse(uuid) from public, anon, authenticated;

-- Static tokens now carry 'verse:<id>' instead of a bcrypt hash.
create or replace function private.token_verse(p_code_hash text) returns int
language sql immutable set search_path = public as $$
  select case when p_code_hash like 'verse:%' then substr(p_code_hash, 7)::int end
$$;

create or replace function private.notify_csl(p_kind text, p_payload jsonb) returns void
language sql security definer set search_path = public as $$
  insert into public.notification_outbox(kind, to_user_id, to_phone, channel, payload)
  select p_kind, u.user_id, u.phone, 'push', p_payload
  from public.app_users u where u.role in ('csl','deputy_csl') and u.active
$$;
revoke all on function private.notify_csl(text, jsonb) from public, anon, authenticated;

-- ---------- check-in: verse tokens for non-guardian collectors ----------
create or replace function public.check_in(p_child_id uuid) returns uuid
language plpgsql security definer set search_path = public, extensions as $$
declare sid uuid; aid uuid; ch record; exp timestamptz; g record; tid uuid;
begin
  if not public.is_staff() then raise exception 'forbidden'; end if;
  sid := public.open_session_id();
  if sid is null then raise exception 'no open session'; end if;
  select * into ch from public.children where id = p_child_id and active;
  if not found then raise exception 'child not found or inactive'; end if;
  if ch.consent_signed_at is null then raise exception 'consent not signed'; end if;

  insert into public.attendance(session_id, child_id, checked_in_by)
    values (sid, p_child_id, auth.uid()) returning id into aid;

  exp := (current_date + 1)::timestamptz;
  for g in select id from public.collectors
           where family_id = ch.family_id and kind = 'guardian' and status = 'active'
  loop
    insert into public.pickup_tokens(attendance_id, collector_id, method, expires_at)
      values (aid, g.id, 'totp', exp) returning id into tid;
    insert into private.pickup_secrets(token_id, secret) values (tid, gen_random_bytes(20));
  end loop;

  for g in select id, valid_to from public.collectors
           where family_id = ch.family_id and kind <> 'guardian' and status = 'active'
             and now() >= valid_from and (valid_to is null or valid_to > now())
  loop
    insert into public.pickup_tokens(attendance_id, collector_id, method, code_hash, expires_at)
      values (aid, g.id, 'static', 'verse:' || private.collector_verse(g.id), least(coalesce(g.valid_to, exp), exp));
  end loop;

  perform private.notify_family(ch.family_id, 'check_in',
    jsonb_build_object('child', ch.full_name, 'attendance_id', aid, 'at', now()));
  return aid;
end $$;

-- ---------- CSL approves a collector: verse tokens for children already in ----------
create or replace function public.decide_collector_request(p_request_id uuid, p_approve boolean, p_note text default null)
returns uuid language plpgsql security definer set search_path = public, extensions as $$
declare r record; cid uuid; att record;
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

  if now() >= r.valid_from then
    for att in select a.id from public.attendance a join public.children ch on ch.id = a.child_id
               where ch.family_id = r.family_id and a.session_id = public.open_session_id()
                 and a.checked_out_at is null
    loop
      insert into public.pickup_tokens(attendance_id, collector_id, method, code_hash, expires_at)
        values (att.id, cid, 'static', 'verse:' || private.collector_verse(cid),
                least(coalesce(r.valid_to, (current_date + 1)::timestamptz), (current_date + 1)::timestamptz));
    end loop;
  end if;

  perform private.notify_family(r.family_id, 'collector_approved',
    jsonb_build_object('request_id', r.id, 'name', r.full_name, 'kind', r.kind, 'valid_to', r.valid_to));
  return cid;
end $$;

-- A collector approved for later today (valid_from in the future) gets a token
-- on demand, the first time staff open their verse.
create or replace function private.ensure_verse_token(p_attendance uuid, p_collector uuid) returns uuid
language plpgsql security definer set search_path = public as $$
declare a record; c record; tid uuid;
begin
  select at.*, ch.family_id into a from public.attendance at join public.children ch on ch.id = at.child_id
   where at.id = p_attendance and at.checked_out_at is null;
  if not found then return null; end if;
  select * into c from public.collectors where id = p_collector and family_id = a.family_id
     and kind <> 'guardian' and status = 'active'
     and now() >= valid_from and (valid_to is null or valid_to > now());
  if not found then return null; end if;
  select id into tid from public.pickup_tokens where attendance_id = p_attendance and collector_id = p_collector;
  if tid is not null then return tid; end if;
  insert into public.pickup_tokens(attendance_id, collector_id, method, code_hash, expires_at)
    values (p_attendance, p_collector, 'static', 'verse:' || private.collector_verse(p_collector),
            least(coalesce(c.valid_to, (current_date + 1)::timestamptz), (current_date + 1)::timestamptz))
    returning id into tid;
  return tid;
end $$;
revoke all on function private.ensure_verse_token(uuid, uuid) from public, anon, authenticated;

-- Move today's live 6-digit tokens over to verses.
update public.pickup_tokens t set code_hash = 'verse:' || private.collector_verse(t.collector_id)
 where t.method = 'static' and t.used_at is null and t.revoked_at is null and t.expires_at > now()
   and t.code_hash not like 'verse:%';
delete from private.collector_codes;

-- ---------- holds: one per attendance, created when staff tap Matches ----------
create table if not exists public.pickup_holds (
  attendance_id uuid primary key references public.attendance(id) on delete cascade,
  collector_id  uuid not null references public.collectors(id),
  token_id      uuid not null references public.pickup_tokens(id) on delete cascade,
  confirmed_by  uuid not null references auth.users(id),
  confirmed_at  timestamptz not null default now(),
  hold_until    timestamptz not null,
  approved_at   timestamptz,
  approved_by   uuid references auth.users(id),
  stopped_at    timestamptz,
  stopped_by    uuid references auth.users(id)
);
alter table public.pickup_holds enable row level security;
drop policy if exists hold_read on public.pickup_holds;
create policy hold_read on public.pickup_holds for select using (
  public.is_staff() or attendance_id in (
    select a.id from public.attendance a join public.children c on c.id = a.child_id
    where c.family_id in (select public.my_family_ids())));
revoke insert, update, delete, truncate on public.pickup_holds from public, anon, authenticated;
grant select on public.pickup_holds to authenticated;
do $$ begin
  alter publication supabase_realtime add table public.pickup_holds;
exception when duplicate_object then null; end $$;

-- ---------- parent: today's verse for each approved collector ----------
create or replace function public.my_collector_verses()
returns table(collector_id uuid, full_name text, phone text, relationship text, kind public.collector_kind,
              valid_to timestamptz, ref text, body text)
language plpgsql security definer set search_path = public as $$
begin
  return query
    select c.id, c.full_name, c.phone, c.relationship, c.kind, c.valid_to, v.ref, v.body
    from public.collectors c
    cross join lateral (select private.collector_verse(c.id) as vid) x
    join private.verses v on v.id = x.vid
    where c.family_id in (select public.my_family_ids())
      and c.kind <> 'guardian' and c.status = 'active'
      and now() >= c.valid_from and (c.valid_to is null or c.valid_to > now())
    order by c.full_name;
end $$;
revoke all on function public.my_collector_verses() from public, anon;
grant execute on function public.my_collector_verses() to authenticated;

-- ---------- staff: expected verse + hold state ----------
create or replace function public.pickup_verse(p_attendance_id uuid, p_collector_id uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare tid uuid; t record; v record; h record;
begin
  if not public.is_staff() then raise exception 'forbidden'; end if;
  tid := private.ensure_verse_token(p_attendance_id, p_collector_id);
  select * into t from public.pickup_tokens where id = tid;
  if tid is null or t.method <> 'static' or t.used_at is not null or t.revoked_at is not null or t.expires_at <= now() then
    return jsonb_build_object('ok', false, 'reason', 'No live verse for this collector today. Call the CSL.');
  end if;
  select * into v from private.verses where id = private.token_verse(t.code_hash);
  if not found then return jsonb_build_object('ok', false, 'reason', 'No verse issued. Call the CSL.'); end if;
  select * into h from public.pickup_holds where attendance_id = p_attendance_id and collector_id = p_collector_id;
  return jsonb_build_object('ok', true, 'ref', v.ref, 'body', v.body,
    'hold', case when h.attendance_id is null then null else jsonb_build_object(
      'confirmed_at', h.confirmed_at, 'hold_until', h.hold_until,
      'approved_at', h.approved_at, 'stopped_at', h.stopped_at, 'now', now()) end);
end $$;
revoke all on function public.pickup_verse(uuid, uuid) from public, anon;
grant execute on function public.pickup_verse(uuid, uuid) to authenticated;

create or replace function public.confirm_verse(p_attendance_id uuid, p_collector_id uuid, p_match boolean) returns jsonb
language plpgsql security definer set search_path = public as $$
declare a record; c record; tid uuid; h record; until timestamptz;
begin
  if not public.is_staff() then raise exception 'forbidden'; end if;
  select at.*, ch.family_id, ch.full_name as child into a
    from public.attendance at join public.children ch on ch.id = at.child_id where at.id = p_attendance_id;
  if not found or a.checked_out_at is not null then raise exception 'child is not in the crèche'; end if;
  if a.release_locked then raise exception 'pickup is locked: CSL must release'; end if;
  select * into c from public.collectors where id = p_collector_id and family_id = a.family_id and kind <> 'guardian';
  if not found then raise exception 'collector not authorised for this child'; end if;
  tid := private.ensure_verse_token(p_attendance_id, p_collector_id);
  if tid is null then raise exception 'no live verse for this collector'; end if;

  if not p_match then
    insert into public.release_attempts(attendance_id, collector_id, attempted_by, allowed, reason)
      values (p_attendance_id, p_collector_id, auth.uid(), false, 'verse did not match');
    update public.attendance set release_locked = true where id = p_attendance_id;
    perform private.notify_family(a.family_id, 'release_locked',
      jsonb_build_object('attendance_id', p_attendance_id, 'child', a.child, 'collector', c.full_name, 'reason', 'verse'));
    perform private.notify_csl('pickup_alert',
      jsonb_build_object('attendance_id', p_attendance_id, 'child', a.child, 'collector', c.full_name, 'reason', 'verse', 'at', now()));
    return jsonb_build_object('locked', true);
  end if;

  select * into h from public.pickup_holds where attendance_id = p_attendance_id;
  if found and h.collector_id = p_collector_id then
    return jsonb_build_object('hold_until', h.hold_until, 'now', now());
  end if;
  until := now() + interval '2 minutes';
  insert into public.pickup_holds(attendance_id, collector_id, token_id, confirmed_by, hold_until)
    values (p_attendance_id, p_collector_id, tid, auth.uid(), until)
  on conflict (attendance_id) do update set collector_id = excluded.collector_id, token_id = excluded.token_id,
    confirmed_by = excluded.confirmed_by, confirmed_at = now(), hold_until = excluded.hold_until,
    approved_at = null, approved_by = null, stopped_at = null, stopped_by = null;
  insert into public.release_attempts(attendance_id, collector_id, attempted_by, allowed, reason)
    values (p_attendance_id, p_collector_id, auth.uid(), true, 'verse matched; parent alerted');
  perform private.notify_family(a.family_id, 'collector_arrived',
    jsonb_build_object('attendance_id', p_attendance_id, 'child', a.child, 'collector', c.full_name,
                       'relationship', c.relationship, 'hold_until', until, 'at', now()));
  return jsonb_build_object('hold_until', until, 'now', now());
end $$;
revoke all on function public.confirm_verse(uuid, uuid, boolean) from public, anon;
grant execute on function public.confirm_verse(uuid, uuid, boolean) to authenticated;

-- ---------- parent: Stop or Approve now ----------
create or replace function public.decide_pickup(p_attendance_id uuid, p_approve boolean) returns void
language plpgsql security definer set search_path = public as $$
declare a record; h record; c record; me text;
begin
  select at.*, ch.family_id, ch.full_name as child into a
    from public.attendance at join public.children ch on ch.id = at.child_id where at.id = p_attendance_id;
  if not found or a.family_id not in (select public.my_family_ids()) then raise exception 'forbidden'; end if;
  if a.checked_out_at is not null then raise exception 'already collected'; end if;
  select * into h from public.pickup_holds where attendance_id = p_attendance_id for update;
  if not found then raise exception 'no pickup in progress'; end if;
  if h.stopped_at is not null then raise exception 'already stopped'; end if;
  select full_name into c from public.collectors where id = h.collector_id;
  if p_approve then
    update public.pickup_holds set approved_at = now(), approved_by = auth.uid() where attendance_id = p_attendance_id;
  else
    select full_name into me from public.app_users where user_id = auth.uid();
    update public.pickup_holds set stopped_at = now(), stopped_by = auth.uid() where attendance_id = p_attendance_id;
    update public.attendance set release_locked = true where id = p_attendance_id;
    insert into public.release_attempts(attendance_id, collector_id, attempted_by, allowed, reason)
      values (p_attendance_id, h.collector_id, auth.uid(), false, 'parent tapped Stop');
    perform private.notify_csl('pickup_alert',
      jsonb_build_object('attendance_id', p_attendance_id, 'child', a.child, 'collector', c.full_name,
                         'reason', 'stopped', 'by', me, 'at', now()));
  end if;
end $$;
revoke all on function public.decide_pickup(uuid, boolean) from public, anon;
grant execute on function public.decide_pickup(uuid, boolean) to authenticated;

-- ---------- staff: release after the hold ----------
create or replace function public.release_by_verse(p_attendance_id uuid, p_photo_confirmed boolean, p_id_checked boolean)
returns jsonb language plpgsql security definer set search_path = public as $$
declare a record; h record; c record; t record;
begin
  if not public.is_staff() then raise exception 'forbidden'; end if;
  if not (coalesce(p_photo_confirmed, false) and coalesce(p_id_checked, false)) then
    raise exception 'photo match and ID check are both required';
  end if;
  select at.*, ch.family_id into a from public.attendance at join public.children ch on ch.id = at.child_id
   where at.id = p_attendance_id for update of at;
  if not found or a.checked_out_at is not null then raise exception 'child is not in the crèche'; end if;
  if a.release_locked then raise exception 'pickup is locked: CSL must release'; end if;
  select * into h from public.pickup_holds where attendance_id = p_attendance_id;
  if not found then raise exception 'confirm the verse first'; end if;
  if h.stopped_at is not null then raise exception 'parent stopped this pickup'; end if;
  if h.approved_at is null and now() < h.hold_until then
    raise exception 'waiting for parent: % seconds left', ceil(extract(epoch from h.hold_until - now()));
  end if;
  select * into c from public.collectors where id = h.collector_id and status = 'active'
     and now() >= valid_from and (valid_to is null or valid_to > now());
  if not found then raise exception 'collector no longer authorised'; end if;
  select * into t from public.pickup_tokens where id = h.token_id
     and used_at is null and revoked_at is null and expires_at > now();
  if not found then raise exception 'verse expired: call the CSL'; end if;

  update public.pickup_tokens set used_at = now() where id = t.id;
  update public.pickup_tokens set revoked_at = now()
   where attendance_id = p_attendance_id and used_at is null and revoked_at is null;
  update public.attendance set checked_out_at = now(), released_to_collector_id = c.id,
         released_by = auth.uid(), release_method = 'verse',
         verification = jsonb_build_object('method', 'verse', 'token_id', t.id, 'verse_confirmed_by', h.confirmed_by,
           'photo_match_by', auth.uid(), 'id_checked_by', auth.uid(),
           'parent_approved_at', h.approved_at, 'hold_until', h.hold_until)
   where id = p_attendance_id;
  insert into public.release_attempts(attendance_id, collector_id, attempted_by, allowed, reason)
    values (p_attendance_id, c.id, auth.uid(), true,
            case when h.approved_at is not null then 'released: parent approved' else 'released: hold elapsed' end);
  perform private.notify_family(a.family_id, 'check_out',
    jsonb_build_object('attendance_id', a.id, 'collector', c.full_name, 'at', now()));
  return jsonb_build_object('collector', c.full_name);
end $$;
revoke all on function public.release_by_verse(uuid, boolean, boolean) from public, anon;
grant execute on function public.release_by_verse(uuid, boolean, boolean) to authenticated;

-- Static tokens can no longer be released with a typed code.
create or replace function public.release_child(p_attendance_id uuid, p_collector_id uuid,
  p_code text, p_photo_confirmed boolean, p_method public.release_method default 'qr') returns jsonb
language plpgsql security definer set search_path = public as $$
declare v jsonb; a record; c record;
begin
  if not public.is_staff() then raise exception 'forbidden'; end if;
  if p_method in ('fallback', 'verse') then raise exception 'wrong release path'; end if;
  if not coalesce(p_photo_confirmed, false) then raise exception 'photo match not confirmed'; end if;
  if exists (select 1 from public.collectors where id = p_collector_id and kind <> 'guardian') then
    raise exception 'collectors use their verse, not a code';
  end if;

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

-- Housekeeping: verse assignments older than 90 days.
do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.schedule('purge-collector-verses', '23 3 * * *',
      $q$delete from private.collector_verses where day < (now() at time zone 'Africa/Lagos')::date - 90$q$);
  end if;
end $$;
