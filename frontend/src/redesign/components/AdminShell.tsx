/**
 * Persistent responsive AdminShell unifying Desktop (>=1200px persistent sidebar),
 * Tablet (768–1199px collapsible sidebar drawer), and Mobile (<768px sticky top
 * bar + 5-slot bottom navigation matching the HTML prototype).
 */

import { useEffect, useState, type ReactNode } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { get } from "../../api/client";
import type { ActionTask, GlobalSearchResponse, StaffMe } from "../../api/types";
import { OpsIcon, type OpsIconName } from "../icons";
import { Chip, ErrorState, OpsButton, ResponsiveSheet } from "../primitives";
import { getInitials, opsInputClass } from "../utils";
import { AddMemberSheet } from "./AddMemberSheet";

interface NavItem {
  to: string;
  label: string;
  icon: OpsIconName;
  match: (pathname: string) => boolean;
  badgeKey?: "tasks";
}

const OPERATIONS_NAV: NavItem[] = [
  {
    to: "/kopinity",
    label: "Command Centre",
    icon: "home",
    match: (p) => p === "/kopinity",
  },
  {
    to: "/kopinity/tasks",
    label: "Action Queue",
    icon: "tasks",
    match: (p) => p.startsWith("/kopinity/tasks"),
    badgeKey: "tasks",
  },
  {
    to: "/kopinity/members",
    label: "Members",
    icon: "members",
    match: (p) =>
      p.startsWith("/kopinity/members") ||
      p.startsWith("/kopinity/signups") ||
      p.startsWith("/kopinity/people"),
  },
  {
    to: "/kopinity/events",
    label: "Academy & Events",
    icon: "academy",
    match: (p) => p.startsWith("/kopinity/events"),
  },
  {
    to: "/kopinity/feedback",
    label: "Feedback & Analytics",
    icon: "chart",
    match: (p) => p.startsWith("/kopinity/feedback"),
  },
  {
    to: "/kopinity/whatsapp",
    label: "Communications",
    icon: "chat",
    match: (p) =>
      p.startsWith("/kopinity/whatsapp") ||
      p.startsWith("/kopinity/communications"),
  },
  {
    to: "/kopinity/deployment",
    label: "Deployment & Assets",
    icon: "building",
    match: (p) => p.startsWith("/kopinity/deployment"),
  },
];

const ADMIN_NAV: NavItem[] = [
  {
    to: "/kopinity/reports",
    label: "Reports",
    icon: "file",
    match: (p) => p.startsWith("/kopinity/reports"),
  },
  {
    to: "/kopinity/admin/users",
    label: "Users & Permissions",
    icon: "shield",
    match: (p) => p.startsWith("/kopinity/admin/users"),
  },
  {
    to: "/kopinity/admin/audit",
    label: "Audit Logs",
    icon: "clock",
    match: (p) => p.startsWith("/kopinity/admin/audit"),
  },
  {
    to: "/kopinity/admin/settings",
    label: "Settings",
    icon: "settings",
    match: (p) => p.startsWith("/kopinity/admin/settings"),
  },
];

const MOBILE_TABS: {
  key: string;
  label: string;
  to: string;
  icon: OpsIconName;
  match: (pathname: string) => boolean;
  showBadge?: boolean;
}[] = [
  {
    key: "home",
    label: "Home",
    to: "/kopinity",
    icon: "home",
    match: (p) => p === "/kopinity" || p === "/",
  },
  {
    key: "tasks",
    label: "Tasks",
    to: "/kopinity/tasks",
    icon: "tasks",
    match: (p) => p.startsWith("/kopinity/tasks"),
    showBadge: true,
  },
  {
    key: "members",
    label: "Members",
    to: "/kopinity/members",
    icon: "members",
    match: (p) =>
      p.startsWith("/kopinity/members") ||
      p.startsWith("/kopinity/signups") ||
      p.startsWith("/kopinity/people"),
  },
  {
    key: "academy",
    label: "Academy",
    to: "/kopinity/events",
    icon: "academy",
    match: (p) => p.startsWith("/kopinity/events"),
  },
  {
    key: "more",
    label: "More",
    to: "/kopinity/more",
    icon: "more",
    match: (p) =>
      p.startsWith("/kopinity/more") ||
      p.startsWith("/kopinity/feedback") ||
      p.startsWith("/kopinity/whatsapp") ||
      p.startsWith("/kopinity/communications") ||
      p.startsWith("/kopinity/deployment") ||
      p.startsWith("/kopinity/reports") ||
      p.startsWith("/kopinity/admin"),
  },
];

