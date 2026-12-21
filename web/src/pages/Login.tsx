import { useState } from "react";
import { supabase, errMsg } from "../lib/supabase";
import { normalizeNg, prettyNg } from "../lib/phone";
import { isTestNumber, signInWithCslCode } from "../lib/codeSignin";
import { Err } from "../components/ui";
import { needsInstallForPush } from "../lib/push";

export default function Login({ staff = false }: { staff?: boolean }) {
  const [raw, setRaw] = useState("");
  const [phone, setPhone] = useState<string | null>(null);
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const next = async () => {
    const n = normalizeNg(raw);
    if (!n) { setErr("Enter a valid Nigerian mobile number, e.g. 0803 123 4567."); return; }
    setErr(null); setCode("");
    if (isTestNumber(n)) {
      setBusy(true);
      const { error } = await supabase.auth.signInWithOtp({ phone: "+" + n });
      setBusy(false);
      if (error) { setErr(errMsg(error)); return; }
    }
    setPhone(n);
  };

  const verify = async (c = code) => {
    if (!phone || !/^\d{6}$/.test(c)) return;
    setBusy(true); setErr(null);
    let e: string | null;
    if (isTestNumber(phone)) {
      const { error } = await supabase.auth.verifyOtp({ phone: "+" + phone, token: c, type: "sms" });
      e = error ? "That code is wrong." : null;
    } else {
      e = await signInWithCslCode(phone, c);
    }
    setBusy(false);
    if (e) { setErr(e); setCode(""); }
  };

  return (
    <div className="app" style={{ maxWidth: 420 }}>
      <div className="hero">
        <img src="/icon-192.png" width={88} height={88} alt="" style={{ borderRadius: 20 }} />
        <h1 className="large" style={{ margin: 0 }}>Emerging Seed Creche</h1>
        <p className="small muted" style={{ margin: "2px 0 0" }}>Living Seed Church</p>
        <p className="subtitle" style={{ marginTop: 6 }}>{staff ? <>Staff sign-in</> : <>Safe check-in and pickup.<br />Excellence in care.</>}</p>
      </div>
      {needsInstallForPush() && (
        <div className="alert warn" style={{ marginBottom: 16 }}>
          <b>On iPhone, install the app first.</b> Tap <b>Share</b>, then <b>Add to Home Screen</b>. Open Emerging Seed from your Home Screen and sign in there.
          Signing in here in Safari won't carry over, so you'd need a second code. Alerts also only work in the Home Screen app.
        </div>
      )}
      {!phone ? (
        <div className="stack">
          <div>
            <label htmlFor="ph">Mobile number</label>
            <input id="ph" inputMode="tel" autoComplete="tel" placeholder="0803 123 4567" value={raw} autoFocus
              onChange={(e) => setRaw(e.target.value)} onKeyDown={(e) => e.key === "Enter" && next()} />
          </div>
          <Err msg={err} />
          <button className="block" disabled={busy || raw.replace(/\D/g, "").length < 10} onClick={next}>Continue</button>
          <p className="muted small center">You'll need a 6-digit sign-in code from the crèche. Ask the CSL at the desk, or call them.</p>
        </div>
      ) : (
        <div className="stack">
          <p className="center" style={{ fontSize: 17 }}>Enter the code the CSL gave you for<br /><b>{prettyNg(phone)}</b></p>
          <input className="code" style={{ fontSize: 34, padding: "14px 0", letterSpacing: 12 }} inputMode="numeric" autoComplete="one-time-code"
            maxLength={6} value={code} autoFocus aria-label="6-digit code"
            onChange={(e) => { const v = e.target.value.replace(/\D/g, ""); setCode(v); if (v.length === 6) verify(v); }} />
          <Err msg={err} />
          <button className="block" disabled={busy || code.length !== 6} onClick={() => verify()}>{busy ? "Checking…" : "Sign in"}</button>
          <button className="link" onClick={() => { setPhone(null); setErr(null); }}>Change number</button>
          <p className="muted small center">Codes work once and expire after 10 minutes. No code? Ask the CSL for a new one.</p>
        </div>
      )}
    </div>
  );
}
