-- Samuel (2026-12-12): a regular collector proves themselves once with the verse.
-- After one verse (or CSL-verified) pickup they collect like a parent: sign the
-- register, staff tap Release, every guardian is alerted instantly.
-- Samuel (later): regulars must have a photo on file; staff tick the face match.

create or replace function private.is_trusted_regular(p_collector uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.collectors c
    where c.id = p_collector and c.kind = 'permanent' and c.status = 'active' and c.photo_path is not null
      and now() >= c.valid_from and (c.valid_to is null or c.valid_to > now())
      and exists (select 1 from public.attendance a
                  where a.released_to_collector_id = c.id and a.release_method in ('verse', 'fallback')))
$$;
revoke all on function private.is_trusted_regular(uuid) from public, anon, authenticated;

-- Staff: which collectors of this child can use the register-only path.
create or replace function public.trusted_regulars(p_attendance_id uuid) returns setof uuid
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_staff() then raise exception 'forbidden'; end if;
  return query select c.id from public.collectors c
    join public.children ch on ch.family_id = c.family_id
    join public.attendance a on a.child_id = ch.id and a.id = p_attendance_id
   where private.is_trusted_regular(c.id);
end $$;
revoke all on function public.trusted_regulars(uuid) from public, anon;
grant execute on function public.trusted_regulars(uuid) to authenticated;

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

  select * into c from public.collectors where id = p_collector_id and family_id = a.family_id and status = 'active'
     and (kind = 'guardian' or private.is_trusted_regular(id));
  if not found then raise exception 'this person must give their verse code'; end if;
  if c.kind <> 'guardian' and not coalesce(p_face_confirmed, false) then raise exception 'check their face against the photo'; end if;

  update public.pickup_tokens set revoked_at = now()
   where attendance_id = p_attendance_id and used_at is null and revoked_at is null;
  update public.attendance set checked_out_at = now(), released_to_collector_id = c.id,
         released_by = auth.uid(), release_method = 'register',
         verification = jsonb_build_object('method', 'register', 'register_signed', true,
           'released_by', auth.uid(), 'collector_kind', c.kind)
   where id = p_attendance_id;
  insert into public.release_attempts(attendance_id, collector_id, attempted_by, allowed, reason)
    values (p_attendance_id, c.id, auth.uid(), true, 'released: signed register (' || c.kind || ')');
  perform private.notify_family(a.family_id, 'check_out',
    jsonb_build_object('attendance_id', a.id, 'collector', c.full_name, 'at', now()));
  return jsonb_build_object('collector', c.full_name);
end $$;
revoke all on function public.release_to_guardian(uuid, uuid, boolean, boolean) from public, anon;
grant execute on function public.release_to_guardian(uuid, uuid, boolean, boolean) to authenticated;

-- Parent list: flag regulars who no longer need a code.
drop function if exists public.my_collector_verses();
create function public.my_collector_verses()
returns table(collector_id uuid, full_name text, phone text, relationship text, kind public.collector_kind,
              valid_from timestamptz, valid_to timestamptz, ref text, body text, trusted boolean)
language plpgsql security definer set search_path = public as $$
begin
  return query
    select c.id, c.full_name, c.phone, c.relationship, c.kind, c.valid_from, c.valid_to, v.ref, v.body,
           private.is_trusted_regular(c.id)
    from public.collectors c
    cross join lateral (select private.collector_verse(c.id) as vid) x
    join private.verses v on v.id = x.vid
    where c.family_id in (select public.my_family_ids())
      and c.kind <> 'guardian' and c.status = 'active'
      and c.valid_from < ((private.lagos_today() + 1)::timestamp at time zone 'Africa/Lagos')
      and (c.valid_to is null or c.valid_to > now())
    order by c.full_name;
end $$;
revoke all on function public.my_collector_verses() from public, anon;
grant execute on function public.my_collector_verses() to authenticated;
