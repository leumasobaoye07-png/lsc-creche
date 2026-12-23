import { useEffect, useState } from "react";
import { supabase, errMsg } from "../../lib/supabase";
import { normalizeNg, prettyNg } from "../../lib/phone";
import { signinLink } from "../../lib/signinMessage";
import { Err } from "../../components/ui";

interface Issued { code: string; expires_at: string; phone: string; existing_name: string | null; existing_role: string | null }

/** CSL / admin: issue a one-time sign-in code. This is how everyone signs in. */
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

  // A staff request in progress still has role "parent", so only a granted staff role settles which link to send.
  const isStaff = !!res?.existing_role && res.existing_role !== "parent";
  const mmss = `${Math.floor(left / 60)}:${String(left % 60).padStart(2, "0")}`;

  return (
    <div>
      <h1 className="large">Sign-in code</h1>
      <p className="muted small">Everyone signs in with a one-time code from here. Only issue a code to the number's owner: in person, on a call to that number, or by WhatsApp to that number.</p>
      {!res ? (
        <div className="stack">
          <div>
            <label htmlFor="sc-ph">Their mobile number</label>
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
              : <>New number. Parents register their family next. Teachers ask for staff access next.</>}
          </div>
          {left > 0 && !isStaff && <a className="btn block whatsapp" href={signinLink(res.phone, res.code, "parent")} target="_blank" rel="noreferrer" style={{ textDecoration: "none" }}>WhatsApp to a parent</a>}
          {left > 0 && <a className="btn block whatsapp" href={signinLink(res.phone, res.code, "staff")} target="_blank" rel="noreferrer" style={{ textDecoration: "none" }}>WhatsApp to staff</a>}
          <button className="block secondary" onClick={() => { setRes(null); setRaw(""); }}>Issue another code</button>
          <p className="muted small center">Issuing a new code cancels the previous one. 5 wrong tries cancels it too.</p>
        </div>
      )}
    </div>
  );
}
