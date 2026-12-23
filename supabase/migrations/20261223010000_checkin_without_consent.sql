-- Missing consent no longer blocks check-in: bringing the child is enough (Samuel, 2026-12-23).
-- consent_signed_at is still recorded when a parent adds a child, and door_roster still reports it.
create or replace function public.check_in(p_child_id uuid) returns uuid
language plpgsql security definer set search_path = public, extensions as $$
declare sid uuid; aid uuid; ch record; exp timestamptz; g record; tid uuid;
begin
  if not public.is_staff() then raise exception 'forbidden'; end if;
  sid := public.open_session_id();
  if sid is null then raise exception 'no open session'; end if;
  select * into ch from public.children where id = p_child_id and active;
  if not found then raise exception 'child not found or inactive'; end if;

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
