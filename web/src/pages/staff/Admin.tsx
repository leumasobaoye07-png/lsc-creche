import { useCallback, useEffect, useMemo, useState } from "react";
import { supabase, errMsg } from "../../lib/supabase";
import { useAuth } from "../../lib/auth";
import { prettyNg } from "../../lib/phone";
import type { AppUser, Role } from "../../lib/types";
import { Err, Loading, Sheet, toast } from "../../components/ui";
import { FunctionsHttpError } from "@supabase/supabase-js";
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

  const [manage, setManage] = useState<AppUser | null>(null);
  const [busy, setBusy] = useState(false);

  const act = async (u: AppUser, action: "deactivate" | "reactivate" | "delete") => {
    const q = action === "delete"
      ? `Permanently delete ${u.full_name}? Their account, family and children are removed. This can't be undone.`
      : action === "deactivate" ? `Deactivate ${u.full_name}? They are signed out and can't use the app. You can reactivate them later.`
      : `Reactivate ${u.full_name}?`;
    if (!confirm(q)) return;
    setBusy(true); setErr(null); setOk(null);
    const { error } = await supabase.functions.invoke("admin-user", { body: { action, user_id: u.user_id } });
    setBusy(false);
    if (error) {
      const body = error instanceof FunctionsHttpError ? await error.context.json().catch(() => null) : null;
      setErr(body?.error ?? "That didn't work. Try again."); setManage(null); return;
    }
    toast(action === "delete" ? "Deleted" : action === "deactivate" ? "Deactivated" : "Reactivated");
    setManage(null); load();
  };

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
          <div className="grow"><b style={{ opacity: u.active ? 1 : 0.5 }}>{u.full_name}</b>{u.user_id === session?.user.id && " (you)"}
            <div className="muted small">{prettyNg(u.phone)}{!u.active && <span style={{ color: "var(--red)" }}> · Deactivated</span>}</div></div>
          <select style={{ width: 140 }} value={u.role} disabled={u.user_id === session?.user.id}
            onChange={(e) => setRole(u, e.target.value as Role)}>
            {ROLES.map((r) => <option key={r.v} value={r.v}>{r.l}</option>)}
          </select>
          {u.user_id !== session?.user.id && <button className="secondary" style={{ padding: "10px 12px" }} aria-label={`Manage ${u.full_name}`} onClick={() => setManage(u)}>•••</button>}
        </div>
      ))}
      {manage && (
        <Sheet title={manage.full_name} onClose={() => setManage(null)}>
          <div className="stack">
            <p className="muted small" style={{ margin: 0 }}>{prettyNg(manage.phone)}</p>
            {manage.active
              ? <button className="block secondary" disabled={busy} onClick={() => act(manage, "deactivate")}>Deactivate</button>
              : <button className="block" disabled={busy} onClick={() => act(manage, "reactivate")}>Reactivate</button>}
            <p className="muted small" style={{ margin: 0 }}>Deactivate signs them out and blocks the app. Their records stay.</p>
            <button className="block danger" disabled={busy} onClick={() => act(manage, "delete")}>Delete permanently</button>
            <p className="muted small" style={{ margin: 0 }}>Only works for people with no history (no check-ins, pickups, reports or log entries). Safety records are never deleted.</p>
          </div>
        </Sheet>
      )}
    </div>
  );
}
