import { useState } from "react";
import { baby } from "../../lib/names";
import { supabase, errMsg } from "../../lib/supabase";
import { useAuth } from "../../lib/auth";
import { lagosToday } from "../../lib/format";
import type { Child } from "../../lib/types";
import { Chips, Err, Seg, Sheet, toast } from "../../components/ui";

const REASONS = ["Sick", "Family", "Travel", "Appointment", "Other"];
type K = "full_day" | "late" | "multi_day";

export default function AbsenceSheet({ kids, initialChild, onClose, onSaved }: { kids: Child[]; initialChild?: string; onClose: () => void; onSaved: () => void }) {
  const { session } = useAuth();
  const today = lagosToday();
  const [kind, setKind] = useState<K>("full_day");
  const [childIds, setChildIds] = useState<string[]>(initialChild ? [initialChild] : kids.map((k) => k.id));
  const [start, setStart] = useState(today);
  const [end, setEnd] = useState(today);
  const [eta, setEta] = useState("10:00");
  const [reason, setReason] = useState("Sick");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const save = async () => {
    if (childIds.length === 0) { setErr("Choose at least one child."); return; }
    const e = kind === "multi_day" ? end : start;
    if (start < today) { setErr("Date can't be in the past."); return; }
    if (e < start) { setErr("End date must be on or after the start date."); return; }
    setBusy(true); setErr(null);
    const { error } = await supabase.from("absences").insert(childIds.map((cid) => ({
      child_id: cid, kind, start_date: start, end_date: e, expected_at: kind === "late" ? eta : null,
      reason, note: note.trim() || null, reported_by: session!.user.id,
    })));
    setBusy(false);
    if (error) { setErr(errMsg(error)); return; }
    toast(kind === "late" ? "Late arrival sent" : "Absence reported");
    onSaved(); onClose();
  };

  return (
    <Sheet title="Report absence" onClose={onClose} action={<button className="strong" disabled={busy} onClick={save}>Send</button>}>
      <Seg value={kind} onChange={setKind} options={[{ v: "full_day", l: "Full day" }, { v: "late", l: "Late" }, { v: "multi_day", l: "Several days" }]} />
      {kids.length > 1 && (
        <div className="group">
          {kids.map((k) => (
            <label key={k.id} className="cell" style={{ cursor: "pointer" }}>
              <span className="main">{baby(k.full_name)}</span>
              <input type="checkbox" checked={childIds.includes(k.id)}
                onChange={(e) => setChildIds(e.target.checked ? [...childIds, k.id] : childIds.filter((x) => x !== k.id))} />
            </label>
          ))}
        </div>
      )}
      <div className="spacer" />
      <div className={kind === "multi_day" ? "grid2" : ""}>
        <div className="field"><label>{kind === "multi_day" ? "From" : "Date"}</label><input type="date" min={today} value={start} onChange={(e) => { setStart(e.target.value); if (end < e.target.value) setEnd(e.target.value); }} /></div>
        {kind === "multi_day" && <div className="field"><label>Until</label><input type="date" min={start} value={end} onChange={(e) => setEnd(e.target.value)} /></div>}
      </div>
      {kind === "late" && <div className="field"><label>Expected arrival</label><input type="time" value={eta} onChange={(e) => setEta(e.target.value)} /></div>}
      <div className="field"><label>Reason</label><Chips value={reason} onChange={setReason} options={REASONS} /></div>
      <div className="field"><label>Note for staff (optional)</label><textarea rows={3} maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} placeholder="Symptoms, who will drop off, anything staff should know" /></div>
      {reason === "Sick" && kind !== "late" && <p className="section-f" style={{ margin: "0 4px 12px" }}>If your child is off sick for 3 days or more, the crèche may ask for a doctor's note on return.</p>}
      <Err msg={err} />
    </Sheet>
  );
}
