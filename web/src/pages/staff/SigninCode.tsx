import { useEffect, useState } from "react";
import { supabase, errMsg } from "../../lib/supabase";
import { normalizeNg, prettyNg } from "../../lib/phone";
import { Err } from "../../components/ui";

interface Issued { code: string; expires_at: string; phone: string; existing_name: string | null; existing_role: string | null }

/** CSL / admin: issue a one-time sign-in code (stand-in for SMS OTP until Termii is live). */
export default function SigninCode() {
  const [raw, setRaw] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [res, setRes] = useState<Issued | null>(null);
  const [left, setLeft] = useState(0);

  useEffect(() => {
    if (!res) return;
    const tick = () => setLeft(Math.max(0, Math.round((new Date(res.expires_at).getTime() - Date.now()) / 1000)));
    tick();
    const t = setInterval(tick, 1000);
    return () => clearInterval(t);
  }, [res]);

  const issue = async () => {
    const n = normalizeNg(raw);
    if (!n) { setErr("Enter a valid Nigerian mobile number."); return; }
    setBusy(true); setErr(null);
    const { data, error } = await supabase.rpc("issue_signin_code", { p_phone: n });
    setBusy(false);
    if (error) { setErr(errMsg(error)); return; }
    setRes(data as Issued);
  };

  const wa = res && `https://wa.me/${res.phone}?text=${encodeURIComponent(
    `Your LSC Crèche sign-in code is ${res.code}. It works once and expires in 10 minutes. Open https://lsc-creche.vercel.app and enter it with this number. Never share it.`)}`;
  const mmss = `${Math.floor(left / 60)}:${String(left % 60).padStart(2, "0")}`;

  return (
    <div>
      <h1 className="large">Sign-in code</h1>
      <p className="muted small">Give a parent a one-time code to sign in while SMS is unavailable. Only issue a code to the number's owner: in person, on a call to that number, or by WhatsApp to that number.</p>
      {!res ? (
        <div className="stack">
          <div>
            <label htmlFor="sc-ph">Parent's mobile number</label>
            <input id="sc-ph" inputMode="tel" placeholder="0803 123 4567" value={raw} autoFocus
              onChange={(e) => setRaw(e.target.value)} onKeyDown={(e) => e.key === "Enter" && issue()} />
          </div>
          <Err msg={err} />
          <button className="block" disabled={busy || raw.replace(/\D/g, "").length < 10} onClick={issue}>{busy ? "Issuing…" : "Issue code"}</button>
        </div>
      ) : (
        <div className="stack">
          <div className="card center">
            <div className="muted small">Code for {prettyNg(res.phone)}</div>
            <div className="code" style={{ margin: "10px 0", opacity: left ? 1 : 0.35 }}>{res.code.slice(0, 3)} {res.code.slice(3)}</div>
            <div className={left ? "muted small" : "small"} style={left ? undefined : { color: "var(--red)" }}>
              {left ? `Expires in ${mmss}` : "Expired. Issue a new one."}
            </div>
          </div>
          <div className={`alert ${res.existing_name ? "info" : "warn"}`}>
            {res.existing_name
              ? <>Existing account: <b>{res.existing_name}</b>{res.existing_role && res.existing_role !== "parent" ? ` (${res.existing_role.replace("_", " ")})` : ""}. Check this is the person in front of you.</>
              : <>New number. They'll set up their family after signing in.</>}
          </div>
          {left > 0 && wa && <a className="btn block" href={wa} target="_blank" rel="noreferrer" style={{ background: "#25d366", textDecoration: "none" }}>Send by WhatsApp</a>}
          <button className="block secondary" onClick={() => { setRes(null); setRaw(""); }}>Issue another code</button>
          <p className="muted small center">Issuing a new code cancels the previous one. 5 wrong tries cancels it too.</p>
        </div>
      )}
    </div>
  );
}
