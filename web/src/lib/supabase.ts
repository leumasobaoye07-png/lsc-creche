import { createClient } from "@supabase/supabase-js";

const url = import.meta.env.VITE_SUPABASE_URL as string | undefined;
const key = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY as string | undefined;
if (!url || !key) throw new Error("Missing VITE_SUPABASE_URL / VITE_SUPABASE_PUBLISHABLE_KEY");

export const supabase = createClient(url, key, {
  auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: false },
});

/** Turn a Postgres/RPC error into a message a parent or staff member can read. */
export function errMsg(e: unknown): string {
  const m = (e as { message?: string })?.message ?? String(e);
  // Server messages still say "collector"; people see "pickup person".
  return m.replace(/^.*?ERROR:\s*/i, "")
    .replace(/\bcollectors\b/g, "pickup people").replace(/\bCollectors\b/g, "Pickup people")
    .replace(/\bcollector\b/g, "pickup person").replace(/\bCollector\b/g, "Pickup person");
}
