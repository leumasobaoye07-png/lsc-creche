-- =====================================================================
-- Crèche ↔ parent direct messages.
-- * One conversation per family. Parents see the crèche side as
--   "LSC Abuja Crèche"; the staff member who sent it is recorded in
--   sender_id and shown only to CSL / deputy CSL / admin.
-- * Who can message: parents of that family, CSL, deputy CSL, admin.
--   Plain staff can't (safeguarding: no private staff↔parent channel).
-- * Permanent log: no update/delete for anyone; family/user deletion is
--   blocked while messages exist (admin_user_history + FK restrict).
-- * Images: private bucket "messages", path <family_id>/<uuid>.jpg,
--   compressed client-side, served via signed URLs.
-- * Push on every new message; message kinds stay out of the Alerts
--   inbox (they have their own unread badge).
-- =====================================================================

create table public.messages (
  id          uuid primary key default gen_random_uuid(),
  family_id   uuid not null references public.families(id) on delete restrict,
  from_creche boolean not null,
  sender_id   uuid not null default auth.uid() references auth.users(id) on delete restrict,
  body        text check (body is null or length(body) between 1 and 2000),
  image_path  text check (image_path is null or image_path ~ '^[0-9a-f-]{36}/[0-9a-f-]{36}\.jpg$'),
  created_at  timestamptz not null default now(),
  constraint has_content check (body is not null or image_path is not null),
  constraint image_in_family check (image_path is null or split_part(image_path, '/', 1) = family_id::text)
);
create index messages_family_at on public.messages(family_id, created_at desc);
create index messages_recent on public.messages(created_at desc);
alter table public.messages enable row level security;

create or replace function public.is_messenger() returns boolean
language sql stable set search_path = public as $$ select public.is_csl() or public.is_admin() $$;

create policy msg_read on public.messages for select using (
  public.is_messenger() or family_id in (select public.my_family_ids()));
create policy msg_ins on public.messages for insert with check (
  sender_id = auth.uid() and (
    (from_creche and public.is_messenger())
    or (not from_creche and family_id in (select public.my_family_ids()))));
grant select, insert on public.messages to authenticated;
grant all on public.messages to service_role;
create trigger audit_messages after insert or update or delete on public.messages
  for each row execute function private.audit();

-- ---------- read markers (per person, per family thread) ----------
create table public.message_reads (
  user_id   uuid not null references auth.users(id) on delete cascade,
  family_id uuid not null references public.families(id) on delete cascade,
  read_at   timestamptz not null default now(),
  primary key (user_id, family_id)
);
alter table public.message_reads enable row level security;
create policy mr_own on public.message_reads for select using (user_id = auth.uid());
grant select on public.message_reads to authenticated;
grant all on public.message_reads to service_role;

