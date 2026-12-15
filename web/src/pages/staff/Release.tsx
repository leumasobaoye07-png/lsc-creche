import { useEffect, useMemo, useState } from "react";
import { baby } from "../../lib/names";
import { niceName, note } from "../../lib/display";
import { Link, useLocation, useNavigate, useParams } from "react-router-dom";
import { supabase, errMsg } from "../../lib/supabase";
import { useAuth } from "../../lib/auth";
import { prettyNg } from "../../lib/phone";
import { dateTime } from "../../lib/format";
import { isCslRole, type RosterRow } from "../../lib/types";
import { Err, Loading, Photo } from "../../components/ui";
import Scanner from "../../components/Scanner";
import { decodeQr } from "../../lib/qrpayload";
import VerseRelease from "./VerseRelease";

const KIND: Record<string, string> = { guardian: "Parent/guardian", permanent: "Regular pickup person", one_off: "One-day pickup person" };
type Unavail = NonNullable<RosterRow["unavailable"]>[number];
const why = (u: Unavail) =>
  u.reason === "pending" ? "awaiting CSL approval"
  : u.reason === "suspended" ? "suspended"
  : u.reason === "not_started" ? `from ${dateTime(u.valid_from!)}`
  : `expired ${dateTime(u.valid_to!)}`;

