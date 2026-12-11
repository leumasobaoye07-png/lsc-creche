-- =====================================================================
-- LSC Crèche — notification dispatch plumbing
-- Push subscriptions, outbox claim/complete, trigger + cron to wake
-- the notify-dispatch edge function.
-- One-time setup in SQL editor (values NOT committed to git):
--   select vault.create_secret('https://<ref>.supabase.co', 'project_url');
--   select vault.create_secret('<long random string>',      'dispatch_secret');
-- Set the same DISPATCH_SECRET on the edge function.
-- =====================================================================

create extension if not exists pg_net;
create extension if not exists pg_cron;

-- ---------- web push subscriptions ----------
create table public.push_subscriptions (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null references auth.users(id) on delete cascade,
  endpoint   text not null unique,
  p256dh     text not null,
  auth       text not null,
  user_agent text,
  created_at timestamptz not null default now(),
  last_ok_at timestamptz
);
create index on public.push_subscriptions(user_id);
alter table public.push_subscriptions enable row level security;
create policy push_own on public.push_subscriptions for all
  using (user_id = auth.uid()) with check (user_id = auth.uid());

-- ---------- outbox delivery state ----------
alter table public.notification_outbox
  add column attempts      int not null default 0,
  add column claimed_at    timestamptz,
  add column failed_at     timestamptz,
  add column delivered_via text[];
create index outbox_pending on public.notification_outbox(id) where sent_at is null and failed_at is null;

-- Claim up to p_limit pending rows. Safe under concurrent invocations.
create or replace function public.claim_outbox(p_limit int default 25)
returns setof public.notification_outbox
language sql security definer set search_path = public as $$
  update public.notification_outbox o
     set claimed_at = now(), attempts = o.attempts + 1
   where o.id in (
     select id from public.notification_outbox
      where sent_at is null and failed_at is null
        and (claimed_at is null or claimed_at < now() - interval '2 minutes')
      order by id
      limit p_limit
      for update skip locked)
  returning o.*
$$;

-- Mark result. One-time codes are stripped on success or final failure.
create or replace function public.complete_outbox(p_id bigint, p_ok boolean,
  p_via text[] default null, p_error text default null) returns void
language plpgsql security definer set search_path = public as $$
declare max_attempts constant int := 5;
begin
  if p_ok then
    update public.notification_outbox
       set sent_at = now(), delivered_via = p_via, error = null,
           payload = payload - 'code', claimed_at = null
     where id = p_id;
  else
    update public.notification_outbox
       set error = left(p_error, 1000), claimed_at = null,
           failed_at = case when attempts >= max_attempts then now() end,
           payload   = case when attempts >= max_attempts then payload - 'code' else payload end
     where id = p_id;
  end if;
end $$;

-- Dispatcher-only: never callable by app users.
revoke execute on function public.claim_outbox(int) from public, anon, authenticated;
revoke execute on function public.complete_outbox(bigint, boolean, text[], text) from public, anon, authenticated;
grant  execute on function public.claim_outbox(int) to service_role;
grant  execute on function public.complete_outbox(bigint, boolean, text[], text) to service_role;

-- ---------- wake the dispatcher ----------
create or replace function private.wake_dispatcher() returns void
language plpgsql security definer set search_path = public as $$
declare v_url text; v_secret text;
begin
  select decrypted_secret into v_url    from vault.decrypted_secrets where name = 'project_url';
  select decrypted_secret into v_secret from vault.decrypted_secrets where name = 'dispatch_secret';
  if v_url is null or v_secret is null then return; end if;   -- not configured yet: cron will retry
  perform net.http_post(
    url     := v_url || '/functions/v1/notify-dispatch',
    headers := jsonb_build_object('Content-Type','application/json','x-dispatch-secret', v_secret),
    body    := '{}'::jsonb,
    timeout_milliseconds := 5000);
end $$;

create or replace function private.outbox_after_insert() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  perform private.wake_dispatcher();
  return null;
end $$;

-- Statement-level: one HTTP call per insert batch, not per row.
create trigger outbox_wake after insert on public.notification_outbox
  for each statement execute function private.outbox_after_insert();

-- Safety net: retries and anything missed.
-- Only fires the HTTP call when something is actually pending.
select cron.schedule('notify-dispatch-sweep', '* * * * *', $$
  select private.wake_dispatcher()
  where exists (select 1 from public.notification_outbox where sent_at is null and failed_at is null)
$$);
