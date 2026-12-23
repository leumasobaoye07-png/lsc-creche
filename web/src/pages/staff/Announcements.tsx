import { useCallback, useEffect, useState } from "react";
import { supabase, errMsg } from "../../lib/supabase";
import { useAuth } from "../../lib/auth";
import { dateTime } from "../../lib/format";
import { Empty, Err, KindTile, Loading, Seg, Sheet, toast } from "../../components/ui";
import Icon from "../../components/Icon";

interface Ann { id: string; title: string; body: string; audience: string; pinned: boolean; created_at: string; deleted_at: string | null }

export default function Announcements() {
  const { session } = useAuth();
  const [rows, setRows] = useState<Ann[] | null>(null);
  const [compose, setCompose] = useState(false);
  const [f, setF] = useState({ title: "", body: "", audience: "parents", pinned: false });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const load = useCallback(async () => {
    const { data, error } = await supabase.from("announcements").select("*").is("deleted_at", null).order("created_at", { ascending: false }).limit(100);
    if (error) setErr(errMsg(error)); else setRows(data as Ann[]);
  }, []);
  useEffect(() => { load(); }, [load]);

  const post = async () => {
    if (f.title.trim().length < 3 || !f.body.trim()) { setErr("Add a title and a message."); return; }
    setBusy(true); setErr(null);
    const { error } = await supabase.from("announcements").insert({ title: f.title.trim(), body: f.body.trim(), audience: f.audience, pinned: f.pinned, created_by: session!.user.id });
    setBusy(false);
    if (error) { setErr(errMsg(error)); return; }
    toast("Announcement sent"); setCompose(false); setF({ title: "", body: "", audience: "parents", pinned: false }); load();
  };
  const remove = async (a: Ann) => {
    if (!confirm(`Remove "${a.title}"? It disappears from parents' apps.`)) return;
    const { error } = await supabase.from("announcements").update({ deleted_at: new Date().toISOString() }).eq("id", a.id);
    if (error) setErr(errMsg(error)); else load();
  };

  return (
    <div>
      <div className="row" style={{ alignItems: "flex-end" }}>
        <h1 className="large grow" style={{ fontSize: "clamp(24px, 7vw, 34px)" }}>Announcements</h1>
        <button className="sm" style={{ marginBottom: 6 }} onClick={() => setCompose(true)}><Icon name="plus" />New</button>
      </div>
      <p className="subtitle">Sent to every parent's Inbox, and as a notification if they turned alerts on.</p>
      <Err msg={err} />
      {!rows ? <Loading /> : rows.length === 0 ? <Empty icon="megaphone" title="No announcements yet" text="Share closures, events and weekly learning goals with parents." /> :
        rows.map((a) => (
          <div className="card" key={a.id}>
            <div className="row top">
              <KindTile color="#5856d6" icon="megaphone" />
              <div className="grow"><h3 style={{ fontSize: 16 }}>{a.pinned && "📌 "}{a.title}</h3>
                <div className="small muted">{dateTime(a.created_at)} · {a.audience === "all" ? "Everyone" : a.audience === "staff" ? "Staff" : "Parents"}</div></div>
              <button className="icon" aria-label="Remove" style={{ color: "var(--label3)" }} onClick={() => remove(a)}><Icon name="trash" size={18} /></button>
            </div>
            <p style={{ whiteSpace: "pre-wrap", margin: "10px 0 0", fontSize: 15, lineHeight: 1.45 }}>{a.body}</p>
          </div>
        ))}
      {compose && (
        <Sheet title="New announcement" onClose={() => setCompose(false)} action={<button className="strong" disabled={busy} onClick={post}>Send</button>}>
          <Seg value={f.audience} onChange={(v) => setF({ ...f, audience: v })} options={[{ v: "parents", l: "Parents" }, { v: "staff", l: "Staff" }, { v: "all", l: "Everyone" }]} />
          <div className="field"><label>Title</label><input maxLength={120} value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} placeholder="Crèche closed on Monday" /></div>
          <div className="field"><label>Message</label><textarea rows={8} maxLength={4000} value={f.body} onChange={(e) => setF({ ...f, body: e.target.value })} /></div>
          <div className="group"><div className="cell"><span className="main">Pin to top</span>
            <label className="toggle"><input type="checkbox" checked={f.pinned} onChange={(e) => setF({ ...f, pinned: e.target.checked })} /><span /></label></div></div>
          <Err msg={err} />
        </Sheet>
      )}
    </div>
  );
}
