import { useCallback, useEffect, useMemo, useState } from "react";
import { baby, babyFirst } from "../../lib/names";
import { note } from "../../lib/display";
import { Link } from "react-router-dom";
import { supabase, errMsg } from "../../lib/supabase";
import { useAuth } from "../../lib/auth";
import type { Attendance, Child, Collector } from "../../lib/types";
import { age, lagosToday, time } from "../../lib/format";
import { type ActivityLog, describe, duration, KIND, lagosDayStartIso } from "../../lib/activity";
import { Empty, Err, KindTile, Loading, Photo, Seg } from "../../components/ui";
import Icon from "../../components/Icon";
import AbsenceSheet from "./AbsenceSheet";
import AlertsNudge from "../../components/AlertsNudge";
import { PickupAlertCard, usePickupAlerts } from "./PickupAlert";
import { greeting } from "../../lib/greeting";
import { MS_COLOR, type Milestone } from "../../lib/milestones";

interface Absence { id: string; child_id: string; kind: string; start_date: string; end_date: string; expected_at: string | null; reason: string; cancelled_at: string | null }

const longDate = () => new Intl.DateTimeFormat("en-GB", { timeZone: "Africa/Lagos", weekday: "long", day: "numeric", month: "long" }).format(new Date());

export default function Home() {
  const { familyId, profile, session } = useAuth();
  const [kids, setKids] = useState<Child[] | null>(null);
  const [sel, setSel] = useState<string | null>(null);
  const [att, setAtt] = useState<Record<string, Attendance>>({});
  const [cols, setCols] = useState<Record<string, Collector>>({});
  const [logs, setLogs] = useState<ActivityLog[]>([]);
  const [abs, setAbs] = useState<Absence[]>([]);
  const [ms, setMs] = useState<Milestone[]>([]);
  const [sheet, setSheet] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const today = lagosToday();
  const alerts = usePickupAlerts();

  const load = useCallback(async () => {
    const dayStart = lagosDayStartIso();
    const [k, a, c, l, b, mi] = await Promise.all([
      supabase.from("children").select("*").eq("family_id", familyId!).eq("active", true).order("full_name"),
      supabase.from("attendance").select("*").gte("checked_in_at", dayStart).order("checked_in_at", { ascending: false }),
      supabase.from("collectors").select("*").eq("family_id", familyId!),
      supabase.from("activity_logs").select("*").gte("at", dayStart).is("deleted_at", null).order("at", { ascending: false }).limit(200),
      supabase.from("absences").select("*").gte("end_date", today).is("cancelled_at", null).order("start_date"),
      supabase.from("milestones").select("*"),
    ]);
    const e = k.error ?? a.error ?? c.error ?? l.error ?? b.error ?? mi.error;
    if (e) { setErr(errMsg(e)); return; }
    setErr(null);
    setKids(k.data as Child[]);
    setSel((s) => s ?? (k.data as Child[])[0]?.id ?? null);
    const m: Record<string, Attendance> = {};
    for (const r of a.data as Attendance[]) if (!m[r.child_id]) m[r.child_id] = r;
    setAtt(m);
    setCols(Object.fromEntries((c.data as Collector[]).map((x) => [x.id, x])));
    setLogs(l.data as ActivityLog[]);
    setAbs(b.data as Absence[]);
    setMs(mi.data as Milestone[]);
  }, [familyId, today]);

  useEffect(() => {
    load();
    const ch = supabase.channel("parent-today")
      .on("postgres_changes", { event: "*", schema: "public", table: "attendance" }, () => load())
      .on("postgres_changes", { event: "*", schema: "public", table: "activity_logs" }, () => load())
      .on("postgres_changes", { event: "*", schema: "public", table: "milestones" }, () => load())
      .subscribe();
    const onVis = () => { if (!document.hidden) load(); };
    document.addEventListener("visibilitychange", onVis);
    return () => { supabase.removeChannel(ch); document.removeEventListener("visibilitychange", onVis); };
  }, [load]);

  const child = kids?.find((k) => k.id === sel) ?? null;
  const myLogs = useMemo(() => logs.filter((l) => l.child_id === sel), [logs, sel]);
  const stats = useMemo(() => {
    const meals = myLogs.filter((l) => l.kind === "meal");
    const naps = myLogs.filter((l) => l.kind === "nap");
    const sleepMin = naps.reduce((s, n) => s + (n.ended_at ? (new Date(n.ended_at).getTime() - new Date(n.at).getTime()) / 60000 : 0), 0);
    const toilet = myLogs.filter((l) => l.kind === "potty" || l.kind === "nappy").length;
    return { meals: meals.length, lastMeal: meals[0]?.details?.amount, sleep: sleepMin, sleeping: naps.some((n) => !n.ended_at), toilet };
  }, [myLogs]);

  const me = Object.values(cols).find((c) => c.kind === "guardian" && c.guardian_user_id === session?.user.id);
  const hello = greeting({ role: "parent", fullName: me?.full_name ?? profile?.full_name, relationship: me?.relationship, childName: child?.full_name ?? kids?.[0]?.full_name });

  if (!kids) return <><Err msg={err} />{!err && <Loading />}</>;

  if (kids.length === 0) return (
    <>
      <h1 className="large">{hello}</h1>
      <Empty icon="baby" title="Add your child" text="Create your child's profile and give consent. The crèche can't check a child in until this is done.">
        <Link className="btn" to="/children/new" style={{ marginTop: 8 }}><Icon name="plus" />Add a child</Link>
      </Empty>
    </>
  );

  const a = child ? att[child.id] : undefined;
  const inNow = !!a && !a.checked_out_at;
  const todayAbs = abs.find((x) => x.child_id === sel && x.start_date <= today && x.end_date >= today);
  const upcoming = abs.filter((x) => x.child_id === sel && !(x === todayAbs));

  const cancelAbs = async (id: string) => {
    const { error } = await supabase.rpc("cancel_absence", { p_id: id });
    if (error) setErr(errMsg(error)); else load();
  };

  return (
    <div>
      <h1 className="large">{hello}</h1>
      <p className="subtitle">Today · {longDate()}</p>
      <Err msg={err} />
      {alerts.rows.filter((r) => !r.att.checked_out_at).map((r) => <PickupAlertCard key={r.hold.attendance_id} {...r} onChange={() => { alerts.reload(); load(); }} />)}
      <AlertsNudge />
      {kids.length > 1 && <Seg value={sel ?? ""} onChange={setSel} options={kids.map((k) => ({ v: k.id, l: k.full_name.split(" ")[0] }))} />}

      {child && (
        <div className="card">
          <div className="row">
            <Photo path={child.photo_path} className="avatar xl" />
            <div className="grow">
              <h3 style={{ fontSize: 20 }}>{baby(child.full_name)}</h3>
              <div className="muted small">{age(child.dob)}{note(child.allergies) ? <> · <span className="tag-allergy">{note(child.allergies)}</span></> : null}</div>
              <div style={{ marginTop: 6 }}>
                {inNow ? <span className={`pill ${a!.release_locked ? "bad" : "ok"}`}>{a!.release_locked ? "Pickup locked" : `In crèche since ${time(a!.checked_in_at)}`}</span>
                  : a?.checked_out_at ? <span className="pill info">Collected {time(a.checked_out_at)}</span>
                  : todayAbs ? <span className="pill warn">{todayAbs.kind === "late" ? `Late · ETA ${todayAbs.expected_at?.slice(0, 5)}` : "Absent today"}</span>
                  : <span className="pill">Not checked in</span>}
              </div>
            </div>
          </div>
          {!child.consent_signed_at && <div className="alert warn">Consent is missing. The crèche can't check {babyFirst(child.full_name)} in.</div>}
          {inNow && (a!.release_locked
            ? <div className="alert bad" style={{ marginBottom: 0 }}>Pickup is locked. The CSL will call you to verify before anyone collects.</div>
            : <div style={{ marginTop: 14 }}>
                <p className="muted small" style={{ margin: "0 0 6px" }}>To collect, just sign the register at the door. Sending someone else? Give them their verse.</p>
                <Link className="btn secondary block" to={`/pickup/${a!.id}`}><Icon name="qr" />Pickup code &amp; verses</Link>
              </div>)}
          {a?.checked_out_at && (
            <p className="muted small" style={{ margin: "12px 0 0" }}>
              Collected by <b>{cols[a.released_to_collector_id ?? ""]?.full_name ?? "an authorised pickup person"}</b>{a.release_method === "fallback" ? " (CSL-verified)" : a.release_method === "verse" ? " (verse confirmed)" : a.release_method === "register" ? " (signed register)" : ""}.
            </p>
          )}
        </div>
      )}

      {(inNow || a?.checked_out_at) && (
        <div className="stats">
          <div className="stat"><div className="n">{stats.meals}</div><div className="l">Meals{stats.lastMeal ? ` · ${stats.lastMeal.toLowerCase()}` : ""}</div></div>
          <div className="stat"><div className="n">{stats.sleeping ? "Zzz" : stats.sleep ? duration(new Date(0).toISOString(), new Date(stats.sleep * 60000).toISOString()) : "—"}</div><div className="l">{stats.sleeping ? "Sleeping now" : "Sleep"}</div></div>
          <div className="stat"><div className="n">{stats.toilet}</div><div className="l">Potty / nappy</div></div>
        </div>
      )}

      {(inNow || a?.checked_out_at || myLogs.length > 0) && (
        <>
          <h2>Timeline</h2>
          <div className="card timeline" style={{ paddingTop: 6, paddingBottom: 6 }}>
            {a?.checked_out_at && <TL color="#007aff" icon="logout" what="Collected" det={cols[a.released_to_collector_id ?? ""]?.full_name} at={a.checked_out_at} />}
            {myLogs.map((l) => {
              const k = KIND[l.kind];
              return <TL key={l.id} color={k.color} icon={k.icon} what={k.label} det={[describe(l), l.note].filter(Boolean).join(" — ")} at={l.at} />;
            })}
            {a && <TL color="#34c759" icon="login" what="Checked in" at={a.checked_in_at} />}
            {myLogs.length === 0 && inNow && <p className="muted small" style={{ padding: "8px 0" }}>Staff updates (meals, naps, nappies) will appear here through the day.</p>}
          </div>
        </>
      )}

      {child && (() => {
        const mine = ms.filter((m) => m.child_id === child.id);
        const seenN = mine.filter((m) => m.seen_on).length;
        const closeN = mine.filter((m) => m.close_at && !m.seen_on).length;
        return (
          <>
            <h2>Milestones</h2>
            <div className="group">
              <Link className="cell link inset" to={`/milestones?c=${child.id}`}>
                <KindTile color={MS_COLOR} icon="sparkle" />
                <div className="main">
                  <div>{closeN ? `${babyFirst(child.full_name)} is very close to something new!` : `${babyFirst(child.full_name)}'s milestones`}</div>
                  <div className="sub">{closeN ? "Watch for it at home, then record the day." : seenN ? `${seenN} recorded so far` : "Record firsts from home. The crèche adds theirs."}</div>
                </div>
                {closeN > 0 && <span className="unread" />}
                <Icon name="chevron" className="chev" />
              </Link>
            </div>
          </>
        );
      })()}

      <h2>Attendance</h2>
      <div className="group">
        <button className="cell link inset" onClick={() => setSheet(true)}>
          <KindTile color="#ff9500" icon="calendar" />
          <div className="main"><div>Report absence or late arrival</div></div>
          <Icon name="chevron" className="chev" />
        </button>
        {[todayAbs, ...upcoming].filter(Boolean).map((x) => (
          <div key={x!.id} className="cell inset">
            <KindTile color="#8e8e93" icon="clock" />
            <div className="main">
              <div>{x!.kind === "late" ? `Late · ETA ${x!.expected_at?.slice(0, 5)}` : x!.kind === "multi_day" ? "Absent (several days)" : "Absent"}</div>
              <div className="sub">{fmtRange(x!.start_date, x!.end_date)} · {x!.reason}</div>
            </div>
            <button className="link" onClick={() => cancelAbs(x!.id)}>Cancel</button>
          </div>
        ))}
      </div>

      <div className="group" style={{ marginTop: 20 }}>
        <Link className="cell link inset" to="/children/new">
          <KindTile color="#34c759" icon="plus" />
          <div className="main">Add another child</div>
          <Icon name="chevron" className="chev" />
        </Link>
      </div>
      {sheet && <AbsenceSheet kids={kids} initialChild={sel ?? undefined} onClose={() => setSheet(false)} onSaved={load} />}
    </div>
  );
}

function TL({ color, icon, what, det, at }: { color: string; icon: string; what: string; det?: string | null; at: string }) {
  return (
    <div className="tl">
      <KindTile color={color} icon={icon} />
      <div className="grow"><div className="row"><span className="what grow">{what}</span><span className="time">{time(at)}</span></div>
        {det && <div className="det">{det}</div>}</div>
    </div>
  );
}

function fmtRange(a: string, b: string) {
  const f = (s: string) => new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short" }).format(new Date(s + "T12:00:00Z"));
  return a === b ? f(a) : `${f(a)} – ${f(b)}`;
}