create or replace function public.mark_messages_read(p_family uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not (public.is_messenger() or p_family in (select public.my_family_ids())) then
    raise exception 'not allowed';
  end if;
  insert into public.message_reads(user_id, family_id, read_at) values (auth.uid(), p_family, now())
  on conflict (user_id, family_id) do update set read_at = excluded.read_at;
  update public.notification_outbox set read_at = now()
   where to_user_id = auth.uid() and read_at is null and kind in ('message', 'message_parent')
     and payload->>'family_id' = p_family::text;
end $$;

-- p_side 'parent': crèche messages to my families I haven't read.
-- p_side 'creche': parent messages to any family I haven't read (messengers only).
create or replace function public.my_message_unread(p_side text default 'parent') returns int
language sql stable security definer set search_path = public as $$
  select count(*)::int from public.messages m
  left join public.message_reads r on r.user_id = auth.uid() and r.family_id = m.family_id
  where m.created_at > coalesce(r.read_at, '-infinity'::timestamptz)
    and m.sender_id <> auth.uid()
    and case when p_side = 'creche'
          then public.is_messenger() and not m.from_creche
          else m.from_creche and m.family_id in (select public.my_family_ids()) end
$$;

-- Crèche inbox: one row per family that has messages, newest first.
create or replace function public.message_threads()
returns table(family_id uuid, family_name text, parents text, children text,
              last_body text, last_has_image boolean, last_from_creche boolean,
              last_at timestamptz, unread int)
language sql stable security definer set search_path = public as $$
  select f.id, f.name,
         (select string_agg(u.full_name, ', ' order by m2.is_primary desc, u.full_name)
            from public.family_members m2 join public.app_users u on u.user_id = m2.user_id where m2.family_id = f.id),
         (select string_agg(c.full_name, ', ' order by c.dob) from public.children c where c.family_id = f.id and c.active),
         l.body, l.image_path is not null, l.from_creche, l.created_at,
         (select count(*)::int from public.messages x
           where x.family_id = f.id and not x.from_creche
             and x.created_at > coalesce((select r.read_at from public.message_reads r
                                           where r.user_id = auth.uid() and r.family_id = f.id), '-infinity'::timestamptz))
  from public.families f
  join lateral (select * from public.messages m where m.family_id = f.id order by m.created_at desc limit 1) l on true
  where public.is_messenger()
  order by l.created_at desc
$$;

-- Families a messenger can start a conversation with (search list).
create or replace function public.message_families()
returns table(family_id uuid, family_name text, parents text, children text)
language sql stable security definer set search_path = public as $$
  select f.id, f.name,
         (select string_agg(u.full_name, ', ' order by m2.is_primary desc, u.full_name)
            from public.family_members m2 join public.app_users u on u.user_id = m2.user_id where m2.family_id = f.id),
         (select string_agg(c.full_name, ', ' order by c.dob) from public.children c where c.family_id = f.id and c.active)
  from public.families f
  where public.is_messenger()
    and exists (select 1 from public.family_members m where m.family_id = f.id)
  order by f.name
$$;

-- Sender names for a thread. Parents get crèche senders as null (shown as "the Crèche").
create or replace function public.message_senders(p_family uuid)
returns table(user_id uuid, full_name text, role public.app_role)
language sql stable security definer set search_path = public as $$
  select distinct u.user_id, u.full_name, u.role
  from public.messages m join public.app_users u on u.user_id = m.sender_id
  where m.family_id = p_family
    and (public.is_messenger() or (p_family in (select public.my_family_ids()) and not m.from_creche))
$$;

-- ---------- push ----------
create or replace function private.message_after_insert() returns trigger
language plpgsql security definer set search_path = public as $$
declare who text; fam text; kid text; preview text;
begin
  preview := coalesce(left(new.body, 140), '📷 Photo');
  if new.from_creche then
    insert into public.notification_outbox(kind, to_user_id, channel, payload)
    select 'message', m.user_id, 'push',
           jsonb_build_object('family_id', new.family_id, 'message_id', new.id, 'preview', preview)
    from public.family_members m join public.app_users u on u.user_id = m.user_id
    where m.family_id = new.family_id and u.active and m.user_id <> new.sender_id;
  else
    select full_name into who from public.app_users where user_id = new.sender_id;
    select name into fam from public.families where id = new.family_id;
    select full_name into kid from public.children where family_id = new.family_id and active order by dob limit 1;
    insert into public.notification_outbox(kind, to_user_id, channel, payload)
    select 'message_parent', u.user_id, 'push',
           jsonb_build_object('family_id', new.family_id, 'message_id', new.id, 'preview', preview,
                              'from', who, 'family', fam, 'child', kid)
    from public.app_users u
    where u.active and u.role in ('csl', 'deputy_csl', 'admin') and u.user_id <> new.sender_id;
  end if;
  return null;
end $$;
create trigger message_notify after insert on public.messages
  for each row execute function private.message_after_insert();

-- Message pushes have their own badge: keep them out of the Alerts inbox.
create or replace function public.my_notifications(p_limit int default 50)
returns table(id bigint, kind text, payload jsonb, created_at timestamptz, read_at timestamptz)
language sql stable security definer set search_path = public as $$
  select o.id, o.kind, o.payload - 'code', o.created_at, o.read_at
  from public.notification_outbox o
  where o.to_user_id = auth.uid() and o.kind not in ('message', 'message_parent')
  order by o.id desc
  limit least(greatest(coalesce(p_limit, 50), 1), 200)
$$;
create or replace function public.my_unread_count() returns int
language sql stable security definer set search_path = public as $$
  select count(*)::int from public.notification_outbox
  where to_user_id = auth.uid() and read_at is null and kind not in ('message', 'message_parent')
$$;

-- ---------- storage ----------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('messages', 'messages', false, 3145728, array['image/jpeg'])
on conflict (id) do nothing;

create policy messages_read on storage.objects for select using (
  bucket_id = 'messages' and (public.is_messenger()
    or (storage.foldername(name))[1]::uuid in (select public.my_family_ids())));
create policy messages_upload on storage.objects for insert with check (
  bucket_id = 'messages' and (public.is_messenger()
    or (storage.foldername(name))[1]::uuid in (select public.my_family_ids())));

-- ---------- keep the log permanent ----------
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
    case when exists (select 1 from public.announcements where created_by = p_user_id) then 'announcements' end,
    case when exists (select 1 from public.messages where sender_id = p_user_id)
           or exists (select 1 from public.messages x join public.family_members m on m.family_id = x.family_id
                      where m.user_id = p_user_id
                        and not exists (select 1 from public.family_members o where o.family_id = x.family_id and o.user_id <> p_user_id))
         then 'messages' end
  ], null)
$$;

-- ---------- grants ----------
revoke execute on function public.is_messenger(), public.mark_messages_read(uuid), public.my_message_unread(text),
  public.message_threads(), public.message_families(), public.message_senders(uuid) from public, anon;
grant execute on function public.is_messenger(), public.mark_messages_read(uuid), public.my_message_unread(text),
  public.message_threads(), public.message_families(), public.message_senders(uuid) to authenticated;
revoke all on function private.message_after_insert() from public, anon, authenticated;
revoke all on function public.admin_user_history(uuid) from public, anon, authenticated;
grant execute on function public.admin_user_history(uuid) to service_role;

do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    alter publication supabase_realtime add table public.messages;
  end if;
end $$;