export default function Release() {
  const { aid } = useParams();
  const loc = useLocation() as { state?: { collectorId?: string; code?: string; via?: "qr" } };
  const nav = useNavigate();
  const { profile } = useAuth();
  const csl = isCslRole(profile?.role);

  const [row, setRow] = useState<RosterRow | null | undefined>(undefined);
  const [collectorId, setCollectorId] = useState(loc.state?.collectorId ?? "");
  const [code, setCode] = useState(loc.state?.code ?? "");
  const [via, setVia] = useState<"qr" | "code">(loc.state?.via ?? "code");
  const [scan, setScan] = useState(false);
  const [signed, setSigned] = useState(false);
  const [face, setFace] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [fallback, setFallback] = useState(false);

  const [trusted, setTrusted] = useState<Set<string>>(new Set());
  useEffect(() => {
    supabase.rpc("trusted_regulars", { p_attendance_id: aid }).then(({ data }) => setTrusted(new Set((data as string[] | null) ?? [])));
  }, [aid]);
  const load = async () => {
    const { data, error } = await supabase.rpc("door_roster");
    if (error) { setErr(errMsg(error)); setRow(null); return; }
    setRow((data as RosterRow[]).find((r) => r.attendance_id === aid) ?? null);
  };
  useEffect(() => { load(); }, [aid]);

  const collector = useMemo(() => row?.collectors.find((c) => c.id === collectorId), [row, collectorId]);
  useEffect(() => { setSigned(false); setFace(false); }, [collectorId]);

  if (row === undefined) return <Loading />;
  if (!row) return <div className="card"><Err msg={err} /><h3>Child not found in today's session</h3><Link to="/staff">Back</Link></div>;
  if (done) return (
    <div className="card center stack" style={{ marginTop: 16 }}>
      <h2>✅ {baby(row.child_name)} released</h2><p>to <b>{done}</b>. The family has been notified.</p>
      <button className="block" onClick={() => nav("/staff")}>Back to door</button>
    </div>);
  if (row.checked_out_at) return <div className="card"><h3>{baby(row.child_name)} was already collected at {dateTime(row.checked_out_at)}.</h3><Link to="/staff">Back</Link></div>;

  const others = row.collectors.some((c) => c.kind !== "guardian");
  const nonGuardian = !!collector && collector.kind !== "guardian" && !trusted.has(collector.id);
  const withCode = via === "qr" && /^\d{6}$/.test(code);
  const canRelease = !!collector && !nonGuardian && signed && (collector.kind === "guardian" || face) && !row.release_locked;

  const release = async () => {
    setBusy(true); setErr(null);
    if (!withCode) {
      const { error } = await supabase.rpc("release_to_guardian", {
        p_attendance_id: aid, p_collector_id: collectorId, p_face_confirmed: face, p_register_signed: signed,
      });
      setBusy(false);
      if (error) { setErr(errMsg(error)); load(); return; }
      setDone(niceName(collector!.full_name));
      return;
    }
    const { data, error } = await supabase.rpc("release_child", {
      p_attendance_id: aid, p_collector_id: collectorId, p_code: code, p_photo_confirmed: true, p_method: via,
    });
    setBusy(false);
    if (error) { setErr(errMsg(error)); return; }
    const r = data as { allow: boolean; reason: string };
    if (r.allow) { setDone(niceName(collector!.full_name)); return; }
    setErr(r.reason === "code mismatch" ? "Code did not match. It may have changed: ask them to show the current code, then try again. Every failure is logged; 5 failures locks release." : `Not released: ${r.reason}.`);
    setCode("");
    load();
  };

  return (
    <div className="stack" style={{ marginTop: 16 }}>
      <div className="card row">
        <Photo path={row.photo_path} className="avatar lg" />
        <div className="grow"><h2 style={{ margin: 0 }}>{baby(row.child_name)}</h2>
          <div className="muted">{niceName(row.family_name)}</div>
          {note(row.allergies) && <div className="tag-allergy">⚠ Allergy: {note(row.allergies)}</div>}
          {note(row.medical_notes) && <div className="tag-allergy">⚠ Medical: {note(row.medical_notes)}</div>}</div>
      </div>

      {row.release_locked && <div className="alert bad"><b>Pickup locked.</b> A verse didn't match, the parent tapped Stop, or there were 5 failed codes. Only the CSL or deputy can release, using the fallback below.</div>}

      {!row.release_locked && !fallback && (
        <div className="card stack">
          <h3>1. Who is collecting?</h3>
          {scan ? <Scanner onResult={(t) => {
            const p = decodeQr(t);
            if (!p) return;
            if (p.a !== aid) { setErr("That QR is for a different child."); setScan(false); return; }
            setCollectorId(p.c); setCode(p.k); setVia("qr"); setScan(false); setErr(null);
          }} /> : null}
          <div><label>Choose who is collecting</label>
            <select value={collectorId} onChange={(e) => { setCollectorId(e.target.value); setVia("code"); setCode(""); }}>
              <option value="">Select…</option>
              <optgroup label="Parents">
                {row.collectors.filter((c) => c.kind === "guardian")
                  .map((c) => <option key={c.id} value={c.id}>{niceName(c.full_name)} — {c.relationship}</option>)}
              </optgroup>
              <optgroup label="Authorised pickup people">
                {row.collectors.filter((c) => c.kind !== "guardian")
                  .map((c) => <option key={c.id} value={c.id}>{niceName(c.full_name)} — {c.relationship} ({KIND[c.kind]})</option>)}
                {!others && <option disabled value="-none">None approved for today</option>}
              </optgroup>
              {!!row.unavailable?.length && <optgroup label="Cannot collect now">
                {row.unavailable.map((u) => <option key={u.id} value={`x-${u.id}`} disabled>{niceName(u.full_name)} — {KIND[u.kind]}, {why(u)}</option>)}
              </optgroup>}
            </select></div>
          {!others && <p className="muted small" style={{ margin: 0 }}>Someone else collecting? The parent adds them in the app under Pickup people{row.unavailable?.some((u) => u.reason === "pending") ? ", and the CSL approves them in Requests" : ""}. They then appear here.</p>}
          {!scan && <button className="link" onClick={() => setScan(true)}>Parent showing a QR? Scan it (optional)</button>}
          {collectorId && !collector && <div className="alert bad">This person is not an authorised pickup person for this child. Do not release.</div>}
        </div>
      )}

      {collector && nonGuardian && !row.release_locked && !fallback && (
        <VerseRelease aid={aid!} collector={collector} child={row.child_name} onDone={(n) => setDone(n)} onLocked={load} />
      )}

      {collector && !nonGuardian && !row.release_locked && !fallback && (
        <div className="card stack">
          <h3>2. {collector.kind === "guardian" ? "Check the parent" : "Regular pickup person: register only"}</h3>
          <div className="row">
            <Photo path={collector.photo_path} className="avatar lg" />
            <div className="grow"><b>{niceName(collector.full_name)}</b>
              <div className="muted small">{collector.relationship} · {KIND[collector.kind]}{collector.kind !== "guardian" ? " · verified before" : ""}</div>
              <div className="muted small">{prettyNg(collector.phone)}</div>
              {collector.valid_to && <div className="muted small">Valid until {dateTime(collector.valid_to)}</div>}</div>
          </div>
          {withCode && <div className="pill ok">QR scanned</div>}
          {collector.kind !== "guardian" && <label className="check"><input type="checkbox" checked={face} onChange={(e) => setFace(e.target.checked)} />
            <span>Their face matches this photo.</span></label>}
          <label className="check"><input type="checkbox" checked={signed} onChange={(e) => setSigned(e.target.checked)} />
            <span>They signed the register.</span></label>
          <Err msg={err} />
          <button className="ok block" disabled={!canRelease || busy} onClick={release}>
            {busy ? "Releasing…" : `Released to ${niceName(collector.full_name).split(" ")[0]}`}</button>
          <p className="muted small center" style={{ margin: 0 }}>Every parent gets an alert straight away.</p>
        </div>
      )}
      {!collector && <Err msg={err} />}

      {csl && (fallback || row.release_locked
        ? <Fallback row={row} onDone={(n) => setDone(n)} onCancel={row.release_locked ? undefined : () => setFallback(false)} />
        : <button className="link" onClick={() => setFallback(true)}>CSL fallback release (dead phone, lost code)</button>)}
      {!csl && row.release_locked && <div className="alert warn">Call the CSL or deputy to the door.</div>}
      <Link to="/staff" className="btn secondary">Back</Link>
    </div>
  );
}

function Fallback({ row, onDone, onCancel }: { row: RosterRow; onDone: (name: string) => void; onCancel?: () => void }) {
  const [cid, setCid] = useState("");
  const [photo, setPhoto] = useState(false);
  const [id, setId] = useState(false);
  const [called, setCalled] = useState(false);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const c = row.collectors.find((x) => x.id === cid);
  const guardians = row.collectors.filter((x) => x.kind === "guardian");

  const go = async () => {
    setBusy(true); setErr(null);
    const { error } = await supabase.rpc("fallback_release", {
      p_attendance_id: row.attendance_id, p_collector_id: cid, p_photo_confirmed: (photo || !c?.photo_path) && id,
      p_guardian_called: called, p_reason: reason.trim(),
    });
    setBusy(false);
    if (error) setErr(errMsg(error)); else onDone(niceName(c!.full_name));
  };

  return (
    <div className="card stack" style={{ borderColor: "var(--bad)" }}>
      <h3>CSL fallback release</h3>
      <div><label>Pickup person</label>
        <select value={cid} onChange={(e) => setCid(e.target.value)}>
          <option value="">Select…</option>
          {row.collectors.map((x) => <option key={x.id} value={x.id}>{niceName(x.full_name)} — {x.relationship} ({KIND[x.kind]})</option>)}
        </select></div>
      {c && <div className="row"><Photo path={c.photo_path} className="avatar lg" /><b>{niceName(c.full_name)}</b></div>}
      {c && !c.photo_path
        ? <div className="alert warn" style={{ margin: 0 }}>No photo on file. Rely on the ID and the parent's call.</div>
        : <label className="check"><input type="checkbox" checked={photo} onChange={(e) => setPhoto(e.target.checked)} /><span>Face matches the photo.</span></label>}
      <label className="check"><input type="checkbox" checked={id} onChange={(e) => setId(e.target.checked)} /><span>Government photo ID checked.</span></label>
      <label className="check"><input type="checkbox" checked={called} onChange={(e) => setCalled(e.target.checked)} />
        <span>I called a parent on their registered number and they confirmed this pickup:
          {guardians.map((g) => <span key={g.id}> {niceName(g.full_name)} <a href={`tel:+${g.phone}`}>{prettyNg(g.phone)}</a>;</span>)}</span></label>
      <div><label>Reason (min 10 characters)</label><textarea rows={2} value={reason} onChange={(e) => setReason(e.target.value)} /></div>
      <Err msg={err} />
      <button className="danger block" disabled={!c || (!photo && !!c.photo_path) || !id || !called || reason.trim().length < 10 || busy} onClick={go}>
        {busy ? "Releasing…" : "Release with CSL override"}</button>
      {onCancel && <button className="link" onClick={onCancel}>Cancel</button>}
    </div>
  );
}
