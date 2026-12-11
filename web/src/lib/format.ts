const TZ = "Africa/Lagos";
export const time = (iso?: string | null) =>
  iso ? new Intl.DateTimeFormat("en-GB", { timeZone: TZ, hour: "2-digit", minute: "2-digit" }).format(new Date(iso)) : "";
export const dateTime = (iso?: string | null) =>
  iso ? new Intl.DateTimeFormat("en-GB", { timeZone: TZ, day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }).format(new Date(iso)) : "";
export function age(dob: string): string {
  const d = new Date(dob), n = new Date();
  let m = (n.getFullYear() - d.getFullYear()) * 12 + n.getMonth() - d.getMonth();
  if (n.getDate() < d.getDate()) m -= 1;
  return m < 24 ? `${m} mo` : `${Math.floor(m / 12)} yr`;
}
/** Today's date in Lagos as YYYY-MM-DD. */
export const lagosToday = () => new Intl.DateTimeFormat("en-CA", { timeZone: TZ }).format(new Date());
