import { useCallback, useEffect, useMemo, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { supabase, errMsg } from "../../lib/supabase";
import { useAuth } from "../../lib/auth";
import { age, time } from "../../lib/format";
import { isCslRole, type RosterRow } from "../../lib/types";
import { Err, Loading, Photo } from "../../components/ui";

interface Sess { id: string; label: string; opened_at: string }

export function useRoster() {
  const [rows, setRows] = useState<RosterRow[] | null>(null);
  const [sess, setSess] = useState<Sess | null | undefined>(undefined);
  const [err, setErr] = useState<string | null>(null);
  const load = useCallback(async () => {
    const [r, s] = await Promise.all([
      supabase.rpc("door_roster"),
      supabase.from("sessions").select("id,label,opened_at").is("closed_at", null).maybeSingle(),
    ]);
    if (r.error || s.error) { setErr(errMsg(r.error ?? s.error)); return; }
    setErr(null); setRows(r.data as RosterRow[]); setSess((s.data as Sess) ?? null);
  }, []);
  useEffect(() => {
    load();
    const ch = supabase.channel("door")
      .on("postgres_changes", { event: "*", schema: "public", table: "attendance" }, () => load()).subscribe();
    const t = setInterval(load, 60_000);   // safety net if realtime drops
    return () => { supabase.removeChannel(ch); clearInterval(t); };
  }, [load]);
  return { rows, sess, err, load, setErr };
}

export default function Door() {
  const { profile } = useAuth();
  const { rows, sess, err, load, setErr } = useRoster();
  const [q, setQ] = useState("");
  const [filter, setFilter] = useState<"all" | "in" | "out">("all");
  const [busy, setBusy] = useState<string | null>(null);
  const nav = useNavigate();
  const csl = isCslRole(profile?.role);

  const list = useMemo(() => (rows ?? []).filter((r) => {
    if (q && !`${r.child_name} ${r.family_name}`.toLowerCase().includes(q.toLowerCase())) return false;
    if (filter === "in") return !!r.attendance_id && !r.checked_out_at;
    if (filter === "out") return !r.attendance_id;
    return true;
  }), [rows, q, filter]);

  const run = async (key: string, fn: () => PromiseLike<{ error: unknown }>) => {
    setBusy(key);
    const { error } = await fn();
    setBusy(null);
    if (error) setErr(errMsg(error)); else load();
  };

  if (!rows) return <><Err msg={err} />{!err && <Loading />}</>;
  const inCount = rows.filter((r) => r.attendance_id && !r.checked_out_at).length;

  return (
    <div>
      <div className="card row wrap">
        <div className="grow">
          {sess ? <><b>{sess.label} session open</b><div className="muted small">Since {time(sess.opened_at)} · {inCount} in crèche</div></>
            : <b>No session open</b>}
        </div>
        {!sess && <button disabled={busy === "open"} onClick={() => run("open", () => supabase.rpc("open_session", { p_label: "Day" }))}>Open session</button>}
        {sess && <Link className="btn" to="/staff/scan">Scan pickup QR</Link>}
        {sess && csl && <button className="secondary" disabled={busy === "close" || inCount > 0}
          title={inCount > 0 ? "Release every child first" : ""}
          onClick={() => confirm("Close today's session? All unused codes will be revoked.") && run("close", () => supabase.rpc("close_session"))}>Close session</button>}
      </div>
      <Err msg={err} />
      <div className="row" style={{ margin: "10px 0" }}>
        <input className="grow" placeholder="Search child or family" value={q} onChange={(e) => setQ(e.target.value)} />
        <select style={{ width: 120 }} value={filter} onChange={(e) => setFilter(e.target.value as typeof filter)}>
          <option value="all">All</option><option value="in">In now</option><option value="out">Not in</option>
        </select>
      </div>
      <div className="roster">
        {list.map((r) => {
          const inNow = !!r.attendance_id && !r.checked_out_at;
          return (
            <div className="card" key={r.child_id}>
              <div className="row">
                <Photo path={r.photo_path} />
                <div className="grow">
                  <h3>{r.child_name}</h3>
                  <div className="muted small">{age(r.dob)} · {r.family_name}</div>
                  {r.allergies && <div className="tag-allergy">⚠ {r.allergies}</div>}
                </div>
              </div>
              <div className="row" style={{ marginTop: 10 }}>
                <div className="grow small">
                  {!r.consent && <span className="pill bad">No consent</span>}
                  {inNow && <span className={`pill ${r.release_locked ? "bad" : "ok"}`}>{r.release_locked ? "LOCKED" : `In ${time(r.checked_in_at)}`}</span>}
                  {r.checked_out_at && <span className="pill">Out {time(r.checked_out_at)}</span>}
                </div>
                {!r.attendance_id && sess && (
                  <button disabled={!r.consent || busy === r.child_id}
                    onClick={() => run(r.child_id, () => supabase.rpc("check_in", { p_child_id: r.child_id }))}>
                    {busy === r.child_id ? "…" : "Check in"}</button>)}
                {inNow && <button className={r.release_locked ? "danger" : "ok"} onClick={() => nav(`/staff/release/${r.attendance_id}`)}>
                  {r.release_locked ? "CSL release" : "Release"}</button>}
              </div>
            </div>
          );
        })}
      </div>
      {list.length === 0 && <p className="muted center">No children match.</p>}
    </div>
  );
}
