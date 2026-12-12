import { useEffect, useState } from "react";
import { supabase } from "../../lib/supabase";
import { prettyNg } from "../../lib/phone";
import { verseMessage } from "../../lib/verse";
import { time } from "../../lib/format";

interface Row { collector_id: string; full_name: string; phone: string; relationship: string; kind: string; valid_from: string; valid_to: string | null; ref: string; body: string; trusted?: boolean }

/** Today's verse for each approved collector. Picked by the app at random; the parent forwards it. */
export default function CollectorVerses({ child, title = "Today's collector verses" }: { child?: string; title?: string }) {
  const [rows, setRows] = useState<Row[] | null>(null);
  useEffect(() => {
    Promise.all([supabase.rpc("my_collector_verses"), supabase.rpc("my_trusted_collectors")]).then(([v, t]) => {
      const trusted = new Set((t.data as string[] | null) ?? []);
      setRows(((v.data as Row[]) ?? []).map((r) => ({ ...r, trusted: trusted.has(r.collector_id) })));
    });
  }, []);
  if (!rows?.length) return null;
  return (
    <div className="card stack">
      <h3>{title}</h3>
      <p className="muted small" style={{ margin: 0 }}>Send each person their code (the big reference). At pickup they sign the register and say it. The verse text is there to help them memorise scripture. A new one each day.</p>
      {rows.map((r) => (
        <div key={r.collector_id} className="stack" style={{ gap: 6, borderTop: "0.5px solid var(--sep)", paddingTop: 10 }}>
          <div className="row" style={{ alignItems: "center" }}>
            <div className="grow"><b>{r.full_name}</b><div className="muted small">{r.relationship} · {prettyNg(r.phone)}</div>
              {new Date(r.valid_from).getTime() > Date.now() && <div className="muted small">Can collect from {time(r.valid_from)}</div>}</div>
            {!r.trusted && <a className="btn" style={{ background: "#25d366", padding: "10px 14px", fontSize: 15, textDecoration: "none" }}
              href={`https://wa.me/${r.phone}?text=${encodeURIComponent(verseMessage(r, child))}`} target="_blank" rel="noreferrer">Send</a>}
          </div>
          {r.trusted
            ? <p className="muted small" style={{ margin: 0 }}>Verified on their first pickup. No code needed now: they just sign the register. You'll get an alert each time.</p>
            : <blockquote className="verse"><cite>{r.ref}</cite><p>{r.body}</p></blockquote>}
        </div>
      ))}
    </div>
  );
}
