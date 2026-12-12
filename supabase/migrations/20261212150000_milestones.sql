-- =====================================================================
-- LSC Crèche — milestone tracker
-- * Fixed catalogue of everyday milestones (no free-text judgements, no
--   "behind/delayed" labels; concerns go via the CSL in person).
-- * Staff mark a milestone "seen" at crèche, or for BIG FIRSTS (sitting,
--   crawling, first steps, first word) only "very close", so the parent
--   sees it first at home and records the date. If the parent hasn't
--   recorded it 7 days after "very close", staff may record it as seen.
-- * Parents record milestones seen at home (catalogue or their own words).
-- * Every write goes through RPCs; family gets a 'milestone' push.
-- =====================================================================

create table private.milestone_catalog (
  code        text primary key,
  label       text not null,
  close_text  text not null,       -- "very close to <close_text>"
  big         boolean not null default false,
  sort        int not null
);
insert into private.milestone_catalog(code, label, close_text, big, sort) values
  ('holds_head',   'Holds head up',             'holding their head up',     false, 10),
  ('rolls_over',   'Rolls over',                'rolling over',              false, 20),
  ('sits',         'Sits without support',      'sitting up on their own',   true,  30),
  ('crawls',       'Crawls',                    'crawling',                  true,  40),
  ('pulls_up',     'Pulls up to stand',         'pulling up to stand',       false, 50),
  ('first_steps',  'First steps',               'taking their first steps',  true,  60),
  ('walks',        'Walks steadily',            'walking steadily',          false, 70),
  ('first_word',   'First word',                'saying their first word',   true,  80),
  ('waves',        'Waves bye-bye',             'waving bye-bye',            false, 90),
  ('claps',        'Claps hands',               'clapping',                  false, 100),
  ('points',       'Points at things',          'pointing at things',        false, 110),
  ('drinks_cup',   'Drinks from a cup',         'drinking from a cup',       false, 120),
  ('feeds_self',   'Feeds self with a spoon',   'feeding themselves',        false, 130),
  ('two_words',    'Puts two words together',   'putting two words together', false, 140),
  ('says_name',    'Says own name',             'saying their own name',     false, 150),
  ('runs',         'Runs',                      'running',                   false, 160),
  ('climbs_stairs','Climbs stairs',             'climbing stairs',           false, 170),
  ('sings',        'Sings along',               'singing along',             false, 180),
  ('prays',        'Joins in prayer time',      'joining in prayer time',    false, 190),
  ('shares',       'Shares with a friend',      'sharing with friends',      false, 200),
  ('potty',        'Uses the potty',            'using the potty',           false, 210),
  ('dry_day',      'Dry all day',               'staying dry all day',       false, 220),
  ('dresses',      'Helps dress themselves',    'dressing themselves',       false, 230);

create table public.milestones (
  id          uuid primary key default gen_random_uuid(),
  child_id    uuid not null references public.children(id) on delete cascade,
  code        text not null,                   -- catalogue code, or 'custom'
  label       text check (label is null or length(label) between 2 and 60),
  close_at    timestamptz,                     -- staff: "very close"
  close_by    uuid references auth.users(id),
  seen_on     date,
  seen_where  text check (seen_where in ('creche','home')),
  seen_by     uuid references auth.users(id),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  constraint ms_code check (code = 'custom' or label is null),
  constraint ms_custom check (code <> 'custom' or (label is not null and seen_on is not null and seen_where = 'home')),
  constraint ms_seen check ((seen_on is null) = (seen_where is null)),
  constraint ms_any check (close_at is not null or seen_on is not null)
);
create unique index milestones_one_per_child on public.milestones(child_id, code) where code <> 'custom';
create index milestones_child on public.milestones(child_id);
alter table public.milestones enable row level security;

create policy ms_read on public.milestones for select using (
  public.is_staff() or child_id in (select id from public.children where family_id in (select public.my_family_ids())));
