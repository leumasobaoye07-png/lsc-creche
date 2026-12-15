import { useEffect, useMemo, useState } from "react";
import { supabase, errMsg } from "../lib/supabase";
import { signedUrl } from "../lib/photos";
import { prettyNg } from "../lib/phone";
import { dateTime } from "../lib/format";
import { niceName } from "../lib/display";
import { Empty, Err, Loading, Photo, Sheet } from "./ui";

/** One person in the permanent pickup record (server: pickup_person_records). */
export interface PickupRecord {
  key: string; family_id: string; family_name: string | null;
  full_name: string; phone: string; relationship: string; kind: "guardian" | "permanent" | "one_off";
  reason: string | null; status: string; valid_from: string | null; valid_to: string | null; first_at: string;
  photos: string[]; requested_by: string | null; approved_by: string | null;
  timeline: { at: string; event: string; by: string | null; note: string | null }[];
  pickups: { at: string; child: string; by: string | null; method: string | null; verification: Record<string, unknown> | null }[];
  blocked: { at: string; child: string; by: string | null; reason: string }[];
}

const KIND: Record<string, string> = { guardian: "Parent/guardian", permanent: "Regular pickup person", one_off: "One-day pickup person" };
const STATUS: Record<string, [string, string]> = {
  active: ["Can pick up", "ok"], expired: ["Ended", ""], suspended: ["Suspended", "bad"], removed: ["Removed", "bad"],
  pending: ["Waiting for CSL", "warn"], approved: ["Approved", "ok"], rejected: ["Declined", "bad"], cancelled: ["Cancelled", ""],
};
const EVENT: Record<string, string> = {
  requested: "Requested", approved: "Approved by CSL", declined: "Declined by CSL", added: "Added to the pickup list",
  removed: "Removed from the pickup list", suspended: "Suspended", reactivated: "Reactivated", photo_changed: "Photo changed",
  dates_changed: "Dates changed", details_changed: "Details changed", request_cancelled: "Request cancelled",
  request_expired: "Request expired", request_removed: "Request removed",
};
const METHOD: Record<string, string> = { verse: "Code (verse) + register", register: "Signed the register", qr: "QR code", code: "Code", fallback: "CSL override" };

/**
 * Permanent record of every pickup person. Nothing here can be deleted.
 * family: parent view (their own family). all: CSL / admin view with search.
 */
