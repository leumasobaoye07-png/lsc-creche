// admin-user — admin actions on a person: deactivate, reactivate, delete,
// change_phone (new SIM), move_family (to another existing account).
// Caller must be a signed-in, active admin (checked here with their JWT).
// verify_jwt = false because the app uses new-style publishable keys; the
// function verifies the user token itself.

import { createClient } from "npm:@supabase/supabase-js@2";

const URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });
function normalizeNg(raw: string): string | null {
  let d = raw.replace(/[^\d]/g, "");
  if (d.startsWith("00")) d = d.slice(2);
  if (d.startsWith("0") && d.length === 11) d = "234" + d.slice(1);
  if (d.length === 10 && /^[789]/.test(d)) d = "234" + d;
  return /^234[789]\d{9}$/.test(d) ? d : null;
}
const ACTIONS = ["deactivate", "reactivate", "delete", "change_phone", "move_family"];
const admin = createClient(URL, SERVICE, { auth: { persistSession: false, autoRefreshToken: false } });

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json(405, { error: "POST only" });

  const jwt = (req.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "");
  const { data: who } = await admin.auth.getUser(jwt);
  if (!who.user) return json(401, { error: "Sign in again." });
  const { data: me } = await admin.from("app_users").select("role, active").eq("user_id", who.user.id).maybeSingle();
  if (!me || me.role !== "admin" || !me.active) return json(403, { error: "Only an admin can do this." });

  let action: unknown, userId: unknown, phone: unknown, toUserId: unknown;
  try { ({ action, user_id: userId, phone, to_user_id: toUserId } = await req.json()); } catch { return json(400, { error: "Bad request" }); }
  if (typeof userId !== "string" || !ACTIONS.includes(String(action))) return json(400, { error: "Bad request" });
  if (userId === who.user.id) return json(400, { error: "You can't do this to your own account." });

  const audit = (a: string) => admin.from("audit_log").insert({ actor_id: who.user!.id, action: a, entity: "app_users", entity_id: userId });

  if (action === "deactivate") {
    const { error } = await admin.from("app_users").update({ active: false }).eq("user_id", userId);
    if (error) return json(500, { error: error.message });
    await admin.from("push_subscriptions").delete().eq("user_id", userId);
    await admin.auth.admin.updateUserById(userId, { ban_duration: "876000h" });   // kills refresh; session ends within the hour
    await audit("user_deactivated");
    return json(200, { ok: true });
  }

  if (action === "reactivate") {
    const { error } = await admin.from("app_users").update({ active: true }).eq("user_id", userId);
    if (error) return json(500, { error: error.message });
    await admin.auth.admin.updateUserById(userId, { ban_duration: "none" });
    await audit("user_reactivated");
    return json(200, { ok: true });
  }

  if (action === "change_phone") {
    const n = typeof phone === "string" ? normalizeNg(phone) : null;
    if (!n) return json(400, { error: "Enter a valid Nigerian mobile number." });
    // A sign-in that never finished sign-up (no profile) is an empty shell: remove it so the number is free.
    const { data: orphan } = await admin.rpc("admin_orphan_for_phone", { p_phone: n });
    if (orphan && orphan !== userId) {
      const { error: oErr } = await admin.auth.admin.deleteUser(orphan as string);
      if (oErr) return json(500, { error: oErr.message });
    }
    const { data: taken } = await admin.rpc("admin_phone_taken", { p_phone: n, p_except: userId });
    if (taken) return json(409, { error: "That number already has an account. Use \"Move family\" instead, or deactivate the other account first." });
    const { error } = await admin.auth.admin.updateUserById(userId, { phone: "+" + n, phone_confirm: true });
    if (error) return json(500, { error: error.message });
    const { error: e2 } = await admin.rpc("admin_change_phone_db", { p_user: userId, p_phone: n });
    if (e2) return json(500, { error: e2.message });
    await audit("phone_changed");
    return json(200, { ok: true, phone: n });
  }

  if (action === "move_family") {
    if (typeof toUserId !== "string") return json(400, { error: "Pick the account to move to." });
    const { error } = await admin.rpc("admin_move_family", { p_from: userId, p_to: toUserId });
    if (error) return json(409, { error: error.message });
    await admin.from("audit_log").insert({ actor_id: who.user.id, action: "family_moved", entity: "app_users", entity_id: userId, after: { to: toUserId } });
    return json(200, { ok: true });
  }

  // delete
  const { data: hist, error: hErr } = await admin.rpc("admin_user_history", { p_user_id: userId });
  if (hErr) return json(500, { error: hErr.message });
  if ((hist as string[]).length) {
    return json(409, { error: `Can't delete: they have ${(hist as string[]).join(", ")}. Safety records must be kept. Deactivate them instead.` });
  }
  const { error: pErr } = await admin.rpc("admin_purge_user", { p_user_id: userId });
  if (pErr) return json(500, { error: pErr.message });
  const { error: dErr } = await admin.auth.admin.deleteUser(userId);
  if (dErr) return json(500, { error: dErr.message });
  await audit("user_deleted_by_admin");
  return json(200, { ok: true });
});
