import { useEffect, useState } from "react";
import { useAuth } from "../../lib/auth";
import { clearPin } from "../../lib/pin";
import { disablePush, enablePush, needsInstallForPush, pushStatus } from "../../lib/push";
import { prettyNg } from "../../lib/phone";
import { errMsg } from "../../lib/supabase";
import { Err } from "../../components/ui";

export function PushCard() {
  const { session } = useAuth();
  const [st, setSt] = useState<string>("…");
  const [err, setErr] = useState<string | null>(null);
  const refresh = () => pushStatus().then(setSt);
  useEffect(() => { refresh(); }, []);
  return (
    <div className="card stack">
      <h3>Notifications</h3>
      {needsInstallForPush() ? (
        <p className="muted small">On iPhone, tap Share → <b>Add to Home Screen</b>, then open the app from your home screen to turn on alerts. Until then you still get SMS.</p>
      ) : st === "unsupported" ? <p className="muted small">This browser cannot receive app alerts. You will get SMS instead.</p>
        : st === "denied" ? <p className="muted small">Alerts are blocked in your browser settings. You will get SMS instead.</p>
        : st === "on" ? <><p className="muted small">Check-in and pickup alerts are on for this device.</p>
            <button className="secondary" onClick={async () => { await disablePush(); refresh(); }}>Turn off on this device</button></>
        : <><p className="muted small">Get instant check-in and pickup alerts. Security alerts always come by SMS too.</p>
            <button onClick={async () => { try { await enablePush(session!.user.id); setErr(null); } catch (e) { setErr(errMsg(e)); } refresh(); }}>Turn on alerts</button></>}
      <Err msg={err} />
    </div>
  );
}

export default function Me() {
  const { profile, session, signOut } = useAuth();
  return (
    <div>
      <h2>{profile?.full_name}</h2>
      <p className="muted">{prettyNg(profile?.phone)}</p>
      <PushCard />
      <div className="card stack">
        <h3>Security</h3>
        <p className="muted small">Forgot your PIN? Reset it below. You will sign in again by SMS, then set a new PIN.</p>
        <button className="secondary" onClick={async () => { clearPin(session!.user.id); await signOut(); }}>Reset PIN and sign out</button>
        <button className="danger" onClick={signOut}>Sign out</button>
      </div>
    </div>
  );
}
