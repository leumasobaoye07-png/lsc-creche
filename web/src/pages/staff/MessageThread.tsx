import { useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { supabase } from "../../lib/supabase";
import { niceName } from "../../lib/display";
import { babyFirst } from "../../lib/names";
import type { FamilyRow } from "../../lib/messages";
import Thread from "../../components/Thread";
import Icon from "../../components/Icon";

export default function MessageThread({ onRead }: { onRead?: () => void }) {
  const { fid } = useParams();
  const [fam, setFam] = useState<FamilyRow | null>(null);
  useEffect(() => {
    supabase.rpc("message_families").then(({ data }) => setFam(((data ?? []) as FamilyRow[]).find((f) => f.family_id === fid) ?? null));
  }, [fid]);
  if (!fid) return null;
  return (
    <div>
      <Link to="/staff/messages" className="row" style={{ gap: 4, padding: "8px 0", fontSize: 17 }}><Icon name="back" size={22} /> Messages</Link>
      <h1 style={{ fontSize: 24, margin: "4px 0 2px" }}>{niceName(fam?.parents) || niceName(fam?.family_name) || "Family"}</h1>
      <p className="muted small" style={{ margin: 0 }}>{fam?.children ? fam.children.split(", ").map(babyFirst).join(", ") : ""}</p>
      <Thread familyId={fid} side="creche" onRead={onRead} />
    </div>
  );
}
