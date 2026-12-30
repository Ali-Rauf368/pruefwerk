import { CircleUser, LayoutDashboard, QrCode, Stethoscope, TriangleAlert, Users } from "lucide-react";
import { useEffect } from "react";
import { Navigate, NavLink, Route, Routes, useLocation } from "react-router";
import { useSession } from "./api.ts";
import { Login, Setup, Welcome } from "./pages/Access.tsx";
import { Account, Team } from "./pages/Admin.tsx";
import { DashboardPage } from "./pages/Dashboard.tsx";
import { DevicePage, ScannedLabel } from "./pages/Device.tsx";
import { DeviceForm } from "./pages/DeviceForm.tsx";
import { DevicesPage } from "./pages/Devices.tsx";
import { FaultsPage } from "./pages/Faults.tsx";
import { ToolsPage } from "./pages/Tools.tsx";
import { Await, Current, ErrorBoundary } from "./ui.tsx";

export function App() {
  const session = useSession();
  const { pathname } = useLocation();
  // Braces matter: newer browsers return a promise here, which React would take for a cleanup function.
  useEffect(() => { window.scrollTo(0, 0); }, [pathname]);
  if (pathname === "/welcome") return <Welcome />;
  if (!session.data) return <main><Await query={session}>{() => null}</Await></main>;
  const { user, today, organisation, setupNeeded } = session.data;
  if (setupNeeded) return <Setup />;
  if (!user) return <Login organisation={organisation!} />;

  const manages = user.role !== "staff";
  const nav = [
    { to: "/", label: "Overview", icon: LayoutDashboard },
    { to: "/devices", label: "Devices", icon: Stethoscope },
    { to: "/faults", label: "Faults", icon: TriangleAlert },
    ...(manages ? [{ to: "/tools", label: "Labels & files", icon: QrCode }] : []),
    ...(user.role === "admin" ? [{ to: "/team", label: "Team", icon: Users }] : []),
    { to: "/account", label: "Account", icon: CircleUser },
  ];
  return (
    <Current value={{ user, today, organisation: organisation! }}>
      <a className="skip" href="#main">Skip to content</a>
      <header className="side">
        <p className="brand">Prüfwerk<small>{organisation}</small></p>
        <nav aria-label="Main">{nav.map(({ to, label, icon: Icon }) => <NavLink key={to} to={to} end={to === "/"}><Icon aria-hidden /><span>{label}</span></NavLink>)}</nav>
      </header>
      <main id="main" tabIndex={-1}>
        <ErrorBoundary key={pathname}>
          <Routes>
            <Route path="/" element={<DashboardPage />} />
            <Route path="/devices" element={<DevicesPage />} />
            <Route path="/devices/:id" element={<DevicePage />} />
            <Route path="/d/:code" element={<ScannedLabel />} />
            <Route path="/faults" element={<FaultsPage />} />
            <Route path="/account" element={<Account />} />
            {manages && <>
              <Route path="/devices/new" element={<DeviceForm />} />
              <Route path="/devices/:id/edit" element={<DeviceForm />} />
              <Route path="/tools" element={<ToolsPage />} />
            </>}
            {user.role === "admin" && <Route path="/team" element={<Team />} />}
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </ErrorBoundary>
      </main>
    </Current>
  );
}
