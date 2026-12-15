import { useCallback, useEffect, useState } from "react";
import { supabase, errMsg } from "../../lib/supabase";
import { useAuth } from "../../lib/auth";
import { uploadPhoto } from "../../lib/photos";
import { normalizeNg, prettyNg } from "../../lib/phone";
import { dateTime, lagosToday } from "../../lib/format";
import type { Collector, CollectorRequest } from "../../lib/types";
import { Err, LinkCell, Loading, Photo, PhotoInput, Seg } from "../../components/ui";
import CollectorVerses from "./CollectorVerses";

const KIND: Record<string, string> = { guardian: "Parent/guardian", permanent: "Regular", one_off: "One-time" };
const STATUS: Record<string, string> = { pending: "warn", approved: "ok", rejected: "bad", expired: "", cancelled: "" };

/** Lagos is UTC+1 with no DST. */
const dayStartIso = (d: string) => new Date(`${d}T00:00:00+01:00`).toISOString();
const dayEndIso = (d: string) => new Date(`${d}T23:59:00+01:00`).toISOString();

export default function Collectors() {
  const { familyId, session } = useAuth();
  const [cols, setCols] = useState<Collector[] | null>(null);
  const [reqs, setReqs] = useState<CollectorRequest[]>([]);
  const [show, setShow] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const load = useCallback(async () => {
    const [c, r] = await Promise.all([
      supabase.from("collectors").select("*").eq("family_id", familyId!).order("kind").order("full_name"),
      supabase.from("collector_requests").select("*").eq("family_id", familyId!).order("created_at", { ascending: false }).limit(30),
    ]);
    if (c.error || r.error) { setErr(errMsg(c.error ?? r.error)); return; }
    setCols(c.data as Collector[]); setReqs(r.data as CollectorRequest[]);
  }, [familyId]);

  useEffect(() => {
    load();
    const ch = supabase.channel("parent-req")
      .on("postgres_changes", { event: "*", schema: "public", table: "collector_requests" }, () => load()).subscribe();
    return () => { supabase.removeChannel(ch); };
  }, [load]);

  const cancel = async (id: string) => {
    const { error } = await supabase.from("collector_requests").update({ status: "cancelled" }).eq("id", id);
    if (error) setErr(errMsg(error)); else load();
  };

  if (!cols) return <><Err msg={err} />{!err && <Loading />}</>;
  const now = Date.now();
  const live = cols.filter((c) => c.status === "active" && (!c.valid_to || new Date(c.valid_to).getTime() > now));

  return (
    <div>
      <h1 className="large">Pickup people</h1>
      <p className="subtitle">The crèche never releases your child to anyone not on this list. New people need CSL approval.</p>
      <Err msg={err} />
      {live.map((c) => (
        <div className="card row" key={c.id}>
          <Photo path={c.photo_path} />
          <div className="grow">
            <h3>{c.full_name}{c.guardian_user_id === session?.user.id ? " (you)" : ""}</h3>
            <div className="muted small">{c.relationship} · {KIND[c.kind]} · {prettyNg(c.phone)}</div>
            {c.valid_to && <div className="muted small">Until {dateTime(c.valid_to)}</div>}
          </div>
        </div>
      ))}
      <CollectorVerses />
      <PickupRules />
      {!show ? <button className="block" onClick={() => setShow(true)}>+ Request a new pickup person</button>
        : <NewRequest familyId={familyId!} uid={session!.user.id} onDone={() => { setShow(false); load(); }} onCancel={() => setShow(false)} />}

      <div className="group" style={{ marginTop: 20 }}>
        <LinkCell to="/pickup-people/records" icon="list" color="#007aff" title="Pickup records" sub="Everyone who has picked up, with photos" />
      </div>

      {reqs.length > 0 && <h2>Requests</h2>}
      {reqs.map((r) => (
        <div className="card" key={r.id}>
          <div className="row">
            <div className="grow"><h3>{r.full_name}</h3>
              <div className="muted small">{KIND[r.kind]} · {r.relationship} · sent {dateTime(r.created_at)}</div></div>
            <span className={`pill ${STATUS[r.status]}`}>{r.status}</span>
          </div>
          {r.decision_note && <p className="small">CSL note: {r.decision_note}</p>}
          {r.status === "pending" && r.requested_by === session?.user.id &&
            <button className="link" onClick={() => cancel(r.id)}>Cancel request</button>}
        </div>
      ))}
    </div>
  );
}

