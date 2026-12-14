-- 1) door_roster: also return the family's collectors who cannot collect right now
--    (one-day pass expired / not started, suspended, or still awaiting CSL approval),
--    so the Release dropdown shows them greyed out with the reason instead of hiding them.
--    `collectors` (the releasable list) is unchanged; release RPCs still enforce validity.
drop function if exists public.door_roster();
create function public.door_roster()
returns table(child_id uuid, child_name text, dob date, photo_path text, allergies text, medical_notes text,
              family_id uuid, family_name text, consent boolean, attendance_id uuid,
              checked_in_at timestamptz, checked_out_at timestamptz, release_locked boolean,
              collectors jsonb, unavailable jsonb)
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_staff() then raise exception 'forbidden'; end if;
  return query
  select ch.id, ch.full_name, ch.dob, ch.photo_path, ch.allergies, ch.medical_notes,
         f.id, f.name, ch.consent_signed_at is not null,
         a.id, a.checked_in_at, a.checked_out_at, coalesce(a.release_locked, false),
         coalesce((select jsonb_agg(jsonb_build_object('id', c.id, 'full_name', c.full_name, 'kind', c.kind,
                     'relationship', c.relationship, 'phone', c.phone, 'photo_path', c.photo_path,
                     'valid_to', c.valid_to) order by c.kind, c.full_name)
                   from public.collectors c
                   where c.family_id = f.id and c.status = 'active'
                     and now() >= c.valid_from and (c.valid_to is null or c.valid_to > now())), '[]'::jsonb),
         coalesce((select jsonb_agg(u order by u->>'full_name') from (
             select jsonb_build_object('id', c.id, 'full_name', c.full_name, 'kind', c.kind,
                      'relationship', c.relationship,
                      'reason', case when c.status <> 'active' then 'suspended'
                                     when now() < c.valid_from then 'not_started'
                                     else 'expired' end,
                      'valid_from', c.valid_from, 'valid_to', c.valid_to) u
               from public.collectors c
              where c.family_id = f.id and c.kind <> 'guardian'
                and (c.status <> 'active' or now() < c.valid_from
                     or (c.valid_to is not null and c.valid_to <= now() and c.valid_to > now() - interval '30 days'))
             union all
             select jsonb_build_object('id', r.id, 'full_name', r.full_name, 'kind', r.kind,
                      'relationship', r.relationship, 'reason', 'pending',
                      'valid_from', r.valid_from, 'valid_to', r.valid_to)
               from public.collector_requests r
              where r.family_id = f.id and r.status = 'pending'
                and (r.valid_to is null or r.valid_to > now())
           ) x(u)), '[]'::jsonb)
  from public.children ch
  join public.families f on f.id = ch.family_id
  left join public.attendance a on a.child_id = ch.id and a.session_id = public.open_session_id()
  where ch.active
  order by ch.full_name;
end $$;
revoke all on function public.door_roster() from public, anon;
grant execute on function public.door_roster() to authenticated;

-- 2) Duplicate-child guard: block registering a child who already exists in another family
--    (same DOB, or day/month swapped, and at least two name words in common). Staff are exempt.
create or replace function private.name_words(t text) returns text[]
language sql immutable set search_path = '' as $$
  select coalesce(array_agg(distinct w), '{}') from regexp_split_to_table(lower(coalesce(t, '')), '[^a-z]+') w
   where length(w) > 1 and w <> 'baby'
$$;

create or replace function private.guard_duplicate_child() returns trigger
language plpgsql security definer set search_path = '' as $$
declare dupe record;
begin
  -- Staff/CSL can still add a genuine look-alike (e.g. twins with a shared middle name).
  if public.is_staff() then return new; end if;
  select ch.id, ch.full_name into dupe
    from public.children ch
   where ch.active and ch.id <> new.id
     and (ch.dob = new.dob
          or (extract(day from ch.dob) <= 12 and extract(day from new.dob) <= 12
              and extract(year from ch.dob) = extract(year from new.dob)
              and extract(month from ch.dob) = extract(day from new.dob)
              and extract(day from ch.dob) = extract(month from new.dob)))
     and cardinality(array(select unnest(private.name_words(ch.full_name))
                           intersect select unnest(private.name_words(new.full_name)))) >= 2
   limit 1;
  if found then
    raise exception 'This child looks already registered by another parent. Ask the CSL to add you to the existing family instead.'
      using errcode = 'P0001';
  end if;
  return new;
end $$;

drop trigger if exists guard_duplicate_child on public.children;
create trigger guard_duplicate_child before insert on public.children
  for each row execute function private.guard_duplicate_child();
