import { useState } from "react";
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

  const send = async () => {
    const n = normalizeNg(raw);
    if (!n) { setErr("Enter a valid Nigerian mobile number, e.g. 0803 123 4567."); return; }
    setBusy(true); setErr(null);
    const { error } = await supabase.auth.signInWithOtp({ phone: "+" + n });
    setBusy(false);
    if (error) { setErr(errMsg(error)); return; }
    setPhone(n);
    setCooldown(60);
    const t = setInterval(() => setCooldown((c) => { if (c <= 1) clearInterval(t); return c - 1; }), 1000);
  };

  const verify = async () => {
    if (!phone || !/^\d{6}$/.test(code)) { setErr("Enter the 6-digit code from the SMS."); return; }
    setBusy(true); setErr(null);
    const { error } = await supabase.auth.verifyOtp({ phone: "+" + phone, token: code, type: "sms" });
    setBusy(false);
    if (error) setErr(errMsg(error));
  };

  return (
    <div className="app">
      <div className="center" style={{ paddingTop: 48 }}>
        <img src="/icon-192.png" width={72} height={72} style={{ borderRadius: 16 }} alt="" />
        <h2>LSC Crèche</h2>
        <p className="muted">Safe check-in and pickup. Excellence in care.</p>
      </div>
      <div className="card stack">
        {!phone ? (
          <>
            <div>
              <label htmlFor="ph">Mobile number</label>
              <input id="ph" inputMode="tel" autoComplete="tel" placeholder="0803 123 4567" value={raw}
                onChange={(e) => setRaw(e.target.value)} onKeyDown={(e) => e.key === "Enter" && send()} />
            </div>
            <Err msg={err} />
            <button className="block" disabled={busy} onClick={send}>{busy ? "Sending…" : "Send code by SMS"}</button>
          </>
        ) : (
          <>
            <p className="muted">We sent a 6-digit code to <b>{prettyNg(phone)}</b>.</p>
            <div>
              <label htmlFor="otp">Code</label>
              <input id="otp" inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={code}
                onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))} onKeyDown={(e) => e.key === "Enter" && verify()} />
            </div>
            <Err msg={err} />
            <button className="block" disabled={busy} onClick={verify}>{busy ? "Checking…" : "Sign in"}</button>
            <div className="row">
              <button className="link" onClick={() => { setPhone(null); setCode(""); }}>Change number</button>
              <span className="grow" />
              <button className="link" disabled={cooldown > 0 || busy} onClick={send}>
                {cooldown > 0 ? `Resend in ${cooldown}s` : "Resend code"}
              </button>
            </div>
          </>
        )}
      </div>
      <p className="muted small center">No SMS? Numbers on DND can be delayed. Ask the crèche desk.</p>
    </div>
  );
}
