import { useCallback, useEffect, useState } from "react";
import { supabase, errMsg } from "../../lib/supabase";
import { useAuth } from "../../lib/auth";
import { prettyNg } from "../../lib/phone";
import { dateTime } from "../../lib/format";
import type { CollectorRequest } from "../../lib/types";
import { Err, Loading, Photo } from "../../components/ui";
import StaffQueue from "../../components/StaffQueue";

type Req = CollectorRequest & { families: { name: string } | null };

export default function Requests() {
  const { session } = useAuth();
  const [rows, setRows] = useState<Req[] | null>(null);
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  const load = useCallback(async () => {
    const { data, error } = await supabase.from("collector_requests").select("*, families(name)")
      .eq("status", "pending").order("created_at");
    if (error) setErr(errMsg(error)); else setRows(data as Req[]);
  }, []);
  useEffect(() => {
    load();
    const ch = supabase.channel("csl-req")
      .on("postgres_changes", { event: "*", schema: "public", table: "collector_requests" }, () => load()).subscribe();
    return () => { supabase.removeChannel(ch); };
  }, [load]);

  const decide = async (id: string, approve: boolean) => {
    if (!approve && !(notes[id] ?? "").trim()) { setErr("Add a note for the parent when rejecting."); return; }
    setBusy(id); setErr(null);
    const { error } = await supabase.rpc("decide_collector_request", { p_request_id: id, p_approve: approve, p_note: notes[id]?.trim() || null });
    setBusy(null);
    if (error) setErr(errMsg(error)); else load();
  };

  if (!rows) return <><Err msg={err} />{!err && <Loading />}</>;
  return (
    <div>
      <h1 className="large">Requests</h1>
      <StaffQueue admin={false} />
      <Err msg={err} />
      {rows.length === 0 && <p className="muted">No pending pickup person requests.</p>}
      {rows.map((r) => (
        <div className="card stack" key={r.id}>
          <div className="row">
            <Photo path={r.photo_path} className="avatar lg" />
            <div className="grow">
              <h3>{r.full_name}</h3>
              <div className="small">{r.relationship} for <b>{r.families?.name}</b></div>
              <div className="muted small">{r.kind === "one_off" ? "One-time" : "Regular"} · {prettyNg(r.phone)}</div>
              {!r.photo_path && <div className="pill warn" style={{ marginTop: 4 }}>No photo: staff will describe them at pickup</div>}
              <div className="muted small">From {dateTime(r.valid_from)}{r.valid_to ? ` until ${dateTime(r.valid_to)}` : ""}</div>
            </div>
          </div>
          <p className="small"><b>Reason:</b> {r.reason}</p>
          <input placeholder="Note to parent (required to reject)" value={notes[r.id] ?? ""} onChange={(e) => setNotes({ ...notes, [r.id]: e.target.value })} />
          {r.requested_by === session?.user.id
            ? <p className="muted small">You made this request. Another CSL must decide it.</p>
            : <div className="row">
                <button className="ok grow" disabled={busy === r.id} onClick={() => decide(r.id, true)}>Approve</button>
                <button className="danger grow" disabled={busy === r.id} onClick={() => decide(r.id, false)}>Reject</button>
              </div>}
        </div>
      ))}
    </div>
  );
}
