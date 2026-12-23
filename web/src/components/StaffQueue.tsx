import { useCallback, useEffect, useState } from "react";
import { supabase, errMsg } from "../lib/supabase";
import { prettyNg } from "../lib/phone";
import { dateTime } from "../lib/format";
import type { Role } from "../lib/types";
import { Err, toast } from "./ui";

interface Pending { user_id: string; full_name: string; phone: string; requested_at: string }

const ROLES: { v: Role; l: string }[] = [{ v: "staff", l: "Staff" }, { v: "deputy_csl", l: "Deputy CSL" }, { v: "csl", l: "CSL" }, { v: "admin", l: "Admin" }];

/** Pending "I'm crèche staff" sign-ups. Admin can grant any role; CSL/deputy can grant Staff. */
export default function StaffQueue({ admin }: { admin: boolean }) {
  const [rows, setRows] = useState<Pending[] | null>(null);
  const [role, setRole] = useState<Record<string, Role>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  const load = useCallback(async () => {
    const { data, error } = await supabase.rpc("pending_staff_requests");
    if (error) setErr(errMsg(error)); else setRows(data as Pending[]);
  }, []);
  useEffect(() => { load(); }, [load]);

  const decide = async (p: Pending, r: Role | null) => {
    if (!confirm(r ? `Give ${p.full_name} ${ROLES.find((x) => x.v === r)?.l} access?` : `Decline ${p.full_name}?`)) return;
    setBusy(p.user_id); setErr(null);
    const { error } = await supabase.rpc("decide_staff_request", { p_user_id: p.user_id, p_role: r });
    setBusy(null);
    if (error) { setErr(errMsg(error)); return; }
    toast(r ? `${p.full_name} approved` : "Request declined");
    load();
  };

  if (!rows || (rows.length === 0 && !err)) return null;
  return (
    <>
      <p className="section-h">Staff sign-ups waiting · {rows.length}</p>
      <Err msg={err} />
      {rows.map((p) => (
        <div className="card stack" key={p.user_id}>
          <div>
            <b>{p.full_name}</b>
            <div className="muted small">{prettyNg(p.phone)} · asked {dateTime(p.requested_at)}</div>
          </div>
          <p className="small muted" style={{ margin: 0 }}>Only approve people you know work at the crèche.</p>
          {admin && (
            <select aria-label={`Role for ${p.full_name}`} value={role[p.user_id] ?? "staff"} onChange={(e) => setRole({ ...role, [p.user_id]: e.target.value as Role })}>
              {ROLES.map((r) => <option key={r.v} value={r.v}>{r.l}</option>)}
            </select>
          )}
          <div className="row">
            <button className="grow" disabled={busy === p.user_id} onClick={() => decide(p, admin ? role[p.user_id] ?? "staff" : "staff")}>Approve</button>
            <button className="secondary" disabled={busy === p.user_id} onClick={() => decide(p, null)}>Decline</button>
          </div>
        </div>
      ))}
    </>
  );
}
