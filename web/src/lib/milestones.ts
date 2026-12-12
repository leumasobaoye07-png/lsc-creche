export interface CatalogItem { code: string; label: string; close_text: string; big: boolean; sort: number }
export interface Milestone {
  id: string; child_id: string; code: string; label: string | null;
  close_at: string | null; close_by: string | null;
  seen_on: string | null; seen_where: "creche" | "home" | null; seen_by: string | null;
  created_at: string; updated_at: string;
}

export const MS_COLOR = "#af52de";
export const BIG_WAIT_DAYS = 7;

export const labelOf = (m: Milestone, cat: CatalogItem[] | null) =>
  m.label ?? cat?.find((c) => c.code === m.code)?.label ?? m.code;

export type Status = "seen" | "close" | "none";
export const statusOf = (m?: Milestone): Status => (m?.seen_on ? "seen" : m?.close_at ? "close" : "none");

/** Can staff record a big first as seen? Only once parents have had a week after "very close". */
export function bigUnlocked(m: Milestone | undefined, now = Date.now()): boolean {
  return !!m?.close_at && now - new Date(m.close_at).getTime() >= BIG_WAIT_DAYS * 86_400_000;
}

/** "12 Dec 2026" from a YYYY-MM-DD date. */
export function dayLabel(d: string): string {
  return new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }).format(new Date(d + "T12:00:00Z"));
}

/** Age at a date, e.g. "at 11 months", "at 1 yr 3 mo". */
export function ageAt(dob: string, on: string): string {
  const a = new Date(dob + "T12:00:00Z"), b = new Date(on + "T12:00:00Z");
  let m = (b.getUTCFullYear() - a.getUTCFullYear()) * 12 + b.getUTCMonth() - a.getUTCMonth();
  if (b.getUTCDate() < a.getUTCDate()) m -= 1;
  if (m < 0) return "";
  if (m < 24) return `at ${m} month${m === 1 ? "" : "s"}`;
  const y = Math.floor(m / 12), r = m % 12;
  return `at ${y} yr${r ? ` ${r} mo` : ""}`;
}
