import { useCallback, useEffect, useState } from "react";
import { niceName } from "../../lib/display";
import { supabase, errMsg } from "../../lib/supabase";
import { prettyNg } from "../../lib/phone";
import { dateTime } from "../../lib/format";
import { type Hold, mmss, useHoldLeft } from "../../lib/hold";
import type { RosterRow } from "../../lib/types";
import { FEATURE_GROUPS, MIN_FEATURES } from "../../lib/features";
import { Err, Loading, Photo } from "../../components/ui";

type Col = RosterRow["collectors"][number];
interface VerseState { ok: boolean; reason?: string; ref?: string; body?: string; needs_approval?: boolean; hold?: Hold | null }

/**
 * Non-guardian pickup. The collector says their verse aloud; one staff member
 * checks it here. Matches alerts the parent (Stop / Approve now) and starts a
 * 2-minute hold while bags are packed. Doesn't match locks pickup for the CSL.
 */
export default function VerseRelease({ aid, collector, child, onDone, onLocked }:
  { aid: string; collector: Col; child: string; onDone: (name: string) => void; onLocked: () => void }) {
  const [v, setV] = useState<VerseState | null>(null);
  const [photoOk, setPhotoOk] = useState(false);
  const [idOk, setIdOk] = useState(false);
  const [feat, setFeat] = useState<Record<string, string[]>>({});
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const first = niceName(child).split(" ")[0];
  const features = FEATURE_GROUPS.flatMap((g) => feat[g.key] ?? []);

  const load = useCallback(async () => {
    const { data, error } = await supabase.rpc("pickup_verse", { p_attendance_id: aid, p_collector_id: collector.id });
    if (error) { setErr(errMsg(error)); return; }
    setV(data as VerseState);
  }, [aid, collector.id]);

  useEffect(() => { setV(null); setPhotoOk(false); setIdOk(false); setFeat({}); setErr(null); load(); }, [load]);

  // Live parent decision: realtime, with a slow poll as backup.
  const hold = v?.hold ?? null;
  useEffect(() => {
    if (!hold) return;
    const ch = supabase.channel(`hold-${aid}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "pickup_holds", filter: `attendance_id=eq.${aid}` }, () => load())
      .subscribe();
    const t = setInterval(load, 5000);
    return () => { supabase.removeChannel(ch); clearInterval(t); };
  }, [!!hold, aid, load]);
  useEffect(() => { if (hold?.stopped_at) onLocked(); }, [hold?.stopped_at]);

  const left = useHoldLeft(hold);

  const confirm = async (match: boolean) => {
    if (!match && !window.confirm(`Lock pickup for ${first}? The CSL will be alerted and must release in person.`)) return;
    setBusy(true); setErr(null);
    const { error } = await supabase.rpc("confirm_verse", { p_attendance_id: aid, p_collector_id: collector.id, p_match: match, p_features: match ? features : null });
    setBusy(false);
    if (error) { setErr(errMsg(error)); return; }
    if (!match) { onLocked(); return; }
    load();
  };

  const release = async () => {
    setBusy(true); setErr(null);
    const { error } = await supabase.rpc("release_by_verse", { p_attendance_id: aid, p_photo_confirmed: photoOk, p_id_checked: idOk });
    setBusy(false);
    if (error) { setErr(errMsg(error)); load(); return; }
    onDone(niceName(collector.full_name));
  };

  if (!v) return <div className="card"><Err msg={err} />{!err && <Loading />}</div>;
  if (!v.ok) return <div className="alert bad">{v.reason}</div>;

  const approved = !!hold?.approved_at;
  const noPhoto = !!v.needs_approval;
  const ready = !!hold && !hold.stopped_at && (approved || left === 0);
  const checksOk = idOk && (noPhoto || photoOk);

  return (
    <>
      <div className="card stack">
        <h3>2. Check the person</h3>
        <div className="row">
          <Photo path={collector.photo_path} className="avatar lg" />
          <div className="grow"><b>{niceName(collector.full_name)}</b>
            <div className="muted small">{collector.relationship} · {collector.kind === "one_off" ? "One-day pickup person" : "Regular pickup person"}</div>
            <div className="muted small">{prettyNg(collector.phone)}</div>
            {collector.valid_to && <div className="muted small">Valid until {dateTime(collector.valid_to)}</div>}</div>
        </div>
        {noPhoto
          ? <div className="alert warn" style={{ margin: 0 }}><b>No photo on file.</b> After they give their code, tick what they look like. The parent gets the description.</div>
          : <label className="check"><input type="checkbox" checked={photoOk} onChange={(e) => setPhotoOk(e.target.checked)} />
              <span>Their face matches this photo.</span></label>}
        <label className="check"><input type="checkbox" checked={idOk} onChange={(e) => setIdOk(e.target.checked)} />
          <span>They gave their name as <b>{niceName(collector.full_name)}</b>, named <b>{first}</b> as the child they're collecting without being told, and signed the register.</span></label>
      </div>

      {!hold && (
        <div className="card stack verse-card">
          <h3>3. Ask them for their code</h3>
          <p className="muted small" style={{ margin: 0 }}>Don't read it out or show this screen. Let them say it first.</p>
          <blockquote className="verse"><cite>{v.ref}</cite><p>{v.body}</p></blockquote>
          <p className="muted small" style={{ margin: 0 }}>They must say this reference (book, chapter, verse). A different reference = Doesn't match.</p>
          {noPhoto && (
            <div className="stack" style={{ gap: 10 }}>
              <b>Describe them (at least {MIN_FEATURES})</b>
              {FEATURE_GROUPS.map((g) => (
                <div key={g.key}><label>{g.label}</label>
                  <div className="chips">{g.options.map((o) => {
                    const on = (feat[g.key] ?? []).includes(o);
                    const multi = g.key === "extra";
                    return <button key={o} type="button" className={`chip${on ? " on" : ""}`} onClick={() => setFeat((f) => {
                      const cur = f[g.key] ?? [];
                      return { ...f, [g.key]: on ? cur.filter((x) => x !== o) : multi ? [...cur, o] : [o] };
                    })}>{o}</button>;
                  })}</div></div>
              ))}
            </div>
          )}
          <Err msg={err} />
          <div className="row">
            <button className="ok grow" disabled={busy || (noPhoto && features.length < MIN_FEATURES)} onClick={() => confirm(true)}>Matches</button>
            <button className="danger grow" disabled={busy} onClick={() => confirm(false)}>Doesn't match</button>
          </div>
        </div>
      )}

      {hold && !hold.stopped_at && (
        <div className="card stack center">
          <h3>Verse matched. Parent alerted.</h3>
          {approved
            ? <div className="pill ok" style={{ alignSelf: "center" }}>Parent approved</div>
            : left > 0
              ? <><div className="code" aria-live="polite">{mmss(left)}</div>
                  <p className="muted small" style={{ margin: 0 }}>Pack {first}'s bag now. Release unlocks when the timer ends, or sooner if the parent approves.</p></>
              : <p className="muted small" style={{ margin: 0 }}>No objection from the parent.</p>}
          <Err msg={err} />
          <button className="ok block" disabled={!ready || !checksOk || busy} onClick={release}>
            {busy ? "Releasing…" : !ready ? `Waiting for parent · ${mmss(left)}` : `Release ${first}`}</button>
          {ready && !checksOk && <p className="muted small" style={{ margin: 0 }}>Tick the checks above first.</p>}
        </div>
      )}
    </>
  );
}
