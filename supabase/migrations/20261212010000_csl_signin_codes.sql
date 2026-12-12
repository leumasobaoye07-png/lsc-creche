-- =====================================================================
-- CSL-issued sign-in codes: stand-in for SMS OTP while Termii is blocked.
-- The CSL (or deputy / admin) issues a one-time 6-digit code for a phone
-- number from the staff app and reads it to the parent in person or on a
-- call. The code-signin edge function redeems it (service role only) and
-- mints a normal Supabase session. SMS OTP is untouched, so when Termii is
-- live both routes keep working.
-- =====================================================================

create table private.signin_codes (
  id          bigint generated always as identity primary key,
  phone       text not null,                 -- 234XXXXXXXXXX
  salt        bytea not null,
  code_hash   bytea not null,                -- sha256(salt || code)
  issued_by   uuid not null references auth.users(id),
  created_at  timestamptz not null default now(),
  expires_at  timestamptz not null,
  attempts    int not null default 0,
  used_at     timestamptz,
  revoked_at  timestamptz
);
create index signin_codes_live on private.signin_codes(phone, id desc) where used_at is null and revoked_at is null;
create index signin_codes_issuer on private.signin_codes(issued_by, created_at desc);
revoke all on private.signin_codes from public, anon, authenticated;

create or replace function private.normalize_ng(raw text) returns text
language plpgsql immutable set search_path = pg_catalog as $$
declare d text := regexp_replace(coalesce(raw, ''), '\D', '', 'g');
begin
  if d like '00%' then d := substr(d, 3); end if;
  if d like '0%' and length(d) = 11 then d := '234' || substr(d, 2); end if;
  if length(d) = 10 and d ~ '^[789]' then d := '234' || d; end if;
  return case when d ~ '^234[789]\d{9}$' then d end;
end $$;

-- Staff: issue a code. Returns { code, expires_at, phone, existing_name, existing_role }.
create or replace function public.issue_signin_code(p_phone text) returns jsonb
language plpgsql volatile security definer set search_path = public, extensions as $$
declare
  me     public.app_role := public.my_role();
  ph     text := private.normalize_ng(p_phone);
  tgt    public.app_users;
  code   text;
  s      bytea := gen_random_bytes(16);
  exp    timestamptz := now() + interval '10 minutes';
  issuer text;
begin
  if me is null or me not in ('csl', 'deputy_csl', 'admin') then
    raise exception 'forbidden: only the CSL, deputy CSL or an admin can issue sign-in codes';
  end if;
  if ph is null then raise exception 'Enter a valid Nigerian mobile number'; end if;

  select * into tgt from public.app_users where phone = ph or phone = '+' || ph limit 1;
  if found and not tgt.active then raise exception 'That account is deactivated'; end if;
  -- A CSL must not be able to sign in as staff or an admin.
  if found and tgt.role <> 'parent' and me <> 'admin' then
    raise exception 'forbidden: only an admin can issue codes for staff accounts';
  end if;

  if (select count(*) from private.signin_codes
      where issued_by = auth.uid() and created_at > now() - interval '1 hour') >= 20 then
    raise exception 'Too many codes issued in the last hour. Try again later.';
  end if;

  -- One live code per phone.
  update private.signin_codes set revoked_at = now()
   where phone = ph and used_at is null and revoked_at is null;

  code := lpad(((('x' || lpad(encode(gen_random_bytes(4), 'hex'), 16, '0'))::bit(64)::bigint) % 1000000)::text, 6, '0');
  insert into private.signin_codes(phone, salt, code_hash, issued_by, expires_at)
  values (ph, s, digest(s || convert_to(code, 'UTF8'), 'sha256'), auth.uid(), exp);

  select full_name into issuer from public.app_users where user_id = auth.uid();
  insert into public.audit_log(actor_id, action, entity, entity_id, after)
  values (auth.uid(), 'signin_code_issued', 'signin_codes', ph, jsonb_build_object('expires_at', exp));

  -- Tell an existing account holder, so a code they did not ask for is visible.
  if tgt.user_id is not null and tgt.user_id <> auth.uid() then
    perform private.notify('signin_code_issued', tgt.user_id, null, 'push',
      jsonb_build_object('by', issuer, 'at', now()));
  end if;

  return jsonb_build_object('code', code, 'expires_at', exp, 'phone', ph,
    'existing_name', tgt.full_name, 'existing_role', tgt.role);
end $$;

-- Edge function only (service role): check and burn a code.
-- Returns { ok, reason?, user_id? }. Never raises on a wrong code, so the
-- attempt counter is committed.
create or replace function public.redeem_signin_code(p_phone text, p_code text) returns jsonb
language plpgsql volatile security definer set search_path = public, extensions as $$
declare
  ph  text := private.normalize_ng(p_phone);
  r   private.signin_codes;
  uid uuid;
begin
  if ph is null or p_code !~ '^\d{6}$' then return jsonb_build_object('ok', false, 'reason', 'invalid'); end if;

  select * into r from private.signin_codes
   where phone = ph and used_at is null and revoked_at is null and expires_at > now()
   order by id desc limit 1 for update;
  if not found then return jsonb_build_object('ok', false, 'reason', 'no_code'); end if;

  if digest(r.salt || convert_to(p_code, 'UTF8'), 'sha256') <> r.code_hash then
    update private.signin_codes
       set attempts = attempts + 1,
           revoked_at = case when attempts + 1 >= 5 then now() end
     where id = r.id;
    return jsonb_build_object('ok', false, 'reason', case when r.attempts + 1 >= 5 then 'locked' else 'wrong' end);
  end if;

  update private.signin_codes set used_at = now() where id = r.id;
  select id into uid from auth.users where phone = ph or phone = '+' || ph limit 1;
  insert into public.audit_log(actor_id, action, entity, entity_id, after)
  values (uid, 'signin_code_redeemed', 'signin_codes', ph, jsonb_build_object('issued_by', r.issued_by));
  return jsonb_build_object('ok', true, 'phone', ph, 'user_id', uid);
end $$;

revoke all on function private.normalize_ng(text) from public, anon, authenticated;
revoke all on function public.issue_signin_code(text) from public, anon;
grant execute on function public.issue_signin_code(text) to authenticated;
revoke all on function public.redeem_signin_code(text, text) from public, anon, authenticated;
grant execute on function public.redeem_signin_code(text, text) to service_role;