export default function PickupRecords({ scope }: { scope: "family" | "all" }) {
  const [rows, setRows] = useState<PickupRecord[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [q, setQ] = useState("");
  const [open, setOpen] = useState<PickupRecord | null>(null);

  useEffect(() => {
    supabase.rpc("pickup_person_records").then(({ data, error }) => {
      if (error) setErr(errMsg(error)); else setRows((data ?? []) as PickupRecord[]);
    });
  }, []);

  const shown = useMemo(() => {
    if (!rows) return [];
    const t = q.trim().toLowerCase(), d = t.replace(/\D/g, "");
    if (!t) return rows;
    return rows.filter((r) => r.full_name.toLowerCase().includes(t) || (r.family_name ?? "").toLowerCase().includes(t)
      || (d.length >= 3 && r.phone.includes(d.replace(/^0/, ""))) || r.pickups.some((p) => p.child.toLowerCase().includes(t)));
  }, [rows, q]);

  if (!rows) return <><Err msg={err} />{!err && <Loading />}</>;

  // Group by family for the CSL / admin view.
  const groups = new Map<string, PickupRecord[]>();
  for (const r of shown) { const k = r.family_name ?? "Unknown family"; groups.set(k, [...(groups.get(k) ?? []), r]); }

  return (
    <div>
      <h1 className="large">Pickup records</h1>
      <p className="subtitle">Everyone who has been allowed to pick up{scope === "family" ? " your children" : ""}, with every pickup. Kept permanently.</p>
      {scope === "all" && (
        <input type="search" placeholder="Search name, phone, family or child" value={q} onChange={(e) => setQ(e.target.value)} style={{ marginBottom: 8 }} />
      )}
      {shown.length === 0 && <Empty icon="people" title="No records yet" text={q ? "Nothing matches that search." : undefined} />}
      {[...groups.entries()].map(([fam, list]) => (
        <div key={fam}>
          {scope === "all" && <p className="section-h">{fam}</p>}
          <div className="group">
            {list.map((r) => {
              const [label, tone] = STATUS[r.status] ?? [r.status, ""];
              return (
                <button key={r.key} className="cell link inset" onClick={() => setOpen(r)}>
                  <Photo path={r.photos[r.photos.length - 1]} className="avatar sm" />
                  <div className="main">
                    <div>{niceName(r.full_name)}</div>
                    <div className="sub">{r.relationship} · {KIND[r.kind] ?? r.kind} · {r.pickups.length} pickup{r.pickups.length === 1 ? "" : "s"}</div>
                  </div>
                  <span className={`pill ${tone}`}>{label}</span>
                </button>
              );
            })}
          </div>
        </div>
      ))}
      {open && <RecordSheet r={open} onClose={() => setOpen(null)} />}
    </div>
  );
}

function RecordSheet({ r, onClose }: { r: PickupRecord; onClose: () => void }) {
  const [view, setView] = useState<string | null>(null);
  const [label, tone] = STATUS[r.status] ?? [r.status, ""];
  return (
    <Sheet title={niceName(r.full_name)} onClose={onClose}>
      {r.photos.length > 0 ? (
        <div className="photo-strip">
          {r.photos.map((p, i) => (
            <button key={p} onClick={() => setView(p)} aria-label={`Open photo ${i + 1}`}>
              <Photo path={p} className="avatar lg" />
              {r.photos.length > 1 && <span className="muted small">{i === r.photos.length - 1 ? "Latest" : `Earlier ${i + 1}`}</span>}
            </button>
          ))}
        </div>
      ) : <p className="muted small">No photo was given.</p>}

      <div className="group" style={{ marginTop: 12 }}>
        <Row k="Status" v={<span className={`pill ${tone}`}>{label}</span>} />
        <Row k="Phone" v={<a href={`tel:+${r.phone}`}>{prettyNg(r.phone)}</a>} />
        <Row k="Relationship" v={r.relationship} />
        <Row k="Type" v={KIND[r.kind] ?? r.kind} />
        {r.family_name && <Row k="Family" v={r.family_name} />}
        {r.valid_from && r.kind !== "guardian" && <Row k="From" v={dateTime(r.valid_from)} />}
        {r.valid_to && <Row k="Until" v={dateTime(r.valid_to)} />}
        <Row k="Added by" v={r.kind === "guardian" ? "Registered themselves" : r.requested_by ?? "Not recorded"} />
        {r.kind !== "guardian" && <Row k="Approved by" v={r.approved_by ?? "Not approved"} />}
        {r.reason && <Row k="Reason given" v={r.reason} />}
      </div>

      <p className="section-h">Pickups ({r.pickups.length})</p>
      {r.pickups.length === 0 ? <p className="muted small">No pickups yet.</p> : (
        <div className="group">
          {r.pickups.map((p, i) => (
            <div className="cell inset" key={i}>
              <div className="main">
                <div>{niceName(p.child)}</div>
                <div className="sub">{dateTime(p.at)} · {METHOD[p.method ?? ""] ?? p.method ?? "Released"}{p.by ? ` · released by ${p.by}` : ""}</div>
                {Array.isArray(p.verification?.features) && (p.verification!.features as string[]).length > 0 &&
                  <div className="sub">Described as {(p.verification!.features as string[]).join(", ").toLowerCase()}</div>}
              </div>
            </div>
          ))}
        </div>
      )}

      {r.blocked.length > 0 && <>
        <p className="section-h">Stopped or refused ({r.blocked.length})</p>
        <div className="group">
          {r.blocked.map((b, i) => (
            <div className="cell inset" key={i}><div className="main"><div>{niceName(b.child)}</div>
              <div className="sub">{dateTime(b.at)} · {b.reason}{b.by ? ` · ${b.by}` : ""}</div></div></div>
          ))}
        </div>
      </>}

      <p className="section-h">History</p>
      <div className="group">
        {r.timeline.filter((t, i, all) => !(t.event === "added" && i > 0 && all[i - 1].event === "approved"
            && Math.abs(new Date(t.at).getTime() - new Date(all[i - 1].at).getTime()) < 60_000)).map((t, i) => (
          <div className="cell inset" key={i}><div className="main"><div>{EVENT[t.event] ?? t.event}</div>
            <div className="sub">{dateTime(t.at)}{t.by ? ` · ${t.by}` : ""}{t.note ? ` · “${t.note}”` : ""}</div></div></div>
        ))}
      </div>
      <p className="section-f">This record is permanent. It can't be edited or deleted.</p>
      {view && <PhotoView path={view} onClose={() => setView(null)} />}
    </Sheet>
  );
}

const Row = ({ k, v }: { k: string; v: React.ReactNode }) => (
  <div className="cell inset"><div className="main">{k}</div><div style={{ textAlign: "right", maxWidth: "60%" }}>{v}</div></div>
);

/** Full-screen photo. Tap anywhere to close. */
function PhotoView({ path, onClose }: { path: string; onClose: () => void }) {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => { signedUrl(path).then(setUrl); }, [path]);
  return (
    <div className="photo-view" role="dialog" aria-label="Photo" onClick={onClose}>
      {url ? <img src={url} alt="" /> : <Loading />}
      <span className="close">Close</span>
    </div>
  );
}
