import { lazy, Suspense, useCallback, useEffect, useState } from "react";
import { BrowserRouter, Navigate, Outlet, Route, Routes, useOutletContext } from "react-router-dom";
import { AuthProvider, useAuth } from "./lib/auth";
import { supabase } from "./lib/supabase";
import { VIEW_KEY, switchView } from "./lib/view";
import { useUnread } from "./lib/inbox";
import { useMessageUnread } from "./lib/messages";
import { isCslRole, isStaffRole } from "./lib/types";
import { Loading, Nav, SignOut, Tabs, ToastHost } from "./components/ui";
import { PinGate } from "./components/PinGate";
import Login from "./pages/Login";
import Onboard from "./pages/Onboard";

const Home = lazy(() => import("./pages/parent/Home"));
const Pickup = lazy(() => import("./pages/parent/Pickup"));
const PickupAlert = lazy(() => import("./pages/parent/PickupAlert"));
const AddChild = lazy(() => import("./pages/parent/AddChild"));
const Collectors = lazy(() => import("./pages/parent/Collectors"));
const Incidents = lazy(() => import("./pages/parent/Incidents"));
const Inbox = lazy(() => import("./pages/parent/Inbox"));
const Me = lazy(() => import("./pages/parent/Me"));
const ParentMessages = lazy(() => import("./pages/parent/Messages"));
const StaffMessages = lazy(() => import("./pages/staff/Messages"));
const MessageThread = lazy(() => import("./pages/staff/MessageThread"));
const Milestones = lazy(() => import("./pages/parent/Milestones"));
const Door = lazy(() => import("./pages/staff/Door"));
const Log = lazy(() => import("./pages/staff/Log"));
const Scan = lazy(() => import("./pages/staff/Scan"));
const Release = lazy(() => import("./pages/staff/Release"));
const Requests = lazy(() => import("./pages/staff/Requests"));
const Admin = lazy(() => import("./pages/staff/Admin"));
const Incident = lazy(() => import("./pages/staff/Incident"));
const Announcements = lazy(() => import("./pages/staff/Announcements"));
const More = lazy(() => import("./pages/staff/More"));
const SigninCode = lazy(() => import("./pages/staff/SigninCode"));

const STAFF_PENDING = (uid: string) => `lsc.staffPending.${uid}`;


function ParentLayout() {
  const [unread, refreshAlerts] = useUnread(true);
  const [msgs, refreshMsgs] = useMessageUnread("parent");
  const refresh = useCallback(() => { refreshAlerts(); refreshMsgs(); }, [refreshAlerts, refreshMsgs]);
  return (
    <>
      <div className="app top"><Suspense fallback={<Loading />}><Outlet context={refresh} /></Suspense></div>
      <Tabs items={[
        { to: "/", label: "Today", icon: "home", end: true },
        { to: "/messages", label: "Messages", icon: "chat", badge: msgs },
        { to: "/inbox", label: "Inbox", icon: "bell", badge: unread },
        { to: "/collectors", label: "Collectors", icon: "people" },
        { to: "/me", label: "Account", icon: "person" },
      ]} />
    </>
  );
}

/** Pending staff sign-ups, for the CSL / admin tab badge. */
function usePendingStaff(enabled: boolean): number {
  const [n, setN] = useState(0);
  useEffect(() => {
    if (!enabled) return;
    const load = async () => { const { data } = await supabase.rpc("pending_staff_requests"); setN(Array.isArray(data) ? data.length : 0); };
    load();
    const t = setInterval(load, 60_000);
    return () => clearInterval(t);
  }, [enabled]);
  return n;
}

function StaffLayout() {
  const { profile } = useAuth();
  const csl = isCslRole(profile?.role), admin = profile?.role === "admin";
  const pending = usePendingStaff(csl || admin);
  const [msgs, refreshMsgs] = useMessageUnread("creche", csl || admin);
  const items: { to: string; label: string; icon: string; end?: boolean; badge?: number }[] = [{ to: "/staff", label: "Check-in", icon: "door", end: true }, { to: "/staff/log", label: "Daily log", icon: "list" }];
  if (csl) items.push({ to: "/staff/requests", label: "Requests", icon: "people", badge: pending });
  if (csl || admin) items.push({ to: "/staff/messages", label: "Messages", icon: "chat", badge: msgs });
  items.push({ to: "/staff/more", label: "More", icon: "more", badge: admin && !csl ? pending : undefined });
  return (
    <>
      <div className="app wide top"><Suspense fallback={<Loading />}><Outlet context={refreshMsgs} /></Suspense></div>
      <Tabs items={items} />
    </>
  );
}

