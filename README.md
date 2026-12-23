# Emerging Seed Creche

Parent + staff PWA for safe check-in, pickup and alerts. React + Supabase + Vercel.

## What's in here

| Path | What |
|---|---|
| `supabase/migrations/…000000_creche_core.sql` | Schema, RLS, TOTP pickup, release/fallback, approvals, audit |
| `supabase/migrations/…010000_notify_dispatch.sql` | Push subscriptions, outbox claim/complete, trigger + cron |
| `supabase/migrations/…020000_frontend_support.sql` | Verified-phone profiles, admin roles, door roster, realtime |
| `supabase/functions/notify-dispatch` | Push first, Termii SMS fallback/forced for security events |
| `supabase/functions/auth-sms-hook` | Supabase login OTP → Termii |
| `web/` | The PWA (parent app at `/`, staff/CSL door app at `/staff`) |

## Deploy (one time)

1. **Supabase project** (Pro plan — daily backups for child records). Then:
   ```bash
   supabase link --project-ref <ref>
   supabase db push
   ```
2. **Vault secrets** (SQL editor):
   ```sql
   select vault.create_secret('https://<ref>.supabase.co','project_url');
   select vault.create_secret('<random 48+ chars>','dispatch_secret');
   ```
3. **VAPID keys**: `npx web-push generate-vapid-keys`
4. **Function secrets**:
   ```bash
   supabase secrets set DISPATCH_SECRET=<same as vault> TERMII_API_KEY=... TERMII_BASE_URL=<from Termii dashboard> \
     TERMII_SENDER_ID=<approved sender ID> VAPID_PUBLIC_KEY=... VAPID_PRIVATE_KEY=... \
     VAPID_SUBJECT=mailto:<you> CSL_PHONE=<CSL number> SEND_SMS_HOOK_SECRET=<from step 6>
   supabase functions deploy notify-dispatch --no-verify-jwt
   supabase functions deploy auth-sms-hook --no-verify-jwt
   ```
5. **Auth → Providers → Phone**: enable phone sign-in.
6. **Auth → Hooks → Send SMS**: HTTPS → `https://<ref>.supabase.co/functions/v1/auth-sms-hook`. Copy the generated secret into `SEND_SMS_HOOK_SECRET` and redeploy the hook.
7. **Web app** (Vercel, root directory `web/`): set `VITE_SUPABASE_URL`, `VITE_SUPABASE_PUBLISHABLE_KEY`, `VITE_VAPID_PUBLIC_KEY`. Build `npm run build`, output `dist`.
8. **First admin**: sign in once on the app, choose "I'm crèche staff", then in SQL:
   ```sql
   update public.app_users set role = 'admin' where phone = '234XXXXXXXXXX';
   ```
   Promote the CSL, deputy and staff from **Staff → Admin**.

## Pickup model (read before training staff)

- Guardians show a **rotating QR + 6-digit code** (changes every 30 s) from the PIN-locked app.
- Approved alternate collectors get a **one-time SMS code**, valid for that day only.
- Release needs: valid code **+** authorised collector **+** staff photo match (**+** ID check for non-guardians).
- 5 failed attempts lock that child's release → **CSL/deputy fallback only** (photo + ID + live call to guardian + written reason). Every attempt is logged.
- Door tablet must be online to release. Offline → CSL fallback.

## Backups + keepalive (free plan)

`.github/workflows/db-backup.yml` pings the project every 3 days (free projects pause after 7 idle days) and makes an **encrypted** dump every Sunday, kept 90 days as a workflow artifact. Plaintext never leaves the runner.

**One-time setup (church holds the key, not the developer):**
1. On the pastor's computer: `age-keygen -o lsc-creche-backup.key` — prints a public key `age1…`.
2. Store `lsc-creche-backup.key` offline (USB in the church safe + a second copy). **Lose it = backups are useless.**
3. Push this repo to a **private** GitHub repo. Add secrets: `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_DB_URL` (Project → Connect → **Session pooler**), `BACKUP_AGE_PUBLIC_KEY` (the `age1…` line).
4. Actions → db-keepalive-and-backup → **Run workflow** once to prove it works.

**Restore:**
```bash
age -d -i lsc-creche-backup.key lsc-creche-YYYY-MM-DD.tar.gz.age | tar -xzf - -C restore/
psql "$TARGET_DB_URL" -f restore/roles.sql -f restore/schema.sql -c 'SET session_replication_role = replica' -f restore/data.sql
```
Photos in Storage are **not** in the dump. Upgrade to Pro before relying on this for full recovery.

## Test

```bash
cd web && npm test            # TOTP RFC 6238 vectors, QR payload, phone normalisation
cd supabase/functions/notify-dispatch && deno test lib_test.ts
```

## Known gaps (v2)

- Second guardian (co-parent) joining an existing family — currently request them as a Regular collector.
- Daily activity log (meals, naps, nappies), billing and admissions.
- Native app wrapper (Capacitor) if web push proves unreliable on iOS.