function NewRequest({ familyId, uid, onDone, onCancel }: { familyId: string; uid: string; onDone: () => void; onCancel: () => void }) {
  const [f, setF] = useState({ kind: "one_off", full_name: "", phone: "", relationship: "", day: lagosToday(), at: "", from: lagosToday(), to: "", reason: "" });
  const [photo, setPhoto] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => setF({ ...f, [k]: e.target.value });

  const submit = async () => {
    const phone = normalizeNg(f.phone);
    if (f.full_name.trim().length < 3 || !f.relationship.trim()) { setErr("Name and relationship are required."); return; }
    if (!phone) { setErr("Enter a valid Nigerian mobile number for them."); return; }
    if (f.reason.trim().length < 5) { setErr("Give a short reason."); return; }
    const today = lagosToday();
    // Dates only: start of day / end of day, Lagos time. Today → server stamps now().
    const startDay = f.kind === "one_off" ? f.day : f.from;
    if (!startDay || startDay < today) { setErr("Pick today or a later date."); return; }
    if (f.kind === "permanent" && f.to && f.to < startDay) { setErr("The end date is before the start date."); return; }
    const from = startDay === today ? null : dayStartIso(startDay);
    const to = f.kind === "one_off" ? dayEndIso(f.day) : f.to ? dayEndIso(f.to) : null;
    const reason = (f.kind === "one_off" && f.at ? `Pickup about ${f.at}. ` : "") + f.reason.trim();
    setBusy(true); setErr(null);
    try {
      const path = photo ? await uploadPhoto(familyId, "collector", photo) : null;
      const { error } = await supabase.from("collector_requests").insert({
        family_id: familyId, requested_by: uid, kind: f.kind, full_name: f.full_name.trim(), phone,
        relationship: f.relationship.trim(), photo_path: path, ...(from ? { valid_from: from } : {}), valid_to: to, reason,
      });
      if (error) throw error;
      onDone();
    } catch (e) { setErr(errMsg(e)); } finally { setBusy(false); }
  };

  return (
    <div className="card stack">
      <h3>New pickup person request</h3>
      <div><label>Type</label>
        <Seg value={f.kind} onChange={(v) => setF({ ...f, kind: v })} options={[{ v: "one_off", l: "One day" }, { v: "permanent", l: "Regular" }]} /></div>
      <div><label>Full name *</label><input value={f.full_name} onChange={set("full_name")} /></div>
      <div><label>Mobile number *</label><input inputMode="tel" value={f.phone} onChange={set("phone")} placeholder="0803 123 4567" /></div>
      <div><label>Relationship to child *</label><input value={f.relationship} onChange={set("relationship")} placeholder="Aunt, driver, nanny…" /></div>
      <PhotoInput label="Their photo (recommended)" onFile={setPhoto} />
      {!photo && <p className="muted small" style={{ margin: 0 }}>No photo handy? You can still send the request. At pickup, staff will describe what they look like in your alert. Tap Stop if it doesn't match.</p>}
      {f.kind === "one_off"
        ? <div className="grid2">
            <div><label>Pickup day</label><input type="date" min={lagosToday()} value={f.day} onChange={set("day")} /></div>
            <div><label>About what time?</label><input type="time" value={f.at} onChange={set("at")} /></div>
          </div>
        : <div className="grid2">
            <div><label>Starting</label><input type="date" min={lagosToday()} value={f.from} onChange={set("from")} /></div>
            <div><label>Ending (optional)</label><input type="date" min={f.from || lagosToday()} value={f.to} onChange={set("to")} /></div>
          </div>}
      <div><label>Reason *</label><textarea rows={2} value={f.reason} onChange={set("reason")} /></div>
      <Err msg={err} />
      <div className="row"><button className="grow" disabled={busy} onClick={submit}>{busy ? "Sending…" : "Send for approval"}</button>
        <button className="secondary" onClick={onCancel}>Cancel</button></div>
    </div>
  );
}

/** Plain-language pickup rules, shown wherever parents manage collectors. */
export function PickupRules() {
  return (
    <div className="card stack" style={{ gap: 6 }}>
      <h3 style={{ margin: 0 }}>How pickup works</h3>
      <ul className="small" style={{ margin: 0, paddingLeft: 18, lineHeight: 1.5 }}>
        <li><b>You (parent):</b> sign the register. Staff release and you get an alert.</li>
        <li><b>Regular pickup person with a photo:</b> says their code on the first pickup only. After that they just sign the register and staff check their face.</li>
        <li><b>Regular pickup person without a photo:</b> needs a new code every day. It appears here each day automatically; send it to them by WhatsApp.</li>
        <li><b>One-day pickup person:</b> one code for that day only.</li>
      </ul>
      <p className="muted small" style={{ margin: 0 }}>Pickup people sign the register and say the code (e.g. Psalm 34:14). You get an alert with a Stop button.</p>
    </div>
  );
}
