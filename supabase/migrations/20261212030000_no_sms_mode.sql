-- =====================================================================
-- No-SMS mode (Termii not live). Nothing is sent by SMS; alerts go to the
-- in-app inbox and push. Other collectors' one-time pickup codes, which
-- used to go by SMS, are kept privately and shown to the parent in the
-- app (behind the PIN) to forward by WhatsApp or a call.
-- To enable SMS later: create or replace private.sms_enabled() to return true.
-- =====================================================================

create or replace function private.sms_enabled() returns boolean
language sql immutable as $$ select false $$;

create table if not exists private.collector_codes (
  token_id   uuid primary key references public.pickup_tokens(id) on delete cascade,
  code       text not null,
  created_at timestamptz not null default now()
);
revoke all on private.collector_codes from public, anon, authenticated;

create or replace function private.outbox_before_insert() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.kind = 'collector_code' and new.payload ? 'token_id' and new.payload ? 'code' then
    insert into private.collector_codes(token_id, code)
    values ((new.payload->>'token_id')::uuid, new.payload->>'code')
    on conflict (token_id) do update set code = excluded.code, created_at = now();
  end if;
  if not private.sms_enabled() then
    if new.channel = 'sms' then
      new.failed_at := now();
      new.error := 'sms disabled: shown in parent app';
      new.payload := new.payload - 'code';
    elsif new.channel = 'both' then
      new.channel := 'push';
    end if;
  end if;
  return new;
end $$;
drop trigger if exists outbox_before_insert on public.notification_outbox;
create trigger outbox_before_insert before insert on public.notification_outbox
  for each row execute function private.outbox_before_insert();
revoke all on function private.outbox_before_insert() from public, anon, authenticated;

-- Backfill live codes still sitting in the outbox, then stop retrying SMS rows.
insert into private.collector_codes(token_id, code)
select (o.payload->>'token_id')::uuid, o.payload->>'code'
from public.notification_outbox o
join public.pickup_tokens t on t.id = (o.payload->>'token_id')::uuid
where o.kind = 'collector_code' and o.payload ? 'code'
  and t.used_at is null and t.revoked_at is null and t.expires_at > now()
on conflict do nothing;
update public.notification_outbox
   set failed_at = now(), error = 'sms disabled: shown in parent app', payload = payload - 'code'
 where channel = 'sms' and sent_at is null and failed_at is null;
update public.notification_outbox set channel = 'push' where channel = 'both' and sent_at is null and failed_at is null;

-- Parent: live one-time codes for the family's other collectors on this attendance.
create or replace function public.my_collector_codes(p_attendance_id uuid)
returns table(collector_id uuid, full_name text, phone text, relationship text, code text, expires_at timestamptz)
language plpgsql stable security definer set search_path = public as $$
begin
  if not exists (
    select 1 from public.attendance a join public.children c on c.id = a.child_id
    where a.id = p_attendance_id and c.family_id in (select public.my_family_ids())
  ) then raise exception 'forbidden'; end if;
  return query
    select col.id, col.full_name, col.phone, col.relationship, cc.code, t.expires_at
    from public.pickup_tokens t
    join private.collector_codes cc on cc.token_id = t.id
    join public.collectors col on col.id = t.collector_id
    where t.attendance_id = p_attendance_id and t.method = 'static'
      and t.used_at is null and t.revoked_at is null and t.expires_at > now()
    order by col.full_name;
end $$;
revoke all on function public.my_collector_codes(uuid) from public, anon;
grant execute on function public.my_collector_codes(uuid) to authenticated;

-- Housekeeping: drop codes for tokens that are finished.
create or replace function private.purge_collector_codes() returns void
language sql security definer set search_path = public as $$
  delete from private.collector_codes cc using public.pickup_tokens t
  where t.id = cc.token_id and (t.used_at is not null or t.revoked_at is not null or t.expires_at < now())
$$;
revoke all on function private.purge_collector_codes() from public, anon, authenticated;
do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.schedule('purge-collector-codes', '17 * * * *', 'select private.purge_collector_codes()');
  end if;
end $$;

-- VAPID keys for notify-dispatch, read from Vault (names vapid_public_key /
-- vapid_private_key). Service role only. Values are set outside migrations.
create or replace function public.dispatch_vapid() returns table(public_key text, private_key text)
language sql stable security definer set search_path = public as $$
  select (select decrypted_secret from vault.decrypted_secrets where name = 'vapid_public_key'),
         (select decrypted_secret from vault.decrypted_secrets where name = 'vapid_private_key')
$$;
revoke all on function public.dispatch_vapid() from public, anon, authenticated;
grant execute on function public.dispatch_vapid() to service_role;
