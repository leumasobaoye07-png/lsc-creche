import { useCallback, useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { supabase, errMsg } from "../../lib/supabase";
import { dateTime } from "../../lib/format";
import { niceName } from "../../lib/display";
import { babyFirst } from "../../lib/names";
import type { FamilyRow, ThreadRow } from "../../lib/messages";
import { Empty, Err, KindTile, Loading, Sheet } from "../../components/ui";

const kids = (c: string | null) => (c ? c.split(", ").map(babyFirst).join(", ") : "No children yet");

/** CSL / deputy CSL / admin: every family conversation, newest first. */
export default function Messages() {
  const [rows, setRows] = useState<ThreadRow[] | null>(null);
  const [fams, setFams] = useState<FamilyRow[] | null>(null);
  const [pick, setPick] = useState(false);
  const [q, setQ] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const nav = useNavigate();

  const load = useCallback(async () => {
    const { data, error } = await supabase.rpc("message_threads");
    if (error) setErr(errMsg(error)); else setRows(data as ThreadRow[]);
  }, []);
  useEffect(() => {
    load();
    const ch = supabase.channel("creche-threads").on("postgres_changes", { event: "INSERT", schema: "public", table: "messages" }, () => load()).subscribe();
    const v = () => { if (!document.hidden) load(); };
    document.addEventListener("visibilitychange", v);
    return () => { supabase.removeChannel(ch); document.removeEventListener("visibilitychange", v); };
  }, [load]);

  const openPicker = async () => {
    setPick(true); setQ("");
    if (!fams) {
      const { data, error } = await supabase.rpc("message_families");
      if (error) setErr(errMsg(error)); else setFams(data as FamilyRow[]);
    }
  };
  const match = (r: { family_name: string; parents: string | null; children: string | null }) =>
    `${r.family_name} ${r.parents ?? ""} ${r.children ?? ""}`.toLowerCase().includes(q.trim().toLowerCase());
  const shown = useMemo(() => (rows ?? []).filter(match), [rows, q]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div>
      <div className="row" style={{ alignItems: "flex-end" }}>
        <h1 className="large grow">Messages</h1>
        <button className="sm" onClick={openPicker}>New</button>
      </div>
      <p className="muted small" style={{ margin: "0 0 10px" }}>Parents see these as from Emerging Seed Creche. Every message is kept and can't be deleted.</p>
      <Err msg={err} />
      {rows && rows.length > 0 && <input type="search" placeholder="Search family, parent or child" value={q} onChange={(e) => setQ(e.target.value)} style={{ marginBottom: 10 }} />}
      {!rows ? <Loading /> : rows.length === 0
        ? <Empty icon="chat" title="No messages yet" text="Message a family directly. Parents can reply and send photos."><button className="sm" onClick={openPicker}>New message</button></Empty>
        : <div className="group">{shown.map((r) => (
            <button key={r.family_id} className="cell link inset thread-cell" onClick={() => nav(`/staff/messages/${r.family_id}`)}>
              <KindTile color="#007aff" icon="chat" />
              <div className="main">
                <div className="row"><b className="grow ellipsis" style={{ fontWeight: r.unread ? 700 : 500, fontSize: 15 }}>{niceName(r.parents) || niceName(r.family_name)}</b><span className="small muted">{dateTime(r.last_at)}</span></div>
                <div className="small muted ellipsis">{kids(r.children)}</div>
                <div className="sub">{r.last_from_creche ? "You: " : ""}{r.last_body ?? (r.last_has_image ? "📷 Photo" : "")}</div>
              </div>
              {r.unread > 0 && <span className="unread" />}
            </button>
          ))}</div>}
      {pick && (
        <Sheet title="New message" onClose={() => setPick(false)}>
          <input type="search" autoFocus placeholder="Search family, parent or child" value={q} onChange={(e) => setQ(e.target.value)} style={{ marginBottom: 10 }} />
          {!fams ? <Loading /> : (
            <div className="group">{fams.filter(match).map((f) => (
              <button key={f.family_id} className="cell link inset" onClick={() => nav(`/staff/messages/${f.family_id}`)}>
                <div className="main"><div>{niceName(f.parents) || niceName(f.family_name)}</div><div className="sub">{kids(f.children)}</div></div>
              </button>
            ))}</div>
          )}
        </Sheet>
      )}
    </div>
  );
}
