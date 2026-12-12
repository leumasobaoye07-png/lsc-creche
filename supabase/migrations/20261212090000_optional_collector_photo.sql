-- Collector photo is optional (emergencies). A collector with no photo on file
-- is never released on the 2-minute timer: the parent must tap Approve when the
-- alert arrives. With a photo, the timer applies as before.

alter table public.collector_requests alter column photo_path drop not null;

create or replace function public.confirm_verse(p_attendance_id uuid, p_collector_id uuid, p_match boolean) returns jsonb
language plpgsql security definer set search_path = public as $$
declare a record; c record; tid uuid; h record; until timestamptz; needs boolean;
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
  needs := c.photo_path is null;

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
    return jsonb_build_object('hold_until', h.hold_until, 'now', now(), 'needs_approval', needs);
  end if;
  until := now() + interval '2 minutes';
  insert into public.pickup_holds(attendance_id, collector_id, token_id, confirmed_by, hold_until)
    values (p_attendance_id, p_collector_id, tid, auth.uid(), until)
  on conflict (attendance_id) do update set collector_id = excluded.collector_id, token_id = excluded.token_id,
    confirmed_by = excluded.confirmed_by, confirmed_at = now(), hold_until = excluded.hold_until,
    approved_at = null, approved_by = null, stopped_at = null, stopped_by = null;
  insert into public.release_attempts(attendance_id, collector_id, attempted_by, allowed, reason)
    values (p_attendance_id, p_collector_id, auth.uid(), true,
            case when needs then 'verse matched; no photo, parent must approve' else 'verse matched; parent alerted' end);
  perform private.notify_family(a.family_id, 'collector_arrived',
    jsonb_build_object('attendance_id', p_attendance_id, 'child', a.child, 'collector', c.full_name,
                       'relationship', c.relationship, 'hold_until', until, 'needs_approval', needs, 'at', now()));
  return jsonb_build_object('hold_until', until, 'now', now(), 'needs_approval', needs);
end $$;

create or replace function public.release_by_verse(p_attendance_id uuid, p_photo_confirmed boolean, p_id_checked boolean)
returns jsonb language plpgsql security definer set search_path = public as $$
declare a record; h record; c record; t record;
begin
  if not public.is_staff() then raise exception 'forbidden'; end if;
  if not coalesce(p_id_checked, false) then raise exception 'ID check is required'; end if;
  select at.*, ch.family_id into a from public.attendance at join public.children ch on ch.id = at.child_id
   where at.id = p_attendance_id for update of at;
  if not found or a.checked_out_at is not null then raise exception 'child is not in the crèche'; end if;
  if a.release_locked then raise exception 'pickup is locked: CSL must release'; end if;
  select * into h from public.pickup_holds where attendance_id = p_attendance_id;
  if not found then raise exception 'confirm the verse first'; end if;
  if h.stopped_at is not null then raise exception 'parent stopped this pickup'; end if;
  select * into c from public.collectors where id = h.collector_id and status = 'active'
     and now() >= valid_from and (valid_to is null or valid_to > now());
  if not found then raise exception 'collector no longer authorised'; end if;
  if c.photo_path is null then
    if h.approved_at is null then raise exception 'no photo on file: the parent must tap Approve'; end if;
  else
    if not coalesce(p_photo_confirmed, false) then raise exception 'photo match is required'; end if;
    if h.approved_at is null and now() < h.hold_until then
      raise exception 'waiting for parent: % seconds left', ceil(extract(epoch from h.hold_until - now()));
    end if;
  end if;
  select * into t from public.pickup_tokens where id = h.token_id
     and used_at is null and revoked_at is null and expires_at > now();
  if not found then raise exception 'verse expired: call the CSL'; end if;

  update public.pickup_tokens set used_at = now() where id = t.id;
  update public.pickup_tokens set revoked_at = now()
   where attendance_id = p_attendance_id and used_at is null and revoked_at is null;
  update public.attendance set checked_out_at = now(), released_to_collector_id = c.id,
         released_by = auth.uid(), release_method = 'verse',
         verification = jsonb_build_object('method', 'verse', 'token_id', t.id, 'verse_confirmed_by', h.confirmed_by,
           'photo_match_by', case when c.photo_path is null then null else auth.uid() end,
           'no_photo', c.photo_path is null, 'id_checked_by', auth.uid(),
           'parent_approved_at', h.approved_at, 'hold_until', h.hold_until)
   where id = p_attendance_id;
  insert into public.release_attempts(attendance_id, collector_id, attempted_by, allowed, reason)
    values (p_attendance_id, c.id, auth.uid(), true,
            case when h.approved_at is not null then 'released: parent approved' else 'released: hold elapsed' end);
  perform private.notify_family(a.family_id, 'check_out',
    jsonb_build_object('attendance_id', a.id, 'collector', c.full_name, 'at', now()));
  return jsonb_build_object('collector', c.full_name);
end $$;

-- Staff screen needs to know whether a photo is on file.
create or replace function public.pickup_verse(p_attendance_id uuid, p_collector_id uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare tid uuid; t record; v record; h record; nophoto boolean;
begin
  if not public.is_staff() then raise exception 'forbidden'; end if;
  tid := private.ensure_verse_token(p_attendance_id, p_collector_id);
  select * into t from public.pickup_tokens where id = tid;
  if tid is null or t.method <> 'static' or t.used_at is not null or t.revoked_at is not null or t.expires_at <= now() then
    return jsonb_build_object('ok', false, 'reason', 'No live verse for this collector today. Call the CSL.');
  end if;
  select * into v from private.verses where id = private.token_verse(t.code_hash);
  if not found then return jsonb_build_object('ok', false, 'reason', 'No verse issued. Call the CSL.'); end if;
  select photo_path is null into nophoto from public.collectors where id = p_collector_id;
  select * into h from public.pickup_holds where attendance_id = p_attendance_id and collector_id = p_collector_id;
  return jsonb_build_object('ok', true, 'ref', v.ref, 'body', v.body, 'needs_approval', nophoto,
    'hold', case when h.attendance_id is null then null else jsonb_build_object(
      'confirmed_at', h.confirmed_at, 'hold_until', h.hold_until,
      'approved_at', h.approved_at, 'stopped_at', h.stopped_at, 'now', now()) end);
end $$;
