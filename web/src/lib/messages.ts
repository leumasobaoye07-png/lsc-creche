import { useCallback, useEffect, useState } from "react";
import { supabase } from "./supabase";
import { compress } from "./photos";
import { shortName } from "./greeting";
import type { Role } from "./types";

export const CRECHE_NAME = "Emerging Seed Creche";

export interface Msg { id: string; family_id: string; from_creche: boolean; sender_id: string; body: string | null; image_path: string | null; created_at: string }
export interface Sender { user_id: string; full_name: string; role: Role }
export interface ThreadRow {
  family_id: string; family_name: string; parents: string | null; children: string | null;
  last_body: string | null; last_has_image: boolean; last_from_creche: boolean; last_at: string; unread: number;
}
export interface FamilyRow { family_id: string; family_name: string; parents: string | null; children: string | null }

/** "CSL Blessing", "Admin Samuel"; no double titles ("Aunty Blessing" stays). */
export function staffLabel(s?: Sender): string {
  if (!s) return "Crèche staff";
  const n = shortName(s.full_name);
  if (/\s/.test(n)) return n;
  const t = s.role === "csl" ? "CSL" : s.role === "deputy_csl" ? "Deputy CSL" : s.role === "admin" ? "Admin" : "";
  return `${t} ${n}`.trim();
}

/** Max 1280px JPEG, then into the private messages bucket. Returns the storage path. */
export async function uploadMessageImage(familyId: string, file: File): Promise<string> {
  const path = `${familyId}/${crypto.randomUUID()}.jpg`;
  const blob = await compress(file, 1280);
  const { error } = await supabase.storage.from("messages").upload(path, blob, { contentType: "image/jpeg", upsert: false });
  if (error) throw error;
  return path;
}

const cache = new Map<string, { url: string; exp: number }>();
export async function messageImageUrl(path: string): Promise<string | null> {
  const hit = cache.get(path);
  if (hit && hit.exp > Date.now()) return hit.url;
  const { data, error } = await supabase.storage.from("messages").createSignedUrl(path, 3600);
  if (error || !data) return null;
  cache.set(path, { url: data.signedUrl, exp: Date.now() + 3_300_000 });
  return data.signedUrl;
}

/** Unread messages: 'parent' = from the crèche to my family; 'creche' = from parents (CSL/admin). */
export function useMessageUnread(side: "parent" | "creche", enabled = true): [number, () => void] {
  const [n, setN] = useState(0);
  const load = useCallback(async () => {
    if (!enabled) return;
    const { data } = await supabase.rpc("my_message_unread", { p_side: side });
    setN(typeof data === "number" ? data : 0);
  }, [side, enabled]);
  useEffect(() => {
    if (!enabled) return;
    load();
    const t = setInterval(load, 45_000);
    const v = () => { if (!document.hidden) load(); };
    document.addEventListener("visibilitychange", v);
    navigator.serviceWorker?.addEventListener?.("message", load);
    const ch = supabase.channel(`msg-unread-${side}`).on("postgres_changes", { event: "INSERT", schema: "public", table: "messages" }, () => load()).subscribe();
    return () => { clearInterval(t); document.removeEventListener("visibilitychange", v); navigator.serviceWorker?.removeEventListener?.("message", load); supabase.removeChannel(ch); };
  }, [load, side, enabled]);
  return [n, load];
}
