import { useCallback, useEffect, useState } from "react";
import { baby, babyFirst } from "../../lib/names";
import { Link, useParams } from "react-router-dom";
import { supabase, errMsg } from "../../lib/supabase";
import { useAuth } from "../../lib/auth";
import { type Hold, mmss, useHoldLeft } from "../../lib/hold";
import { time } from "../../lib/format";
import { Err, Photo } from "../../components/ui";
import { describe } from "../../lib/features";

interface Live extends Hold { attendance_id: string; collector_id: string; features: string[] | null }
interface Col { id: string; full_name: string; relationship: string; photo_path: string | null }
interface Att { id: string; checked_out_at: string | null; release_locked: boolean; children: { full_name: string } | null }

/** Live "X is collecting your child" alerts for the family, with Stop / Approve now. */
export function usePickupAlerts() {
  const { familyId } = useAuth();
  const [rows, setRows] = useState<{ hold: Live; col: Col | undefined; att: Att }[]>([]);
  const load = useCallback(async () => {
    const since = new Date(Date.now() - 12 * 3600_000).toISOString();
    const { data: holds } = await supabase.from("pickup_holds").select("*").gte("confirmed_at", since);
    if (!holds?.length) { setRows([]); return; }
    const [a, c] = await Promise.all([
      supabase.from("attendance").select("id, checked_out_at, release_locked, children(full_name)").in("id", holds.map((h) => h.attendance_id)),
      supabase.from("collectors").select("id, full_name, relationship, photo_path").eq("family_id", familyId!),
    ]);
    const atts = (a.data as unknown as Att[]) ?? [];
    const cols = (c.data as Col[]) ?? [];
    setRows((holds as Live[]).map((h) => ({ hold: { ...h, now: new Date().toISOString() }, col: cols.find((x) => x.id === h.collector_id), att: atts.find((x) => x.id === h.attendance_id)! }))
      .filter((r) => r.att));
  }, [familyId]);
  useEffect(() => {
    load();
    const ch = supabase.channel("parent-holds")
      .on("postgres_changes", { event: "*", schema: "public", table: "pickup_holds" }, () => load())
      .on("postgres_changes", { event: "UPDATE", schema: "public", table: "attendance" }, () => load())
      .subscribe();
    const onVis = () => { if (!document.hidden) load(); };
    document.addEventListener("visibilitychange", onVis);
    return () => { supabase.removeChannel(ch); document.removeEventListener("visibilitychange", onVis); };
  }, [load]);
  return { rows, reload: load };
}

export function PickupAlertCard({ hold, col, att, onChange }: { hold: Live; col: Col | undefined; att: Att; onChange: () => void }) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const left = useHoldLeft(hold);
  const child = att.children?.full_name ? babyFirst(att.children.full_name) : "your child";
  const who = col?.full_name ?? "A pickup person";

  const decide = async (approve: boolean) => {
    if (!approve && !window.confirm(`Stop ${who} collecting ${child}? Pickup will be locked and the CSL alerted.`)) return;
    setBusy(true); setErr(null);
    const { error } = await supabase.rpc("decide_pickup", { p_attendance_id: hold.attendance_id, p_approve: approve });
    setBusy(false);
    if (error) setErr(errMsg(error)); else onChange();
  };

  if (att.checked_out_at) return null;
  if (hold.stopped_at) return (
    <div className="alert bad"><b>You stopped this pickup.</b> {child} stays at the crèche. The CSL has been alerted and will call you.</div>);

  return (
    <div className="card stack pickup-alert">
      <div className="row">
        <Photo path={col?.photo_path} className="avatar lg" />
        <div className="grow">
          <h3 style={{ margin: 0 }}>{who} is collecting {child}</h3>
          <div className="muted small">{col?.relationship} · verse confirmed {time(hold.confirmed_at)}</div>
        </div>
      </div>
      {hold.features?.length ? (
        <div className="alert warn" style={{ margin: 0 }}>Staff describe them as: <b>{describe(hold.features)}</b>. If this doesn't sound like {who.split(" ")[0]}, kindly tap <b>Stop</b>.</div>
      ) : null}
      {hold.approved_at
        ? <div className="pill ok" style={{ alignSelf: "flex-start" }}>You approved. Staff can release now.</div>
        : <p className="small" style={{ margin: 0 }}>{left > 0 ? <>Staff release {child} in <b>{mmss(left)}</b> unless you stop it.</> : <>Staff can release {child} now. You can still stop it until they do.</>}</p>}
      <Err msg={err} />
      <div className="row">
        <button className="danger grow" disabled={busy} onClick={() => decide(false)}>Stop</button>
        {!hold.approved_at && <button className="ok grow" disabled={busy} onClick={() => decide(true)}>Approve now</button>}
      </div>
    </div>
  );
}

export default function PickupAlert() {
  const { aid } = useParams();
  const { rows, reload } = usePickupAlerts();
  const r = rows.find((x) => x.hold.attendance_id === aid);
  return (
    <div style={{ marginTop: 16 }}>
      <h1 className="large">Pickup</h1>
      {r ? (r.att.checked_out_at
        ? <div className="card"><h3>{r.att.children?.full_name ? baby(r.att.children.full_name) : "Your child"} was collected at {time(r.att.checked_out_at)}.</h3></div>
        : <PickupAlertCard {...r} onChange={reload} />)
        : <div className="card"><p className="muted">No pickup in progress.</p></div>}
      <Link to="/" className="btn secondary block" style={{ marginTop: 12 }}>Back to Today</Link>
    </div>
  );
}
