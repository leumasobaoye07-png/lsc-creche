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
  urgent?: boolean;  // keep on screen until tapped (pickup alerts)
}

// Security-relevant events always go by SMS, even if push succeeds.
export const FORCE_SMS = new Set([
  "check_out",
  "release_locked",
  "collector_code",
  "collector_approved",
  "incident",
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

/** Thu–Sat in Lagos → "this weekend"; otherwise "over the next few days". */
export function watchWindow(iso: unknown): string {
  const d = typeof iso === "string" ? new Date(iso) : new Date();
  const wd = new Intl.DateTimeFormat("en-GB", { timeZone: "Africa/Lagos", weekday: "short" }).format(d);
  return ["Thu", "Fri", "Sat"].includes(wd) ? "this weekend" : "over the next few days";
}

function firstName(full: unknown): string {
  return typeof full === "string" && full.trim() ? full.trim().split(/\s+/)[0] : "your child";
}

export interface Ctx { childName?: string | null; cslPhone: string; brand: string }

export function render(row: OutboxRow, ctx: Ctx): Message {
  const p = row.payload ?? {};
  const cn = firstName(ctx.childName ?? p.child);
  const child = cn === "your child" ? cn : `Baby ${cn.replace(/^baby$/i, "")}`.trim(); // Samuel: always "Baby <name>"
  const t = lagosTime(p.at);
  const b = ctx.brand;
  switch (row.kind) {
    case "check_in":
      return {
        title: `${child} checked in`,
        body: `Checked in at ${t}. Someone else collecting today? Their code is in Pickup people.`,
        sms: `${b}: ${child} checked in at ${t}. Someone else collecting? Their code is in the app.`,
        url: `/pickup-people`,
      };
    case "check_out": {
      const who = String(p.collector ?? "an authorised pickup person");
      const fb = p.fallback ? " (CSL-verified release)" : "";
      return {
        title: `${child} has been collected`,
        body: `Collected by ${who} at ${t}${fb}. Not expected? Call the CSL now.`,
        sms: `${b}: ${child} collected by ${who} at ${t}${fb}. Not expected? Call CSL now: ${ctx.cslPhone}`,
        url: `/inbox`,
      };
    }
    case "release_locked": {
      const why = p.reason === "verse" ? `${String(p.collector ?? "A pickup person")}'s verse did not match` : "5 failed pickup attempts";
      return {
        title: `Pickup locked for ${child}`,
        body: `${why}. Release is locked. The CSL will call you.`,
        sms: `${b} ALERT: ${why} for ${child}. Release locked. CSL will call you. CSL: ${ctx.cslPhone}`.slice(0, 160),
        url: "/",
        urgent: true,
      };
    }
    case "collector_arrived": {
      const who = String(p.collector ?? "A pickup person");
      return {
        title: `${who} is collecting ${child}`,
        body: Array.isArray(p.features) && p.features.length
          ? `Described as ${(p.features as string[]).join(", ").toLowerCase()}. Not them? Tap to STOP.`.slice(0, 180)
          : `Verse confirmed at ${t}. Not expected? Tap to STOP now.`,
        sms: `${b}: ${who} is collecting ${child} now (verse confirmed ${t}). Not expected? Open the app and tap Stop, or call CSL: ${ctx.cslPhone}`.slice(0, 160),
        url: `/pickup-alert/${p.attendance_id ?? ""}`,
        urgent: true,
      };
    }
    case "pickup_alert": {
      const who = String(p.collector ?? "a pickup person");
      const why = p.reason === "stopped" ? `${String(p.by ?? "The parent")} tapped Stop on ${who}` : `${who}'s verse did not match`;
      return {
        title: `Pickup locked: ${child}`,
        body: `${why}. Go to the door now.`,
        sms: `${b}: pickup locked for ${child}. ${why}. Go to the door.`.slice(0, 160),
        url: `/staff/release/${p.attendance_id ?? ""}`,
        urgent: true,
      };
    }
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
        title: "Pickup person approved",
        body: `${p.name} is approved (${p.kind === "one_off" ? "one-off" : "permanent"}). Send them their verse from Pickup people.`,
        sms: `${b}: ${p.name} is approved to collect (${p.kind === "one_off" ? "one-off" : "permanent"}). Not you? Call CSL: ${ctx.cslPhone}`,
        url: "/pickup-people",
      };
    case "collector_rejected":
      return {
        title: "Pickup person request declined",
        body: `${p.name} was not approved.${p.note ? " " + p.note : ""}`,
        sms: `${b}: Your request for ${p.name} to collect was declined. Open the app for details.`,
        url: "/pickup-people",
      };
    case "incident": {
      const form = String(p.form ?? "Report");
      return {
        title: `${form}: ${child}`,
        body: `Staff filed a report for ${child}. Please read and acknowledge it.`,
        sms: `${b}: Staff filed a ${form.toLowerCase()} for ${child}. Please open the app to read it. Questions? CSL: ${ctx.cslPhone}`,
        url: "/reports",
      };
    }
    case "health_note": {
      const what = p.kind === "medication" ? "Medication given" : "Health note";
      const note = typeof p.note === "string" && p.note ? `: ${p.note}` : "";
      return {
        title: `${what} for ${child}`,
        body: `${t}${note}`.slice(0, 180),
        sms: `${b}: ${what} for ${child} at ${t}${note}`.slice(0, 160),
        url: "/",
      };
    }
    case "milestone": {
      const label = String(p.label ?? "A new milestone");
      if (p.status === "close") {
        const when = watchWindow(p.at);
        return {
          title: `${child} is very close to ${String(p.close_text ?? "a new milestone")}!`,
          body: `Watch for it ${when}. When you see it, tap here to record the date.`,
          sms: `${b}: ${child} is very close to ${String(p.close_text ?? "a new milestone")}! Watch for it ${when}.`.slice(0, 160),
          url: `/milestones?c=${p.child_id ?? ""}`,
        };
      }
      const body = p.where === "home"
        ? `${String(p.by ?? "A parent")} saw it at home.`
        : `Seen at crèche today.`;
      return {
        title: `${label}: ${child}`,
        body,
        sms: `${b}: ${child}: ${label}. ${body}`.slice(0, 160),
        url: `/milestones?c=${p.child_id ?? ""}`,
      };
    }
    case "announcement":
      return {
        title: String(p.title ?? b).slice(0, 80),
        body: String(p.preview ?? "").slice(0, 160),
        sms: `${b}: ${String(p.title ?? "New announcement")}. Open the app to read.`.slice(0, 160),
        url: "/inbox",
      };
    case "message":
      return {
        title: b,
        body: String(p.preview ?? "New message").slice(0, 160),
        sms: `${b}: you have a new message. Open the app to read it.`,
        url: "/messages",
      };
    case "message_parent": {
      const who = String(p.from ?? "A parent");
      const kid = p.child ? ` (${child})` : "";
      return {
        title: `${who}${kid}`.slice(0, 80),
        body: String(p.preview ?? "New message").slice(0, 160),
        sms: `${b}: new message from ${who}. Open the app to read it.`.slice(0, 160),
        url: `/staff/messages/${p.family_id ?? ""}`,
      };
    }
    case "staff_request":
      return { title: "Staff sign-up waiting", body: `${String(p.name ?? "Someone")} asked for staff access.`, sms: `${b}: ${String(p.name ?? "Someone")} asked for staff access. Open the app to approve.`.slice(0, 160), url: "/staff/admin" };
    case "staff_approved":
      return { title: "Staff access approved", body: "Open the app to start.", sms: `${b}: your staff access is approved. Open the app.`, url: "/staff" };
    case "staff_declined":
      return { title: "Staff request declined", body: "Speak to the crèche admin if this is a mistake.", sms: `${b}: your staff access request was declined.`, url: "/" };
    case "signin_code_issued":
      return {
        title: "Sign-in code issued",
        body: `${String(p.by ?? "The CSL")} issued a sign-in code for your number at ${t}. Not you? Tell the CSL.`.slice(0, 180),
        sms: `${b}: a sign-in code was issued for your number at ${t}. Not you? Call CSL: ${ctx.cslPhone}`.slice(0, 160),
        url: "/inbox",
      };
    default:
      return { title: b, body: "You have a new notification.", sms: `${b}: open the app for an update.`, url: "/" };
  }
}
