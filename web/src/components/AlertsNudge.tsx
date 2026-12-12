import { useCallback, useEffect, useState } from "react";
import { useAuth } from "../lib/auth";
import { enablePush, needsInstallForPush, pushStatus } from "../lib/push";
import { errMsg } from "../lib/supabase";
import { Err, KindTile } from "./ui";

/** Shown until alerts are on. Without them a parent can't stop a wrong pickup in time. */
export default function AlertsNudge() {
  const { session } = useAuth();
  const [st, setSt] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const refresh = useCallback(() => { pushStatus().then(setSt); }, []);
  useEffect(() => { refresh(); }, [refresh]);
  if (!st || st === "on") return null;
  const ios = needsInstallForPush();
  const on = async () => {
    setBusy(true); setErr(null);
    try { await enablePush(session!.user.id); } catch (e) { setErr(errMsg(e)); }
    setBusy(false); refresh();
  };
  return (
    <div className="card stack" style={{ borderColor: "var(--orange)" }}>
      <div className="nudge">
        <KindTile color="#ff3b30" icon="bell" />
        <div className="grow"><b>Turn on alerts</b>
          <div className="muted small">When someone collects your child you get an alert with a <b>Stop</b> button. Without alerts you can't stop a wrong pickup in time.</div></div>
      </div>
      {ios ? <p className="small" style={{ margin: 0 }}>On iPhone: tap Share, then <b>Add to Home Screen</b>. Open the app from your home screen and turn alerts on here.</p>
        : st === "denied" ? <p className="small" style={{ margin: 0 }}>Alerts are blocked. Allow notifications for this site in your phone's settings.</p>
        : st === "unsupported" ? <p className="small" style={{ margin: 0 }}>This browser can't show alerts. Open the app in Chrome (Android) or Safari (iPhone).</p>
        : <button className="block" disabled={busy} onClick={on}>{busy ? "Turning on…" : "Turn on alerts"}</button>}
      <Err msg={err} />
    </div>
  );
}
