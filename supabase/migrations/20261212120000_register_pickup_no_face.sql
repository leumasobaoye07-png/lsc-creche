-- Samuel (2026-12-12): no face check for parents. Signing the register is enough;
-- every guardian is alerted instantly. p_face_confirmed is kept (ignored) so
-- older cached app versions keep working until they update.
drop function if exists public.release_to_guardian(uuid, uuid, boolean, boolean);
create function public.release_to_guardian(p_attendance_id uuid, p_collector_id uuid,
  p_face_confirmed boolean default null, p_register_signed boolean default false) returns jsonb
language plpgsql security definer set search_path = public as $$
declare a record; c record;
begin
  if not public.is_staff() then raise exception 'forbidden'; end if;
  if not coalesce(p_register_signed, false) then raise exception 'register not signed'; end if;

  select at.*, ch.family_id into a from public.attendance at join public.children ch on ch.id = at.child_id
   where at.id = p_attendance_id for update of at;
  if not found or a.checked_out_at is not null then raise exception 'child is not in the crèche'; end if;
  if a.release_locked then raise exception 'pickup is locked: CSL must release'; end if;

  select * into c from public.collectors where id = p_collector_id and family_id = a.family_id
     and kind = 'guardian' and status = 'active';
  if not found then raise exception 'not a parent of this child'; end if;

  update public.pickup_tokens set revoked_at = now()
   where attendance_id = p_attendance_id and used_at is null and revoked_at is null;
  update public.attendance set checked_out_at = now(), released_to_collector_id = c.id,
         released_by = auth.uid(), release_method = 'register',
         verification = jsonb_build_object('method', 'register', 'register_signed', true, 'released_by', auth.uid())
   where id = p_attendance_id;
  insert into public.release_attempts(attendance_id, collector_id, attempted_by, allowed, reason)
    values (p_attendance_id, c.id, auth.uid(), true, 'released: parent signed register');
  perform private.notify_family(a.family_id, 'check_out',
    jsonb_build_object('attendance_id', a.id, 'collector', c.full_name, 'at', now()));
  return jsonb_build_object('collector', c.full_name);
end $$;
revoke all on function public.release_to_guardian(uuid, uuid, boolean, boolean) from public, anon;
grant execute on function public.release_to_guardian(uuid, uuid, boolean, boolean) to authenticated;
