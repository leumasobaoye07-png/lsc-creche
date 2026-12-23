import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { supabase, errMsg } from "../lib/supabase";
import { useAuth } from "../lib/auth";
import { dateTime, time } from "../lib/format";
import { niceName } from "../lib/display";
import { CRECHE_NAME, type Msg, type Sender, messageImageUrl, staffLabel, uploadMessageImage } from "../lib/messages";
import { Err, Loading } from "./ui";
import Icon from "./Icon";

const day = (iso: string) => new Intl.DateTimeFormat("en-GB", { timeZone: "Africa/Lagos", weekday: "short", day: "numeric", month: "short" }).format(new Date(iso));

function MsgImage({ path, onOpen }: { path: string; onOpen: (u: string) => void }) {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => { let on = true; messageImageUrl(path).then((u) => on && setUrl(u)); return () => { on = false; }; }, [path]);
  return url
    ? <button className="msg-img" onClick={() => onOpen(url)} aria-label="Open photo"><img src={url} alt="Photo" loading="lazy" /></button>
    : <div className="msg-img ph" aria-label="Loading photo" />;
}

/**
 * One family's conversation. side="parent": the crèche shows as "Emerging Seed Creche".
 * side="creche" (CSL / deputy / admin): crèche bubbles show which staff member sent them.
 */
export default function Thread({ familyId, side, onRead }: { familyId: string; side: "parent" | "creche"; onRead?: () => void }) {
  const { session } = useAuth();
  const me = session!.user.id;
  const [msgs, setMsgs] = useState<Msg[] | null>(null);
  const [senders, setSenders] = useState<Record<string, Sender>>({});
  const [text, setText] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [lightbox, setLightbox] = useState<string | null>(null);
  const end = useRef<HTMLDivElement>(null);

  const loadSenders = useCallback(async () => {
    const { data } = await supabase.rpc("message_senders", { p_family: familyId });
    setSenders(Object.fromEntries(((data ?? []) as Sender[]).map((s) => [s.user_id, s])));
  }, [familyId]);

  const markRead = useCallback(async () => {
    await supabase.rpc("mark_messages_read", { p_family: familyId });
    onRead?.();
  }, [familyId, onRead]);

  const load = useCallback(async () => {
    const { data, error } = await supabase.from("messages").select("*").eq("family_id", familyId)
      .order("created_at", { ascending: false }).limit(300);
    if (error) { setErr(errMsg(error)); return; }
    setMsgs((data as Msg[]).reverse());
    loadSenders(); markRead();
  }, [familyId, loadSenders, markRead]);

  useEffect(() => {
    setMsgs(null); load();
    const ch = supabase.channel(`thread-${familyId}`)
      .on("postgres_changes", { event: "INSERT", schema: "public", table: "messages", filter: `family_id=eq.${familyId}` }, (p) => {
        const m = p.new as Msg;
        setMsgs((old) => (old && !old.some((x) => x.id === m.id) ? [...old, m] : old));
        if (m.sender_id !== me) { loadSenders(); if (!document.hidden) markRead(); }
      }).subscribe();
    const v = () => { if (!document.hidden) load(); };
    document.addEventListener("visibilitychange", v);
    return () => { supabase.removeChannel(ch); document.removeEventListener("visibilitychange", v); };
  }, [familyId, me, load, loadSenders, markRead]);

  useLayoutEffect(() => { end.current?.scrollIntoView({ block: "end" }); }, [msgs?.length]);

  const pick = (f: File | null) => {
    setFile(f);
    setPreview((old) => { if (old) URL.revokeObjectURL(old); return f ? URL.createObjectURL(f) : null; });
  };

  const send = async () => {
    const body = text.trim();
    if (!body && !file) return;
    if (body.length > 2000) { setErr("Message is too long (2,000 characters max)."); return; }
    setBusy(true); setErr(null);
    try {
      const image_path = file ? await uploadMessageImage(familyId, file) : null;
      const { data, error } = await supabase.from("messages")
        .insert({ family_id: familyId, from_creche: side === "creche", sender_id: me, body: body || null, image_path })
        .select().single();
      if (error) throw error;
      setMsgs((old) => (old && !old.some((x) => x.id === (data as Msg).id) ? [...old, data as Msg] : old));
      setText(""); pick(null); loadSenders();
    } catch (e) { setErr(errMsg(e)); }
    setBusy(false);
  };

  const who = (m: Msg): string => {
    if (m.sender_id === me) return "You";
    if (m.from_creche) return side === "parent" ? CRECHE_NAME : staffLabel(senders[m.sender_id]);
    return niceName(senders[m.sender_id]?.full_name) || "Parent";
  };
  // "Mine" = my side of the conversation (all crèche staff share one side).
  const mine = (m: Msg) => (side === "creche" ? m.from_creche : m.sender_id === me);

  if (!msgs) return <Loading />;
  return (
    <div className="chat">
      <Err msg={err} />
      {msgs.length === 0 && (
        <p className="muted small" style={{ textAlign: "center", margin: "24px 12px" }}>
          {side === "parent"
            ? "Send the crèche a message or a photo. The CSL will reply here."
            : "No messages yet. Parents see your messages as coming from Emerging Seed Creche."}
        </p>
      )}
      {msgs.map((m, i) => {
        const prev = msgs[i - 1];
        const newDay = !prev || day(prev.created_at) !== day(m.created_at);
        const showName = newDay || !prev || prev.sender_id !== m.sender_id;
        const r = mine(m);
        return (
          <div key={m.id}>
            {newDay && <div className="chat-day">{day(m.created_at)}</div>}
            <div className={`bubble-row${r ? " me" : ""}`}>
              {showName && !(r && side === "parent") && <div className="bubble-name">{who(m)}</div>}
              <div className={`bubble${r ? " me" : ""}`}>
                {m.image_path && <MsgImage path={m.image_path} onOpen={setLightbox} />}
                {m.body && <div className="bubble-text">{m.body}</div>}
                <div className="bubble-time" title={dateTime(m.created_at)}>{time(m.created_at)}</div>
              </div>
            </div>
          </div>
        );
      })}
      <div ref={end} />
      <div className="composer">
        {preview && (
          <div className="composer-preview">
            <img src={preview} alt="" />
            <button className="plain" onClick={() => pick(null)} aria-label="Remove photo"><Icon name="x" size={18} /></button>
          </div>
        )}
        <div className="composer-row">
          <label className="composer-btn" aria-label="Add photo">
            <Icon name="image" size={24} />
            <input type="file" accept="image/*" style={{ display: "none" }} onChange={(e) => { pick(e.target.files?.[0] ?? null); e.target.value = ""; }} />
          </label>
          <textarea rows={1} value={text} placeholder="Message" maxLength={2000}
            onChange={(e) => { setText(e.target.value); e.target.style.height = "auto"; e.target.style.height = `${Math.min(e.target.scrollHeight, 140)}px`; }} />
          <button className="composer-send" onClick={send} disabled={busy || (!text.trim() && !file)} aria-label="Send">
            <Icon name="send" size={20} />
          </button>
        </div>
      </div>
      {lightbox && (
        <div className="lightbox" onClick={() => setLightbox(null)} role="dialog" aria-label="Photo">
          <img src={lightbox} alt="Photo" />
          <a href={lightbox} target="_blank" rel="noreferrer" className="btn sm tinted" onClick={(e) => e.stopPropagation()}>Open full size</a>
        </div>
      )}
    </div>
  );
}
