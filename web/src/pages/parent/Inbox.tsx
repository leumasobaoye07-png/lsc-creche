import { useCallback, useEffect, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { supabase, errMsg } from "../../lib/supabase";
import { dateTime } from "../../lib/format";
import { type Note, renderNote } from "../../lib/inbox";
import { Empty, Err, KindTile, Loading, Seg } from "../../components/ui";
import Icon from "../../components/Icon";

interface Ann { id: string; title: string; body: string; pinned: boolean; created_at: string }

export default function Inbox({ onRead }: { onRead?: () => void }) {
  const [params] = useSearchParams();
  const focus = params.get("a");
  const [tab, setTab] = useState<"alerts" | "news">(focus ? "news" : "alerts");
  const [notes, setNotes] = useState<Note[] | null>(null);
  const [anns, setAnns] = useState<Ann[] | null>(null);
  const [open, setOpen] = useState<string | null>(focus);
  const [err, setErr] = useState<string | null>(null);
  const nav = useNavigate();

  const load = useCallback(async () => {
    const [n, a] = await Promise.all([
      supabase.rpc("my_notifications", { p_limit: 100 }),
      supabase.from("announcements").select("id,title,body,pinned,created_at").is("deleted_at", null)
        .order("pinned", { ascending: false }).order("created_at", { ascending: false }).limit(50),
    ]);
    if (n.error || a.error) { setErr(errMsg(n.error ?? a.error)); return; }
    setNotes(n.data as Note[]); setAnns(a.data as Ann[]);
    if ((n.data as Note[]).some((x) => !x.read_at)) { await supabase.rpc("mark_notifications_read"); onRead?.(); }
  }, [onRead]);

  useEffect(() => {
    load();
    const ch = supabase.channel("inbox-ann").on("postgres_changes", { event: "INSERT", schema: "public", table: "announcements" }, () => load()).subscribe();
    return () => { supabase.removeChannel(ch); };
  }, [load]);

  return (
    <div>
      <h1 className="large">Inbox</h1>
      <Seg value={tab} onChange={setTab} options={[{ v: "alerts", l: "Alerts" }, { v: "news", l: "Announcements" }]} />
      <Err msg={err} />
      {tab === "alerts" && (!notes ? <Loading /> : notes.length === 0
        ? <Empty icon="bell" title="No alerts yet" text="Check-in, pickup and safety alerts will appear here." />
        : <div className="group">{notes.map((n) => {
            const r = renderNote(n);
            return (
              <button key={n.id} className="cell link inset" onClick={() => nav(r.to)}>
                <KindTile color={r.color} icon={r.icon} />
                <div className="main"><div className="row"><b className="grow ellipsis" style={{ fontWeight: n.read_at ? 500 : 700, fontSize: 15 }}>{r.title}</b><span className="small muted">{dateTime(n.created_at)}</span></div>
                  <div className="sub">{r.body}</div></div>
                {!n.read_at && <span className="unread" />}
              </button>
            );
          })}</div>)}
      {tab === "news" && (!anns ? <Loading /> : anns.length === 0
        ? <Empty icon="megaphone" title="No announcements" text="News from the crèche will appear here." />
        : anns.map((a) => (
          <div key={a.id} className="card" onClick={() => setOpen(open === a.id ? null : a.id)} style={{ cursor: "pointer" }}>
            <div className="row">
              <KindTile color="#5856d6" icon="megaphone" />
              <div className="grow"><h3 style={{ fontSize: 16 }}>{a.pinned && "📌 "}{a.title}</h3><div className="small muted">{dateTime(a.created_at)}</div></div>
              <Icon name="chevron" className="chev" />
            </div>
            <p style={{ whiteSpace: "pre-wrap", margin: "10px 0 0", fontSize: 15, lineHeight: 1.45, ...(open === a.id ? {} : { display: "-webkit-box", WebkitLineClamp: 3, WebkitBoxOrient: "vertical", overflow: "hidden" }) }}>{a.body}</p>
          </div>
        )))}
    </div>
  );
}
