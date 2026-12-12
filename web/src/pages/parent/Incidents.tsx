import { useCallback, useEffect, useState } from "react";
import { baby } from "../../lib/names";
import { supabase, errMsg } from "../../lib/supabase";
import { dateTime } from "../../lib/format";
import { Err, Loading } from "../../components/ui";

interface Inc { id: string; form_code: string; payload: Record<string, string>; reported_at: string; parent_ack_at: string | null;
  children: { full_name: string } | null; form_templates: { title: string } | null }

export default function Incidents() {
  const [rows, setRows] = useState<Inc[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const load = useCallback(async () => {
    const { data, error } = await supabase.from("incident_reports")
      .select("id, form_code, payload, reported_at, parent_ack_at, children(full_name), form_templates(title)")
      .order("reported_at", { ascending: false }).limit(50);
    if (error) setErr(errMsg(error)); else setRows(data as unknown as Inc[]);
  }, []);
  useEffect(() => { load(); }, [load]);

  const ack = async (id: string) => {
    const { error } = await supabase.rpc("ack_incident", { p_id: id });
    if (error) setErr(errMsg(error)); else load();
  };

  if (!rows) return <><Err msg={err} />{!err && <Loading />}</>;
  return (
    <div>
      <h1 className="large">Reports</h1>
      <Err msg={err} />
      {rows.length === 0 && <p className="muted">No accident or incident reports. 🙏</p>}
      {rows.map((r) => (
        <div className="card stack" key={r.id}>
          <div className="row"><h3 className="grow">{r.form_templates?.title.replace(/\s*\(UNCONFIRMED\)/, "") ?? `Form ${r.form_code}`}</h3>
            {r.parent_ack_at ? <span className="pill ok">Acknowledged</span> : <span className="pill warn">New</span>}</div>
          <div className="muted small">{baby(r.children?.full_name)} · {dateTime(r.reported_at)}</div>
          {r.payload.what && <p><b>What happened:</b> {r.payload.what}</p>}
          {r.payload.action && <p><b>Action taken:</b> {r.payload.action}</p>}
          {!r.parent_ack_at && <button onClick={() => ack(r.id)}>I have read this report</button>}
        </div>
      ))}
    </div>
  );
}
