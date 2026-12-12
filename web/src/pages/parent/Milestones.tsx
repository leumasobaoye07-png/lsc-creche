import { useCallback, useEffect, useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { baby, babyFirst } from "../../lib/names";
import { supabase, errMsg } from "../../lib/supabase";
import { useAuth } from "../../lib/auth";
import type { Child } from "../../lib/types";
import { lagosToday } from "../../lib/format";
import { ageAt, type CatalogItem, dayLabel, labelOf, type Milestone, MS_COLOR, statusOf } from "../../lib/milestones";
import { useCatalog } from "../../lib/milestoneCatalog";
import { Empty, Err, KindTile, Loading, Seg, Sheet, toast } from "../../components/ui";
import Icon from "../../components/Icon";

type Pick = { code: string; label: string } | "custom";

export default function Milestones() {
  const { familyId, session } = useAuth();
  const [params] = useSearchParams();
  const cat = useCatalog();
  const [kids, setKids] = useState<Child[] | null>(null);
  const [sel, setSel] = useState<string | null>(params.get("c"));
  const [rows, setRows] = useState<Milestone[] | null>(null);
  const [pick, setPick] = useState<Pick | null>(null);
  const [err, setErr] = useState<string | null>(null);

  const load = useCallback(async () => {
    const [k, m] = await Promise.all([
      supabase.from("children").select("*").eq("family_id", familyId!).eq("active", true).order("full_name"),
      supabase.from("milestones").select("*"),
    ]);
    if (k.error || m.error) { setErr(errMsg(k.error ?? m.error)); return; }
    setErr(null);
    const ks = k.data as Child[];
    setKids(ks);
    setSel((s) => (s && ks.some((x) => x.id === s) ? s : ks[0]?.id ?? null));
    setRows(m.data as Milestone[]);
  }, [familyId]);
  useEffect(() => {
    load();
    const ch = supabase.channel("parent-milestones").on("postgres_changes", { event: "*", schema: "public", table: "milestones" }, () => load()).subscribe();
    return () => { supabase.removeChannel(ch); };
  }, [load]);

  const child = kids?.find((k) => k.id === sel) ?? null;
  const mine = useMemo(() => (rows ?? []).filter((r) => r.child_id === sel), [rows, sel]);
  const byCode = useMemo(() => Object.fromEntries(mine.filter((r) => r.code !== "custom").map((r) => [r.code, r])), [mine]);
  const close = mine.filter((r) => statusOf(r) === "close");
  const seen = mine.filter((r) => r.seen_on).sort((a, b) => b.seen_on!.localeCompare(a.seen_on!) || b.updated_at.localeCompare(a.updated_at));
  const todo = (cat ?? []).filter((c) => !byCode[c.code]);

  const undo = async (m: Milestone) => {
    if (!confirm("Remove this milestone?")) return;
    const { error } = await supabase.rpc("undo_milestone", { p_id: m.id });
    if (error) setErr(errMsg(error)); else load();
  };

  if (!kids || !cat) return <><h1 className="large">Milestones</h1><Err msg={err} />{!err && <Loading />}</>;
  if (!child) return <><h1 className="large">Milestones</h1><Empty icon="sparkle" title="No children yet" text="Add your child first." /></>;

  return (
    <div>
      <h1 className="large">Milestones</h1>
      <p className="subtitle">{baby(child.full_name)}'s firsts, from crèche and home</p>
      <Err msg={err} />
      {kids.length > 1 && <Seg value={sel ?? ""} onChange={setSel} options={kids.map((k) => ({ v: k.id, l: k.full_name.split(" ")[0] }))} />}

      {close.map((m) => {
        const c = cat.find((x) => x.code === m.code);
        return (
          <div key={m.id} className="card" style={{ borderLeft: `4px solid ${MS_COLOR}` }}>
            <div className="row" style={{ alignItems: "flex-start" }}>
              <KindTile color={MS_COLOR} icon="sparkle" lg />
              <div className="grow">
                <h3 style={{ fontSize: 17 }}>Very close to {c?.close_text ?? labelOf(m, cat).toLowerCase()}!</h3>
                <p className="muted small" style={{ margin: "4px 0 10px" }}>The crèche thinks {babyFirst(child.full_name)} is nearly there. Watch for it at home, then record the day you saw it.</p>
                <button className="sm" onClick={() => setPick({ code: m.code, label: labelOf(m, cat) })}>We saw it</button>
              </div>
            </div>
          </div>
        );
      })}

      <h2>Achieved</h2>
      {seen.length === 0
        ? <p className="muted small" style={{ margin: "0 4px" }}>Nothing yet. Milestones from crèche and home will build up here over time.</p>
        : (
          <div className="group">
            {seen.map((m) => (
              <div key={m.id} className="cell inset">
                <KindTile color={MS_COLOR} icon={m.seen_where === "home" ? "heart" : "check"} />
                <div className="main">
                  <div>{labelOf(m, cat)}</div>
                  <div className="sub">{dayLabel(m.seen_on!)} · {ageAt(child.dob, m.seen_on!)} · {m.seen_where === "home" ? "at home" : "at crèche"}</div>
                </div>
                {m.seen_where === "home" && m.seen_by === session?.user.id && (
                  <button className="icon" aria-label="Remove" onClick={() => undo(m)} style={{ color: "var(--label3)" }}><Icon name="trash" size={18} /></button>
                )}
              </div>
            ))}
          </div>
        )}

      <h2>Seen something new at home?</h2>
      <div className="group">
        {todo.map((c: CatalogItem) => (
          <button key={c.code} className="cell link inset" onClick={() => setPick({ code: c.code, label: c.label })}>
            <KindTile color="#c7c7cc" icon="sparkle" />
            <div className="main">{c.label}</div>
            <Icon name="plus" className="chev" />
          </button>
        ))}
        <button className="cell link inset" onClick={() => setPick("custom")}>
          <KindTile color={MS_COLOR} icon="plus" />
          <div className="main">Something else</div>
          <Icon name="chevron" className="chev" />
        </button>
      </div>
      <p className="muted small" style={{ margin: "14px 4px 0" }}>Every child grows at their own pace. Questions? Talk to the CSL.</p>

      {pick && <RecordSheet child={child} pick={pick} onClose={() => setPick(null)} onSaved={load} />}
    </div>
  );
}

function RecordSheet({ child, pick, onClose, onSaved }: { child: Child; pick: Pick; onClose: () => void; onSaved: () => void }) {
  const today = lagosToday();
  const [on, setOn] = useState(today);
  const [label, setLabel] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const custom = pick === "custom";
  const valid = !!on && on <= today && on >= child.dob && (!custom || label.trim().length >= 2);

  const save = async () => {
    setBusy(true); setErr(null);
    const { error } = await supabase.rpc("parent_milestone", {
      p_child: child.id, p_code: custom ? "custom" : pick.code, p_seen_on: on, p_label: custom ? label.trim() : null,
    });
    setBusy(false);
    if (error) { setErr(errMsg(error)); return; }
    toast("Milestone saved");
    onSaved(); onClose();
  };

  return (
    <Sheet title={custom ? "Something new" : pick.label} onClose={onClose} action={<button className="strong" disabled={!valid || busy} onClick={save}>Save</button>}>
      {custom && (
        <div className="field"><label>What did {babyFirst(child.full_name)} do?</label>
          <input maxLength={60} value={label} onChange={(e) => setLabel(e.target.value)} placeholder="e.g. Said “Amen”" autoFocus /></div>
      )}
      <div className="field"><label>When did you see it?</label>
        <input type="date" value={on} min={child.dob} max={today} onChange={(e) => setOn(e.target.value)} /></div>
      <p className="muted small" style={{ margin: "0 4px" }}>The other parent gets a notification. The crèche sees it too.</p>
      <Err msg={err} />
    </Sheet>
  );
}
