import { useEffect, useState } from "react";
import { supabase, errMsg } from "../lib/supabase";
import { normalizeNg, prettyNg } from "../lib/phone";
import { Err } from "../components/ui";

export default function Login() {
  const [raw, setRaw] = useState("");
  const [phone, setPhone] = useState<string | null>(null);
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [cooldown, setCooldown] = useState(0);

  useEffect(() => {
    if (cooldown <= 0) return;
    const t = setTimeout(() => setCooldown((c) => c - 1), 1000);
    return () => clearTimeout(t);
  }, [cooldown]);

  const send = async () => {
    const n = normalizeNg(raw);
    if (!n) { setErr("Enter a valid Nigerian mobile number, e.g. 0803 123 4567."); return; }
    setBusy(true); setErr(null);
    const { error } = await supabase.auth.signInWithOtp({ phone: "+" + n });
    setBusy(false);
    if (error) { setErr(errMsg(error)); return; }
    setPhone(n); setCode(""); setCooldown(60);
  };

  const verify = async (c = code) => {
    if (!phone || !/^\d{6}$/.test(c)) return;
    setBusy(true); setErr(null);
    const { error } = await supabase.auth.verifyOtp({ phone: "+" + phone, token: c, type: "sms" });
    setBusy(false);
    if (error) { setErr(error.message.includes("expired") ? "That code is wrong or has expired. Try again or resend." : errMsg(error)); setCode(""); }
  };

  return (
    <div className="app" style={{ maxWidth: 420 }}>
      <div className="hero">
        <img src="/icon-192.png" width={88} height={88} alt="" />
        <h1 className="large" style={{ margin: 0 }}>LSC Crèche</h1>
        <p className="subtitle" style={{ marginTop: 6 }}>Safe check-in and pickup.<br />Excellence in care.</p>
      </div>
      {!phone ? (
        <div className="stack">
          <div>
            <label htmlFor="ph">Mobile number</label>
            <input id="ph" inputMode="tel" autoComplete="tel" placeholder="0803 123 4567" value={raw} autoFocus
              onChange={(e) => setRaw(e.target.value)} onKeyDown={(e) => e.key === "Enter" && send()} />
          </div>
          <Err msg={err} />
          <button className="block" disabled={busy || raw.replace(/\D/g, "").length < 10} onClick={send}>{busy ? "Sending…" : "Continue"}</button>
          <p className="muted small center">We'll text you a 6-digit code. No password needed.</p>
        </div>
      ) : (
        <div className="stack">
          <p className="center" style={{ fontSize: 17 }}>Enter the code sent to<br /><b>{prettyNg(phone)}</b></p>
          <input className="code" style={{ fontSize: 34, padding: "14px 0", letterSpacing: 12 }} inputMode="numeric" autoComplete="one-time-code"
            maxLength={6} value={code} autoFocus aria-label="6-digit code"
            onChange={(e) => { const v = e.target.value.replace(/\D/g, ""); setCode(v); if (v.length === 6) verify(v); }} />
          <Err msg={err} />
          <button className="block" disabled={busy || code.length !== 6} onClick={() => verify()}>{busy ? "Checking…" : "Sign in"}</button>
          <div className="row">
            <button className="link" onClick={() => { setPhone(null); setErr(null); }}>Change number</button>
            <span className="grow" />
            <button className="link" disabled={cooldown > 0 || busy} onClick={send}>{cooldown > 0 ? `Resend in ${cooldown}s` : "Resend code"}</button>
          </div>
          <p className="muted small center">No SMS after a minute? Numbers on DND can be delayed.</p>
        </div>
      )}
    </div>
  );
}
