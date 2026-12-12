import { FunctionsHttpError } from "@supabase/supabase-js";
import { supabase } from "./supabase";

/** Supabase Auth test numbers (demo accounts): 0800 000 00xx. Verified by Supabase's fixed test OTP. */
export const isTestNumber = (n: string) => /^23480000000\d\d$/.test(n);

/** Exchange a CSL-issued code for a session. Returns an error message or null. */
export async function signInWithCslCode(phone: string, code: string): Promise<string | null> {
  const { data, error } = await supabase.functions.invoke("code-signin", { body: { phone, code } });
  if (error) {
    if (error instanceof FunctionsHttpError) {
      const body = await error.context.json().catch(() => null);
      return body?.error ?? "Sign-in failed. Try again.";
    }
    return "Can't reach the server. Check your connection and try again.";
  }
  const { access_token, refresh_token } = data as { access_token: string; refresh_token: string };
  const { error: sErr } = await supabase.auth.setSession({ access_token, refresh_token });
  return sErr ? sErr.message : null;
}
