-- Parents see today's verse for collectors who start later today too
-- (a phone clock running ahead made a new collector "start" an hour late,
-- so the verse never showed). Staff release still waits for valid_from.
drop function if exists public.my_collector_verses();
create function public.my_collector_verses()
returns table(collector_id uuid, full_name text, phone text, relationship text, kind public.collector_kind,
              valid_from timestamptz, valid_to timestamptz, ref text, body text)
language plpgsql security definer set search_path = public as $$
begin
  return query
    select c.id, c.full_name, c.phone, c.relationship, c.kind, c.valid_from, c.valid_to, v.ref, v.body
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
