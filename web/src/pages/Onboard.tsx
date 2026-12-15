import { useState } from "react";
import { supabase, errMsg } from "../lib/supabase";
import { useAuth } from "../lib/auth";
import { uploadPhoto } from "../lib/photos";
import { Chips, Err, Nav, PhotoInput, SignOut } from "../components/ui";

const RELS = ["Mother", "Father", "Guardian", "Grandparent", "Other"];

/** No chooser: the link decides. "/" registers a family, "/staff" asks for staff access. */
export default function Onboard({ mode, onStaff, other }: { mode: "parent" | "staff"; onStaff?: () => void; other?: { label: string; go: () => void } }) {
  const { refresh, profile } = useAuth();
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
    onStaff?.();
    await refresh();
  };

  return (
    <>
      <Nav title={mode === "parent" ? "Register family" : "Staff sign-up"} right={<SignOut />} />
      <div className="app">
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
        {other && <button className="link" style={{ display: "block", margin: "18px auto 0" }} onClick={other.go}>{other.label}</button>}
      </div>
    </>
  );
}
