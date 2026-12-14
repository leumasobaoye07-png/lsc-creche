import type { Role } from "./types";
import { niceName } from "./display";

const HONORIFIC = /^(aunty|auntie|uncle|mr|mrs|ms|miss|dr|pastor|pst|deaconess|deacon|mummy|daddy|sis|bro|brother|sister)\.?$/i;

/** "Aunty Blessing Okoro" → "Aunty Blessing"; "Samuel Obaoye" → "Samuel". */
export function shortName(full?: string | null): string {
  const w = niceName(full).split(/\s+/).filter(Boolean);
  if (!w.length) return "";
  return HONORIFIC.test(w[0]) && w[1] ? `${w[0]} ${w[1]}` : w[0];
}

const PARENT_TITLE: Record<string, string> = {
  mother: "Mummy", mum: "Mummy", mom: "Mummy", father: "Daddy", dad: "Daddy",
  grandmother: "Grandma", grandfather: "Grandpa",
};

export function timeOfDay(d = new Date()): string {
  const h = Number(new Intl.DateTimeFormat("en-GB", { timeZone: "Africa/Lagos", hour: "2-digit", hour12: false }).format(d));
  return h < 12 ? "Good morning" : h < 17 ? "Good afternoon" : "Good evening";
}

/** Greeting on the first screen after sign-in, for every role. */
export function greeting(o: { role?: Role | null; fullName?: string | null; relationship?: string | null; childName?: string | null; now?: Date }): string {
  const hi = timeOfDay(o.now);
  const name = shortName(o.fullName);
  // "Aunty Blessing" already carries a title: don't stack "CSL" on it.
  const titled = (t: string) => (/\s/.test(name) ? `${hi}, ${name}` : `${hi}, ${t} ${name}`.trim());
  switch (o.role) {
    case "csl": return titled("CSL");
    case "deputy_csl": return titled("Deputy CSL");
    case "admin": return titled("Admin");
    case "staff": return name ? `${hi}, ${name}` : hi;
    default: {
      const title = PARENT_TITLE[(o.relationship ?? "").trim().toLowerCase()];
      const child = niceName(o.childName).replace(/^baby\s+/i, "");
      if (title && child) return `${hi}, ${title} ${child}`;
      return name ? `${hi}, ${name}` : hi;
    }
  }
}
