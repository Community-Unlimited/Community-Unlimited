/**
 * Unified Members Directory (/kopinity/members, /kopinity/signups, /kopinity/people).
 *
 * Consolidates Sign-ups and People & Tiers while preserving all specialist
 * filters (WhatsApp consent, Health/Mobility, Keen priority, Needs Approval,
 * Missing Module CB1–CB4, QA/test-record toggle) and URL-persisted state.
 */

import { useMemo, useState } from "react";
import { useLocation, useNavigate, useSearchParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { get, post } from "../../api/client";
import type {
  MemberBadge,
  PendingQualification,
  Person,
  PipelineSummary,
  StaffMe,
} from "../../api/types";
import { OpsIcon } from "../icons";
import {
  Chip,
  EmptyState,
  ErrorState,
  FilterChipBar,
  LoadingSkeleton,
  OpsButton,
  PageHead,
  ProgressBar,
} from "../primitives";
import {
  BADGE_META,
  compareBadges,
  getBadgeMeta,
  MEMBER_BADGES,
  normalizeBadge,
} from "../badgeConfig";
import { MemberBadgePill } from "../badges";
import {
  csvCell,
  formatCuId,
  formatSgtDateTime,
  formatSgtShortDate,
  getInitials,
  opsInputClass,
  triggerCsvDownload,
  useToast,
} from "../utils";
import { AddMemberSheet } from "../components/AddMemberSheet";
import {
  DeleteMemberSheet,
  type DeleteMemberTarget,
} from "../components/DeleteMemberSheet";

type DirectoryView = "all" | "registrations" | "qualifications";
type QuickFilter =
  | "all"
  | "followup"
  | "needs_approval"
  | "core_verified"
  | "whatsapp_ok"
  | "needs_support"
  | "assisted";

const CORE_MODULES = ["CB1", "CB2", "CB3", "CB4"] as const;

function hasConsent(person: Person, type: string): boolean {
  return (person.consents ?? []).some(
    (c) => c.consent_type === type && c.granted,
  );
}

function getVerifiedCount(person: Person): number {
  if (!person.tier) return 0;
  return new Set([
    ...person.tier.core_completed,
    ...person.tier.leadership_held,
  ]).size;
}

function deriveMemberStatus(
  person: Person,
  hasPending: boolean,
): { label: string; tone: "green" | "amber" | "teal" | "neutral" } {
  if (hasPending) return { label: "Approval due", tone: "amber" };
  if (person.tier?.deployable) return { label: "Core verified", tone: "green" };
  if (person.feedback_summary?.keen_for_next)
    return { label: "Follow-up due", tone: "amber" };
  if (getVerifiedCount(person) > 0)
    return { label: "In training", tone: "teal" };
  return { label: person.status || "Registered", tone: "neutral" };
}

export function MembersPage({
  defaultView = "all",
}: {
  defaultView?: DirectoryView;
}) {
  const navigate = useNavigate();
  const location = useLocation();
  const queryClient = useQueryClient();
  const { announce } = useToast();
  const [searchParams, setSearchParams] = useSearchParams();

  const requestedView = searchParams.get("view");
  const view: DirectoryView =
    requestedView === "all" || requestedView === "registrations" || requestedView === "qualifications"
      ? requestedView
      : defaultView;
  const quickFilter =
    (searchParams.get("tab") as QuickFilter) || "all";
  const badgeParam = searchParams.get("badge") || searchParams.get("rank") || "";
  const badgeFilter: MemberBadge | "" = MEMBER_BADGES.includes(
    badgeParam as MemberBadge,
  )
    ? (badgeParam as MemberBadge)
    : "";
  const missingModule = searchParams.get("missing") || "";
  const queryText = searchParams.get("q") || "";
  const sortBy = searchParams.get("sort") || "newest";
  const includeTest = searchParams.get("test") === "1";

  const [addOpen, setAddOpen] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<DeleteMemberTarget | null>(
    null,
  );
  const rawPage = Number(searchParams.get("page"));
  const page = Number.isSafeInteger(rawPage) && rawPage > 0 ? rawPage : 1;
  const pageSize = 25;

  const meQuery = useQuery({
    queryKey: ["auth-me"],
    queryFn: () => get<StaffMe>("/api/auth/me"),
    staleTime: 5 * 60_000,
  });
  const canDelete =
    meQuery.data?.role === "ops_admin" ||
    meQuery.data?.role === "data_custodian";

  const updateParam = (key: string, val: string | null) => {
    const next = new URLSearchParams(searchParams);
    if (!val) next.delete(key);
    else next.set(key, val);
    if (key !== "page") next.delete("page");
    setSearchParams(next, { replace: true });
  };

  const peopleQuery = useQuery({
    queryKey: ["people", missingModule, includeTest],
    queryFn: () => {
      const qs = new URLSearchParams({ sort: "newest", limit: "5000" });
      if (missingModule) qs.set("missing_module", missingModule);
      if (includeTest) qs.set("include_test", "true");
      return get<Person[]>(`/api/people?${qs.toString()}`);
    },
  });

  const pipelineQuery = useQuery({
    queryKey: ["pipeline", includeTest],
    queryFn: () =>
      get<PipelineSummary>(
        `/api/people-summary/pipeline${includeTest ? "?include_test=true" : ""}`,
      ),
  });

  const pendingQuery = useQuery({
    queryKey: ["pending-quals"],
    queryFn: () => get<PendingQualification[]>("/api/qualifications/pending"),
  });

  const approveMutation = useMutation({
    mutationFn: ({ personId, code }: { personId: number; code: string }) =>
      post("/api/qualifications/approve", {
        person_id: personId,
        module_code: code,
      }),
    onSuccess: (_d, vars) => {
      for (const k of ["pending-quals", "people", "pipeline", "launch-control", "tasks"]) {
        queryClient.invalidateQueries({ queryKey: [k] });
      }
      announce(`${vars.code} verified and approved.`);
    },
    onError: (err) => announce((err as Error).message, "danger"),
  });

  const pendingByPerson = useMemo(() => {
    const map = new Map<number, PendingQualification>();
    for (const row of pendingQuery.data ?? []) {
      if (!map.has(row.person_id)) map.set(row.person_id, row);
    }
    return map;
  }, [pendingQuery.data]);

  const people = useMemo(() => peopleQuery.data ?? [], [peopleQuery.data]);

  const counts = useMemo(() => {
    let followup = 0;
    let needsApproval = 0;
    let coreVerified = 0;
    let whatsappOk = 0;
    let needsSupport = 0;
    let assisted = 0;

    for (const p of people) {
      if (p.feedback_summary?.keen_for_next) followup += 1;
      if (
        pendingByPerson.has(p.id) ||
        (p.tier?.pending_approval?.length ?? 0) > 0
      ) {
        needsApproval += 1;
      }
      if (p.tier?.deployable) coreVerified += 1;
      if (hasConsent(p, "whatsapp_messaging")) whatsappOk += 1;
      if (
        p.has_health_conditions ||
        p.requires_pmd ||
        (p.mobility_aid && p.mobility_aid !== "none")
      ) {
        needsSupport += 1;
      }
      if (p.assisted_registration || p.registration_source === "assisted") {
        assisted += 1;
      }
    }
    return {
      all: people.length,
      followup,
      needsApproval,
      coreVerified,
      whatsappOk,
      needsSupport,
      assisted,
    };
  }, [people, pendingByPerson]);

  const filtered = useMemo(() => {
    const q = queryText.trim().toLowerCase();
    const list = people.filter((p) => {
      const hasPending =
        pendingByPerson.has(p.id) || (p.tier?.pending_approval?.length ?? 0) > 0;
      if (quickFilter === "followup" && !p.feedback_summary?.keen_for_next)
        return false;
      if (quickFilter === "needs_approval" && !hasPending) return false;
      if (quickFilter === "core_verified" && !p.tier?.deployable) return false;
      if (
        quickFilter === "whatsapp_ok" &&
        !hasConsent(p, "whatsapp_messaging")
      )
        return false;
      if (
        quickFilter === "needs_support" &&
        !(
          p.has_health_conditions ||
          p.requires_pmd ||
          (p.mobility_aid && p.mobility_aid !== "none")
        )
      )
        return false;
      if (
        quickFilter === "assisted" &&
        !(p.assisted_registration || p.registration_source === "assisted")
      )
        return false;
      if (badgeFilter && normalizeBadge(p.rank) !== badgeFilter) return false;

      if (!q) return true;
      const haystack = [
        p.preferred_name,
        p.full_name,
        formatCuId(p.id),
        p.phone_e164,
        p.email,
        p.home_zone,
        p.home_precinct,
        p.tier?.tier_label,
        getBadgeMeta(p.rank).label,
      ]
        .filter(Boolean)
        .join(" ")
        .toLowerCase();
      return haystack.includes(q);
    });

    const sorted = [...list];
    if (sortBy === "name") {
      sorted.sort((a, b) => a.preferred_name.localeCompare(b.preferred_name));
    } else if (sortBy === "badge" || sortBy === "rank") {
      sorted.sort((a, b) => {
        const diff = compareBadges(b.rank, a.rank);
        return diff !== 0
          ? diff
          : a.preferred_name.localeCompare(b.preferred_name);
      });
    } else if (sortBy === "most_qualified") {
      sorted.sort((a, b) => getVerifiedCount(b) - getVerifiedCount(a));
    } else if (sortBy === "oldest") {
      sorted.sort(
        (a, b) =>
          new Date(a.created_at).getTime() - new Date(b.created_at).getTime(),
      );
    } else {
      sorted.sort(
        (a, b) =>
          new Date(b.created_at).getTime() - new Date(a.created_at).getTime(),
      );
    }
    return sorted;
  }, [people, pendingByPerson, quickFilter, badgeFilter, queryText, sortBy]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / pageSize));
  const currentPage = Math.min(page, totalPages);
  const pageRows = filtered.slice(
    (currentPage - 1) * pageSize,
    currentPage * pageSize,
  );

  const exportCsvSafe = () => {
    const headers = [
      "Member ID",
      "Preferred Name",
      "Badge",
      "Status",
      "Tier",
      "Verified Modules",
      "Next Module",
      "WhatsApp Consent",
      "Zone",
      "Registered (SGT)",
    ];
    const lines = [
      headers.map(csvCell).join(","),
      ...filtered.map((p) =>
        [
          formatCuId(p.id),
          p.preferred_name,
          getBadgeMeta(p.rank).label,
          p.status,
          p.tier?.tier_label ?? "Registered",
          `${getVerifiedCount(p)} / 7`,
          p.tier?.next_module ?? "",
          hasConsent(p, "whatsapp_messaging") ? "Yes" : "No",
          p.home_zone ?? "",
          formatSgtDateTime(p.created_at),
        ]
          .map(csvCell)
          .join(","),
      ),
    ];
    triggerCsvDownload(
      `kopinity-members-${new Date().toISOString().slice(0, 10)}.csv`,
      lines,
    );
    announce(`Exported ${filtered.length} member record(s) without sensitive fields.`);
  };

  const openProfile = (personId: number) => {
    const returnTo = `${location.pathname}${location.search}`;
    navigate(`/kopinity/members/${personId}`, { state: { returnTo } });
  };

  if (peopleQuery.isLoading) {
    return <LoadingSkeleton rows={5} />;
  }
  if (peopleQuery.error) {
    return (
      <ErrorState
        message={(peopleQuery.error as Error).message}
        onRetry={() => void peopleQuery.refetch()}
      />
    );
  }

  const filterOptions: {
    value: QuickFilter;
    label: string;
    count: number;
  }[] =
    view === "registrations"
      ? [
          { value: "all", label: "All", count: counts.all },
          { value: "whatsapp_ok", label: "WhatsApp OK", count: counts.whatsappOk },
          {
            value: "needs_support",
            label: "Health / Mobility",
            count: counts.needsSupport,
          },
          { value: "assisted", label: "Assisted", count: counts.assisted },
        ]
      : view === "qualifications"
        ? [
            { value: "all", label: "All", count: counts.all },
            {
              value: "needs_approval",
              label: "Needs approval",
              count: counts.needsApproval,
            },
            { value: "followup", label: "Follow-up", count: counts.followup },
            {
              value: "core_verified",
              label: "Core verified",
              count: counts.coreVerified,
            },
          ]
        : [
            { value: "all", label: "All", count: counts.all },
            { value: "followup", label: "Follow-up", count: counts.followup },
            {
              value: "needs_approval",
              label: "Approval due",
              count: counts.needsApproval,
            },
            {
              value: "core_verified",
              label: "Core verified",
              count: counts.coreVerified,
            },
          ];

  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
      <PageHead
        title="Members"
        subtitle="Authoritative registration, consent, and CB1–CB7 training records."
        action={
          <div className="flex items-center gap-2">
            <OpsButton
              variant="secondary"
              onClick={exportCsvSafe}
              disabled={filtered.length === 0}
              className="hidden sm:inline-flex"
            >
              <OpsIcon name="download" className="size-4" />
              Export CSV
            </OpsButton>
            <OpsButton variant="secondary" onClick={() => setAddOpen(true)}>
              + Add
            </OpsButton>
          </div>
        }
      />

      {/* Unified Sub-View Switcher (All Members / Registrations / Qualifications) */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-ops-line">
        <div role="group" aria-label="Member views" className="flex flex-wrap gap-2">
          {(
            [
              ["all", "All Members"],
              ["registrations", "Registrations"],
              ["qualifications", "Qualifications & Tiers"],
            ] as const
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              aria-pressed={view === key}
              onClick={() => {
                const next = new URLSearchParams(searchParams);
                if (key === defaultView) next.delete("view");
                else next.set("view", key);
                next.delete("tab");
                next.delete("page");
                setSearchParams(next, { replace: true });
              }}
              className={`min-h-[44px] border-b-[3px] px-2 text-sm transition ${
                view === key
                  ? "border-ops-accent font-bold text-ops-accent"
                  : "border-transparent font-medium text-ops-muted hover:text-ops-ink"
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        <label className="inline-flex min-h-[40px] items-center gap-2 text-xs font-medium text-ops-muted">
          <input
            type="checkbox"
            className="size-4 accent-ops-accent"
            checked={includeTest}
            onChange={(e) => updateParam("test", e.target.checked ? "1" : null)}
          />
          Include QA/test records
        </label>
      </div>

      {/* Specialist CB1–CB4 Missing Module Filter Strip on Qualifications view */}
      {view === "qualifications" && pipelineQuery.data && (
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          {CORE_MODULES.map((code) => {
            const active = missingModule === code;
            const count = pipelineQuery.data?.by_module[code] ?? 0;
            return (
              <button
                key={code}
                type="button"
                onClick={() => updateParam("missing", active ? null : code)}
                className={`rounded-[12px] border p-3 text-left transition ${
                  active
                    ? "border-ops-accent bg-ops-accent-soft/70"
                    : "border-ops-line bg-ops-panel hover:border-ops-accent/60"
                }`}
              >
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold text-ops-muted">
                    {code}
                  </span>
                  {active && <Chip tone="teal">Missing filter</Chip>}
                </div>
                <p className="mt-0.5 text-lg font-bold tabular-nums text-ops-ink">
                  {count}{" "}
                  <span className="text-xs font-normal text-ops-muted">
                    verified
                  </span>
                </p>
              </button>
            );
          })}
        </div>
      )}

      {/* Search & Controls */}
      <div className="grid gap-2.5 sm:grid-cols-12">
        <div className="sm:col-span-7 lg:col-span-6">
          <input
            type="search"
            aria-label="Search members"
            className={opsInputClass}
            value={queryText}
            onChange={(e) => updateParam("q", e.target.value || null)}
            placeholder="Search name, CU-0001, phone, or precinct…"
          />
        </div>
        <div className="flex flex-wrap gap-2 sm:col-span-5 lg:col-span-6 lg:justify-end">
          <select
            aria-label="Filter by badge"
            className={`${opsInputClass} max-w-[165px]`}
            value={badgeFilter}
            onChange={(e) => {
              const next = new URLSearchParams(searchParams);
              next.delete("rank");
              if (!e.target.value) next.delete("badge");
              else next.set("badge", e.target.value);
              next.delete("page");
              setSearchParams(next, { replace: true });
            }}
          >
            <option value="">All badges</option>
            {MEMBER_BADGES.map((b) => (
              <option key={b} value={b}>
                {BADGE_META[b].shortLabel}
              </option>
            ))}
          </select>
          <select
            aria-label="Sort members"
            className={`${opsInputClass} max-w-[180px]`}
            value={sortBy}
            onChange={(e) => updateParam("sort", e.target.value)}
          >
            <option value="newest">Newest first</option>
            <option value="badge">Badge (high → low)</option>
            <option value="name">Name (A–Z)</option>
            <option value="most_qualified">Most qualified</option>
            <option value="oldest">Oldest first</option>
          </select>
          {(queryText || quickFilter !== "all" || missingModule || badgeFilter) && (
            <OpsButton
              variant="secondary"
              onClick={() => setSearchParams(view === defaultView ? {} : { view }, { replace: true })}
            >
              Reset
            </OpsButton>
          )}
        </div>
      </div>

      <FilterChipBar
        ariaLabel="Filter members"
        value={quickFilter}
        onChange={(v) => updateParam("tab", v === "all" ? null : v)}
        options={filterOptions}
      />

      <p className="text-[13px] text-ops-muted">
        Showing {pageRows.length} of {filtered.length} member
        {filtered.length === 1 ? "" : "s"}
        {missingModule ? ` missing ${missingModule}` : ""}
        {includeTest ? " (including QA/test)" : ""}
      </p>

      {filtered.length === 0 ? (
        <EmptyState
          title="No matching members"
          detail="Adjust your search query or clear filters."
        />
      ) : (
        <>
          {/* Mobile Prototype Cards (< lg) */}
          <div className="grid grid-cols-[minmax(0,1fr)] gap-2.5 lg:hidden">
            {pageRows.map((m) => {
              const verified = getVerifiedCount(m);
              const pendingRow = pendingByPerson.get(m.id);
              const hasPending =
                Boolean(pendingRow) ||
                (m.tier?.pending_approval?.length ?? 0) > 0;
              const status = deriveMemberStatus(m, hasPending);
              const waOk = hasConsent(m, "whatsapp_messaging");

              return (
                <div
                  key={m.id}
                  className="grid grid-cols-[minmax(0,1fr)] gap-2 rounded-[14px] border border-ops-line bg-ops-panel p-3.5 transition hover:border-ops-accent"
                >
                  <button
                    type="button"
                    onClick={() => openProfile(m.id)}
                    className="grid grid-cols-[minmax(0,1fr)] gap-2 text-left"
                  >
                    <div className="flex items-center gap-3">
                      <div className="grid size-11 shrink-0 place-items-center rounded-[12px] bg-[#e3f2f1] text-sm font-bold text-ops-accent">
                        {getInitials(m.preferred_name)}
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="wrap-anywhere text-[17px] font-bold text-ops-ink">
                            {m.preferred_name}
                          </span>
                          {m.is_test && <Chip tone="amber">QA Test</Chip>}
                        </div>
                        <span className="wrap-anywhere text-xs tabular-nums text-ops-muted">
                          {formatCuId(m.id)}
                          {m.home_zone ? ` · ${m.home_zone}` : ""}
                        </span>
                      </div>
                      <span
                        aria-hidden="true"
                        className="text-xl leading-none text-ops-muted"
                      >
                        ›
                      </span>
                    </div>

                    <div className="flex items-center justify-between gap-2">
                      <div className="flex flex-wrap gap-1.5">
                        <MemberBadgePill badge={m.rank} />
                        <Chip tone={status.tone}>{status.label}</Chip>
                        <Chip tone={waOk ? "green" : "neutral"}>
                          {waOk ? "WA OK" : "No WA"}
                        </Chip>
                      </div>
                      <span className="text-xs font-medium tabular-nums text-ops-muted">
                        {verified} / 7 verified
                      </span>
                    </div>

                    <ProgressBar
                      percent={(verified / 7) * 100}
                      label={`${m.preferred_name} training progress`}
                    />
                  </button>

                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs text-ops-muted">
                      Next: {m.tier?.next_module ?? "Leadership / Deployment"}
                    </span>
                    {canDelete && (
                      <button
                        type="button"
                        aria-label={`Delete ${m.preferred_name}`}
                        onClick={() =>
                          setDeleteTarget({
                            id: m.id,
                            preferred_name: m.preferred_name,
                            phone_e164: m.phone_e164,
                            is_test: m.is_test,
                          })
                        }
                        className="inline-flex min-h-[36px] items-center gap-1 rounded-lg border border-ops-line px-2.5 text-xs font-semibold text-ops-muted transition hover:border-ops-danger/40 hover:bg-ops-danger-bg hover:text-ops-danger"
                      >
                        <OpsIcon name="trash" className="size-3.5" />
                        Delete
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>

          {/* Desktop Dense Table (sensitive intake fields hidden by default) */}
          <div className="hidden overflow-x-auto rounded-[14px] border border-ops-line bg-ops-panel lg:block">
            <table className="w-full border-collapse text-left text-sm">
              <thead>
                <tr className="border-b border-ops-line bg-[#f8fbfb] text-xs font-semibold uppercase tracking-wider text-ops-muted">
                  <th className="px-4 py-3">Member</th>
                  <th className="px-3 py-3">ID</th>
                  <th className="px-3 py-3">Badge</th>
                  <th className="px-3 py-3">Status</th>
                  <th className="px-3 py-3">Training (CB1–CB7)</th>
                  <th className="px-3 py-3">Next step</th>
                  <th className="px-3 py-3">Contact consent</th>
                  <th className="px-3 py-3">Registered</th>
                  <th className="px-4 py-3 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-ops-line">
                {pageRows.map((m) => {
                  const verified = getVerifiedCount(m);
                  const pendingRow = pendingByPerson.get(m.id);
                  const nextPendingCode =
                    pendingRow?.module_code ?? m.tier?.pending_approval?.[0];
                  const status = deriveMemberStatus(m, Boolean(nextPendingCode));
                  const waOk = hasConsent(m, "whatsapp_messaging");

                  return (
                    <tr key={m.id} className="transition hover:bg-[#f7fbfa]">
                      <td className="px-4 py-3">
                        <div className="flex items-center gap-2.5">
                          <div className="grid size-9 shrink-0 place-items-center rounded-[10px] bg-[#e3f2f1] text-xs font-bold text-ops-accent">
                            {getInitials(m.preferred_name)}
                          </div>
                          <div className="min-w-0">
                            <button
                              type="button"
                              onClick={() => openProfile(m.id)}
                              className="flex items-center gap-1.5 font-semibold text-ops-ink hover:text-ops-accent hover:underline"
                            >
                              <span>{m.preferred_name}</span>
                              {m.is_test && <Chip tone="amber">QA Test</Chip>}
                            </button>
                            <p className="text-xs text-ops-muted">
                              {m.home_precinct || m.home_zone || m.registration_source}
                            </p>
                          </div>
                        </div>
                      </td>
                      <td className="px-3 py-3 text-xs font-medium tabular-nums text-ops-muted">
                        {formatCuId(m.id)}
                      </td>
                      <td className="px-3 py-3">
                        <MemberBadgePill badge={m.rank} />
                      </td>
                      <td className="px-3 py-3">
                        <Chip tone={status.tone}>{status.label}</Chip>
                      </td>
                      <td className="w-[180px] px-3 py-3">
                        <div className="grid gap-1">
                          <span className="text-xs font-semibold tabular-nums text-ops-ink">
                            {verified} / 7 verified
                          </span>
                          <ProgressBar
                            percent={(verified / 7) * 100}
                            label={`${m.preferred_name} progress`}
                          />
                        </div>
                      </td>
                      <td className="px-3 py-3 text-xs font-medium text-ops-ink">
                        {nextPendingCode
                          ? `Approve ${nextPendingCode}`
                          : m.tier?.next_module ?? "Complete"}
                      </td>
                      <td className="px-3 py-3">
                        <Chip tone={waOk ? "green" : "neutral"}>
                          {waOk ? "WhatsApp OK" : "No WhatsApp"}
                        </Chip>
                      </td>
                      <td className="px-3 py-3 text-xs tabular-nums text-ops-muted">
                        {formatSgtShortDate(m.created_at)}
                      </td>
                      <td className="px-4 py-3 text-right">
                        <div className="inline-flex items-center gap-2">
                          {nextPendingCode && (
                            <button
                              type="button"
                              disabled={approveMutation.isPending}
                              onClick={() =>
                                approveMutation.mutate({
                                  personId: m.id,
                                  code: nextPendingCode,
                                })
                              }
                              className="inline-flex min-h-[36px] items-center rounded-lg bg-ops-accent px-2.5 text-xs font-semibold text-white hover:bg-[#066d6a] disabled:opacity-50"
                            >
                              Approve {nextPendingCode}
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => openProfile(m.id)}
                            className="inline-flex min-h-[36px] items-center rounded-lg border border-ops-line px-2.5 text-xs font-semibold text-ops-brand hover:border-ops-accent"
                          >
                            360° ›
                          </button>
                          {canDelete && (
                            <button
                              type="button"
                              aria-label={`Delete ${m.preferred_name}`}
                              title="Delete member"
                              onClick={() =>
                                setDeleteTarget({
                                  id: m.id,
                                  preferred_name: m.preferred_name,
                                  phone_e164: m.phone_e164,
                                  is_test: m.is_test,
                                })
                              }
                              className="inline-flex size-9 items-center justify-center rounded-lg border border-ops-line text-ops-muted transition hover:border-ops-danger/40 hover:bg-ops-danger-bg hover:text-ops-danger"
                            >
                              <OpsIcon name="trash" className="size-4" />
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {totalPages > 1 && (
            <div className="flex items-center justify-between gap-2 pt-1 text-xs">
              <span className="text-ops-muted">
                Page {currentPage} of {totalPages}
              </span>
              <div className="flex gap-2">
                <OpsButton
                  variant="secondary"
                  disabled={currentPage <= 1}
                  onClick={() => updateParam("page", currentPage === 2 ? null : String(currentPage - 1))}
                >
                  Previous
                </OpsButton>
                <OpsButton
                  variant="secondary"
                  disabled={currentPage >= totalPages}
                  onClick={() => updateParam("page", String(currentPage + 1))}
                >
                  Next
                </OpsButton>
              </div>
            </div>
          )}
        </>
      )}

      <AddMemberSheet open={addOpen} onClose={() => setAddOpen(false)} />
      <DeleteMemberSheet
        member={deleteTarget}
        onClose={() => setDeleteTarget(null)}
      />
    </div>
  );
}
