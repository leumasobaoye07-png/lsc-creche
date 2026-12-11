import { lazy, Suspense, useEffect, useState } from "react";
import { BrowserRouter, Navigate, Outlet, Route, Routes } from "react-router-dom";
import { AuthProvider, useAuth } from "./lib/auth";
import { isCslRole, isStaffRole } from "./lib/types";
import { Loading, SignOut, Tabs, Top } from "./components/ui";
import { PinGate } from "./components/PinGate";
import Login from "./pages/Login";
import Onboard from "./pages/Onboard";

const Home = lazy(() => import("./pages/parent/Home"));
const Pickup = lazy(() => import("./pages/parent/Pickup"));
const AddChild = lazy(() => import("./pages/parent/AddChild"));
const Collectors = lazy(() => import("./pages/parent/Collectors"));
const Incidents = lazy(() => import("./pages/parent/Incidents"));
const Me = lazy(() => import("./pages/parent/Me"));
const Door = lazy(() => import("./pages/staff/Door"));
const Scan = lazy(() => import("./pages/staff/Scan"));
const Release = lazy(() => import("./pages/staff/Release"));
const Requests = lazy(() => import("./pages/staff/Requests"));
const Admin = lazy(() => import("./pages/staff/Admin"));
const Incident = lazy(() => import("./pages/staff/Incident"));
const StaffMe = lazy(() => import("./pages/parent/Me").then((m) => ({ default: () => <div><h2>Alerts</h2><m.PushCard /></div> })));

const STAFF_PENDING = (uid: string) => `lsc.staffPending.${uid}`;

function ParentLayout() {
  return (
    <>
      <Top title="LSC Crèche" />
      <div className="app"><Suspense fallback={<Loading />}><Outlet /></Suspense></div>
      <Tabs items={[{ to: "/", label: "Home", end: true }, { to: "/collectors", label: "Collectors" }, { to: "/reports", label: "Reports" }, { to: "/me", label: "Me" }]} />
    </>
  );
}

function StaffLayout() {
  const { profile } = useAuth();
  const items = [{ to: "/staff", label: "Door", end: true }, { to: "/staff/incident", label: "Report" }];
  if (isCslRole(profile?.role)) items.push({ to: "/staff/requests", label: "Requests" });
  if (profile?.role === "admin") items.push({ to: "/staff/admin", label: "Admin" });
  items.push({ to: "/staff/alerts", label: "Alerts" });
  return (
    <>
      <Top title={`LSC Crèche · ${profile?.full_name.split(" ")[0]}`} right={<SignOut />} />
      <div className="app wide"><Suspense fallback={<Loading />}><Outlet /></Suspense></div>
      <Tabs items={items} />
    </>
  );
}

function StaffPending() {
  const { session, refresh } = useAuth();
  useEffect(() => { const t = setInterval(refresh, 15_000); return () => clearInterval(t); }, [refresh]);
  return (
    <>
      <Top title="LSC Crèche" right={<SignOut />} />
      <div className="app"><div className="card stack" style={{ marginTop: 20 }}>
        <h3>Waiting for approval</h3>
        <p className="muted">Ask the crèche admin to give you staff access. This page updates by itself.</p>
        <button className="link" onClick={() => { localStorage.removeItem(STAFF_PENDING(session!.user.id)); location.reload(); }}>I'm actually a parent</button>
      </div></div>
    </>
  );
}

function Gate() {
  const { session, profile, familyId, loading } = useAuth();
  const [, setTick] = useState(0);
  if (loading) return <Loading />;
  if (!session) return <Login />;
  if (profile && !profile.active) return <><Top title="LSC Crèche" right={<SignOut />} /><div className="app"><div className="alert bad">This account is disabled. Contact the crèche.</div></div></>;
  const staff = isStaffRole(profile?.role);

  if (staff) {
    localStorage.removeItem(STAFF_PENDING(session.user.id));
    return (
      <Routes>
        <Route path="/staff" element={<StaffLayout />}>
          <Route index element={<Door />} />
          <Route path="scan" element={<Scan />} />
          <Route path="release/:aid" element={<Release />} />
          <Route path="incident" element={<Incident />} />
          <Route path="alerts" element={<StaffMe />} />
          {isCslRole(profile?.role) && <Route path="requests" element={<Requests />} />}
          {profile?.role === "admin" && <Route path="admin" element={<Admin />} />}
        </Route>
        <Route path="*" element={<Navigate to="/staff" replace />} />
      </Routes>
    );
  }

  if (!familyId) {
    if (profile && localStorage.getItem(STAFF_PENDING(session.user.id))) return <StaffPending />;
    return <Onboard onStaff={() => { localStorage.setItem(STAFF_PENDING(session.user.id), "1"); setTick((n) => n + 1); }} />;
  }

  return (
    <Routes>
      <Route element={<ParentLayout />}>
        <Route index element={<Home />} />
        <Route path="children/new" element={<AddChild />} />
        <Route path="pickup/:aid" element={<PinGate><Pickup /></PinGate>} />
        <Route path="collectors" element={<Collectors />} />
        <Route path="reports" element={<Incidents />} />
        <Route path="me" element={<Me />} />
      </Route>
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}

export default function App() {
  return (
    <BrowserRouter>
      <AuthProvider><Gate /></AuthProvider>
    </BrowserRouter>
  );
}
