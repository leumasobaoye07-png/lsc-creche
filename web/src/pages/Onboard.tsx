import { useState } from "react";
import { supabase, errMsg } from "../lib/supabase";
import { useAuth } from "../lib/auth";
import { uploadPhoto } from "../lib/photos";
import { Chips, Err, KindTile, Nav, PhotoInput, SignOut } from "../components/ui";
import Icon from "../components/Icon";

const RELS = ["Mother", "Father", "Guardian", "Grandparent", "Other"];

export default function Onboard({ onStaff }: { onStaff: () => void }) {
  const { refresh, profile } = useAuth();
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
    const { error } = await supabase.rpc("request_staff_access", { p_full_name: name.trim() });
    setBusy(false);
    if (error) { setErr(errMsg(error)); return; }
    onStaff();
    await refresh();
  };

  const back = mode !== "pick" ? <button onClick={() => { setMode("pick"); setErr(null); }}><Icon name="back" size={22} /> Back</button> : null;

  return (
    <>
      <Nav title={mode === "pick" ? "" : mode === "parent" ? "Register family" : "Staff sign-up"} left={back} right={<SignOut />} />
      <div className="app">
        {mode === "pick" && (
          <>
            <h1 className="large">Welcome</h1>
            <p className="subtitle">How will you use LSC Abuja Crèche?</p>
            <div className="group">
              <button className="cell link inset" onClick={() => setMode("parent")}>
                <KindTile color="#007aff" icon="baby" />
                <div className="main"><div>I'm a parent or guardian</div><div className="sub">Register your family and children</div></div>
                <Icon name="chevron" className="chev" />
              </button>
              <button className="cell link inset" onClick={() => setMode("staff")}>
                <KindTile color="#34c759" icon="shield" />
                <div className="main"><div>I'm crèche staff</div><div className="sub">Needs admin approval</div></div>
                <Icon name="chevron" className="chev" />
              </button>
            </div>
          </>
        )}
        {mode === "parent" && (
          <div style={{ paddingTop: 16 }}>
            <div className="field"><label>Your full name</label><input value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" /></div>
            <div className="field"><label>Family name</label><input value={family} onChange={(e) => setFamily(e.target.value)} placeholder="The Okafor Family" /></div>
            <div className="field"><label>You are the child's</label><Chips value={rel} onChange={setRel} options={RELS} /></div>
            <PhotoInput label="Your photo — face clearly visible" required onFile={setPhoto} />
            <p className="section-f" style={{ margin: "-4px 4px 14px" }}>Staff compare this photo with the person at the door before releasing your child.</p>
            <Err msg={err} />
            <button className="block" disabled={busy} onClick={registerParent}>{busy ? "Saving…" : "Create family"}</button>
          </div>
        )}
        {mode === "staff" && (
          <div style={{ paddingTop: 16 }}>
            <div className="field"><label>Your full name</label><input value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" /></div>
            <Err msg={err} />
            <button className="block" disabled={busy} onClick={registerStaff}>{busy ? "Saving…" : "Request staff access"}</button>
            <p className="section-f">The crèche admin approves staff access.</p>
          </div>
        )}
      </div>
    </>
  );
}
