import { useEffect, useState } from "react";
import { supabase, errMsg } from "../lib/supabase";
import { normalizeNg, prettyNg } from "../lib/phone";
import { SMS_LOGIN, isTestNumber, signInWithCslCode } from "../lib/codeSignin";
import { Err } from "../components/ui";

type Via = "sms" | "csl";

export default function Login() {
  const [raw, setRaw] = useState("");
  const [phone, setPhone] = useState<string | null>(null);
  const [via, setVia] = useState<Via>(SMS_LOGIN ? "sms" : "csl");
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [cooldown, setCooldown] = useState(0);

  useEffect(() => {
    if (cooldown <= 0) return;
    const t = setTimeout(() => setCooldown((c) => c - 1), 1000);
    return () => clearTimeout(t);
  }, [cooldown]);

  const sendSms = async (n: string) => {
    const { error } = await supabase.auth.signInWithOtp({ phone: "+" + n });
    if (error) return errMsg(error);
    setCooldown(60);
    return null;
  };

  const next = async (wanted: Via = via) => {
    const n = normalizeNg(raw);
    if (!n) { setErr("Enter a valid Nigerian mobile number, e.g. 0803 123 4567."); return; }
    setErr(null); setCode("");
    // Demo numbers always go through Supabase's own test OTP.
    if (wanted === "sms" || isTestNumber(n)) {
      setBusy(true);
      const e = await sendSms(n);
      setBusy(false);
      if (e && !isTestNumber(n)) {
        // SMS failed (e.g. provider down): fall back to a CSL code.
        setPhone(n); setVia("csl");
        setErr("We couldn't text you a code. Ask the CSL for a sign-in code instead.");
        return;
      }
      if (e) { setErr(e); return; }
      setPhone(n); setVia(isTestNumber(n) ? "sms" : wanted);
      return;
    }
    setPhone(n); setVia("csl");
  };

  const verify = async (c = code) => {
    if (!phone || !/^\d{6}$/.test(c)) return;
    setBusy(true); setErr(null);
    let e: string | null;
    if (via === "sms") {
      const { error } = await supabase.auth.verifyOtp({ phone: "+" + phone, token: c, type: "sms" });
      e = error ? (/expired|invalid/i.test(error.message) ? "That code is wrong or has expired. Try again or resend." : errMsg(error)) : null;
    } else {
      e = await signInWithCslCode(phone, c);
    }
    setBusy(false);
    if (e) { setErr(e); setCode(""); }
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
              onChange={(e) => setRaw(e.target.value)} onKeyDown={(e) => e.key === "Enter" && next()} />
          </div>
          <Err msg={err} />
          <button className="block" disabled={busy || raw.replace(/\D/g, "").length < 10} onClick={() => next()}>{busy ? "Sending…" : "Continue"}</button>
          {SMS_LOGIN ? (
            <>
              <p className="muted small center">We'll text you a 6-digit code. No password needed.</p>
              <button className="link" disabled={busy || raw.replace(/\D/g, "").length < 10} onClick={() => next("csl")}>I have a code from the CSL</button>
            </>
          ) : (
            <p className="muted small center">You'll need a 6-digit sign-in code from the CSL. Ask at the crèche desk or call them.</p>
          )}
        </div>
      ) : (
        <div className="stack">
          <p className="center" style={{ fontSize: 17 }}>
            {via === "sms" ? "Enter the code sent to" : "Enter the code the CSL gave you for"}<br /><b>{prettyNg(phone)}</b>
          </p>
          <input className="code" style={{ fontSize: 34, padding: "14px 0", letterSpacing: 12 }} inputMode="numeric" autoComplete="one-time-code"
            maxLength={6} value={code} autoFocus aria-label="6-digit code"
            onChange={(e) => { const v = e.target.value.replace(/\D/g, ""); setCode(v); if (v.length === 6) verify(v); }} />
          <Err msg={err} />
          <button className="block" disabled={busy || code.length !== 6} onClick={() => verify()}>{busy ? "Checking…" : "Sign in"}</button>
          <div className="row">
            <button className="link" onClick={() => { setPhone(null); setErr(null); setVia(SMS_LOGIN ? "sms" : "csl"); }}>Change number</button>
            <span className="grow" />
            {via === "sms"
              ? <button className="link" disabled={cooldown > 0 || busy} onClick={async () => { setBusy(true); setErr(await sendSms(phone)); setBusy(false); }}>{cooldown > 0 ? `Resend in ${cooldown}s` : "Resend code"}</button>
              : SMS_LOGIN && <button className="link" disabled={busy} onClick={() => next("sms")}>Text me a code</button>}
          </div>
          <p className="muted small center">
            {via === "sms" ? "No SMS after a minute? Numbers on DND can be delayed." : "Codes work once and expire after 10 minutes."}
          </p>
          {via === "sms" && !isTestNumber(phone) && <button className="link" onClick={() => { setVia("csl"); setErr(null); setCode(""); }}>I have a code from the CSL</button>}
        </div>
      )}
    </div>
  );
}
