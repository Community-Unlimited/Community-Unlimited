import { Suspense, lazy, useState } from "react";
import {
  BrowserRouter,
  Link,
  Navigate,
  Route,
  Routes,
  useLocation,
  useNavigate,
} from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { getToken, setToken } from "./api/client";
import kopinityLogoWhite from "./assets/kopinity-logo-white.png";
import { GridIcon } from "./components/icons";
import PublicShell from "./components/PublicShell";
import CB2Register from "./pages/CB2Register";
import CommandCentre from "./pages/CommandCentre";
import EventHub from "./pages/EventHub";
import Events from "./pages/Events";
import FeedbackQueue from "./pages/FeedbackQueue";
import FitnessEvent from "./pages/FitnessEvent";
import Login from "./pages/Login";
import Passport from "./pages/Passport";
import People from "./pages/People";
import Register from "./pages/Register";
import SessionFeedback from "./pages/SessionFeedback";
import Signups from "./pages/Signups";
import WhatsAppAdmin from "./pages/WhatsAppAdmin";
import { forceClassicUi, useUiMode } from "./redesign/uiMode";

const RedesignApp = lazy(() => import("./redesign/RedesignApp"));

const queryClient = new QueryClient({
  defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false } },
});

const KOPINITY_NAV = [
  { to: "/kopinity", label: "Command Centre" },
  { to: "/kopinity/signups", label: "Sign-ups" },
  { to: "/kopinity/people", label: "People & Tiers" },
  { to: "/kopinity/events", label: "Events & Academy" },
  { to: "/kopinity/feedback", label: "Feedback & Queue" },
  { to: "/kopinity/whatsapp", label: "WhatsApp" },
];

/**
 * The CU-OS lockup, for use on the emerald header and sign-in chip.
 */
