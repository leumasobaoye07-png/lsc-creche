import { useState } from "react";
import { checkPin, hasPin, setPin } from "../lib/pin";
import { useAuth } from "../lib/auth";
import { Pad } from "./PinGate";

/** Full-screen PIN check before a dangerous action. Creates a PIN on this device if there is none. */
export default function PinConfirm({ title, onOk, onCancel }: { title: string; onOk: () => void; onCancel: () => void }) {
  const { session, signOut } = useAuth();
  const uid = session!.user.id;
  const [first, setFirst] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const creating = !hasPin(uid);

  return (
    <div style={{ position: "fixed", inset: 0, zIndex: 100, background: "var(--bg)", overflowY: "auto" }}>
      <div className="app" style={{ maxWidth: 420 }}>
        <button className="link" onClick={onCancel} style={{ marginTop: 12 }}>Cancel</button>
        {creating && !first && <Pad title="Create a PIN" sub={`You need a 4-digit PIN on this device to ${title.toLowerCase()}.`} err={err} onDone={(p) => { setFirst(p); setErr(null); }} />}
        {creating && first && <Pad title="Confirm your PIN" onDone={async (p) => {
          if (p !== first) { setFirst(null); setErr("PINs didn't match. Try again."); return; }
          await setPin(uid, p); onOk();
        }} />}
        {!creating && <Pad title="Enter your PIN" sub={`To ${title.toLowerCase()}.`} err={err} onDone={async (p) => {
          const r = await checkPin(uid, p);
          if (r === "ok") onOk();
          else if (r === "wiped") await signOut();
          else setErr("Wrong PIN. 5 wrong tries signs you out.");
        }} />}
      </div>
    </div>
  );
}
