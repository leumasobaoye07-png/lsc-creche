import { useEffect, useState } from "react";
import { baby } from "../../lib/names";
import { supabase, errMsg } from "../../lib/supabase";
import { useAuth } from "../../lib/auth";
import type { RosterRow } from "../../lib/types";
import { Err } from "../../components/ui";

export default function Incident() {
  const { session } = useAuth();
  const [forms, setForms] = useState<{ code: string; title: string }[]>([]);
  const [kids, setKids] = useState<RosterRow[]>([]);
  const [f, setF] = useState({ form: "6", child: "", what: "", action: "", witnesses: "" });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [ok, setOk] = useState(false);
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => setF({ ...f, [k]: e.target.value });

  useEffect(() => {
    supabase.from("form_templates").select("code,title").eq("active", true).order("code").then(({ data }) => setForms(data ?? []));
    supabase.rpc("door_roster").then(({ data }) => setKids(((data as RosterRow[]) ?? []).filter((r) => r.attendance_id)));
  }, []);

  const save = async () => {
    if (!f.child || f.what.trim().length < 10 || f.action.trim().length < 5) { setErr("Choose a child and describe what happened and what was done."); return; }
    setBusy(true); setErr(null);
    const { data: s } = await supabase.from("sessions").select("id").is("closed_at", null).maybeSingle();
    const { error } = await supabase.from("incident_reports").insert({
      form_code: f.form, child_id: f.child, session_id: s?.id ?? null, reported_by: session!.user.id,
      payload: { what: f.what.trim(), action: f.action.trim(), witnesses: f.witnesses.trim() },
    });
    setBusy(false);
    if (error) setErr(errMsg(error)); else { setOk(true); setF({ ...f, child: "", what: "", action: "", witnesses: "" }); }
  };

  return (
    <div className="card stack" style={{ marginTop: 16 }}>
      <h1 className="large" style={{margin:0}}>Incident report</h1>
      {ok && <div className="alert ok">Report saved. The parent can read and acknowledge it in their app.</div>}
      <div><label>Form</label><select value={f.form} onChange={set("form")}>{forms.map((x) => <option key={x.code} value={x.code}>Form {x.code}: {x.title}</option>)}</select></div>
      <div><label>Child (checked in today)</label><select value={f.child} onChange={set("child")}>
        <option value="">Select…</option>{kids.map((k) => <option key={k.child_id} value={k.child_id}>{baby(k.child_name)}</option>)}</select></div>
      <div><label>What happened (time, place, injury)</label><textarea rows={4} value={f.what} onChange={set("what")} /></div>
      <div><label>Action taken</label><textarea rows={3} value={f.action} onChange={set("action")} /></div>
      <div><label>Witnesses</label><input value={f.witnesses} onChange={set("witnesses")} /></div>
      <Err msg={err} />
      <button className="block" disabled={busy} onClick={save}>{busy ? "Saving…" : "Save report"}</button>
      <p className="muted small">Serious injury or security concern: call the parent and the CSL now. Do not wait for the app.</p>
    </div>
  );
}
