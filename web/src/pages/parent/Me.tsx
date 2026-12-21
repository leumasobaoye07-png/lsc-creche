import { useCallback, useEffect, useState } from "react";
import { baby } from "../../lib/names";
import { note } from "../../lib/display";
import { Link } from "react-router-dom";
import { useAuth } from "../../lib/auth";
import { clearPin } from "../../lib/pin";
import { disablePush, enablePush, needsInstallForPush, pushStatus } from "../../lib/push";
import { prettyNg } from "../../lib/phone";
import { supabase, errMsg } from "../../lib/supabase";
import { age } from "../../lib/format";
import { isStaffRole, type Child } from "../../lib/types";
import { switchView } from "../../lib/view";
import { Err, KindTile, LinkCell, Photo } from "../../components/ui";
import Icon from "../../components/Icon";

export function PushCard() {
  const { session } = useAuth();
  const [st, setSt] = useState<string>("…");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const refresh = useCallback(() => { pushStatus().then(setSt); }, []);
  useEffect(() => { refresh(); }, [refresh]);
  const toggle = async (on: boolean) => {
    setBusy(true); setErr(null);
    try { if (on) await enablePush(session!.user.id); else await disablePush(); } catch (e) { setErr(errMsg(e)); }
    setBusy(false); refresh();
  };
  const ios = needsInstallForPush();
  return (
    <>
      <p className="section-h">Notifications</p>
      <div className="group">
        <div className="cell inset">
          <KindTile color="#ff3b30" icon="bell" />
          <div className="main"><div>App alerts</div>
            <div className="sub">{ios ? "Add to Home Screen first (Share → Add to Home Screen)" : st === "unsupported" ? "Not supported on this browser. Check your Inbox." : st === "denied" ? "Blocked in settings. Allow notifications for this app." : "Check-in, pickup and daily updates"}</div></div>
          <label className="toggle" aria-label="App alerts">
            <input type="checkbox" disabled={busy || ios || st === "unsupported" || st === "denied"} checked={st === "on"} onChange={(e) => toggle(e.target.checked)} />
            <span />
          </label>
        </div>
      </div>
      <p className="section-f">Turn this on so you know the moment your child is checked in or collected. Every alert is also kept in your Inbox.</p>
      <Err msg={err} />
    </>
  );
}

export default function Me() {
  const { profile, session, familyId, signOut } = useAuth();
  const [kids, setKids] = useState<Child[]>([]);
  useEffect(() => {
    supabase.from("children").select("*").eq("family_id", familyId!).eq("active", true).order("full_name").then(({ data }) => setKids((data as Child[]) ?? []));
  }, [familyId]);

  return (
    <div>
      <h1 className="large">Account</h1>
      <div className="card row">
        <div className="avatar xl" style={{ display: "grid", placeItems: "center", fontSize: 32, fontWeight: 600, color: "var(--label2)" }}>{profile?.full_name.slice(0, 1)}</div>
        <div className="grow"><h3 style={{ fontSize: 20 }}>{profile?.full_name}</h3><div className="muted">{prettyNg(profile?.phone)}</div></div>
      </div>

      <p className="section-h">Children</p>
      <div className="group">
        {kids.map((k) => (
          <div key={k.id} className="cell"><Photo path={k.photo_path} className="avatar sm" /><div className="main"><div>{baby(k.full_name)}</div><div className="sub">{age(k.dob)}{note(k.allergies) ? ` · Allergy: ${note(k.allergies)}` : ""}</div></div></div>
        ))}
        <Link to="/children/new" className="cell link"><span className="main" style={{ color: "var(--accent)" }}>Add a child</span><Icon name="plus" className="chev" /></Link>
      </div>

      <PushCard />

      <p className="section-h">Crèche staff</p>
      <div className="group">
        {isStaffRole(profile?.role)
          ? <button className="cell link inset" onClick={() => switchView(session!.user.id, "staff")}><KindTile color="#5856d6" icon="door" /><div className="main"><div>Staff app</div><div className="sub">Back to check-in, log and tools</div></div></button>
          : profile?.staff_requested_at
            ? <div className="cell inset"><KindTile color="#8e8e93" icon="clock" /><div className="main"><div>Staff access requested</div><div className="sub">Waiting for the admin or CSL to approve</div></div></div>
            : <button className="cell link inset" onClick={async () => {
                if (!confirm("Ask the admin for staff access? You keep your parent account too.")) return;
                const { error } = await supabase.rpc("request_staff_access", { p_full_name: profile!.full_name });
                if (error) alert(errMsg(error)); else location.reload();
              }}><KindTile color="#5856d6" icon="door" /><div className="main"><div>I also work at the crèche</div><div className="sub">Request staff access</div></div></button>}
      </div>

      <p className="section-h">Records</p>
      <div className="group">
        <LinkCell to="/reports" icon="doc" color="#ff9500" title="Accident & incident reports" />
        <LinkCell to="/pickup-people" icon="people" color="#34c759" title="Pickup people" />
      </div>

      <p className="section-h">Security</p>
      <div className="group">
        <button className="cell link inset" onClick={async () => { clearPin(session!.user.id); await signOut(); }}>
          <KindTile color="#8e8e93" icon="key" /><div className="main"><div>Reset PIN</div><div className="sub">Signs you out. Ask the CSL for a sign-in code, then set a new PIN.</div></div>
        </button>
        <button className="cell link inset" onClick={signOut}>
          <KindTile color="#ff3b30" icon="logout" /><div className="main" style={{ color: "var(--red)" }}>Sign out</div>
        </button>
      </div>
      <p className="section-f center" style={{ marginTop: 24 }}>Emerging Seed Creche · Living Seed Church</p>
    </div>
  );
}