grant select on public.milestones to authenticated;
grant all on public.milestones to service_role;
create trigger audit_milestones after insert or update or delete on public.milestones
  for each row execute function private.audit();

-- ---------- catalogue for the apps ----------
create or replace function public.milestone_catalog()
returns table(code text, label text, close_text text, big boolean, sort int)
language sql stable security definer set search_path = public as $$
  select code, label, close_text, big, sort from private.milestone_catalog order by sort
$$;

-- "Mummy" / "Daddy" / first name of the signed-in guardian, for alerts to the other parent.
create or replace function private.guardian_title(p_family uuid) returns text
language sql stable security definer set search_path = public as $$
  select coalesce(
    (select case lower(c.relationship)
              when 'mother' then 'Mummy' when 'mum' then 'Mummy' when 'mom' then 'Mummy'
              when 'father' then 'Daddy' when 'dad' then 'Daddy'
              else split_part(c.full_name, ' ', 1) end
       from public.collectors c
      where c.family_id = p_family and c.guardian_user_id = auth.uid() and c.kind = 'guardian'
      limit 1),
    'A parent')
$$;

-- ---------- staff: mark "seen" or "very close" ----------
create or replace function public.staff_milestone(p_child uuid, p_code text, p_status text)
returns void language plpgsql security definer set search_path = public as $$
declare cat record; ch record; m record; today date := (now() at time zone 'Africa/Lagos')::date;
begin
  if not public.is_staff() then raise exception 'Staff only'; end if;
  if p_status not in ('seen','close') then raise exception 'Invalid status'; end if;
  select * into cat from private.milestone_catalog where code = p_code;
  if not found then raise exception 'Unknown milestone'; end if;
  select id, full_name, family_id into ch from public.children where id = p_child and active;
  if not found then raise exception 'Child not found'; end if;

  select * into m from public.milestones where child_id = p_child and code = p_code for update;
  if found and m.seen_on is not null then raise exception 'Already recorded on %', to_char(m.seen_on, 'DD Mon YYYY'); end if;

  if p_status = 'close' then
    if found and m.close_at is not null then raise exception 'Parents were already told this is close'; end if;
    insert into public.milestones(child_id, code, close_at, close_by) values (p_child, p_code, now(), auth.uid())
      on conflict (child_id, code) where code <> 'custom'
      do update set close_at = excluded.close_at, close_by = excluded.close_by, updated_at = now();
  else
    -- Big firsts belong to the parent: crèche may only record them after a week of "very close".
    if cat.big and (not found or m.close_at is null or m.close_at > now() - interval '7 days') then
      raise exception 'Big firsts are for parents to see first. Use "Very close" and let them record it.';
    end if;
    insert into public.milestones(child_id, code, seen_on, seen_where, seen_by) values (p_child, p_code, today, 'creche', auth.uid())
      on conflict (child_id, code) where code <> 'custom'
      do update set seen_on = excluded.seen_on, seen_where = 'creche', seen_by = excluded.seen_by, updated_at = now();
  end if;

  perform private.notify_family(ch.family_id, 'milestone', jsonb_build_object(
    'child', ch.full_name, 'child_id', ch.id, 'code', p_code, 'label', cat.label,
    'close_text', cat.close_text, 'status', p_status, 'where', 'creche', 'big', cat.big, 'at', now()));
end $$;

