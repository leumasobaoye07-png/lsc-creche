import { useState, type ReactNode } from "react";
import { checkPin, hasPin, isUnlocked, setPin, touch } from "../lib/pin";
import { useAuth } from "../lib/auth";
import Icon from "./Icon";

export function Pad({ title, sub, onDone, err }: { title: string; sub?: string; onDone: (pin: string) => void; err?: string | null }) {
  const [v, setV] = useState("");
  const [shake, setShake] = useState(0);
  const press = (d: string) => {
    if (v.length >= 4) return;
    const n = v + d;
    setV(n);
    if (n.length === 4) setTimeout(() => { onDone(n); setV(""); setShake((s) => s + 1); }, 140);
  };
  return (
    <div className="center" style={{ paddingTop: 36 }}>
      <Icon name="lock" size={30} />
      <h2 style={{ marginTop: 10 }}>{title}</h2>
      {sub && <p className="muted" style={{ maxWidth: 300, margin: "0 auto" }}>{sub}</p>}
      <div key={err ? shake : 0} className={`dots${err ? " shake" : ""}`}>{[0, 1, 2, 3].map((i) => <span key={i} className={i < v.length ? "on" : ""} />)}</div>
      {err && <p className="small" style={{ color: "var(--red)" }}>{err}</p>}
      <div className="pinpad">
        {["1", "2", "3", "4", "5", "6", "7", "8", "9"].map((d) => <button key={d} onClick={() => press(d)}>{d}</button>)}
        <span />
        <button onClick={() => press("0")}>0</button>
        <button className="ghost" onClick={() => setV(v.slice(0, -1))} aria-label="Delete">Delete</button>
      </div>
    </div>
  );
}

/** Wrap anything that shows a pickup code. */
export function PinGate({ children }: { children: ReactNode }) {
  const { session, signOut } = useAuth();
  const uid = session!.user.id;
  const [, force] = useState(0);
  const [first, setFirst] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  if (isUnlocked()) { touch(); return <>{children}</>; }

  if (!hasPin(uid)) {
    if (!first) return <Pad title="Create a PIN" sub="4 digits. You'll need it every time you open a pickup code." onDone={(p) => { setFirst(p); setErr(null); }} err={err} />;
    return <Pad title="Confirm your PIN" onDone={async (p) => {
      if (p !== first) { setFirst(null); setErr("PINs didn't match. Try again."); return; }
      await setPin(uid, p); force((n) => n + 1);
    }} />;
  }

  return <Pad title="Enter PIN" err={err} onDone={async (p) => {
    const r = await checkPin(uid, p);
    if (r === "ok") { setErr(null); force((n) => n + 1); }
    else if (r === "wiped") { await signOut(); }
    else setErr("Wrong PIN. 5 wrong tries signs you out.");
  }} />;
}
