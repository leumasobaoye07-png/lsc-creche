/** Nigerian numbers → 234XXXXXXXXXX (same rule as notify-dispatch). Null if invalid. */
export function normalizeNg(raw: string | null | undefined): string | null {
  if (!raw) return null;
  let d = raw.replace(/[^\d]/g, "");
  if (d.startsWith("00")) d = d.slice(2);
  if (d.startsWith("0") && d.length === 11) d = "234" + d.slice(1);
  if (d.length === 10 && /^[789]/.test(d)) d = "234" + d;
  return /^234[789]\d{9}$/.test(d) ? d : null;
}

/** 2348012345678 → 0801 234 5678 */
export function prettyNg(p: string | null | undefined): string {
  if (!p) return "";
  const n = normalizeNg(p);
  if (!n) return p;
  const l = "0" + n.slice(3);
  return `${l.slice(0, 4)} ${l.slice(4, 7)} ${l.slice(7)}`;
}
