import { useCallback, useEffect, useMemo, useState } from "react";
import { baby, babyFirst } from "../../lib/names";
import { supabase, errMsg } from "../../lib/supabase";
import { useAuth } from "../../lib/auth";
import { isCslRole } from "../../lib/types";
import { bigUnlocked, type CatalogItem, dayLabel, type Milestone, MS_COLOR, statusOf } from "../../lib/milestones";
import { useCatalog } from "../../lib/milestoneCatalog";
import { Err, KindTile, Loading, Sheet, toast } from "../../components/ui";
import Icon from "../../components/Icon";
import type { LogTarget } from "./LoggerSheet";

/** Staff: mark a milestone "seen today" or, for big firsts, "very close" so parents see it first. */
export default function MilestoneSheet({ targets, onClose }: { targets: LogTarget[]; onClose: () => void }) {
  const { session, profile } = useAuth();
  const cat = useCatalog();
  const [child, setChild] = useState<LogTarget | null>(targets.length === 1 ? targets[0] : null);
  const [rows, setRows] = useState<Milestone[] | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const boss = isCslRole(profile?.role) || profile?.role === "admin";

  const load = useCallback(async () => {
    if (!child) return;
    const { data, error } = await supabase.from("milestones").select("*").eq("child_id", child.child_id);
    if (error) setErr(errMsg(error)); else setRows(data as Milestone[]);
  }, [child]);
  useEffect(() => { setRows(null); load(); }, [load]);

  const byCode = useMemo(() => Object.fromEntries((rows ?? []).filter((r) => r.code !== "custom").map((r) => [r.code, r])), [rows]);
  const homeExtras = (rows ?? []).filter((r) => r.code === "custom");

  const act = async (c: CatalogItem, status: "seen" | "close") => {
    if (!child) return;
    setBusy(true); setErr(null);
    const { error } = await supabase.rpc("staff_milestone", { p_child: child.child_id, p_code: c.code, p_status: status });
    setBusy(false);
    if (error) { setErr(errMsg(error)); return; }
    toast(status === "close" ? `Parents told: very close to ${c.close_text}` : `${c.label} recorded. Parents notified.`);
    setOpen(null); load();
  };
  const undo = async (m: Milestone) => {
    if (!confirm("Remove this mark? Parents won't be told again.")) return;
    setBusy(true); setErr(null);
    const { error } = await supabase.rpc("undo_milestone", { p_id: m.id });
    setBusy(false);
    if (error) setErr(errMsg(error)); else { setOpen(null); load(); }
  };
  const canUndo = (m: Milestone) => m.seen_where !== "home" && (boss || m.seen_by === session?.user.id || (!m.seen_on && m.close_by === session?.user.id));

  if (!child) return (
    <Sheet title="Milestone" onClose={onClose}>
      <p className="muted small" style={{ margin: "0 4px 10px" }}>Who did something new?</p>
      <div className="group">
        {targets.map((t) => (
          <button key={t.child_id} className="cell link inset" onClick={() => setChild(t)}>
            <div className="main">{baby(t.child_name)}</div><Icon name="chevron" className="chev" />
          </button>
        ))}
      </div>
    </Sheet>
  );

  return (
    <Sheet title={babyFirst(child.child_name)} onClose={onClose}>
      {targets.length > 1 && <button className="link small" style={{ marginBottom: 8 }} onClick={() => { setChild(null); setOpen(null); }}>‹ Another child</button>}
      <div className="alert info" style={{ marginTop: 0 }}>
        Big firsts (sitting, crawling, first steps, first word) belong to parents. Tap <b>Very close</b> so they can watch for it at home.
      </div>
      <Err msg={err} />
      {!cat || !rows ? <Loading /> : (
        <div className="group">
          {cat.map((c) => {
            const m = byCode[c.code]; const s = statusOf(m); const isOpen = open === c.code;
            const seenOk = !c.big || bigUnlocked(m);
            return (
              <div key={c.code}>
                <button className="cell link inset" onClick={() => setOpen(isOpen ? null : c.code)} aria-expanded={isOpen}>
                  <KindTile color={s === "seen" ? MS_COLOR : s === "close" ? "#ff9500" : "#c7c7cc"} icon={s === "seen" ? "check" : "sparkle"} />
                  <div className="main">
                    <div>{c.label}{c.big && <span className="pill" style={{ marginLeft: 6 }}>First</span>}</div>
                    {s !== "none" && <div className="sub">{s === "seen" ? `Seen ${m!.seen_where === "home" ? "at home" : "at crèche"} · ${dayLabel(m!.seen_on!)}` : `Parents told "very close" · ${dayLabel(m!.close_at!.slice(0, 10))}`}</div>}
                  </div>
                  <Icon name="chevron" className="chev" />
                </button>
                {isOpen && (
                  <div className="cell" style={{ flexWrap: "wrap", gap: 8 }}>
                    {s === "seen" ? (
                      <span className="muted small grow">Already recorded.</span>
                    ) : (
                      <>
                        {s === "none" && <button className="sm tinted" disabled={busy} onClick={() => act(c, "close")}>Very close</button>}
                        {seenOk
                          ? <button className="sm" disabled={busy} onClick={() => act(c, "seen")}>Seen today</button>
                          : <span className="muted small grow">{s === "close" ? "Parents get a week to see it first." : "Use Very close for big firsts."}</span>}
                      </>
                    )}
                    {m && canUndo(m) && <button className="link small" disabled={busy} onClick={() => undo(m)}>Undo</button>}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
      {homeExtras.length > 0 && (
        <>
          <p className="section-h">Recorded by parents</p>
          <div className="group">
            {homeExtras.map((m) => (
              <div key={m.id} className="cell inset"><KindTile color={MS_COLOR} icon="heart" /><div className="main"><div>{m.label}</div><div className="sub">At home · {dayLabel(m.seen_on!)}</div></div></div>
            ))}
          </div>
        </>
      )}
      <p className="muted small" style={{ margin: "14px 4px 0" }}>Worried about a child's development? Speak to the CSL in person. Don't record it here.</p>
    </Sheet>
  );
}
