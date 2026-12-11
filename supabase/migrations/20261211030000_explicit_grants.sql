-- =====================================================================
-- LSC Crèche — explicit API grants (project created with automatic
-- table grants OFF). Least privilege: anon gets nothing but ping().
-- RLS still decides which ROWS each user sees; these decide which
-- OPERATIONS are possible at all.
-- =====================================================================

grant usage on schema public to anon, authenticated, service_role;

-- Nothing for anon on tables. Explicitly revoke in case defaults exist.
revoke all on all tables in schema public from anon;

-- authenticated: only the operations the app performs.
grant select, update                 on public.app_users          to authenticated;
grant select, update                 on public.families           to authenticated;
grant select                         on public.family_members     to authenticated;
grant select, insert, update         on public.children           to authenticated;
grant select, update                 on public.collectors         to authenticated;
grant select                         on public.sessions           to authenticated;
grant select                         on public.attendance         to authenticated;
grant select                         on public.pickup_tokens      to authenticated;
grant select                         on public.release_attempts   to authenticated;
grant select, insert, update         on public.collector_requests to authenticated;
grant select, insert, update, delete on public.form_templates     to authenticated;
grant select, insert                 on public.incident_reports   to authenticated;
grant select                         on public.audit_log          to authenticated;
grant select, insert, update, delete on public.push_subscriptions to authenticated;
-- notification_outbox: no grant (service role only).

-- service_role (edge functions): full table access; still never exposed to clients.
grant all on all tables    in schema public to service_role;
grant all on all sequences in schema public to service_role;

-- Keepalive endpoint for the GitHub Action (touches no user data).
create or replace function public.ping() returns text
language sql stable as $$ select 'ok'::text $$;
revoke execute on function public.ping() from public;
grant execute on function public.ping() to anon, authenticated;