function StaffPending() {
  const { session, refresh } = useAuth();
  useEffect(() => { const t = setInterval(refresh, 15_000); return () => clearInterval(t); }, [refresh]);
  return (
    <>
      <Nav right={<SignOut />} />
      <div className="app">
        <div className="empty">
          <h1 className="large">Almost there</h1>
          <p className="muted">Your request has gone to the admin and the CSL. This screen updates by itself once you're approved.</p>
          <button className="link" onClick={async () => { await supabase.rpc("cancel_staff_request"); localStorage.removeItem(STAFF_PENDING(session!.user.id)); location.reload(); }}>I'm actually a parent</button>
        </div>
      </div>
    </>
  );
}

function ParentInbox() {
  const refresh = useOutletContext<() => void>();
  return <Inbox onRead={refresh} />;
}

function StaffThread() {
  const refresh = useOutletContext<() => void>();
  return <MessageThread onRead={refresh} />;
}

function Gate() {
  const { session, profile, familyId, loading } = useAuth();
  const [, setTick] = useState(0);
  if (loading) return <Loading />;
  if (!session) return <Login />;
  if (profile && !profile.active) return <><Nav right={<SignOut />} /><div className="app"><div className="alert bad" style={{ marginTop: 20 }}>This account is disabled. Contact the crèche.</div></div></>;

  const parentView = isStaffRole(profile?.role) && localStorage.getItem(VIEW_KEY(session.user.id)) === "parent";
  if (isStaffRole(profile?.role) && !parentView) {
    localStorage.removeItem(STAFF_PENDING(session.user.id));
    const csl = isCslRole(profile?.role), admin = profile?.role === "admin";
    return (
      <Routes>
        <Route path="/staff" element={<StaffLayout />}>
          <Route index element={<Door />} />
          <Route path="log" element={<Log />} />
          <Route path="scan" element={<Scan />} />
          <Route path="release/:aid" element={<Release />} />
          <Route path="incident" element={<Incident />} />
          <Route path="more" element={<More />} />
          {csl && <Route path="requests" element={<Requests />} />}
          {(csl || admin) && <Route path="announcements" element={<Announcements />} />}
          {(csl || admin) && <Route path="messages" element={<StaffMessages />} />}
          {(csl || admin) && <Route path="messages/:fid" element={<StaffThread />} />}
          {(csl || admin) && <Route path="signin-code" element={<SigninCode />} />}
          {admin && <Route path="admin" element={<Admin />} />}
        </Route>
        <Route path="*" element={<Navigate to="/staff" replace />} />
      </Routes>
    );
  }

  if (!familyId) {
    if (parentView) return <Onboard onStaff={() => switchView(session.user.id, "staff")} />;
    if (profile && (profile.staff_requested_at || localStorage.getItem(STAFF_PENDING(session.user.id)))) return <StaffPending />;
    return <Onboard onStaff={() => { localStorage.setItem(STAFF_PENDING(session.user.id), "1"); setTick((n) => n + 1); }} />;
  }

  return (
    <Routes>
      <Route element={<ParentLayout />}>
        <Route index element={<Home />} />
        <Route path="children/new" element={<AddChild />} />
        <Route path="pickup/:aid" element={<PinGate><Pickup /></PinGate>} />
        <Route path="pickup-alert/:aid" element={<PickupAlert />} />
        <Route path="collectors" element={<Collectors />} />
        <Route path="inbox" element={<ParentInbox />} />
        <Route path="messages" element={<ParentMessages />} />
        <Route path="reports" element={<Incidents />} />
        <Route path="milestones" element={<Milestones />} />
        <Route path="me" element={<Me />} />
      </Route>
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}

export default function App() {
  return (
    <BrowserRouter>
      <AuthProvider><Gate /><ToastHost /></AuthProvider>
    </BrowserRouter>
  );
}
