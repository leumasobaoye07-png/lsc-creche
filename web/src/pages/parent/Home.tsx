import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { supabase, errMsg } from "../../lib/supabase";
import { useAuth } from "../../lib/auth";
import type { Attendance, Child, Collector } from "../../lib/types";
import { age, time } from "../../lib/format";
import { Err, Loading, Photo } from "../../components/ui";

export default function Home() {
  const { familyId, profile } = useAuth();
  const [kids, setKids] = useState<Child[] | null>(null);
  const [att, setAtt] = useState<Record<string, Attendance>>({});
  const [cols, setCols] = useState<Record<string, Collector>>({});
  const [err, setErr] = useState<string | null>(null);

  const load = useCallback(async () => {
    const since = new Date(Date.now() - 18 * 3600_000).toISOString();
    const [k, a, c] = await Promise.all([
      supabase.from("children").select("*").eq("family_id", familyId!).eq("active", true).order("full_name"),
      supabase.from("attendance").select("*").gte("checked_in_at", since).order("checked_in_at", { ascending: false }),
      supabase.from("collectors").select("*").eq("family_id", familyId!),
    ]);
    if (k.error || a.error || c.error) { setErr(errMsg(k.error ?? a.error ?? c.error)); return; }
    setKids(k.data as Child[]);
    const m: Record<string, Attendance> = {};
    for (const r of a.data as Attendance[]) if (!m[r.child_id]) m[r.child_id] = r;
    setAtt(m);
    setCols(Object.fromEntries((c.data as Collector[]).map((x) => [x.id, x])));
  }, [familyId]);

  useEffect(() => {
    load();
    const ch = supabase.channel("parent-att")
      .on("postgres_changes", { event: "*", schema: "public", table: "attendance" }, () => load())
      .subscribe();
    const onVis = () => { if (!document.hidden) load(); };
    document.addEventListener("visibilitychange", onVis);
    return () => { supabase.removeChannel(ch); document.removeEventListener("visibilitychange", onVis); };
  }, [load]);

  if (!kids) return <><Err msg={err} />{!err && <Loading />}</>;

  return (
    <div>
      <h2>Hello, {profile?.full_name.split(" ")[0]}</h2>
      <Err msg={err} />
      {kids.length === 0 && (
        <div className="card">
          <p>Add your child to get started. The crèche cannot check a child in until their profile and consent are complete.</p>
        </div>
      )}
      {kids.map((k) => {
        const a = att[k.id];
        const inNow = a && !a.checked_out_at;
        return (
          <div className="card" key={k.id}>
            <div className="row">
              <Photo path={k.photo_path} />
              <div className="grow">
                <h3>{k.full_name}</h3>
                <div className="muted small">{age(k.dob)}{k.allergies ? <> · <span className="tag-allergy">Allergy: {k.allergies}</span></> : null}</div>
                {!k.consent_signed_at && <span className="pill warn">Consent needed</span>}
              </div>
              {inNow ? <span className={`pill ${a.release_locked ? "bad" : "ok"}`}>{a.release_locked ? "Locked" : "In crèche"}</span>
                : a?.checked_out_at ? <span className="pill">Collected</span> : <span className="pill">Not in</span>}
            </div>
            {inNow && (
              <div style={{ marginTop: 12 }}>
                <p className="muted small">Checked in at {time(a.checked_in_at)}.</p>
                {a.release_locked
                  ? <div className="alert bad">Pickup is locked after failed attempts. The CSL will call you to verify.</div>
                  : <Link className="btn block" to={`/pickup/${a.id}`}>Show pickup code</Link>}
              </div>
            )}
            {a?.checked_out_at && (
              <p className="muted small" style={{ marginTop: 10 }}>
                Collected at {time(a.checked_out_at)} by <b>{cols[a.released_to_collector_id ?? ""]?.full_name ?? "authorised collector"}</b>
                {a.release_method === "fallback" ? " (CSL-verified)" : ""}.
              </p>
            )}
          </div>
        );
      })}
      <Link className="btn secondary block" to="/children/new">+ Add a child</Link>
    </div>
  );
}
