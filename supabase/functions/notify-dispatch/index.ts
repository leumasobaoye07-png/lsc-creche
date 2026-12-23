// notify-dispatch — drains public.notification_outbox.
// Push first (Web Push / VAPID), SMS via Termii as fallback or forced for
// security events. Deploy with: supabase functions deploy notify-dispatch --no-verify-jwt
// Auth is the shared x-dispatch-secret header, not a user JWT.
//
// Secrets (supabase secrets set ...):
//   DISPATCH_SECRET, TERMII_API_KEY, TERMII_BASE_URL (from Termii dashboard),
//   TERMII_SENDER_ID, VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY, VAPID_SUBJECT (mailto:...),
//   CSL_PHONE, BRAND (optional, default "Emerging Seed Creche")
// SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are injected by the platform.

import { createClient } from "npm:@supabase/supabase-js@2";
import webpush from "npm:web-push@3.6.7";
import { normalizeNg, type OutboxRow, render, route } from "./lib.ts";
import { sendTermiiSms as sendSms } from "../_shared/termii.ts";

const env = (k: string, fallback?: string) => {
  const v = Deno.env.get(k) ?? fallback;
  if (v === undefined || v === "") throw new Error(`missing env ${k}`);
  return v;
};

const db = createClient(env("SUPABASE_URL"), env("SUPABASE_SERVICE_ROLE_KEY"), {
  auth: { persistSession: false },
});

// Lazy: the function must boot before secrets are set, and report clearly.
let configured: { brand: string; csl: string } | null = null;
// VAPID keys: Vault (public.dispatch_vapid, service role only) wins over env,
// so keys can be rotated without touching function secrets.
async function config() {
  if (configured) return configured;
  const { data } = await db.rpc("dispatch_vapid");
  const v = (data as { public_key: string | null; private_key: string | null }[] | null)?.[0];
  webpush.setVapidDetails(Deno.env.get("VAPID_SUBJECT") || "mailto:admin@lsc-creche.app",
    v?.public_key || env("VAPID_PUBLIC_KEY"), v?.private_key || env("VAPID_PRIVATE_KEY"));
  // SMS is optional: without Termii, rows are push + in-app inbox only.
  configured = { brand: env("BRAND", "Emerging Seed Creche"), csl: Deno.env.get("CSL_PHONE") ?? "the crèche" };
  return configured;
}

function timingSafeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let r = 0;
  for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return r === 0;
}

/** Returns number of devices that accepted the push. Prunes dead subscriptions. */
async function sendPush(userId: string, msg: { title: string; body: string; url: string; urgent?: boolean }, tag: string) {
  const { data: subs, error } = await db.from("push_subscriptions")
    .select("id, endpoint, p256dh, auth").eq("user_id", userId);
  if (error) throw error;
  let ok = 0;
  await Promise.all((subs ?? []).map(async (s) => {
    try {
      await webpush.sendNotification(
        { endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } },
        JSON.stringify({ title: msg.title, body: msg.body, url: msg.url, urgent: !!msg.urgent, tag }),
        { TTL: 3600, urgency: "high" },
      );
      ok++;
      await db.from("push_subscriptions").update({ last_ok_at: new Date().toISOString() }).eq("id", s.id);
    } catch (e) {
      const code = (e as { statusCode?: number }).statusCode;
      if (code === 404 || code === 410) await db.from("push_subscriptions").delete().eq("id", s.id);
    }
  }));
  return ok;
}

async function childNameFor(row: OutboxRow): Promise<string | null> {
  const aid = row.payload?.attendance_id;
  if (typeof aid !== "string") return null;
  const { data } = await db.from("attendance").select("children(full_name)").eq("id", aid).maybeSingle();
  // deno-lint-ignore no-explicit-any
  return (data as any)?.children?.full_name ?? null;
}

async function phoneFor(row: OutboxRow): Promise<string | null> {
  if (row.to_phone) return normalizeNg(row.to_phone);
  if (!row.to_user_id) return null;
  const { data } = await db.from("app_users").select("phone").eq("user_id", row.to_user_id).maybeSingle();
  return normalizeNg(data?.phone);
}

async function deliver(row: OutboxRow): Promise<string[]> {
  const r = route(row);
  const { brand, csl } = await config();
  const msg = render(row, { childName: await childNameFor(row), cslPhone: csl, brand });
  const via: string[] = [];

  let pushed = 0;
  if (r.push && row.to_user_id) {
    pushed = await sendPush(row.to_user_id, msg, `${row.kind}:${row.payload?.attendance_id ?? row.id}`);
    if (pushed > 0) via.push(`push:${pushed}`);
  }

  if (r.sms === "always" || (r.sms === "fallback" && pushed === 0)) {
    try {
      const phone = await phoneFor(row);
      if (!phone) throw new Error("no valid phone for SMS");
      await sendSms(phone, msg.sms);
      via.push("sms");
    } catch (e) {
      // Push already reached the device: don't retry the row (that would re-push).
      if (pushed === 0) throw e;
      via.push(`sms_failed:${(e instanceof Error ? e.message : String(e)).slice(0, 80)}`);
    }
  }

  // No device subscribed: the row is still in the user's in-app inbox, so don't retry.
  if (via.length === 0) { if (row.to_user_id) return ["inbox"]; throw new Error("nothing delivered"); }
  return via;
}

Deno.serve(async (req) => {
  if (req.method !== "POST") return new Response("method not allowed", { status: 405 });
  const secret = Deno.env.get("DISPATCH_SECRET") ?? "";
  if (!secret || !timingSafeEqual(req.headers.get("x-dispatch-secret") ?? "", secret)) {
    return new Response("forbidden", { status: 403 });
  }

  try { await config(); } catch (e) {
    // Leave rows queued; cron retries every minute once secrets exist.
    return Response.json({ error: "not configured", detail: (e as Error).message }, { status: 503 });
  }

  const { data: rows, error } = await db.rpc("claim_outbox", { p_limit: 25 });
  if (error) return new Response(JSON.stringify({ error: error.message }), { status: 500 });

  const results = await Promise.all((rows as OutboxRow[]).map(async (row) => {
    try {
      const via = await deliver(row);
      await db.rpc("complete_outbox", { p_id: row.id, p_ok: true, p_via: via });
      return { id: row.id, ok: true, via };
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      await db.rpc("complete_outbox", { p_id: row.id, p_ok: false, p_error: msg });
      return { id: row.id, ok: false, error: msg };
    }
  }));

  // Never echo payloads (may contain one-time codes).
  return Response.json({ processed: results.length, failed: results.filter((r) => !r.ok).length });
});
