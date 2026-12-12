import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from "react";
import type { Session } from "@supabase/supabase-js";
import { supabase } from "./supabase";
import type { AppUser } from "./types";
import { lock } from "./pin";

interface Ctx {
  session: Session | null;
  profile: AppUser | null;
  familyId: string | null;
  loading: boolean;
  refresh: () => Promise<void>;
  signOut: () => Promise<void>;
}
const AuthCtx = createContext<Ctx>(null as unknown as Ctx);
export const useAuth = () => useContext(AuthCtx);
export async function signOutNow() { lock(); await supabase.auth.signOut(); }

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [profile, setProfile] = useState<AppUser | null>(null);
  const [familyId, setFamilyId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async (s: Session | null) => {
    if (!s) { setProfile(null); setFamilyId(null); setLoading(false); return; }
    const uid = s.user.id;
    const [{ data: p }, { data: m }] = await Promise.all([
      supabase.from("app_users").select("*").eq("user_id", uid).maybeSingle(),
      supabase.from("family_members").select("family_id").eq("user_id", uid).maybeSingle(),
    ]);
    setProfile((p as AppUser) ?? null);
    setFamilyId(m?.family_id ?? null);
    setLoading(false);
  }, []);

  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => { setSession(data.session); load(data.session); });
    const { data: sub } = supabase.auth.onAuthStateChange((evt, s) => {
      setSession(s);
      if (evt === "SIGNED_IN" || evt === "SIGNED_OUT" || evt === "USER_UPDATED") { setLoading(true); setTimeout(() => load(s), 0); }  // never await supabase inside this callback
    });
    return () => sub.subscription.unsubscribe();
  }, [load]);

  const refresh = useCallback(async () => { await load(session); }, [load, session]);
  const signOut = useCallback(async () => { lock(); await supabase.auth.signOut(); }, []);

  return <AuthCtx.Provider value={{ session, profile, familyId, loading, refresh, signOut }}>{children}</AuthCtx.Provider>;
}
