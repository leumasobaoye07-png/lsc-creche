import { useEffect, useRef, useState } from "react";
import { baby, babyFirst } from "../../lib/names";
import { Link, useParams } from "react-router-dom";
import QRCode from "qrcode";
import { supabase, errMsg } from "../../lib/supabase";
import { useAuth } from "../../lib/auth";
import { b64ToBytes, currentStep, secondsLeft, STEP, totpAt } from "../../lib/totp";
import { encodeQr } from "../../lib/qrpayload";
import { touch } from "../../lib/pin";
import { Err, Loading } from "../../components/ui";
import CollectorVerses from "./CollectorVerses";

export default function Pickup() {
  const { aid } = useParams();
  const { session } = useAuth();
  const [secret, setSecret] = useState<Uint8Array | null>(null);
  const [collectorId, setCollectorId] = useState<string | null>(null);
  const [childName, setChildName] = useState("");
  const [code, setCode] = useState("");
  const [qr, setQr] = useState("");
  const [left, setLeft] = useState(secondsLeft());
  const [state, setState] = useState<"loading" | "ready" | "none" | "released">("loading");
  const [err, setErr] = useState<string | null>(null);
  const lastStep = useRef(-1);

  useEffect(() => {
    (async () => {
      const [s, c, a] = await Promise.all([
        supabase.rpc("get_my_pickup_secret", { p_attendance_id: aid }),
        supabase.from("collectors").select("id").eq("guardian_user_id", session!.user.id).eq("kind", "guardian").maybeSingle(),
        supabase.from("attendance").select("checked_out_at, children(full_name)").eq("id", aid!).maybeSingle(),
      ]);
      if (s.error || c.error) { setErr(errMsg(s.error ?? c.error)); setState("none"); return; }
      setChildName((a.data?.children as unknown as { full_name: string } | null)?.full_name ?? "");
      const row = (s.data as { secret_b64: string }[])[0];
      if (!row || !c.data) { setState(a.data?.checked_out_at ? "released" : "none"); return; }
      setSecret(b64ToBytes(row.secret_b64));
      setCollectorId(c.data.id);
      setState("ready");
    })();
  }, [aid, session]);

  // Close the screen when the child is released.
  useEffect(() => {
    const ch = supabase.channel(`pickup-${aid}`)
      .on("postgres_changes", { event: "UPDATE", schema: "public", table: "attendance", filter: `id=eq.${aid}` },
        (p) => { if ((p.new as { checked_out_at: string | null }).checked_out_at) { setSecret(null); setState("released"); } })
      .subscribe();
    return () => { supabase.removeChannel(ch); };
  }, [aid]);

  useEffect(() => {
    if (!secret || !collectorId) return;
    const tick = async () => {
      touch();
      setLeft(secondsLeft());
      const st = currentStep();
      if (st === lastStep.current) return;
      lastStep.current = st;
      const k = await totpAt(secret, st);
      setCode(k);
      setQr(await QRCode.toDataURL(encodeQr({ a: aid!, c: collectorId, k }), { errorCorrectionLevel: "M", margin: 2, scale: 8 }));
    };
    tick();
    const t = setInterval(tick, 1000);
    return () => clearInterval(t);
  }, [secret, collectorId, aid]);

  if (state === "loading") return <Loading />;
  if (state === "released") return (
    <div className="card center"><h3>{childName ? baby(childName) : "Your child"} has been collected</h3>
      <p className="muted">This code is no longer valid.</p><Link to="/">Back home</Link></div>);
  if (state === "none") return (
    <div className="card"><Err msg={err} /><h3>No live pickup code</h3>
      <p className="muted">Your child is not checked in, or the code has expired. Ask the crèche desk.</p><Link to="/">Back home</Link></div>);

  return (
    <>
    <div className="card center stack" style={{ marginTop: 16 }}>
      <h3>Collecting {childName ? babyFirst(childName) : "your child"} yourself?</h3>
      <p className="muted small">Just sign the register at the door. Staff check your face and release. Only show this code if staff ask for it. Never send a screenshot: it changes every {STEP} seconds.</p>
      {qr && <img className="qr" src={qr} alt="Pickup QR code" />}
      <div className="code" aria-live="polite">{code.slice(0, 3)} {code.slice(3)}</div>
      <div className="bar"><div style={{ width: `${(left / STEP) * 100}%` }} /></div>
      <p className="muted small">Changes in {left}s</p>
    </div>
    <CollectorVerses child={childName} title="Someone else collecting?" />
    </>
  );
}
