// Activity kinds: one config drives the staff logger, the parent feed and summaries.
export type Kind = "meal" | "drink" | "nap" | "potty" | "nappy" | "mood" | "observation" | "medication" | "health";

export interface Field { key: string; label: string; type: "choice" | "text" | "number" | "time"; options?: string[]; required?: boolean; placeholder?: string }
export interface KindDef { kind: Kind; label: string; icon: string; color: string; fields: Field[]; noteRequired?: boolean; alertsParent?: boolean }

export const KINDS: KindDef[] = [
  { kind: "meal", label: "Meal", icon: "meal", color: "#ff9500", fields: [
    { key: "meal", label: "Meal", type: "choice", options: ["Breakfast", "Snack", "Lunch", "Tea"], required: true },
    { key: "amount", label: "Ate", type: "choice", options: ["All", "Most", "Some", "None"], required: true },
    { key: "food", label: "Food", type: "text", placeholder: "Jollof rice, plantain" } ] },
  { kind: "drink", label: "Drink", icon: "drink", color: "#30b0c7", fields: [
    { key: "drink", label: "Drink", type: "choice", options: ["Water", "Milk", "Juice", "Formula"], required: true },
    { key: "amount", label: "Amount", type: "choice", options: ["Full cup", "Half cup", "A few sips"], required: true } ] },
  { kind: "nap", label: "Nap", icon: "nap", color: "#5856d6", fields: [] },
  { kind: "potty", label: "Potty", icon: "potty", color: "#34c759", fields: [
    { key: "result", label: "Result", type: "choice", options: ["Wee", "Poo", "Both", "Tried", "Accident"], required: true } ] },
  { kind: "nappy", label: "Nappy", icon: "nappy", color: "#00c7be", fields: [
    { key: "result", label: "Nappy", type: "choice", options: ["Wet", "Soiled", "Both", "Dry"], required: true },
    { key: "cream", label: "Cream applied", type: "choice", options: ["No", "Yes"] } ] },
  { kind: "mood", label: "Mood", icon: "mood", color: "#ffcc00", fields: [
    { key: "mood", label: "Mood", type: "choice", options: ["😊 Happy", "😌 Calm", "🥱 Tired", "😢 Upset", "🤒 Unwell"], required: true } ] },
  { kind: "observation", label: "Observation", icon: "eye", color: "#af52de", fields: [], noteRequired: true },
  { kind: "medication", label: "Medication", icon: "pill", color: "#ff2d55", alertsParent: true, noteRequired: false, fields: [
    { key: "medicine", label: "Medicine", type: "text", required: true, placeholder: "Paracetamol syrup" },
    { key: "dose", label: "Dose", type: "text", required: true, placeholder: "5 ml" } ] },
  { kind: "health", label: "Health", icon: "thermo", color: "#ff3b30", alertsParent: true, noteRequired: true, fields: [
    { key: "temp", label: "Temperature °C", type: "number", placeholder: "37.2" } ] },
];

export const KIND: Record<Kind, KindDef> = Object.fromEntries(KINDS.map((k) => [k.kind, k])) as Record<Kind, KindDef>;

export interface ActivityLog {
  id: string; child_id: string; session_id: string | null; kind: Kind; at: string; ended_at: string | null;
  details: Record<string, string>; note: string | null; logged_by: string; deleted_at: string | null;
}

/** One-line human summary of a log entry. */
export function describe(a: Pick<ActivityLog, "kind" | "details" | "note" | "at" | "ended_at">): string {
  const d = a.details ?? {};
  switch (a.kind) {
    case "meal": return [d.meal, d.amount && `ate ${d.amount.toLowerCase()}`, d.food].filter(Boolean).join(" · ");
    case "drink": return [d.drink, d.amount?.toLowerCase()].filter(Boolean).join(" · ");
    case "nap": return a.ended_at ? `Slept ${duration(a.at, a.ended_at)}` : "Sleeping now";
    case "potty": return d.result ?? "";
    case "nappy": return [d.result, d.cream === "Yes" && "cream applied"].filter(Boolean).join(" · ");
    case "mood": return d.mood ?? "";
    case "medication": return [d.medicine, d.dose].filter(Boolean).join(" · ");
    case "health": return d.temp ? `${d.temp} °C` : "";
    default: return "";
  }
}

export function duration(from: string, to: string): string {
  const m = Math.max(0, Math.round((new Date(to).getTime() - new Date(from).getTime()) / 60000));
  return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${m % 60 ? `${m % 60} min` : ""}`.trim();
}

/** Start of today in Lagos as ISO (Lagos is UTC+1, no DST). */
export function lagosDayStartIso(d = new Date()): string {
  const day = new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Lagos" }).format(d);
  return new Date(`${day}T00:00:00+01:00`).toISOString();
}
