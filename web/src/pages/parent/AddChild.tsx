import { useState } from "react";
import { baby } from "../../lib/names";
import { useNavigate } from "react-router-dom";
import { supabase, errMsg } from "../../lib/supabase";
import { useAuth } from "../../lib/auth";
import { uploadPhoto } from "../../lib/photos";
import { lagosToday } from "../../lib/format";
import { Err, PhotoInput } from "../../components/ui";

export default function AddChild() {
  const { familyId } = useAuth();
  const nav = useNavigate();
  const [f, setF] = useState({ full_name: "", dob: "", allergies: "", medical_notes: "" });
  const [photo, setPhoto] = useState<File | null>(null);
  const [consent, setConsent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => setF({ ...f, [k]: e.target.value });

  const save = async () => {
    if (f.full_name.trim().length < 3 || !f.dob) { setErr("Name and date of birth are required."); return; }
    if (f.dob > lagosToday()) { setErr("Date of birth cannot be in the future."); return; }
    if (!photo) { setErr("A photo of your child is required for identification."); return; }
    if (!consent) { setErr("Consent is required before the crèche can care for your child."); return; }
    setBusy(true); setErr(null);
    try {
      const path = await uploadPhoto(familyId!, "child", photo);
      const { error } = await supabase.from("children").insert({
        family_id: familyId, full_name: f.full_name.trim(), dob: f.dob, photo_path: path,
        allergies: f.allergies.trim() || null, medical_notes: f.medical_notes.trim() || null,
        consent_signed_at: new Date().toISOString(),
      });
      if (error) throw error;
      nav("/", { replace: true });
    } catch (e) { setErr(errMsg(e)); } finally { setBusy(false); }
  };

  return (
    <div className="card stack" style={{ marginTop: 16 }}>
      <h3>Add a child</h3>
      <div><label>What's the baby's name? *</label><input value={f.full_name} onChange={set("full_name")} placeholder="First and last name, e.g. Darasimi Obaoye" />
        {f.full_name.trim() && <p className="muted small" style={{ margin: "4px 0 0" }}>We'll call them <b>{baby(f.full_name)}</b>.</p>}</div>
      <div><label>Date of birth *</label><input type="date" max={lagosToday()} value={f.dob} onChange={set("dob")} /></div>
      <PhotoInput label="Child's photo" required onFile={setPhoto} />
      <div><label>Allergies</label><input value={f.allergies} onChange={set("allergies")} placeholder="None, or list them" /></div>
      <div><label>Medical notes</label><textarea rows={3} value={f.medical_notes} onChange={set("medical_notes")} placeholder="Conditions, medication, doctor's number" /></div>
      <label className="check">
        <input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} />
        <span>I consent to Emerging Seed Creche caring for my child and processing their personal and health data
          (Nigeria Data Protection Act 2023) for safety, check-in and pickup. I confirm the details are accurate.</span>
      </label>
      <Err msg={err} />
      <button className="block" disabled={busy} onClick={save}>{busy ? "Saving…" : "Save child"}</button>
    </div>
  );
}
