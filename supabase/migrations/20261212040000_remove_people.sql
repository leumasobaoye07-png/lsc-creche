-- =====================================================================
-- Admin: deactivate or permanently delete a person.
-- Deactivate is reversible and keeps every record (the edge function
-- admin-user also bans the auth user so their session dies).
-- Delete is only allowed when the person has no safety history:
-- attendance, releases, incidents, logs, decisions. Otherwise deactivate.
-- =====================================================================

-- Service role only (called by edge function admin-user after it checks the caller is an admin).
create or replace function public.admin_user_history(p_user_id uuid) returns text[]
language sql stable security definer set search_path = public as $$
  select array_remove(array[
    case when exists (select 1 from public.attendance a join public.children c on c.id = a.child_id
                      join public.family_members m on m.family_id = c.family_id
                      where m.user_id = p_user_id
                        and not exists (select 1 from public.family_members o where o.family_id = c.family_id and o.user_id <> p_user_id))
         then 'child attendance' end,
    case when exists (select 1 from public.attendance where checked_in_by = p_user_id or released_by = p_user_id) then 'check-ins or releases done' end,
    case when exists (select 1 from public.release_attempts where attempted_by = p_user_id) then 'pickup attempts' end,
    case when exists (select 1 from public.incident_reports where reported_by = p_user_id or parent_ack_by = p_user_id) then 'incident reports' end,
    case when exists (select 1 from public.activity_logs where logged_by = p_user_id) then 'daily log entries' end,
    case when exists (select 1 from public.sessions where opened_by = p_user_id or closed_by = p_user_id) then 'sessions opened' end,
    case when exists (select 1 from public.collector_requests where decided_by = p_user_id) then 'collector decisions' end,
    case when exists (select 1 from public.collectors where approved_by = p_user_id) then 'collector approvals' end,
    case when exists (select 1 from public.announcements where created_by = p_user_id) then 'announcements' end
  ], null)
$$;

-- Service role only. Removes everything that would block auth.users deletion.
create or replace function public.admin_purge_user(p_user_id uuid) returns void
language plpgsql security definer set search_path = public as $$
declare f uuid; other uuid;
begin
  if cardinality(public.admin_user_history(p_user_id)) > 0 then
    raise exception 'has history; deactivate instead';
  end if;
  for f in select family_id from public.family_members where user_id = p_user_id loop
    select user_id into other from public.family_members where family_id = f and user_id <> p_user_id limit 1;
    if other is null then
      delete from public.collector_requests where family_id = f;
      delete from public.families where id = f;           -- children, collectors, members cascade
    else
      update public.families set created_by = other where id = f and created_by = p_user_id;
      update public.collectors set guardian_user_id = null, status = 'suspended' where family_id = f and guardian_user_id = p_user_id;
      update public.collector_requests set requested_by = other where family_id = f and requested_by = p_user_id;
    end if;
  end loop;
  delete from public.collector_requests where requested_by = p_user_id;
  delete from public.absences where reported_by = p_user_id;
  delete from public.notification_outbox where to_user_id = p_user_id;
  delete from private.signin_codes where issued_by = p_user_id;
  insert into public.audit_log(action, entity, entity_id) values ('user_deleted', 'app_users', p_user_id::text);
end $$;

revoke all on function public.admin_user_history(uuid), public.admin_purge_user(uuid) from public, anon, authenticated;
grant execute on function public.admin_user_history(uuid), public.admin_purge_user(uuid) to service_role;
