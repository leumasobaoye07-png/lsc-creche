import { useMemo, useState } from "react";
import { baby, babyFirst } from "../../lib/names";
import { supabase, errMsg } from "../../lib/supabase";
import { useAuth } from "../../lib/auth";
import { type Kind, KIND, KINDS } from "../../lib/activity";
import { Chips, Err, KindTile, Sheet, toast } from "../../components/ui";

export interface LogTarget { child_id: string; child_name: string }

const hhmm = (d = new Date()) => new Intl.DateTimeFormat("en-GB", { timeZone: "Africa/Lagos", hour: "2-digit", minute: "2-digit", hour12: false }).format(d);
/** Lagos wall-clock HH:MM today → ISO. */
const todayAt = (t: string) => {
  const day = new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Lagos" }).format(new Date());
  return new Date(`${day}T${t}:00+01:00`).toISOString();
};

export default function LoggerSheet({ targets, preselect, sessionId, initialKind, onClose, onSaved }: {
  targets: LogTarget[]; preselect?: string[]; sessionId: string | null; initialKind?: Kind; onClose: () => void; onSaved?: () => void;
}) {
  const { session } = useAuth();
  const [kind, setKind] = useState<Kind | null>(initialKind ?? null);
  const [ids, setIds] = useState<string[]>(preselect ?? []);
  const [d, setD] = useState<Record<string, string>>({});
  const [note, setNote] = useState("");
  const [at, setAt] = useState(hhmm());
  const [end, setEnd] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const def = kind ? KIND[kind] : null;
  const single = targets.length === 1;

  const valid = useMemo(() => {
    if (!def || ids.length === 0) return false;
    if (def.fields.some((f) => f.required && !d[f.key]?.trim())) return false;
    if (def.noteRequired && note.trim().length < 3) return false;
    return true;
  }, [def, ids, d, note]);

  const save = async () => {
    if (!def || !valid) return;
    const atIso = todayAt(at);
    if (new Date(atIso).getTime() > Date.now() + 5 * 60_000) { setErr("Time can't be in the future."); return; }
    const endIso = kind === "nap" && end ? todayAt(end) : null;
    if (endIso && endIso < atIso) { setErr("Wake time must be after sleep time."); return; }
    setBusy(true); setErr(null);
    const details = Object.fromEntries(Object.entries(d).filter(([, v]) => v?.trim()));
    const { error } = await supabase.from("activity_logs").insert(ids.map((cid) => ({
      child_id: cid, session_id: sessionId, kind, at: atIso, ended_at: endIso, details,
      note: note.trim() || null, logged_by: session!.user.id,
    })));
    setBusy(false);
    if (error) { setErr(errMsg(error)); return; }
    toast(`${def.label} logged${ids.length > 1 ? ` for ${ids.length} children` : ""}`);
    onSaved?.(); onClose();
  };

  const title = single ? babyFirst(targets[0].child_name) : "Log activity";

  return (
    <Sheet title={title} onClose={onClose} action={def ? <button className="strong" disabled={!valid || busy} onClick={save}>Save</button> : undefined}>
      {!def ? (
        <div className="grid-kinds">
          {KINDS.map((k) => (
            <button key={k.kind} className="kind" onClick={() => setKind(k.kind)}>
              <KindTile color={k.color} icon={k.icon} lg />{k.label}
            </button>
          ))}
        </div>
      ) : (
        <>
          <div className="row" style={{ marginBottom: 14 }}>
            <KindTile color={def.color} icon={def.icon} lg />
            <h2 className="grow" style={{ margin: 0 }}>{def.label}</h2>
            <button className="link" onClick={() => { setKind(null); setD({}); }}>Change</button>
          </div>
          {def.alertsParent && <div className="alert info">Parents are notified immediately.</div>}
          {def.fields.map((f) => (
            <div className="field" key={f.key}>
              <label>{f.label}{f.required ? " *" : ""}</label>
              {f.type === "choice"
                ? <Chips value={d[f.key]} onChange={(v) => setD({ ...d, [f.key]: v })} options={f.options!} />
                : <input inputMode={f.type === "number" ? "decimal" : undefined} placeholder={f.placeholder} value={d[f.key] ?? ""}
                    onChange={(e) => setD({ ...d, [f.key]: e.target.value })} />}
            </div>
          ))}
          <div className={kind === "nap" ? "grid2" : ""}>
            <div className="field"><label>{kind === "nap" ? "Fell asleep" : "Time"}</label><input type="time" value={at} onChange={(e) => setAt(e.target.value)} /></div>
            {kind === "nap" && <div className="field"><label>Woke up (leave empty if asleep)</label><input type="time" value={end} onChange={(e) => setEnd(e.target.value)} /></div>}
          </div>
          <div className="field"><label>{def.noteRequired ? "Note *" : "Note (optional)"}</label>
            <textarea rows={3} maxLength={1000} value={note} onChange={(e) => setNote(e.target.value)}
              placeholder={kind === "observation" ? "What did they enjoy, learn or try today?" : kind === "health" ? "Symptoms, action taken" : ""} /></div>
          {!single && (
            <>
              <div className="row" style={{ margin: "4px 4px 6px" }}>
                <label className="grow" style={{ margin: 0 }}>Children ({ids.length})</label>
                <button className="link small" onClick={() => setIds(ids.length === targets.length ? [] : targets.map((t) => t.child_id))}>{ids.length === targets.length ? "Clear" : "Select all"}</button>
              </div>
              <div className="group">
                {targets.map((t) => (
                  <label key={t.child_id} className="cell" style={{ cursor: "pointer" }}>
                    <span className="main">{baby(t.child_name)}</span>
                    <input type="checkbox" checked={ids.includes(t.child_id)} onChange={(e) => setIds(e.target.checked ? [...ids, t.child_id] : ids.filter((x) => x !== t.child_id))} />
                  </label>
                ))}
              </div>
            </>
          )}
          <Err msg={err} />
        </>
      )}
    </Sheet>
  );
}
