// auth-sms-hook — Supabase Auth "Send SMS" hook → Termii.
// Dashboard: Authentication → Hooks → Send SMS → HTTPS → this function's URL.
// Copy the generated secret into SEND_SMS_HOOK_SECRET (format "v1,whsec_...").
// Deploy: supabase functions deploy auth-sms-hook --no-verify-jwt

import { Webhook } from "npm:standardwebhooks@1.0.0";
import { sendTermiiSms } from "../_shared/termii.ts";

function normalizeNg(raw: string | null | undefined): string | null {
  if (!raw) return null;
  let d = raw.replace(/[^\d]/g, "");
  if (d.startsWith("00")) d = d.slice(2);
  if (d.startsWith("0") && d.length === 11) d = "234" + d.slice(1);
  if (d.length === 10 && /^[789]/.test(d)) d = "234" + d;
  return /^234[789]\d{9}$/.test(d) ? d : null;
}

// Demo/test accounts (Supabase Auth "Test Phone Numbers"). 0800 is a toll-free
// range, never a real mobile, so skipping the SMS here cannot affect a parent.
// Remove the test numbers in Auth settings before launch.
const TEST_NUMBER = /^23480000000\d\d$/;

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

Deno.serve(async (req) => {
  const secret = (Deno.env.get("SEND_SMS_HOOK_SECRET") ?? "").replace("v1,whsec_", "");
  if (!secret) return json(503, { error: { http_code: 503, message: "SMS hook not configured" } });
  const payload = await req.text();
  let user: { phone?: string }, sms: { otp?: string };
  try {
    ({ user, sms } = new Webhook(secret).verify(payload, Object.fromEntries(req.headers)) as {
      user: { phone?: string }; sms: { otp?: string };
    });
  } catch {
    return json(401, { error: { http_code: 401, message: "invalid signature" } });
  }

  const to = normalizeNg(user.phone);
  if (!to) return json(400, { error: { http_code: 400, message: "Only Nigerian mobile numbers are supported" } });
  if (TEST_NUMBER.test(to)) return json(200, {});
  if (!sms.otp || !/^\d{6}$/.test(sms.otp)) return json(400, { error: { http_code: 400, message: "bad otp" } });

  try {
    await sendTermiiSms(to, `${sms.otp} is your Emerging Seed Creche login code. Do not share it with anyone, including staff.`);
    return json(200, {});
  } catch (e) {
    return json(502, { error: { http_code: 502, message: `SMS send failed: ${e instanceof Error ? e.message : e}` } });
  }
});
