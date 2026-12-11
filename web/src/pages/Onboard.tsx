import { useState } from "react";
import { supabase, errMsg } from "../lib/supabase";
import { useAuth } from "../lib/auth";
import { uploadPhoto } from "../lib/photos";
import { Err, PhotoInput, SignOut, Top } from "../components/ui";

const RELS = ["Mother", "Father", "Guardian", "Grandparent", "Other"];

export default function Onboard({ onStaff }: { onStaff: () => void }) {
  const { profile, refresh } = useAuth();
  const [mode, setMode] = useState<"pick" | "parent" | "staff">("pick");
  const [name, setName] = useState(profile?.full_name ?? "");
  const [family, setFamily] = useState("");
  const [rel, setRel] = useState("Mother");
  const [photo, setPhoto] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const registerParent = async () => {
    if (name.trim().length < 3 || family.trim().length < 2) { setErr("Enter your full name and a family name."); return; }
    if (!photo) { setErr("A clear photo of your face is required. Staff check it at pickup."); return; }
    setBusy(true); setErr(null);
    try {
      const { data: fid, error } = await supabase.rpc("register_family", {
        p_family_name: family.trim(), p_full_name: name.trim(), p_phone: "", p_relationship: rel,
      });
      if (error) throw error;
      const path = await uploadPhoto(fid as string, "guardian", photo);
      const { error: e2 } = await supabase.rpc("set_my_guardian_photo", { p_path: path });
      if (e2) throw e2;
      await refresh();
    } catch (e) { setErr(errMsg(e)); } finally { setBusy(false); }
  };

  const registerStaff = async () => {
    if (name.trim().length < 3) { setErr("Enter your full name."); return; }
    setBusy(true); setErr(null);
    const { error } = await supabase.rpc("ensure_profile", { p_full_name: name.trim() });
    setBusy(false);
    if (error) { setErr(errMsg(error)); return; }
    onStaff();
    await refresh();
  };

  return (
    <>
      <Top title="Welcome" right={<SignOut />} />
      <div className="app">
        {mode === "pick" && (
          <div className="stack" style={{ marginTop: 20 }}>
            <h2>Who are you?</h2>
            <button className="block" onClick={() => setMode("parent")}>I'm a parent or guardian</button>
            <button className="block secondary" onClick={() => setMode("staff")}>I'm crèche staff</button>
          </div>
        )}
        {mode === "parent" && (
          <div className="card stack">
            <h3>Register your family</h3>
            <div><label>Your full name *</label><input value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" /></div>
            <div><label>Family name *</label><input value={family} onChange={(e) => setFamily(e.target.value)} placeholder="e.g. The Okafor Family" /></div>
            <div><label>Your relationship to the child(ren)</label>
              <select value={rel} onChange={(e) => setRel(e.target.value)}>{RELS.map((r) => <option key={r}>{r}</option>)}</select></div>
            <PhotoInput label="Your photo (face clearly visible)" required onFile={setPhoto} />
            <Err msg={err} />
            <button className="block" disabled={busy} onClick={registerParent}>{busy ? "Saving…" : "Register"}</button>
            <button className="link" onClick={() => setMode("pick")}>Back</button>
          </div>
        )}
        {mode === "staff" && (
          <div className="card stack">
            <h3>Staff sign-up</h3>
            <p className="muted">After you register, the crèche admin must approve your staff access.</p>
            <div><label>Your full name *</label><input value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" /></div>
            <Err msg={err} />
            <button className="block" disabled={busy} onClick={registerStaff}>{busy ? "Saving…" : "Register as staff"}</button>
            <button className="link" onClick={() => setMode("pick")}>Back</button>
          </div>
        )}
      </div>
    </>
  );
}