export function Brand({
  size = 40,
  subtitle = "Community Unlimited",
  badge = "OPS",
}: {
  size?: number;
  subtitle?: string;
  badge?: string;
}) {
  return (
    <span className="flex flex-none items-center gap-3" style={{ minHeight: size }}>
      <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-[#10b981] text-sm font-extrabold tracking-tight text-white shadow-xs">
        CU
      </span>
      <span className="flex flex-col">
        <span className="flex items-center gap-2">
          <span className="text-[1.0625rem] font-bold leading-none text-white">
            CU-OS
          </span>
          <span className="rounded-md bg-white/15 px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-[0.08em] text-cu-teal-edge">
            {badge}
          </span>
        </span>
        <span className="mt-0.5 text-xs font-medium leading-none text-cu-teal-edge/85">
          {subtitle}
        </span>
      </span>
    </span>
  );
}

/**
 * The Kopinity workspace lockup for the emerald administration header.
 */
function KopinityBrand({ section }: { section: string }) {
  return (
    <span className="flex flex-none flex-col justify-center">
      <img
        src={kopinityLogoWhite}
        alt="Kopinity"
        className="h-6 w-auto max-w-[136px] object-contain object-left sm:h-7 sm:max-w-[160px]"
      />
      <span className="mt-1 text-[11px] font-medium leading-none text-cu-teal-edge/90">
        by Community Unlimited
        <span className="hidden sm:inline"> · {section}</span>
      </span>
    </span>
  );
}

function Shell({
  children,
  onSignOut,
  onSwitchToRedesign,
}: {
  children: React.ReactNode;
  onSignOut: () => void;
  onSwitchToRedesign: () => void;
}) {
  const { pathname } = useLocation();
  const [menuOpen, setMenuOpen] = useState(false);

  const inKopinity = pathname.startsWith("/kopinity");
  const inFitness = pathname.startsWith("/fitness");
  const inHub = pathname === "/";

  const currentNav =
    KOPINITY_NAV.find((item) => item.to === pathname) ?? KOPINITY_NAV[0];

  const navLink = (item: (typeof KOPINITY_NAV)[number], stacked: boolean) => {
    const active = pathname === item.to;
    return (
      <Link
        key={item.to}
        to={item.to}
        onClick={() => setMenuOpen(false)}
        aria-current={active ? "page" : undefined}
        className={`tap-target inline-flex items-center rounded-full px-3.5 py-1.5 text-sm whitespace-nowrap transition ${
          stacked ? "w-full rounded-xl px-4 py-2.5 text-cu-body" : ""
        } ${
          active
            ? "bg-white font-bold text-cu-emerald shadow-xs"
            : "font-medium text-cu-teal-edge hover:bg-white/10 hover:text-white"
        }`}
      >
        {item.label}
      </Link>
    );
  };

  return (
    <div className="min-h-screen bg-cu-sage">
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:absolute focus:left-4 focus:top-4 focus:z-50 focus:rounded-xl focus:bg-cu-teal-ink focus:px-4 focus:py-2 focus:text-white"
      >
        Skip to content
      </a>

      <header className="sticky top-0 z-30 bg-cu-emerald text-white">
        {/* Event workspace tab bar */}
        <div className="border-b border-white/10 bg-[#032623]">
          <div className="mx-auto flex max-w-[1760px] items-center justify-between gap-2 px-4 sm:px-8 lg:px-11">
            <nav
              aria-label="Event workspaces"
              className="flex min-w-0 items-center gap-1 py-1.5 sm:gap-1.5"
            >
              <Link
                to="/"
                onClick={() => setMenuOpen(false)}
                aria-current={inHub ? "page" : undefined}
                className={`tap-target inline-flex shrink-0 items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-semibold whitespace-nowrap transition sm:px-3 ${
                  inHub
                    ? "bg-cu-emerald text-white ring-1 ring-white/20"
                    : "text-cu-teal-edge/90 hover:bg-white/10 hover:text-white"
                }`}
              >
                <GridIcon className="hidden size-3.5 sm:inline-block" />
                All Events
              </Link>

              <Link
                to="/kopinity"
                onClick={() => setMenuOpen(false)}
                aria-current={inKopinity ? "page" : undefined}
                className={`tap-target inline-flex shrink-0 items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-semibold whitespace-nowrap transition sm:gap-2 sm:px-3 ${
                  inKopinity
                    ? "bg-white font-bold text-cu-emerald shadow-xs"
                    : "text-cu-teal-edge/90 hover:bg-white/10 hover:text-white"
                }`}
              >
                <span
                  aria-hidden="true"
                  className={`size-2 rounded-full ${
                    inKopinity ? "bg-cu-green" : "bg-emerald-400"
                  }`}
                />
                Kopinity
                <span
                  className={`hidden text-[11px] font-medium md:inline ${
                    inKopinity ? "text-cu-teal-ink" : "text-cu-teal-edge/75"
                  }`}
                >
                  by Community Unlimited
                </span>
              </Link>

              <Link
                to="/fitness"
                onClick={() => setMenuOpen(false)}
                aria-current={inFitness ? "page" : undefined}
                className={`tap-target inline-flex shrink-0 items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-semibold whitespace-nowrap transition sm:gap-2 sm:px-3 ${
                  inFitness
                    ? "bg-white font-bold text-cu-emerald shadow-xs"
                    : "text-cu-teal-edge/90 hover:bg-white/10 hover:text-white"
                }`}
              >
                Fitness
                <span
                  className={`rounded-full px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-[0.04em] sm:px-2 sm:text-[10px] ${
                    inFitness
                      ? "bg-cu-amber-tint text-cu-amber"
                      : "bg-amber-400/20 text-amber-200"
                  }`}
                >
                  Coming soon
                </span>
              </Link>
            </nav>

            <span className="hidden shrink-0 text-[11px] font-medium text-cu-teal-edge/75 lg:inline">
              Community Unlimited
            </span>
          </div>
        </div>

        {/* Main navigation bar */}
        <div className="mx-auto flex min-h-[64px] max-w-[1760px] items-center gap-3 px-4 py-2.5 sm:px-8 lg:px-11">
          {inKopinity ? (
            <Link
              to="/kopinity"
              onClick={() => setMenuOpen(false)}
              aria-label="Kopinity Command Centre"
              className="shrink-0"
            >
              <KopinityBrand section={currentNav.label} />
            </Link>
          ) : (
            <Link
              to="/"
              onClick={() => setMenuOpen(false)}
              aria-label="Community Unlimited Events"
              className="shrink-0"
            >
              <Brand subtitle={inFitness ? "Fitness · Coming soon" : "Community Unlimited"} />
            </Link>
          )}

          {inKopinity && (
            <nav aria-label="Kopinity administration" className="ml-4 hidden gap-1.5 lg:flex">
              {KOPINITY_NAV.map((item) => navLink(item, false))}
            </nav>
          )}

          <div className="ml-auto flex items-center gap-2">
            {!inFitness && (
              <Link
                to="/register"
                aria-label="Add Member"
                className={`tap-target items-center gap-1 whitespace-nowrap rounded-full bg-[#1aa39a] px-3 py-2 text-xs font-bold text-white shadow-xs transition hover:bg-[#178f87] sm:px-3.5 sm:text-sm ${
                  inKopinity ? "inline-flex" : "hidden sm:inline-flex"
                }`}
              >
                + Add<span className="hidden sm:inline">Member</span>
              </Link>
            )}

            {!forceClassicUi && (
              <button
                type="button"
                onClick={onSwitchToRedesign}
                className={`tap-target items-center whitespace-nowrap rounded-full border border-cu-teal-edge/40 bg-white/10 px-3 py-1.5 text-xs font-semibold text-cu-teal-edge transition hover:bg-white/20 hover:text-white ${inKopinity ? "hidden lg:inline-flex" : "inline-flex"}`}
              >
                New UI
              </button>
            )}

            <button
              type="button"
              onClick={onSignOut}
              className={`tap-target whitespace-nowrap rounded-full border border-white/20 bg-white/10 px-3.5 py-2 text-xs font-semibold text-cu-teal-edge transition hover:bg-white/20 hover:text-white ${
                inKopinity ? "hidden lg:inline-flex items-center" : "inline-flex items-center"
              }`}
            >
              Sign out
            </button>

            {inKopinity && (
              <button
                type="button"
                onClick={() => setMenuOpen((v) => !v)}
                aria-expanded={menuOpen}
                aria-controls="mobile-menu"
                aria-label={menuOpen ? "Close navigation menu" : "Open navigation menu"}
                className="tap-target inline-flex items-center gap-1.5 rounded-full border border-white/20 bg-white/10 px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-white/20 lg:hidden"
              >
                <span aria-hidden="true" className="text-base leading-none">
                  {menuOpen ? "✕" : "☰"}
                </span>
                Menu
              </button>
            )}
          </div>
        </div>

        {/* Mobile slide-down navigation sheet (Kopinity administration) */}
        {inKopinity && menuOpen && (
          <div
            id="mobile-menu"
            className="border-t border-white/10 bg-[#032623] px-4 pb-5 pt-3 sm:px-8 lg:hidden"
          >
            <nav aria-label="Mobile" className="flex flex-col gap-1.5">
              {KOPINITY_NAV.map((item) => navLink(item, true))}
            </nav>
            <div className="mt-4 flex flex-col gap-2 border-t border-white/10 pt-4">
              {!forceClassicUi && (
                <button
                  type="button"
                  onClick={onSwitchToRedesign}
                  className="tap-target flex items-center justify-center rounded-xl border border-white/20 bg-white/5 py-2.5 text-sm font-semibold text-cu-teal-edge hover:bg-white/10 hover:text-white"
                >
                  New UI
                </button>
              )}
              <Link
                to="/passport"
                onClick={() => setMenuOpen(false)}
                className="tap-target flex items-center justify-center rounded-xl border border-white/20 bg-white/5 py-2.5 text-sm font-semibold text-cu-teal-edge hover:bg-white/10 hover:text-white"
              >
                Member Passport (Public)
              </Link>
              <Link
                to="/register"
                onClick={() => setMenuOpen(false)}
                className="tap-target flex items-center justify-center rounded-xl border border-white/20 bg-white/5 py-2.5 text-sm font-semibold text-cu-teal-edge hover:bg-white/10 hover:text-white"
              >
                Public registration form
              </Link>
              <button
                type="button"
                onClick={() => {
                  setMenuOpen(false);
                  onSignOut();
                }}
                className="tap-target flex items-center justify-center rounded-xl py-2.5 text-sm font-semibold text-red-300 hover:bg-red-500/15"
              >
                Sign out
              </button>
            </div>
          </div>
        )}
      </header>

      <main id="main" className="flex w-full flex-col pb-16">
        {children}
      </main>
    </div>
  );
}

function AppRoutes() {
  const navigate = useNavigate();
  const location = useLocation();
  const [signedIn, setSignedIn] = useState<boolean>(() => Boolean(getToken()));
  const [uiMode, setUiMode] = useUiMode();

  function handleSignedIn() {
    setSignedIn(true);
    if (location.pathname === "/" && uiMode === "redesign") {
      navigate({ ...location, pathname: "/kopinity" }, { replace: true });
    }
  }

  function signOut() {
    setToken(null);
    queryClient.clear();
    setSignedIn(false);
    navigate("/", { replace: true });
  }

  return (
    <Routes>
      {/* Public — no sign-in. This is what a resident sees. */}
      <Route
        path="/passport"
        element={
          <PublicShell>
            <Passport />
          </PublicShell>
        }
      />
      <Route
        path="/register"
        element={
          <PublicShell>
            <Register />
          </PublicShell>
        }
      />
      <Route path="/register-CB2" element={<CB2Register />} />
      <Route
        path="/register/cb2"
        element={
          <Navigate to={{ pathname: "/register-CB2", search: location.search }} replace />
        }
      />
      {/* QR-triggered session feedback routes (gated inside personal Passport) */}
      {(["CB1", "CB2", "CB3", "CB4", "CB5", "CB6", "CB7", "COMMUNITY"] as const).map(
        (code) => (
          <Route
            key={code}
            path={`/feedback-${code}`}
            element={
              <PublicShell>
                <SessionFeedback fixedModule={code} />
              </PublicShell>
            }
          />
        ),
      )}
      <Route
        path="/feedback/:moduleCode"
        element={
          <PublicShell>
            <SessionFeedback />
          </PublicShell>
        }
      />
      {/* Bare /feedback redirects to Passport so feedback only opens via a session QR code */}
      <Route path="/feedback" element={<Navigate to="/passport" replace />} />
      <Route
        path="*"
        element={
          signedIn ? (
            uiMode === "redesign" ? (
              <Suspense
                fallback={
                  <div className="grid min-h-dvh place-items-center bg-ops-page text-sm text-ops-muted">
                    Loading CU-OS workspace…
                  </div>
                }
              >
                <RedesignApp onSignOut={signOut} onUseClassic={() => setUiMode("classic")} />
              </Suspense>
            ) : (
              <Shell
                onSignOut={signOut}
                onSwitchToRedesign={() => setUiMode("redesign")}
              >
                <Routes>
                  <Route path="/" element={<EventHub />} />
                  <Route path="/kopinity" element={<CommandCentre />} />
                  <Route path="/kopinity/signups" element={<Signups />} />
                  <Route path="/kopinity/people" element={<People />} />
                  <Route path="/kopinity/events" element={<Events />} />
                  <Route path="/kopinity/feedback" element={<FeedbackQueue />} />
                  <Route path="/kopinity/whatsapp" element={<WhatsAppAdmin />} />
                  <Route path="/fitness" element={<FitnessEvent />} />
                  {/* Legacy & redesign route compatibility inside Classic UI */}
                  <Route path="/kopinity/badges" element={<People />} />
                  <Route path="/kopinity/ranks" element={<People />} />
                  <Route path="/kopinity/tasks" element={<FeedbackQueue />} />
                  <Route path="/kopinity/members" element={new URLSearchParams(location.search).get("view") === "registrations" ? <Signups /> : <People />} />
                  <Route path="/kopinity/members/:personId" element={<People />} />
                  <Route path="/kopinity/events/:eventId" element={<Events />} />
                  <Route path="/kopinity/communications" element={<WhatsAppAdmin />} />
                  <Route path="/kopinity/deployment" element={<CommandCentre />} />
                  <Route path="/kopinity/reports" element={<CommandCentre />} />
                  <Route path="/kopinity/more" element={<CommandCentre />} />
                  <Route path="/kopinity/admin/*" element={<CommandCentre />} />
                  <Route path="/kopinity/settings" element={<CommandCentre />} />
                  <Route path="/signups" element={<Navigate to={{ ...location, pathname: "/kopinity/signups" }} replace />} />
                  <Route path="/people" element={<Navigate to={{ ...location, pathname: "/kopinity/people" }} replace />} />
                  <Route path="/events" element={<Navigate to={{ ...location, pathname: "/kopinity/events" }} replace />} />
                  <Route path="/whatsapp" element={<Navigate to={{ ...location, pathname: "/kopinity/whatsapp" }} replace />} />
                  <Route path="*" element={<Navigate to="/" replace />} />
                </Routes>
              </Shell>
            )
          ) : (
            <Login onSignedIn={handleSignedIn} />
          )
        }
      />
    </Routes>
  );
}

export default function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <BrowserRouter>
        <AppRoutes />
      </BrowserRouter>
    </QueryClientProvider>
  );
}
