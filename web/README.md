# Emerging Seed Creche — web app (PWA)

Parent app at `/`, staff door app at `/staff`. React 19 + Vite 8 + Supabase. Installable on Android and iPhone (Add to Home Screen).

## Run
```bash
cp .env.example .env      # URL + publishable key are pre-filled; add VITE_VAPID_PUBLIC_KEY
npm install
npm run dev
npm test                  # TOTP RFC 6238 vectors, QR payload, phone normalisation
npm run build             # → dist/
```

## Vercel
Root directory `web/`, framework Vite, build `npm run build`, output `dist`.
Env vars: `VITE_SUPABASE_URL`, `VITE_SUPABASE_PUBLISHABLE_KEY`, `VITE_VAPID_PUBLIC_KEY`.
Then in Supabase → Auth → URL Configuration, set Site URL to the Vercel domain.

## Flows
- **Sign in:** phone OTP (Termii via auth-sms-hook).
- **Parent:** register family + face photo → add child (photo, allergies, NDPA consent) → app PIN → live pickup QR + 6-digit code (rotates every 30 s, computed on-device from the server-issued TOTP secret) → request new collectors (CSL approval) → read/acknowledge incident reports → turn on push.
- **Staff:** open session → check in (blocked without consent) → release by QR scan or code + photo match (+ ID check for non-guardians) → CSL fallback (photo + ID + guardian call + reason) → incident reports (Forms 6/13).
- **CSL/deputy:** approve/reject collector requests, close session.
- **Admin:** promote staff/CSL roles.

## Security notes
- PIN is local (PBKDF2, 150k iterations); 5 wrong tries wipes it and signs out. Locks after 2 min in background. Reset = sign out + SMS sign-in.
- QR payload `LSC1:<attendance>:<collector>:<code>` holds only the 30-second code.
- All authorisation lives in Postgres RPCs + RLS. The UI checkboxes are a workflow aid, not the control.
