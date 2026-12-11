// Pure logic: routing, templates, phone normalisation. No I/O — unit-tested.

export type Channel = "push" | "sms" | "both";

export interface OutboxRow {
  id: number;
  kind: string;
  to_user_id: string | null;
  to_phone: string | null;
  channel: Channel;
  payload: Record<string, unknown>;
  attempts: number;
}

export interface Message {
  title: string;     // push title
  body: string;      // push body — never contains a pickup code
  sms: string;       // SMS text, <= 160 chars where possible
  url: string;       // deep link inside the PWA
}

// Security-relevant events always go by SMS, even if push succeeds.
export const FORCE_SMS = new Set([
  "check_out",
  "release_locked",
  "collector_code",
  "collector_approved",
]);

export interface Route { push: boolean; sms: "always" | "fallback" | "never" }

export function route(row: OutboxRow): Route {
  if (row.channel === "sms") return { push: false, sms: "always" };
  if (row.channel === "push") return { push: true, sms: "never" };
  return { push: true, sms: FORCE_SMS.has(row.kind) ? "always" : "fallback" };
}

/** Nigerian numbers → 234XXXXXXXXXX. Returns null if not plausibly valid. */
export function normalizeNg(raw: string | null | undefined): string | null {
  if (!raw) return null;
  let d = raw.replace(/[^\d]/g, "");
  if (d.startsWith("00")) d = d.slice(2);
  if (d.startsWith("0") && d.length === 11) d = "234" + d.slice(1);
  if (d.length === 10 && /^[789]/.test(d)) d = "234" + d;
  return /^234[789]\d{9}$/.test(d) ? d : null;
}

export function lagosTime(iso: unknown): string {
  const d = typeof iso === "string" ? new Date(iso) : new Date();
  return new Intl.DateTimeFormat("en-GB", {
    timeZone: "Africa/Lagos", hour: "2-digit", minute: "2-digit", hour12: false,
  }).format(d);
}

function firstName(full: unknown): string {
  return typeof full === "string" && full.trim() ? full.trim().split(/\s+/)[0] : "your child";
}

export interface Ctx { childName?: string | null; cslPhone: string; brand: string }

export function render(row: OutboxRow, ctx: Ctx): Message {
  const p = row.payload ?? {};
  const child = firstName(ctx.childName ?? p.child);
  const t = lagosTime(p.at);
  const b = ctx.brand;
  switch (row.kind) {
    case "check_in":
      return {
        title: `${child} checked in`,
        body: `Checked in at ${t}. Your pickup code is in the app.`,
        sms: `${b}: ${child} checked in at ${t}. Open the app for your pickup code.`,
        url: `/pickup/${p.attendance_id ?? ""}`,
      };
    case "check_out": {
      const who = String(p.collector ?? "an authorised collector");
      const fb = p.fallback ? " (CSL-verified release)" : "";
      return {
        title: `${child} has been collected`,
        body: `Collected by ${who} at ${t}${fb}.`,
        sms: `${b}: ${child} collected by ${who} at ${t}${fb}. Not expected? Call CSL now: ${ctx.cslPhone}`,
        url: `/history`,
      };
    }
    case "release_locked":
      return {
        title: `Pickup locked for ${child}`,
        body: `5 failed pickup attempts. Release is locked. The CSL will call you.`,
        sms: `${b} ALERT: 5 failed pickup attempts for ${child}. Release locked. CSL will call you. CSL: ${ctx.cslPhone}`,
        url: `/pickup/${p.attendance_id ?? ""}`,
      };
    case "collector_code": {
      const name = firstName(p.name);
      const forChild = ctx.childName || p.child ? ` for ${child}` : "";
      return {
        title: "Pickup code",
        body: "Sent by SMS.",
        sms: `${b}: Hello ${name}, your one-time pickup code${forChild} is ${p.code}. Valid today only. Do not share.`,
        url: "/",
      };
    }
    case "collector_approved":
      return {
        title: "Collector approved",
        body: `${p.name} is approved (${p.kind === "one_off" ? "one-off" : "permanent"}).`,
        sms: `${b}: ${p.name} is approved to collect (${p.kind === "one_off" ? "one-off" : "permanent"}). Not you? Call CSL: ${ctx.cslPhone}`,
        url: "/collectors",
      };
    case "collector_rejected":
      return {
        title: "Collector request declined",
        body: `${p.name} was not approved.${p.note ? " " + p.note : ""}`,
        sms: `${b}: Your request for ${p.name} to collect was declined. Open the app for details.`,
        url: "/collectors",
      };
    default:
      return { title: b, body: "You have a new notification.", sms: `${b}: open the app for an update.`, url: "/" };
  }
}
