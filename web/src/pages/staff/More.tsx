import { useAuth } from "../../lib/auth";
import { actsAsCsl } from "../../lib/types";
import { prettyNg } from "../../lib/phone";
import { KindTile, LinkCell } from "../../components/ui";
import { PushCard } from "../parent/Me";
import { switchView } from "../../lib/view";

const ROLE: Record<string, string> = { staff: "Staff", deputy_csl: "Deputy CSL", csl: "CSL", admin: "Admin", parent: "Parent" };

export default function More() {
  const { profile, signOut, familyId, session } = useAuth();
  const csl = actsAsCsl(profile);
  const admin = profile?.role === "admin";
  return (
    <div>
      <h1 className="large">More</h1>
      <div className="card row">
        <div className="avatar xl" style={{ display: "grid", placeItems: "center", fontSize: 32, fontWeight: 600, color: "var(--label2)" }}>{profile?.full_name.slice(0, 1)}</div>
        <div className="grow"><h3 style={{ fontSize: 20 }}>{profile?.full_name}</h3><div className="muted">{profile?.role === "admin" && profile?.holds_csl ? "CSL · Admin" : ROLE[profile?.role ?? "staff"]} · {prettyNg(profile?.phone)}</div></div>
      </div>
      <p className="section-h">Tools</p>
      <div className="group">
        <LinkCell to="/staff/incident" icon="doc" color="#ff3b30" title="Accident / incident report" sub="Forms 6 and 13" />
        {(csl || admin) && <LinkCell to="/staff/announcements" icon="megaphone" color="#5856d6" title="Announcements" sub="Message all parents" />}
        {(csl || admin) && <LinkCell to="/staff/signin-code" icon="key" color="#ff9500" title="Sign-in code" sub="Let a parent or staff member sign in" />}
        {csl && <LinkCell to="/staff/requests" icon="people" color="#34c759" title="Pickup person requests" />}
        {(csl || admin) && <LinkCell to="/staff/pickup-records" icon="list" color="#007aff" title="Pickup records" sub="Every pickup person, photos and pickups" />}
        {admin && <LinkCell to="/staff/admin" icon="shield" color="#8e8e93" title="People and roles" sub="Approve new staff here" />}
      </div>
      <div className="group" style={{ marginTop: 20 }}>
        <button className="cell link inset" onClick={() => switchView(session!.user.id, "parent")}>
          <KindTile color="#007aff" icon="baby" />
          <div className="main"><div>Parent app</div><div className="sub">{familyId ? "See your own children" : "Register your family"}</div></div>
        </button>
      </div>
      <PushCard />
      <div className="group" style={{ marginTop: 20 }}>
        <button className="cell link inset" onClick={signOut}><KindTile color="#ff3b30" icon="logout" /><div className="main" style={{ color: "var(--red)" }}>Sign out</div></button>
      </div>
    </div>
  );
}
