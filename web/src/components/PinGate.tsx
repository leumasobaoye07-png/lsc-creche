import { useState, type ReactNode } from "react";
import { checkPin, hasPin, isUnlocked, setPin, touch } from "../lib/pin";
import { useAuth } from "../lib/auth";

function Pad({ title, sub, onDone, err }: { title: string; sub?: string; onDone: (pin: string) => void; err?: string | null }) {
  const [v, setV] = useState("");
  const press = (d: string) => {
    const n = (v + d).slice(0, 4);
    setV(n);
    if (n.length === 4) { setTimeout(() => { onDone(n); setV(""); }, 120); }
  };
  return (
    <div className="center" style={{ paddingTop: 30 }}>
      <h2>{title}</h2>
      {sub && <p className="muted">{sub}</p>}
      <div className="dots">{[0, 1, 2, 3].map((i) => <span key={i} className={i < v.length ? "on" : ""} />)}</div>
      {err && <div className="alert bad">{err}</div>}
      <div className="pinpad">
        {["1", "2", "3", "4", "5", "6", "7", "8", "9"].map((d) => <button key={d} onClick={() => press(d)}>{d}</button>)}
        <span />
        <button onClick={() => press("0")}>0</button>
        <button onClick={() => setV(v.slice(0, -1))} aria-label="delete">⌫</button>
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
    if (!first) return <Pad title="Create your app PIN" sub="4 digits. Needed every time you open your pickup code." onDone={(p) => { setFirst(p); setErr(null); }} err={err} />;
    return <Pad title="Confirm your PIN" onDone={async (p) => {
      if (p !== first) { setFirst(null); setErr("PINs did not match. Try again."); return; }
      await setPin(uid, p); force((n) => n + 1);
    }} />;
  }

  return <Pad title="Enter your PIN" err={err} onDone={async (p) => {
    const r = await checkPin(uid, p);
    if (r === "ok") { setErr(null); force((n) => n + 1); }
    else if (r === "wiped") { await signOut(); }
    else setErr("Wrong PIN. After 5 wrong tries you will be signed out.");
  }} />;
}
