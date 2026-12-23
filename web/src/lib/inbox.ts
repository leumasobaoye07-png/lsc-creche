import { useCallback, useEffect, useState } from "react";
import { supabase } from "./supabase";
import { time } from "./format";
import { babyFirst } from "./names";

export interface Note { id: number; kind: string; payload: Record<string, unknown>; created_at: string; read_at: string | null }

// Samuel's rule: always "Baby <first name>", same as the push.
const first = (s: unknown) => (typeof s === "string" && s.trim() ? babyFirst(s) : "Your child");

/** Mirrors notify-dispatch render() so the inbox reads like the push. */
export function renderNote(n: Note): { title: string; body: string; icon: string; color: string; to: string } {
  const p = n.payload ?? {};
  const c = first(p.child);
  const t = time((p.at as string) ?? n.created_at);
  switch (n.kind) {
    case "check_in": return { title: `${c} checked in`, body: `Checked in at ${t}.`, icon: "login", color: "#34c759", to: `/pickup/${p.attendance_id ?? ""}` };
    case "check_out": return { title: `${c} was collected`, body: `By ${p.collector ?? "an authorised pickup person"} at ${t}${p.fallback ? " (CSL-verified)" : ""}.`, icon: "logout", color: "#007aff", to: "/" };
    case "release_locked": return { title: `Pickup locked for ${c}`, body: `${p.reason === "verse" ? `${p.collector ?? "A pickup person"}'s verse did not match` : "5 failed attempts"}. The CSL will call you.`, icon: "lock", color: "#ff3b30", to: "/" };
    case "collector_arrived": return { title: `${p.collector ?? "A pickup person"} is collecting ${c}`, body: Array.isArray(p.features) && p.features.length ? `Described as ${(p.features as string[]).join(", ").toLowerCase()}. Not them? Tap to stop.` : `Verse confirmed at ${t}. Not expected? Tap to stop it.`, icon: "people", color: "#ff9500", to: `/pickup-alert/${p.attendance_id ?? ""}` };
    case "pickup_alert": return { title: `Pickup locked: ${c}`, body: `${p.reason === "stopped" ? `${p.by ?? "The parent"} tapped Stop on ${p.collector ?? "a pickup person"}` : `${p.collector ?? "A pickup person"}'s verse did not match`}. Go to the door.`, icon: "lock", color: "#ff3b30", to: `/staff/release/${p.attendance_id ?? ""}` };
    case "collector_approved": return { title: "Pickup person approved", body: `${p.name} can now pick up. Send them today's verse from Pickup people.`, icon: "people", color: "#34c759", to: "/pickup-people" };
    case "collector_rejected": return { title: "Pickup person request declined", body: `${p.name} was not approved.${p.note ? ` ${p.note}` : ""}`, icon: "people", color: "#ff9500", to: "/pickup-people" };
    case "incident": return { title: `${p.form ?? "Report"}: ${c}`, body: "Please read and acknowledge it.", icon: "doc", color: "#ff3b30", to: "/reports" };
    case "health_note": return { title: `${p.kind === "medication" ? "Medication given" : "Health note"} · ${c}`, body: `${t}${p.note ? ` · ${p.note}` : ""}`, icon: p.kind === "medication" ? "pill" : "thermo", color: "#ff2d55", to: "/" };
    case "milestone": return p.status === "close"
      ? { title: `${c} is very close to ${p.close_text ?? "a new milestone"}!`, body: "Watch for it at home. Tap to record the date when you see it.", icon: "sparkle", color: "#af52de", to: `/milestones?c=${p.child_id ?? ""}` }
      : { title: `${p.label ?? "New milestone"}: ${c}`, body: p.where === "home" ? `${p.by ?? "A parent"} saw it at home.` : "Seen at crèche.", icon: "sparkle", color: "#af52de", to: `/milestones?c=${p.child_id ?? ""}` };
    case "announcement": return { title: String(p.title ?? "Announcement"), body: String(p.preview ?? ""), icon: "megaphone", color: "#5856d6", to: `/inbox?a=${p.announcement_id ?? ""}` };
    case "message": return { title: "Emerging Seed Creche", body: String(p.preview ?? "New message"), icon: "chat", color: "#007aff", to: "/messages" };
    case "message_parent": return { title: `Message from ${p.from ?? "a parent"}`, body: String(p.preview ?? ""), icon: "chat", color: "#007aff", to: `/staff/messages/${p.family_id ?? ""}` };
    case "staff_request": return { title: "Staff sign-up waiting", body: `${p.name ?? "Someone"} asked for staff access.`, icon: "people", color: "#5856d6", to: "/staff/admin" };
    case "staff_approved": return { title: "Staff access approved", body: "Open the app to start.", icon: "check", color: "#34c759", to: "/staff" };
    case "staff_declined": return { title: "Staff request declined", body: "Speak to the crèche admin if this is a mistake.", icon: "x", color: "#ff3b30", to: "/" };
    case "signin_code_issued": return { title: "Sign-in code issued", body: `${p.by ?? "The CSL"} issued a sign-in code for your number at ${t}. Not you? Tell the CSL.`, icon: "key", color: "#ff9500", to: "/inbox" };
    default: return { title: "Emerging Seed Creche", body: "You have an update.", icon: "bell", color: "#8e8e93", to: "/" };
  }
}

export function useUnread(enabled: boolean): [number, () => void] {
  const [n, setN] = useState(0);
  const load = useCallback(async () => {
    if (!enabled) return;
    const { data } = await supabase.rpc("my_unread_count");
    setN(typeof data === "number" ? data : 0);
  }, [enabled]);
  useEffect(() => {
    load();
    const t = setInterval(load, 45_000);
    const v = () => { if (!document.hidden) load(); };
    document.addEventListener("visibilitychange", v);
    navigator.serviceWorker?.addEventListener?.("message", load);
    return () => { clearInterval(t); document.removeEventListener("visibilitychange", v); navigator.serviceWorker?.removeEventListener?.("message", load); };
  }, [load]);
  return [n, load];
}
