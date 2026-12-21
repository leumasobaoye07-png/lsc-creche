import { useState } from "react";
import { useNavigate } from "react-router-dom";
import Scanner from "../../components/Scanner";
import { decodeQr } from "../../lib/qrpayload";

export default function Scan() {
  const nav = useNavigate();
  const [bad, setBad] = useState(false);
  return (
    <div className="stack" style={{ marginTop: 16 }}>
      <h1 className="large">Scan</h1>
      <Scanner onResult={(t) => {
        const p = decodeQr(t);
        if (!p) { setBad(true); return; }
        nav(`/staff/release/${p.a}`, { replace: true, state: { collectorId: p.c, code: p.k, via: "qr" } });
      }} />
      {bad && <div className="alert warn">That is not a valid pickup code.</div>}
      <button className="secondary block" onClick={() => nav("/staff")}>Cancel</button>
    </div>
  );
}
