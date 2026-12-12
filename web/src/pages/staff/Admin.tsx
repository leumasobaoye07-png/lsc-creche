import { useCallback, useEffect, useMemo, useState } from "react";
import { supabase, errMsg } from "../../lib/supabase";
import { useAuth } from "../../lib/auth";
import { prettyNg } from "../../lib/phone";
import type { AppUser, Role } from "../../lib/types";
import { Err, Loading } from "../../components/ui";
import StaffQueue from "../../components/StaffQueue";

const ROLES: { v: Role; l: string }[] = [
  { v: "parent", l: "Parent" }, { v: "staff", l: "Staff" }, { v: "deputy_csl", l: "Deputy CSL" },
  { v: "csl", l: "CSL" }, { v: "admin", l: "Admin" },
];

export default function Admin() {
  const { session } = useAuth();
  const [rows, setRows] = useState<(AppUser & { created_at: string })[] | null>(null);
  const [q, setQ] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [ok, setOk] = useState<string | null>(null);

  const load = useCallback(async () => {
    const { data, error } = await supabase.from("app_users").select("*").order("created_at", { ascending: false });
    if (error) setErr(errMsg(error)); else setRows(data as (AppUser & { created_at: string })[]);
  }, []);
  useEffect(() => { load(); }, [load]);

  const list = useMemo(() => (rows ?? []).filter((r) => !q || `${r.full_name} ${r.phone}`.toLowerCase().includes(q.toLowerCase())), [rows, q]);

  const setRole = async (u: AppUser, role: Role) => {
    if (!confirm(`Make ${u.full_name} ${ROLES.find((r) => r.v === role)?.l}?`)) return;
    setErr(null); setOk(null);
    const { error } = await supabase.rpc("admin_set_role", { p_user_id: u.user_id, p_role: role });
    if (error) setErr(errMsg(error)); else { setOk(`${u.full_name} is now ${role}.`); load(); }
  };

  if (!rows) return <><Err msg={err} />{!err && <Loading />}</>;
  return (
    <div>
      <h1 className="large">People</h1>
      <StaffQueue admin />
      <p className="section-h">Everyone</p>
      <p className="muted small">Change anyone's role here. Only one CSL at a time.</p>
      <Err msg={err} />{ok && <div className="alert ok">{ok}</div>}
      <input placeholder="Search name or phone" value={q} onChange={(e) => setQ(e.target.value)} />
      {list.map((u) => (
        <div className="card row" key={u.user_id}>
          <div className="grow"><b>{u.full_name}</b>{u.user_id === session?.user.id && " (you)"}
            <div className="muted small">{prettyNg(u.phone)}</div></div>
          <select style={{ width: 140 }} value={u.role} disabled={u.user_id === session?.user.id}
            onChange={(e) => setRole(u, e.target.value as Role)}>
            {ROLES.map((r) => <option key={r.v} value={r.v}>{r.l}</option>)}
          </select>
        </div>
      ))}
    </div>
  );
}
