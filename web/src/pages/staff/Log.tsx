import { useCallback, useEffect, useMemo, useState } from "react";
import { baby } from "../../lib/names";
import { supabase, errMsg } from "../../lib/supabase";
import { useAuth } from "../../lib/auth";
import { time } from "../../lib/format";
import { type ActivityLog, describe, KIND, KINDS, lagosDayStartIso, type Kind } from "../../lib/activity";
import { isCslRole } from "../../lib/types";
import { Empty, Err, KindTile, Loading, toast } from "../../components/ui";
import Icon from "../../components/Icon";
import LoggerSheet, { type LogTarget } from "./LoggerSheet";
import MilestoneSheet from "./MilestoneSheet";
import { MS_COLOR } from "../../lib/milestones";
import { useRoster } from "./Door";

export default function Log() {
  const { session, profile } = useAuth();
  const { rows, sess } = useRoster();
  const [logs, setLogs] = useState<ActivityLog[] | null>(null);
  const [open, setOpen] = useState<Kind | "any" | null>(null);
  const [ms, setMs] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const load = useCallback(async () => {
    const { data, error } = await supabase.from("activity_logs").select("*").gte("at", lagosDayStartIso()).is("deleted_at", null).order("at", { ascending: false }).limit(300);
    if (error) setErr(errMsg(error)); else setLogs(data as ActivityLog[]);
  }, []);
  useEffect(() => {
    load();
    const ch = supabase.channel("staff-log").on("postgres_changes", { event: "*", schema: "public", table: "activity_logs" }, () => load()).subscribe();
    return () => { supabase.removeChannel(ch); };
  }, [load]);

  const present: LogTarget[] = useMemo(() => (rows ?? []).filter((r) => r.attendance_id && !r.checked_out_at)
    .map((r) => ({ child_id: r.child_id, child_name: r.child_name })), [rows]);
  const names = useMemo(() => Object.fromEntries((rows ?? []).map((r) => [r.child_id, baby(r.child_name)])), [rows]);
  const sleeping = (logs ?? []).filter((l) => l.kind === "nap" && !l.ended_at);

  const wake = async (l: ActivityLog) => {
    const { error } = await supabase.from("activity_logs").update({ ended_at: new Date().toISOString() }).eq("id", l.id);
    if (error) setErr(errMsg(error)); else { toast(`${names[l.child_id]?.split(" ")[0] ?? "Child"} is awake`); load(); }
  };
  const remove = async (l: ActivityLog) => {
    if (!confirm("Delete this entry? Parents will no longer see it.")) return;
    const { error } = await supabase.from("activity_logs").update({ deleted_at: new Date().toISOString() }).eq("id", l.id);
    if (error) setErr(errMsg(error)); else load();
  };
  const canDelete = (l: ActivityLog) => l.logged_by === session?.user.id || isCslRole(profile?.role) || profile?.role === "admin";

  return (
    <div>
      <h1 className="large">Daily log</h1>
      <p className="subtitle">{present.length} children in crèche</p>
      <Err msg={err} />
      {!sess ? <div className="alert warn">Open today's session on the Door tab first.</div> : present.length === 0 ? <div className="alert info">Check children in to start logging.</div> : (
        <>
          <p className="section-h" style={{ marginTop: 6 }}>Log for a group</p>
          <div className="grid-kinds">
            {KINDS.map((k) => (
              <button key={k.kind} className="kind" onClick={() => setOpen(k.kind)}><KindTile color={k.color} icon={k.icon} lg />{k.label}</button>
            ))}
          </div>
          <div className="group" style={{ marginTop: 14 }}>
            <button className="cell link inset" onClick={() => setMs(true)}>
              <KindTile color={MS_COLOR} icon="sparkle" />
              <div className="main"><div>Milestone</div><div className="sub">Something new? Parents are told straight away.</div></div>
              <Icon name="chevron" className="chev" />
            </button>
          </div>
        </>
      )}

      {sleeping.length > 0 && (
        <>
          <h2>Sleeping now</h2>
          <div className="group">
            {sleeping.map((l) => (
              <div key={l.id} className="cell inset">
                <KindTile color={KIND.nap.color} icon="nap" />
                <div className="main"><div>{names[l.child_id] ?? "Child"}</div><div className="sub">Since {time(l.at)}</div></div>
                <button className="sm tinted" onClick={() => wake(l)}>Woke up</button>
              </div>
            ))}
          </div>
        </>
      )}

      <h2>Today</h2>
      {!logs ? <Loading /> : logs.length === 0 ? <Empty icon="list" title="Nothing logged yet" text="Meals, naps and nappies you log appear here and in parents' apps." /> : (
        <div className="group">
          {logs.map((l) => {
            const k = KIND[l.kind];
            return (
              <div key={l.id} className="cell inset">
                <KindTile color={k.color} icon={k.icon} />
                <div className="main">
                  <div className="row"><span className="grow ellipsis"><b style={{ fontWeight: 600 }}>{names[l.child_id]?.split(" ")[0] ?? "Child"}</b> · {k.label}</span><span className="small muted tabular">{time(l.at)}</span></div>
                  <div className="sub">{[describe(l), l.note].filter(Boolean).join(" — ")}</div>
                </div>
                {canDelete(l) && <button className="icon" aria-label="Delete" onClick={() => remove(l)} style={{ color: "var(--label3)" }}><Icon name="trash" size={18} /></button>}
              </div>
            );
          })}
        </div>
      )}
      {open && <LoggerSheet targets={present} preselect={open === "any" ? [] : present.map((p) => p.child_id)} initialKind={open === "any" ? undefined : open}
        sessionId={sess?.id ?? null} onClose={() => setOpen(null)} onSaved={load} />}
      {ms && <MilestoneSheet targets={present} onClose={() => setMs(false)} />}
    </div>
  );
}