export function AdminShell({
  children,
  onSignOut,
  onUseClassic,
}: {
  children: ReactNode;
  onSignOut: () => void;
  onUseClassic: () => void;
}) {
  const { pathname } = useLocation();
  const navigate = useNavigate();

  const [tabletSidebarOpen, setTabletSidebarOpen] = useState(false);
  const [workspaceOpen, setWorkspaceOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [accountOpen, setAccountOpen] = useState(false);
  const [addMemberOpen, setAddMemberOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");

  const inFitness = pathname.startsWith("/fitness");
  const inHub = pathname === "/";
  const workspaceName = inFitness
    ? "Fitness"
    : inHub
      ? "All Workspaces"
      : "Kopinity";

  const meQuery = useQuery({
    queryKey: ["auth-me"],
    queryFn: () => get<StaffMe>("/api/auth/me"),
    staleTime: 5 * 60_000,
  });

  const openTasksQuery = useQuery({
    queryKey: ["tasks", "open-count"],
    queryFn: () => get<ActionTask[]>("/api/tasks?workspace=kopinity"),
    staleTime: 30_000,
  });

  const searchResults = useQuery({
    queryKey: ["global-search", searchQuery, inFitness ? "fitness" : "kopinity"],
    queryFn: () =>
      get<GlobalSearchResponse>(
        `/api/search?q=${encodeURIComponent(searchQuery.trim())}&workspace=${
          inFitness ? "fitness" : "kopinity"
        }`,
      ),
    enabled: searchOpen && searchQuery.trim().length >= 1,
  });

  // Keyboard shortcut: Ctrl/Cmd + K opens Global Search
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setSearchOpen(true);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const openTaskCount = openTasksQuery.data?.length ?? 0;
  const staffInitials = getInitials(meQuery.data?.full_name ?? "AD");

  const renderSidebarLinks = (onNavigate?: () => void) => (
    <div className="flex flex-1 flex-col gap-5 overflow-y-auto px-3 py-4">
      {inFitness ? (
        <div className="rounded-[12px] border border-white/15 bg-white/5 p-3 text-xs text-[#d1ebea]">
          <p className="font-semibold text-white">Fitness · Coming soon</p>
          <p className="mt-1 leading-relaxed text-[#d1ebea]/80">
            This programme workspace is isolated and awaiting launch setup.
          </p>
          <button
            type="button"
            onClick={() => {
              onNavigate?.();
              navigate("/kopinity");
            }}
            className="mt-2.5 inline-flex min-h-[38px] w-full items-center justify-center rounded-lg bg-ops-accent px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#066d6a]"
          >
            Switch to Kopinity
          </button>
        </div>
      ) : (
        <>
          <div>
            <p className="mb-1.5 px-2.5 text-[11px] font-semibold uppercase tracking-[0.08em] text-[#9fd4cf]/75">
              Operations
            </p>
            <nav aria-label="Operations navigation" className="grid gap-1">
              {OPERATIONS_NAV.map((item) => {
                const active = item.match(pathname);
                return (
                  <Link
                    key={item.to}
                    to={item.to}
                    onClick={onNavigate}
                    aria-current={active ? "page" : undefined}
                    className={`flex min-h-[42px] items-center gap-2.5 rounded-[10px] px-2.5 py-2 text-[14px] font-medium transition ${
                      active
                        ? "bg-white/15 font-semibold text-white"
                        : "text-[#d1ebea] hover:bg-white/8 hover:text-white"
                    }`}
                  >
                    <OpsIcon name={item.icon} className="size-[18px]" />
                    <span className="min-w-0 flex-1 truncate">{item.label}</span>
                    {item.badgeKey === "tasks" && openTaskCount > 0 && (
                      <span className="rounded-full bg-ops-danger px-2 py-0.5 text-[11px] font-bold tabular-nums text-white">
                        {openTaskCount > 99 ? "99+" : openTaskCount}
                      </span>
                    )}
                  </Link>
                );
              })}
            </nav>
          </div>

          <div>
            <p className="mb-1.5 px-2.5 text-[11px] font-semibold uppercase tracking-[0.08em] text-[#9fd4cf]/75">
              Administration
            </p>
            <nav aria-label="Administration navigation" className="grid gap-1">
              {ADMIN_NAV.map((item) => {
                const active = item.match(pathname);
                return (
                  <Link
                    key={item.to}
                    to={item.to}
                    onClick={onNavigate}
                    aria-current={active ? "page" : undefined}
                    className={`flex min-h-[42px] items-center gap-2.5 rounded-[10px] px-2.5 py-2 text-[14px] font-medium transition ${
                      active
                        ? "bg-white/15 font-semibold text-white"
                        : "text-[#d1ebea] hover:bg-white/8 hover:text-white"
                    }`}
                  >
                    <OpsIcon name={item.icon} className="size-[18px]" />
                    <span className="min-w-0 flex-1 truncate">{item.label}</span>
                  </Link>
                );
              })}
            </nav>
          </div>
        </>
      )}

      <div className="mt-auto grid gap-1 border-t border-white/10 pt-3">
        <Link
          to="/passport"
          className="flex min-h-[38px] items-center justify-between rounded-lg px-2.5 text-xs font-medium text-[#d1ebea]/85 hover:bg-white/8 hover:text-white"
        >
          <span>Member Passport (Public)</span>
          <OpsIcon name="external" className="size-3.5" />
        </Link>
        <Link
          to="/register"
          className="flex min-h-[38px] items-center justify-between rounded-lg px-2.5 text-xs font-medium text-[#d1ebea]/85 hover:bg-white/8 hover:text-white"
        >
          <span>Registration Form</span>
          <OpsIcon name="external" className="size-3.5" />
        </Link>
        <button
          type="button"
          onClick={onUseClassic}
          className="mt-1 flex min-h-[38px] items-center justify-between rounded-lg border border-white/15 bg-white/5 px-2.5 text-xs font-semibold text-[#d1ebea] hover:bg-white/10 hover:text-white"
        >
          <span>Switch to Classic UI</span>
          <span aria-hidden="true">↺</span>
        </button>
      </div>
    </div>
  );

  return (
    <div className="min-h-dvh bg-ops-page text-ops-ink md:flex">
      <a
        href="#ops-main"
        className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-50 focus:rounded-lg focus:bg-ops-accent focus:px-4 focus:py-2 focus:text-white"
      >
        Skip to content
      </a>

      {/* Desktop persistent sidebar (>= 1200px / xl) */}
      <aside
        aria-label="Workspace sidebar"
        className="hidden xl:sticky xl:top-0 xl:flex xl:h-dvh xl:w-[252px] xl:shrink-0 xl:flex-col xl:bg-ops-brand xl:text-white"
      >
        <div className="border-b border-white/10 px-4 py-3.5">
          <button
            type="button"
            onClick={() => setWorkspaceOpen(true)}
            aria-label="Change workspace"
            className="flex w-full items-center justify-between rounded-[10px] border border-white/15 bg-white/6 px-3 py-2 text-left transition hover:bg-white/12"
          >
            <div>
              <span className="block text-[18px] font-bold leading-none tracking-[-0.025em] text-white">
                CU-OS
              </span>
              <span className="mt-1 block text-xs text-[#d1ebea]">
                {workspaceName} ▾
              </span>
            </div>
            <span
              className={`size-2 rounded-full ${
                inFitness ? "bg-amber-300" : "bg-emerald-400"
              }`}
              aria-hidden="true"
            />
          </button>
        </div>
        {renderSidebarLinks()}
      </aside>

      {/* Tablet collapsible sidebar drawer (768px–1199px) */}
      {tabletSidebarOpen && (
        <div
          className="fixed inset-0 z-50 hidden bg-[#102f32]/60 md:flex xl:hidden"
          onClick={() => setTabletSidebarOpen(false)}
        >
          <aside
            aria-label="Tablet navigation drawer"
            className="flex h-full w-[264px] flex-col bg-ops-brand text-white shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-white/10 px-4 py-3">
              <button
                type="button"
                onClick={() => {
                  setTabletSidebarOpen(false);
                  setWorkspaceOpen(true);
                }}
                className="text-left"
              >
                <span className="block text-[18px] font-bold leading-none text-white">
                  CU-OS
                </span>
                <span className="mt-1 block text-xs text-[#d1ebea]">
                  {workspaceName} ▾
                </span>
              </button>
              <button
                type="button"
                onClick={() => setTabletSidebarOpen(false)}
                aria-label="Close navigation menu"
                className="grid size-11 place-items-center rounded-full bg-white/10 text-white hover:bg-white/20"
              >
                <OpsIcon name="close" className="size-5" />
              </button>
            </div>
            {renderSidebarLinks(() => setTabletSidebarOpen(false))}
          </aside>
        </div>
      )}

      {/* Main Column */}
      <div className="flex min-w-0 flex-1 flex-col">
        {/* Mobile Top Bar (<768px) — faithful to the HTML prototype */}
        <header className="sticky top-0 z-30 flex items-center justify-between gap-3 bg-ops-brand px-4 pb-2.5 pt-[calc(9px+env(safe-area-inset-top))] text-white md:hidden">
          <button
            type="button"
            onClick={() => setWorkspaceOpen(true)}
            aria-label="Change workspace"
            className="min-h-[44px] text-left"
          >
            <span className="block text-[20px] font-bold leading-none tracking-[-0.025em]">
              CU-OS
            </span>
            <span className="mt-0.5 block text-[12px] text-[#d1ebea]">
              {workspaceName} ▾
            </span>
          </button>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setSearchOpen(true)}
              aria-label="Global search"
              className="grid size-11 place-items-center rounded-[10px] border border-white/25 text-white transition hover:bg-white/10"
            >
              <OpsIcon name="search" className="size-5" />
            </button>
            <button
              type="button"
              onClick={() => setAccountOpen(true)}
              aria-label="Administrator account"
              className="grid size-11 place-items-center rounded-full border border-white/30 bg-white/12 text-xs font-bold text-white transition hover:bg-white/20"
            >
              {staffInitials}
            </button>
          </div>
        </header>

        {/* Tablet & Desktop Top Bar (>=768px) */}
        <header className="sticky top-0 z-30 hidden h-16 items-center justify-between gap-4 border-b border-ops-line bg-ops-panel px-5 md:flex lg:px-7">
          <div className="flex min-w-0 items-center gap-3">
            <button
              type="button"
              onClick={() => setTabletSidebarOpen(true)}
              aria-label="Open navigation menu"
              className="grid size-11 place-items-center rounded-[10px] border border-ops-line text-ops-brand hover:bg-ops-page xl:hidden"
            >
              <OpsIcon name="menu" className="size-5" />
            </button>
            <button
              type="button"
              onClick={() => setWorkspaceOpen(true)}
              className="inline-flex min-h-[40px] items-center gap-2 rounded-[10px] border border-ops-line bg-ops-page px-3 py-1.5 text-sm font-semibold text-ops-brand hover:border-ops-accent xl:hidden"
            >
              <span
                className={`size-2 rounded-full ${
                  inFitness ? "bg-amber-500" : "bg-ops-success"
                }`}
              />
              {workspaceName} ▾
            </button>

            <button
              type="button"
              onClick={() => setSearchOpen(true)}
              className="flex min-h-[42px] w-[260px] items-center gap-2.5 rounded-[10px] border border-ops-line bg-ops-page px-3 text-left text-sm text-ops-muted transition hover:border-ops-accent lg:w-[340px]"
            >
              <OpsIcon name="search" className="size-4 text-ops-muted" />
              <span className="flex-1 truncate">
                Search members, tasks, sessions…
              </span>
              <kbd className="hidden rounded border border-ops-line bg-white px-1.5 py-0.5 text-[11px] font-semibold text-ops-muted lg:inline">
                Ctrl K
              </kbd>
            </button>
          </div>

          <div className="flex items-center gap-2.5">
            {!inFitness && (
              <>
                <Link
                  to="/kopinity/tasks"
                  className="inline-flex min-h-[40px] items-center gap-1.5 rounded-[10px] border border-ops-line bg-ops-panel px-3 py-1.5 text-xs font-semibold text-ops-ink transition hover:border-ops-accent"
                >
                  <OpsIcon name="tasks" className="size-4 text-ops-accent" />
                  <span>Queue</span>
                  {openTaskCount > 0 && (
                    <span className="rounded-full bg-ops-danger px-1.5 py-0.5 text-[11px] font-bold tabular-nums text-white">
                      {openTaskCount}
                    </span>
                  )}
                </Link>
                <OpsButton
                  variant="secondary"
                  onClick={() => setAddMemberOpen(true)}
                  className="!min-h-[40px] !py-1.5"
                >
                  + Add member
                </OpsButton>
              </>
            )}
            <button
              type="button"
              onClick={() => setAccountOpen(true)}
              aria-label="Administrator account"
              className="inline-flex min-h-[42px] items-center gap-2 rounded-full border border-ops-line bg-ops-page py-1 pl-1.5 pr-3 text-left transition hover:border-ops-accent"
            >
              <span className="grid size-8 place-items-center rounded-full bg-ops-brand text-xs font-bold text-white">
                {staffInitials}
              </span>
              <span className="hidden max-w-[140px] truncate text-xs font-semibold text-ops-ink lg:inline">
                {meQuery.data?.full_name ?? "Admin"}
              </span>
            </button>
          </div>
        </header>

        {/* Main workspace content */}
        <main
          id="ops-main"
          tabIndex={-1}
          className="mx-auto w-full max-w-[1360px] flex-1 px-4 pt-4 pb-[calc(88px+env(safe-area-inset-bottom))] focus:outline-none md:px-6 md:py-6 lg:px-8"
        >
          {children}
        </main>
      </div>

      {/* Mobile Bottom Navigation (<768px) — exact 5-slot prototype bar */}
      {!inFitness && (
        <nav
          aria-label="Primary administration navigation"
          className="fixed inset-x-0 bottom-0 z-30 grid grid-cols-5 border-t border-ops-line bg-ops-panel px-1 pt-1 pb-[calc(5px+env(safe-area-inset-bottom))] shadow-[0_-3px_18px_rgba(24,54,56,0.06)] md:hidden"
        >
          {MOBILE_TABS.map((tab) => {
            const active = tab.match(pathname);
            return (
              <Link
                key={tab.key}
                to={tab.to}
                aria-current={active ? "page" : undefined}
                className={`relative grid min-h-[54px] content-center justify-items-center gap-1 rounded-lg p-1 text-[10px] leading-tight transition ${
                  active
                    ? "font-bold text-ops-accent"
                    : "font-medium text-ops-muted"
                }`}
              >
                {active && (
                  <span
                    aria-hidden="true"
                    className="absolute top-0 h-[3px] w-[26px] rounded-full bg-ops-accent"
                  />
                )}
                <OpsIcon name={tab.icon} className="size-[21px]" />
                <span>{tab.label}</span>
                {tab.showBadge && openTaskCount > 0 && (
                  <span
                    aria-label={`${openTaskCount} open tasks`}
                    className="absolute top-0.5 right-[calc(50%-20px)] grid h-[17px] min-w-[17px] place-items-center rounded-full border border-white bg-ops-danger px-1 text-[10px] font-bold tabular-nums text-white"
                  >
                    {openTaskCount > 99 ? "99+" : openTaskCount}
                  </span>
                )}
              </Link>
            );
          })}
        </nav>
      )}

      {/* Workspace Switcher Sheet */}
      <ResponsiveSheet
        open={workspaceOpen}
        onClose={() => setWorkspaceOpen(false)}
        title="Workspace"
        subtitle="Switch Community Unlimited programme context."
      >
        <div className="grid gap-2.5">
          <button
            type="button"
            onClick={() => {
              setWorkspaceOpen(false);
              navigate("/kopinity");
            }}
            className={`flex min-h-[60px] items-center justify-between gap-3 rounded-[12px] border p-3.5 text-left transition ${
              !inFitness && !inHub
                ? "border-ops-accent bg-ops-accent-soft/60"
                : "border-ops-line bg-ops-panel hover:border-ops-accent"
            }`}
          >
            <div>
              <p className="text-[15px] font-bold text-ops-ink">Kopinity</p>
              <p className="text-xs text-ops-muted">
                Community Barista training, queue &amp; rollout
              </p>
            </div>
            <Chip tone="green">Active</Chip>
          </button>

          <button
            type="button"
            onClick={() => {
              setWorkspaceOpen(false);
              navigate("/fitness");
            }}
            className={`flex min-h-[60px] items-center justify-between gap-3 rounded-[12px] border p-3.5 text-left transition ${
              inFitness
                ? "border-ops-accent bg-ops-accent-soft/60"
                : "border-ops-line bg-ops-panel hover:border-ops-accent"
            }`}
          >
            <div>
              <p className="text-[15px] font-bold text-ops-ink">Fitness</p>
              <p className="text-xs text-ops-muted">
                Programme workspace isolated until launch
              </p>
            </div>
            <Chip tone="amber">Coming soon</Chip>
          </button>

          <button
            type="button"
            onClick={() => {
              setWorkspaceOpen(false);
              navigate("/");
            }}
            className="flex min-h-[52px] items-center justify-between gap-3 rounded-[12px] border border-ops-line bg-ops-panel p-3.5 text-left transition hover:border-ops-accent"
          >
            <div>
              <p className="text-sm font-semibold text-ops-ink">
                All Workspaces overview
              </p>
              <p className="text-xs text-ops-muted">
                Compare programme status at a glance
              </p>
            </div>
            <span className="text-ops-muted">›</span>
          </button>
        </div>
      </ResponsiveSheet>

      {/* Global Search Sheet */}
      <ResponsiveSheet
        open={searchOpen}
        onClose={() => setSearchOpen(false)}
        title="Search"
        subtitle={`Workspace: ${workspaceName}`}
      >
        <div className="grid gap-3.5">
          <input
            type="search"
            autoFocus
            maxLength={120}
            aria-label="Search members, tasks, sessions, and assets"
            className={opsInputClass}
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search name, CU-0001, phone, task, or session…"
          />

          {!searchQuery.trim() && (
            <p className="text-[13px] text-ops-muted">
              Type a member name, CU-ID, task, session title, or asset code.
            </p>
          )}

          {searchResults.isFetching && (
            <p className="text-[13px] text-ops-muted">Searching…</p>
          )}

          {searchResults.error && (
            <ErrorState
              message={searchResults.error.message}
              onRetry={() => void searchResults.refetch()}
            />
          )}

          {searchQuery.trim() &&
            !searchResults.isFetching &&
            !searchResults.isError &&
            (searchResults.data?.hits.length ?? 0) === 0 && (
              <p className="rounded-[12px] border border-ops-line bg-ops-page p-4 text-center text-sm text-ops-muted">
                No matching records in {workspaceName}.
              </p>
            )}

          {(searchResults.data?.hits.length ?? 0) > 0 && (
            <div className="grid gap-2">
              {searchResults.data!.hits.map((hit) => (
                <button
                  key={`${hit.kind}-${hit.id}`}
                  type="button"
                  onClick={() => {
                    setSearchOpen(false);
                    setSearchQuery("");
                    navigate(hit.path);
                  }}
                  className="flex min-h-[54px] items-center justify-between gap-3 rounded-[12px] border border-ops-line bg-ops-panel px-3.5 py-2.5 text-left transition hover:border-ops-accent"
                >
                  <div className="min-w-0">
                    <p className="truncate text-sm font-semibold text-ops-ink">
                      {hit.title}
                    </p>
                    <p className="truncate text-xs text-ops-muted">
                      {hit.subtitle}
                    </p>
                  </div>
                  {hit.badge && (
                    <Chip
                      tone={
                        hit.kind === "member"
                          ? "teal"
                          : hit.kind === "task"
                            ? "amber"
                            : "neutral"
                      }
                    >
                      {hit.badge}
                    </Chip>
                  )}
                </button>
              ))}
            </div>
          )}
        </div>
      </ResponsiveSheet>

      {/* Administrator Account Sheet */}
      <ResponsiveSheet
        open={accountOpen}
        onClose={() => setAccountOpen(false)}
        title="Administrator account"
      >
        <div className="grid gap-4">
          <div className="flex items-center gap-3 rounded-[12px] border border-ops-line bg-ops-page p-3.5">
            <div className="grid size-12 shrink-0 place-items-center rounded-full bg-ops-brand text-sm font-bold text-white">
              {staffInitials}
            </div>
            <div className="min-w-0">
              <p className="truncate text-[15px] font-bold text-ops-ink">
                {meQuery.data?.full_name ?? "Signed-in administrator"}
              </p>
              <p className="truncate text-xs text-ops-muted">
                {meQuery.data?.email ?? "—"}
              </p>
              {meQuery.data?.role && (
                <Chip tone="teal" className="mt-1">
                  {meQuery.data.role.replaceAll("_", " ")}
                </Chip>
              )}
            </div>
          </div>

          <div className="grid gap-2">
            <OpsButton
              variant="secondary"
              className="w-full justify-between"
              onClick={() => {
                setAccountOpen(false);
                navigate("/kopinity/admin/settings");
              }}
            >
              <span>Administration &amp; Settings</span>
              <span>›</span>
            </OpsButton>

            <OpsButton
              variant="secondary"
              className="w-full justify-between"
              onClick={() => {
                setAccountOpen(false);
                onUseClassic();
              }}
            >
              <span>Switch to Classic UI</span>
              <span>↺</span>
            </OpsButton>

            <Link
              to="/passport"
              onClick={() => setAccountOpen(false)}
              className="inline-flex min-h-[44px] w-full items-center justify-between rounded-[10px] border border-ops-line bg-ops-panel px-3.5 text-sm font-semibold text-ops-brand hover:border-ops-accent"
            >
              <span>Member Passport (Public)</span>
              <OpsIcon name="external" className="size-4" />
            </Link>
          </div>

          <div className="border-t border-ops-line pt-3">
            <OpsButton
              variant="danger"
              className="w-full"
              onClick={() => {
                setAccountOpen(false);
                onSignOut();
              }}
            >
              Sign out
            </OpsButton>
          </div>
        </div>
      </ResponsiveSheet>

      <AddMemberSheet
        open={addMemberOpen}
        onClose={() => setAddMemberOpen(false)}
      />
    </div>
  );
}
