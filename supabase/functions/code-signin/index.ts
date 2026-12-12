// code-signin — exchange a CSL-issued 6-digit code for a Supabase session.
// Stand-in for SMS OTP while Termii is blocked; SMS login keeps working
// alongside it. Deploy with verify_jwt = false (callers are signed out).
//
// Flow: redeem_signin_code (service role, burns the code, counts attempts)
// → find or create the phone user → set a random throwaway password →
// signInWithPassword → rotate the password again → return the session.
// The password never leaves this function and is invalid once we return.

import { createClient } from "npm:@supabase/supabase-js@2";

const URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const ANON = Deno.env.get("SUPABASE_ANON_KEY")!;

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });

const MESSAGES: Record<string, string> = {
  invalid: "Enter your mobile number and the 6-digit code.",
  no_code: "No active code for this number. Ask the CSL for a new one (codes last 10 minutes).",
  wrong: "That code is wrong. Check it with the CSL and try again.",
  locked: "Too many wrong tries. Ask the CSL for a new code.",
};

const randomPassword = () => {
  const b = new Uint8Array(32);
  crypto.getRandomValues(b);
  return btoa(String.fromCharCode(...b));
};

const opts = { auth: { persistSession: false, autoRefreshToken: false } };

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json(405, { error: "POST only" });

  let phone: unknown, code: unknown;
  try { ({ phone, code } = await req.json()); } catch { return json(400, { error: MESSAGES.invalid }); }
  if (typeof phone !== "string" || typeof code !== "string") return json(400, { error: MESSAGES.invalid });

  const admin = createClient(URL, SERVICE, opts);
  const { data: r, error: rErr } = await admin.rpc("redeem_signin_code", { p_phone: phone, p_code: code.trim() });
  if (rErr) { console.error("redeem", rErr); return json(500, { error: "Sign-in is unavailable. Try again shortly." }); }
  const res = r as { ok: boolean; reason?: string; phone?: string; user_id?: string | null };
  if (!res.ok) return json(res.reason === "invalid" ? 400 : 401, { error: MESSAGES[res.reason ?? "wrong"] ?? MESSAGES.wrong });

  const e164 = "+" + res.phone;
  let uid = res.user_id ?? null;
  const pw = randomPassword();

  if (!uid) {
    const { data, error } = await admin.auth.admin.createUser({ phone: e164, phone_confirm: true, password: pw });
    if (error || !data.user) { console.error("createUser", error); return json(500, { error: "Could not create your account. Ask the CSL." }); }
    uid = data.user.id;
  } else {
    const { error } = await admin.auth.admin.updateUserById(uid, { password: pw, phone_confirm: true });
    if (error) { console.error("updateUser", error); return json(500, { error: "Sign-in failed. Ask the CSL for a new code." }); }
  }

  const anon = createClient(URL, ANON, opts);
  const { data: s, error: sErr } = await anon.auth.signInWithPassword({ phone: e164, password: pw });

  // Rotate regardless of outcome so the throwaway password is dead.
  await admin.auth.admin.updateUserById(uid, { password: randomPassword() }).catch((e) => console.error("rotate", e));

  if (sErr || !s.session) { console.error("signIn", sErr); return json(500, { error: "Sign-in failed. Ask the CSL for a new code." }); }
  return json(200, { access_token: s.session.access_token, refresh_token: s.session.refresh_token });
});