-- ---------- parent: record a milestone seen at home ----------
create or replace function public.parent_milestone(p_child uuid, p_code text, p_seen_on date, p_label text default null)
returns uuid language plpgsql security definer set search_path = public as $$
declare ch record; cat record; m record; lbl text; rid uuid; today date := (now() at time zone 'Africa/Lagos')::date;
begin
  select id, full_name, family_id, dob into ch from public.children
   where id = p_child and active and family_id in (select public.my_family_ids());
  if not found then raise exception 'Child not found'; end if;
  if p_seen_on is null or p_seen_on > today then raise exception 'Pick a date up to today'; end if;
  if p_seen_on < ch.dob then raise exception 'Date is before the birthday'; end if;

  if p_code = 'custom' then
    lbl := nullif(btrim(regexp_replace(coalesce(p_label, ''), '\s+', ' ', 'g')), '');
    if lbl is null or length(lbl) < 2 or length(lbl) > 60 then raise exception 'Describe it in 2 to 60 characters'; end if;
    insert into public.milestones(child_id, code, label, seen_on, seen_where, seen_by)
      values (p_child, 'custom', lbl, p_seen_on, 'home', auth.uid()) returning id into rid;
  else
    select * into cat from private.milestone_catalog where code = p_code;
    if not found then raise exception 'Unknown milestone'; end if;
    lbl := cat.label;
    select * into m from public.milestones where child_id = p_child and code = p_code for update;
    if found and m.seen_on is not null then raise exception 'Already recorded on %', to_char(m.seen_on, 'DD Mon YYYY'); end if;
    insert into public.milestones(child_id, code, seen_on, seen_where, seen_by) values (p_child, p_code, p_seen_on, 'home', auth.uid())
      on conflict (child_id, code) where code <> 'custom'
      do update set seen_on = excluded.seen_on, seen_where = 'home', seen_by = excluded.seen_by, updated_at = now()
      returning id into rid;
  end if;

  -- Tell the other guardians (not the one who recorded it).
  insert into public.notification_outbox(kind, to_user_id, to_phone, channel, payload)
  select 'milestone', u.user_id, u.phone, 'push', jsonb_build_object(
      'child', ch.full_name, 'child_id', ch.id, 'code', p_code, 'label', lbl, 'status', 'seen',
      'where', 'home', 'by', private.guardian_title(ch.family_id), 'seen_on', p_seen_on, 'at', now())
  from public.family_members fm join public.app_users u on u.user_id = fm.user_id
  where fm.family_id = ch.family_id and u.user_id <> auth.uid();
  return rid;
end $$;

-- ---------- undo a mistake ----------
-- Parents: remove what they recorded at home. Staff: the person who marked it,
-- or CSL/admin, can clear a crèche mark. No alert (it would only confuse).
create or replace function public.undo_milestone(p_id uuid)
returns void language plpgsql security definer set search_path = public as $$
declare m record; fam boolean;
begin
  select * into m from public.milestones where id = p_id for update;
  if not found then raise exception 'Not found'; end if;
  fam := m.child_id in (select id from public.children where family_id in (select public.my_family_ids()));
  if m.seen_where = 'home' and fam then
    if m.close_at is null then delete from public.milestones where id = p_id;
    else update public.milestones set seen_on = null, seen_where = null, seen_by = null, updated_at = now() where id = p_id; end if;
  elsif public.is_staff() and (public.is_csl() or public.is_admin()
        or (m.seen_where = 'creche' and m.seen_by = auth.uid()) or (m.seen_on is null and m.close_by = auth.uid())) then
    if m.seen_where = 'creche' and m.close_at is not null then
      update public.milestones set seen_on = null, seen_where = null, seen_by = null, updated_at = now() where id = p_id;
    elsif m.seen_where = 'home' then
      raise exception 'Parents recorded this one. Only they can remove it.';
    else
      delete from public.milestones where id = p_id;
    end if;
  else
    raise exception 'Not allowed';
  end if;
end $$;

revoke all on function private.guardian_title(uuid) from public, anon, authenticated;
revoke execute on function public.milestone_catalog(), public.staff_milestone(uuid, text, text),
  public.parent_milestone(uuid, text, date, text), public.undo_milestone(uuid) from public, anon;
grant execute on function public.milestone_catalog(), public.staff_milestone(uuid, text, text),
  public.parent_milestone(uuid, text, date, text), public.undo_milestone(uuid) to authenticated;

do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    alter publication supabase_realtime add table public.milestones;
  end if;
end $$;
