import { useCallback, useEffect, useMemo, useState } from "react";
import { baby, babyFirst } from "../../lib/names";
import { niceName, note } from "../../lib/display";
import { Link, useNavigate } from "react-router-dom";
import { supabase, errMsg } from "../../lib/supabase";
import { greeting } from "../../lib/greeting";
import { useAuth } from "../../lib/auth";
import { age, lagosToday, time } from "../../lib/format";
import { actsAsCsl, displayRole, type RosterRow } from "../../lib/types";
import { Err, Loading, Photo, Seg, toast } from "../../components/ui";
import Icon from "../../components/Icon";
import LoggerSheet from "./LoggerSheet";

interface Sess { id: string; label: string; opened_at: string }
interface Abs { child_id: string; kind: "full_day" | "late" | "multi_day"; expected_at: string | null; reason: string; note: string | null }

export function useRoster() {
  const [rows, setRows] = useState<RosterRow[] | null>(null);
  const [sess, setSess] = useState<Sess | null | undefined>(undefined);
  const [abs, setAbs] = useState<Record<string, Abs>>({});
  const [err, setErr] = useState<string | null>(null);
  const load = useCallback(async () => {
    const today = lagosToday();
    const [r, s, a] = await Promise.all([
      supabase.rpc("door_roster"),
      supabase.from("sessions").select("id,label,opened_at").is("closed_at", null).maybeSingle(),
      supabase.from("absences").select("child_id,kind,expected_at,reason,note").lte("start_date", today).gte("end_date", today).is("cancelled_at", null),
    ]);
    const e = r.error ?? s.error ?? a.error;
    if (e) { setErr(errMsg(e)); return; }
    setErr(null); setRows(r.data as RosterRow[]); setSess((s.data as Sess) ?? null);
    setAbs(Object.fromEntries((a.data as Abs[]).map((x) => [x.child_id, x])));
  }, []);
  useEffect(() => {
    load();
    const ch = supabase.channel(`roster-${Math.random().toString(36).slice(2)}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "attendance" }, () => load())
      .on("postgres_changes", { event: "*", schema: "public", table: "absences" }, () => load())
      .subscribe();
    const t = setInterval(load, 60_000);   // safety net if realtime drops
    return () => { supabase.removeChannel(ch); clearInterval(t); };
  }, [load]);
  return { rows, sess, abs, err, load, setErr };
}

export default function Door() {
  const { profile } = useAuth();
  const { rows, sess, abs, err, load, setErr } = useRoster();
  const [q, setQ] = useState("");
  const [filter, setFilter] = useState<"all" | "in" | "out">("all");
  const [busy, setBusy] = useState<string | null>(null);
  const [logFor, setLogFor] = useState<RosterRow | null>(null);
  const nav = useNavigate();
  const csl = actsAsCsl(profile);

  const list = useMemo(() => (rows ?? []).filter((r) => {
    if (q && !`${r.child_name} ${r.family_name}`.toLowerCase().includes(q.toLowerCase())) return false;
    if (filter === "in") return !!r.attendance_id && !r.checked_out_at;
    if (filter === "out") return !r.attendance_id;
    return true;
  }), [rows, q, filter]);

  const run = async (key: string, fn: () => PromiseLike<{ error: unknown }>, ok?: string) => {
    setBusy(key);
    const { error } = await fn();
    setBusy(null);
    if (error) setErr(errMsg(error)); else { if (ok) toast(ok); load(); }
  };

  if (!rows) return <><Err msg={err} />{!err && <Loading />}</>;
  const inCount = rows.filter((r) => r.attendance_id && !r.checked_out_at).length;
  const outCount = rows.filter((r) => r.checked_out_at).length;
  const absent = Object.values(abs).filter((a) => a.kind !== "late").length;

  return (
    <div>
      <p className="greet">{greeting({ role: displayRole(profile), fullName: profile?.full_name })}</p>
      <div className="row" style={{ alignItems: "flex-end" }}>
        <h1 className="large grow">Check-in</h1>
        {sess && <Link className="btn sm" to="/staff/scan" style={{ marginBottom: 6 }}><Icon name="scan" />Scan</Link>}
      </div>
      <p className="subtitle">{sess ? `${sess.label} session · open since ${time(sess.opened_at)}` : "No session open"}</p>

      <div className="stats">
        <div className="stat"><div className="n">{inCount}</div><div className="l">In crèche</div></div>
        <div className="stat"><div className="n">{outCount}</div><div className="l">Collected</div></div>
        <div className="stat"><div className="n">{absent}</div><div className="l">Absent today</div></div>
      </div>

      {!sess && <button className="block" disabled={busy === "open"} onClick={() => run("open", () => supabase.rpc("open_session", { p_label: "Day" }), "Session opened")}>Open today's session</button>}
      <Err msg={err} />

      <input placeholder="Search child or family" value={q} onChange={(e) => setQ(e.target.value)} style={{ margin: "12px 0 10px" }} type="search" />
      <Seg value={filter} onChange={setFilter} options={[{ v: "all", l: `All ${rows.length}` }, { v: "in", l: `In ${inCount}` }, { v: "out", l: "Not in" }]} />

      <div className="roster">
        {list.map((r) => {
          const inNow = !!r.attendance_id && !r.checked_out_at;
          const a = abs[r.child_id];
          return (
            <div className="card" key={r.child_id} style={{ margin: 0 }}>
              <div className="row">
                <Photo path={r.photo_path} />
                <div className="grow">
                  <h3 className="ellipsis">{baby(r.child_name)}</h3>
                  <div className="muted small ellipsis">{age(r.dob)} · {niceName(r.family_name)}</div>
                  {note(r.allergies) && <div className="tag-allergy">⚠ Allergy: {note(r.allergies)}</div>}
                  {note(r.medical_notes) && <div className="tag-allergy">⚠ Medical: {note(r.medical_notes)}</div>}
                </div>
                <div style={{ textAlign: "right" }}>
                  {!r.consent && <span className="pill bad">No consent</span>}
                  {inNow && <span className={`pill ${r.release_locked ? "bad" : "ok"}`}>{r.release_locked ? "LOCKED" : `In ${time(r.checked_in_at)}`}</span>}
                  {r.checked_out_at && <span className="pill info">Out {time(r.checked_out_at)}</span>}
                  {!r.attendance_id && a && <span className="pill warn">{a.kind === "late" ? `Late ~${a.expected_at?.slice(0, 5)}` : `Absent · ${a.reason}`}</span>}
                </div>
              </div>
              {!r.attendance_id && a?.note && <p className="small muted" style={{ margin: "8px 0 0" }}>“{a.note}”</p>}
              {(sess && (!r.attendance_id || inNow)) && (
                <div className="row" style={{ marginTop: 12 }}>
                  {!r.attendance_id && (
                    <button className="sm grow" disabled={!r.consent || busy === r.child_id}
                      onClick={() => run(r.child_id, () => supabase.rpc("check_in", { p_child_id: r.child_id }), `${babyFirst(r.child_name)} checked in`)}>
                      {busy === r.child_id ? "…" : "Check in"}</button>)}
                  {inNow && <button className="sm tinted grow" onClick={() => setLogFor(r)}><Icon name="plus" />Log</button>}
                  {inNow && <button className={`sm grow ${r.release_locked ? "danger" : "ok"}`} onClick={() => nav(`/staff/release/${r.attendance_id}`)}>
                    {r.release_locked ? "CSL release" : "Release"}</button>}
                </div>
              )}
            </div>
          );
        })}
      </div>
      {list.length === 0 && <p className="muted center">No children match.</p>}

      {sess && csl && (
        <button className="block danger tinted" style={{ marginTop: 24 }} disabled={busy === "close" || inCount > 0}
          onClick={() => confirm("Close today's session? All unused pickup codes will be revoked.") && run("close", () => supabase.rpc("close_session"), "Session closed")}>
          {inCount > 0 ? `Close session (release ${inCount} first)` : "Close today's session"}</button>
      )}
      {logFor && <LoggerSheet targets={[{ child_id: logFor.child_id, child_name: logFor.child_name }]} preselect={[logFor.child_id]}
        sessionId={sess?.id ?? null} onClose={() => setLogFor(null)} />}
    </div>
  );
}
