import { useCallback, useEffect, useMemo, useState } from "react";
import { supabase, errMsg } from "../../lib/supabase";
import { useAuth } from "../../lib/auth";
import { prettyNg } from "../../lib/phone";
import type { AppUser, Role } from "../../lib/types";
import { Err, Loading, Sheet, toast } from "../../components/ui";
import { FunctionsHttpError } from "@supabase/supabase-js";
import PinConfirm from "../../components/PinConfirm";
import { normalizeNg } from "../../lib/phone";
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

  const [newPhone, setNewPhone] = useState("");
  const [moveTo, setMoveTo] = useState("");
  const [pin, setPinFor] = useState<{ title: string; run: () => void } | null>(null);

  type Action = "deactivate" | "reactivate" | "delete" | "change_phone" | "move_family";
  const DONE: Record<Action, string> = { delete: "Deleted", deactivate: "Deactivated", reactivate: "Reactivated", change_phone: "Phone number changed", move_family: "Family moved" };

  const ask = (u: AppUser, action: Action) => {
    const target = rows?.find((r) => r.user_id === moveTo);
    const q: Record<Action, string> = {
      delete: `Permanently delete ${u.full_name}? Their account, family and children are removed. This can't be undone.`,
      deactivate: `Deactivate ${u.full_name}? They are signed out and can't use the app. You can reactivate them later.`,
      reactivate: `Reactivate ${u.full_name}?`,
      change_phone: `Move ${u.full_name}'s account to ${newPhone}? They sign in with the new number from now on. The old number stops working.`,
      move_family: `Move ${u.full_name}'s family and children to ${target?.full_name ?? "the selected account"}?`,
    };
    if (action === "change_phone" && !normalizeNg(newPhone)) { setErr("Enter a valid new number."); return; }
    if (action === "move_family" && !target) { setErr("Pick the account to move the family to."); return; }
    if (!confirm(q[action])) return;
    if (action === "deactivate" || action === "reactivate") { act(u, action); return; }
    setPinFor({ title: action === "delete" ? "Delete this person" : action === "change_phone" ? "Change their number" : "Move this family", run: () => act(u, action) });
  };

  const act = async (u: AppUser, action: Action) => {
    setPinFor(null);
    setBusy(true); setErr(null); setOk(null);
    const { error } = await supabase.functions.invoke("admin-user", { body: { action, user_id: u.user_id, phone: newPhone, to_user_id: moveTo } });
    setBusy(false);
    if (error) {
      const body = error instanceof FunctionsHttpError ? await error.context.json().catch(() => null) : null;
      setErr(body?.error ?? "That didn't work. Try again."); setManage(null); return;
    }
    toast(DONE[action]);
    setManage(null); setNewPhone(""); setMoveTo(""); load();
  };

  const list = useMemo(() => (rows ?? []).filter((r) => !q || `${r.full_name} ${r.phone}`.toLowerCase().includes(q.toLowerCase())), [rows, q]);

  const setRole = async (u: AppUser, role: Role) => {
    if (!confirm(`Make ${u.full_name} ${ROLES.find((r) => r.v === role)?.l}?`)) return;
    setErr(null); setOk(null);
    const { error } = await supabase.rpc("admin_set_role", { p_user_id: u.user_id, p_role: role });
    if (error) setErr(errMsg(error)); else { setOk(`${u.full_name} is now ${role}.`); load(); }
  };

  const setHoldsCsl = async (u: AppUser, on: boolean) => {
    if (!confirm(on ? `Make ${u.full_name} the CSL as well as admin? They are shown as the CSL.` : `${u.full_name} stops being the CSL (stays admin)?`)) return;
    setErr(null); setOk(null);
    const { error } = await supabase.rpc("admin_set_holds_csl", { p_user_id: u.user_id, p_on: on });
    if (error) setErr(errMsg(error)); else { setOk(on ? `${u.full_name} is now CSL and admin.` : `${u.full_name} is no longer CSL.`); load(); }
  };

  if (!rows) return <><Err msg={err} />{!err && <Loading />}</>;
  return (
    <div>
      <h1 className="large">People</h1>
      <StaffQueue admin />
      <p className="section-h">Everyone</p>
      <p className="muted small">Change anyone's role here. Only one CSL at a time. Admins can do everything the CSL does and get CSL alerts; tick "Also the CSL" for the admin who is the CSL.</p>
      <Err msg={err} />{ok && <div className="alert ok">{ok}</div>}
      <input placeholder="Search name or phone" value={q} onChange={(e) => setQ(e.target.value)} />
      {list.map((u) => (
        <div className="card row" key={u.user_id}>
          <div className="grow"><b style={{ opacity: u.active ? 1 : 0.5 }}>{u.full_name}</b>{u.user_id === session?.user.id && " (you)"}
            <div className="muted small">{prettyNg(u.phone)}{!u.active && <span style={{ color: "var(--red)" }}> · Deactivated</span>}</div>
            {u.role === "admin" && (
              <label className="small" style={{ display: "flex", gap: 6, alignItems: "center", marginTop: 4 }}>
                <input type="checkbox" style={{ width: "auto" }} checked={!!u.holds_csl} onChange={(e) => setHoldsCsl(u, e.target.checked)} />
                Also the CSL
              </label>
            )}</div>
          <select style={{ width: 140 }} value={u.role} disabled={u.user_id === session?.user.id}
            onChange={(e) => setRole(u, e.target.value as Role)}>
            {ROLES.map((r) => <option key={r.v} value={r.v}>{r.l}</option>)}
          </select>
          {u.user_id !== session?.user.id && <button className="secondary" style={{ padding: "10px 12px" }} aria-label={`Manage ${u.full_name}`} onClick={() => { setManage(u); setNewPhone(""); setMoveTo(""); }}>•••</button>}
        </div>
      ))}
      {manage && (
        <Sheet title={manage.full_name} onClose={() => setManage(null)}>
          <div className="stack">
            <p className="muted small" style={{ margin: 0 }}>{prettyNg(manage.phone)}</p>
            {manage.active
              ? <button className="block secondary" disabled={busy} onClick={() => ask(manage, "deactivate")}>Deactivate</button>
              : <button className="block" disabled={busy} onClick={() => ask(manage, "reactivate")}>Reactivate</button>}
            <p className="muted small" style={{ margin: 0 }}>Deactivate signs them out and blocks the app. Their records stay.</p>
            <p className="section-h" style={{ margin: "12px 0 0" }}>New phone number</p>
            <div className="row">
              <input className="grow" inputMode="tel" placeholder="0803 123 4567" value={newPhone} onChange={(e) => setNewPhone(e.target.value)} />
              <button disabled={busy || newPhone.replace(/\D/g, "").length < 10} onClick={() => ask(manage, "change_phone")}>Change</button>
            </div>
            <p className="muted small" style={{ margin: 0 }}>For a new SIM. Everything stays: family, children, history, role.</p>
            <p className="section-h" style={{ margin: "12px 0 0" }}>Move family to another account</p>
            <div className="row">
              <select className="grow" value={moveTo} onChange={(e) => setMoveTo(e.target.value)}>
                <option value="">Choose account…</option>
                {(rows ?? []).filter((r) => r.user_id !== manage.user_id && r.active).map((r) => <option key={r.user_id} value={r.user_id}>{r.full_name} · {prettyNg(r.phone)}</option>)}
              </select>
              <button disabled={busy || !moveTo} onClick={() => ask(manage, "move_family")}>Move</button>
            </div>
            <p className="muted small" style={{ margin: 0 }}>When the parent already has another account. The other account must not have a family yet.</p>
            <p className="section-h" style={{ margin: "12px 0 0" }}>Remove</p>
            <button className="block danger" disabled={busy} onClick={() => ask(manage, "delete")}>Delete permanently</button>
            <p className="muted small" style={{ margin: 0 }}>Only works for people with no history (no check-ins, pickups, reports or log entries). Safety records are never deleted.</p>
          </div>
        </Sheet>
      )}
      {pin && <PinConfirm title={pin.title} onOk={pin.run} onCancel={() => setPinFor(null)} />}
    </div>
  );
}
