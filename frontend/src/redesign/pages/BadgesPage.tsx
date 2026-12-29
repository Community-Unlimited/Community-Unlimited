/**
 * KOPINITY Recognition Badges (/kopinity/badges).
 *
 * Recognition Cup Colours:
 *   White — Community Cup (default) -> Emerald Green -> Gold -> Platinum -> Black
 *   plus Royal Purple (VVIPs — honorary recognition, outside the operational hierarchy).
 *
 * Everyone starts on White; badge assignments and promotions are admin-only
 * and written to Audit Logs. Colours signify responsibility, not superiority.
 */

import { useMemo, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { get, patch, post } from "../../api/client";
import type {
  BulkBadgeUpdateResult,
  MemberBadge,
  Person,
  StaffMe,
} from "../../api/types";
import kopinityLogo from "../../assets/kopinity-logo.png";
import {
  Chip,
  EmptyState,
  ErrorState,
  LabelPair,
  LoadingSkeleton,
  OpsButton,
  PageHead,
  ProgressBar,
  ResponsiveSheet,
  SurfaceCard,
} from "../primitives";
import {
  BADGE_META,
  compareBadges,
  getBadgeMeta,
  getNextOperationalBadge,
  MEMBER_BADGES,
  normalizeBadge,
} from "../badgeConfig";
import { BadgeLadderPicker, CupBadgeTile, MemberBadgePill } from "../badges";
import {
  formatCuId,
  formatSgtDateTime,
  formatSgtShortDate,
  getInitials,
  opsInputClass,
  useToast,
} from "../utils";

type SortMode =
  | "badge_desc"
  | "badge_asc"
  | "name"
  | "recently_updated"
  | "newest";

function getVerifiedCount(person: Person): number {
  if (!person.tier) return 0;
  return new Set([
    ...person.tier.core_completed,
    ...person.tier.leadership_held,
  ]).size;
}

export function BadgesPage() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { announce } = useToast();
  const [searchParams, setSearchParams] = useSearchParams();

  const badgeParam =
    searchParams.get("badge") ?? searchParams.get("rank") ?? "";
  const badgeFilter: MemberBadge | "" = MEMBER_BADGES.includes(
    badgeParam as MemberBadge,
  )
    ? (badgeParam as MemberBadge)
    : "";
  const includeTest = searchParams.get("test") === "1";

  const [search, setSearch] = useState("");
  const [sortBy, setSortBy] = useState<SortMode>("badge_desc");
  const [selectedIds, setSelectedIds] = useState<number[]>([]);
  const [bulkBadge, setBulkBadge] = useState<MemberBadge>("green");
  const [bulkNote, setBulkNote] = useState("");
  const [bulkReport, setBulkReport] = useState<BulkBadgeUpdateResult | null>(
    null,
  );

  const [activePersonId, setActivePersonId] = useState<number | null>(null);
  const [draftBadge, setDraftBadge] = useState<MemberBadge | null>(null);
  const [draftNote, setDraftNote] = useState("");

  const meQuery = useQuery({
    queryKey: ["auth-me"],
    queryFn: () => get<StaffMe>("/api/auth/me"),
    staleTime: 5 * 60_000,
  });

  const isAdmin = meQuery.data?.role === "ops_admin";

  const peopleQuery = useQuery({
    queryKey: ["people", "badges", includeTest],
    queryFn: () => {
      const qs = new URLSearchParams({ sort: "name", limit: "5000" });
      if (includeTest) qs.set("include_test", "true");
      return get<Person[]>(`/api/people?${qs.toString()}`);
    },
  });

  const people = useMemo(() => peopleQuery.data ?? [], [peopleQuery.data]);

  const countsByBadge = useMemo(() => {
    const counts: Record<MemberBadge, number> = {
      white: 0,
      green: 0,
      gold: 0,
      platinum: 0,
      black: 0,
      purple: 0,
    };
    for (const p of people) {
      counts[normalizeBadge(p.rank)] += 1;
    }
    return counts;
  }, [people]);

  const activePerson = useMemo(
    () => people.find((p) => p.id === activePersonId) ?? null,
    [people, activePersonId],
  );

  const updateParam = (key: string, val: string | null) => {
    const next = new URLSearchParams(searchParams);
    if (key === "badge") next.delete("rank");
    if (!val) next.delete(key);
    else next.set(key, val);
    setSearchParams(next, { replace: true });
  };

  const invalidateBadgeData = () => {
    for (const key of ["people", "pipeline", "member-360", "admin-audit"]) {
      queryClient.invalidateQueries({ queryKey: [key] });
    }
  };

  const badgeMutation = useMutation({
    mutationFn: ({
      personId,
      badge,
      note,
    }: {
      personId: number;
      badge: MemberBadge;
      note?: string;
    }) =>
      patch<Person>(`/api/people/${personId}/badge`, {
        rank: badge,
        note: note?.trim() || null,
      }),
    onSuccess: (updated) => {
      invalidateBadgeData();
      setDraftBadge(null);
      setDraftNote("");
      announce(
        `${updated.preferred_name} awarded ${getBadgeMeta(updated.rank).shortLabel} badge.`,
      );
    },
    onError: (err) => announce((err as Error).message, "danger"),
  });

  const bulkMutation = useMutation({
    mutationFn: ({
      personIds,
      badge,
      note,
    }: {
      personIds: number[];
      badge: MemberBadge;
      note?: string;
    }) =>
      post<BulkBadgeUpdateResult>("/api/people/badges/bulk", {
        person_ids: personIds,
        rank: badge,
        note: note?.trim() || null,
      }),
    onSuccess: (res, vars) => {
      invalidateBadgeData();
      setBulkReport(res);
      setSelectedIds([]);
      setBulkNote("");
      announce(
        `Assigned ${BADGE_META[vars.badge].shortLabel} badge to ${res.succeeded} member${
          res.succeeded === 1 ? "" : "s"
        }${res.failed ? ` (${res.failed} failed)` : ""}.`,
        res.failed > 0 ? "danger" : "default",
      );
    },
    onError: (err) => announce((err as Error).message, "danger"),
  });

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = people.filter((p) => {
      const b = normalizeBadge(p.rank);
      if (badgeFilter && b !== badgeFilter) return false;
      if (!q) return true;
      const meta = getBadgeMeta(b);
      return [
        p.preferred_name,
        p.full_name,
        formatCuId(p.id),
        p.home_zone,
        p.home_precinct,
        meta.label,
        meta.shortLabel,
        p.rank_updated_by_name,
      ]
        .filter(Boolean)
        .join(" ")
        .toLowerCase()
        .includes(q);
    });

    const sorted = [...list];
    sorted.sort((a, b) => {
      if (sortBy === "badge_desc") {
        const diff = compareBadges(b.rank, a.rank);
        return diff !== 0
          ? diff
          : a.preferred_name.localeCompare(b.preferred_name);
      }
      if (sortBy === "badge_asc") {
        const diff = compareBadges(a.rank, b.rank);
        return diff !== 0
          ? diff
          : a.preferred_name.localeCompare(b.preferred_name);
      }
      if (sortBy === "recently_updated") {
        const ta = a.rank_updated_at ? new Date(a.rank_updated_at).getTime() : 0;
        const tb = b.rank_updated_at ? new Date(b.rank_updated_at).getTime() : 0;
        return tb !== ta
          ? tb - ta
          : a.preferred_name.localeCompare(b.preferred_name);
      }
      if (sortBy === "newest") {
        return (
          new Date(b.created_at).getTime() - new Date(a.created_at).getTime()
        );
      }
      return a.preferred_name.localeCompare(b.preferred_name);
    });
    return sorted;
  }, [people, badgeFilter, search, sortBy]);

  const toggleSelect = (id: number) => {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id],
    );
  };

  const openMemberDrawer = (person: Person) => {
    setActivePersonId(person.id);
    setDraftBadge(normalizeBadge(person.rank));
    setDraftNote("");
  };

  const closeMemberDrawer = () => {
    setActivePersonId(null);
    setDraftBadge(null);
    setDraftNote("");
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

  return (
    <div className="grid gap-4">
      <PageHead
        title="Recognition Badges"
        subtitle="KOPINITY Recognition Cup Colours · Everyone starts on White (Community Cup); badge updates are admin-only. Colours signify responsibility, not superiority."
        action={
          <label className="inline-flex min-h-[40px] items-center gap-2 text-xs font-medium text-ops-muted">
            <input
              type="checkbox"
              className="size-4 accent-ops-accent"
              checked={includeTest}
              onChange={(e) =>
                updateParam("test", e.target.checked ? "1" : null)
              }
            />
            Include QA/test
          </label>
        }
      />

      {meQuery.isSuccess && !isAdmin && (
        <SurfaceCard className="border-ops-warn/40 bg-ops-warn-bg/60 py-3">
          <p className="text-xs font-medium text-ops-warn">
            View-only mode: only administrator accounts (<code>ops_admin</code>)
            can assign or update member badges.
          </p>
        </SurfaceCard>
      )}

      {/* KOPINITY Recognition Cup Colours — 6 clickable filter cards */}
      <section aria-label="KOPINITY Recognition Cup Colours" className="grid gap-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-[12px] border border-ops-line bg-ops-panel px-4 py-2.5">
          <div className="flex items-center gap-3">
            <img
              src={kopinityLogo}
              alt="KOPINITY by Community Unlimited"
              className="h-6 w-auto object-contain"
            />
            <span className="text-xs font-semibold text-ops-muted">
              Recognition Cup Colours
            </span>
          </div>
          <span className="text-xs font-semibold text-ops-ink">
            Colours signify responsibility, not superiority.
          </span>
        </div>
        <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
          {MEMBER_BADGES.map((b) => {
            const meta = BADGE_META[b];
            const selected = badgeFilter === b;
            const count = countsByBadge[b];
            return (
              <button
                key={b}
                type="button"
                aria-pressed={selected}
                onClick={() => updateParam("badge", selected ? null : b)}
                className={`flex items-start gap-3 rounded-[14px] border p-3.5 text-left transition ${
                  selected
                    ? `${meta.activeCardClass} ring-2 ring-ops-accent/35`
                    : "border-ops-line bg-ops-panel hover:border-ops-accent/60"
                }`}
              >
                <CupBadgeTile badge={b} size="lg" />
                <div className="min-w-0 flex-1">
                  <div className="flex items-start justify-between gap-2">
                    <h2 className="text-[14px] font-bold leading-snug text-ops-ink">
                      {meta.label}
                    </h2>
                    <span className="shrink-0 text-[20px] font-bold leading-none tracking-[-0.03em] tabular-nums text-ops-ink">
                      {count}
                    </span>
                  </div>
                  <p className="mt-1 text-xs leading-relaxed text-ops-muted">
                    {meta.description}
                  </p>
                  <div className="mt-1.5 flex flex-wrap gap-1">
                    {b === "white" && <Chip tone="neutral">Default</Chip>}
                    {meta.honorary && <Chip tone="teal">Honorary · VVIP</Chip>}
                  </div>
                </div>
              </button>
            );
          })}
        </div>
      </section>

      {/* Search & Filter Toolbar */}
      <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
        <input
          type="search"
          aria-label="Search members by name, ID, or badge"
          className={opsInputClass}
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Search member name, CU-ID, badge…"
        />
        <select
          aria-label="Filter by badge"
          className={opsInputClass}
          value={badgeFilter}
          onChange={(e) => updateParam("badge", e.target.value || null)}
        >
          <option value="">All badges ({people.length})</option>
          {MEMBER_BADGES.map((b) => (
            <option key={b} value={b}>
              {BADGE_META[b].shortLabel} ({countsByBadge[b]})
            </option>
          ))}
        </select>
        <select
          aria-label="Sort members"
          className={opsInputClass}
          value={sortBy}
          onChange={(e) => setSortBy(e.target.value as SortMode)}
        >
          <option value="badge_desc">Badge: highest first</option>
          <option value="badge_asc">Badge: lowest first</option>
          <option value="name">Name (A–Z)</option>
          <option value="recently_updated">Recently updated</option>
          <option value="newest">Newest registered</option>
        </select>
        {(badgeFilter || search) && (
          <OpsButton
            variant="secondary"
            onClick={() => {
              setSearch("");
              updateParam("badge", null);
            }}
          >
            Reset filters
          </OpsButton>
        )}
      </div>

      {/* Admin Bulk Badge Assignment Bar */}
      {isAdmin && selectedIds.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-2.5 rounded-[12px] border border-ops-accent/40 bg-ops-accent-soft/70 px-3.5 py-2.5 text-sm">
          <span className="font-semibold text-[#075f5d]">
            {selectedIds.length} member{selectedIds.length === 1 ? "" : "s"}{" "}
            selected
          </span>
          <div className="flex flex-wrap items-center gap-2">
            <select
              aria-label="Bulk target badge"
              className={`${opsInputClass} !min-h-[38px] !w-auto !py-1 text-xs`}
              value={bulkBadge}
              onChange={(e) => setBulkBadge(e.target.value as MemberBadge)}
            >
              {MEMBER_BADGES.map((b) => (
                <option key={b} value={b}>
                  Set to {BADGE_META[b].shortLabel}
                </option>
              ))}
            </select>
            <input
              type="text"
              aria-label="Optional bulk badge note"
              className={`${opsInputClass} !min-h-[38px] !w-[180px] !py-1 text-xs`}
              value={bulkNote}
              onChange={(e) => setBulkNote(e.target.value)}
              placeholder="Optional note…"
            />
            <OpsButton
              variant="primary"
              className="!min-h-[38px] !py-1 text-xs"
              disabled={bulkMutation.isPending}
              onClick={() =>
                bulkMutation.mutate({
                  personIds: selectedIds,
                  badge: bulkBadge,
                  note: bulkNote,
                })
              }
            >
              Apply badge
            </OpsButton>
            <OpsButton
              variant="quiet"
              className="!min-h-[38px] !py-1 text-xs"
              onClick={() => setSelectedIds([])}
            >
              Clear
            </OpsButton>
          </div>
        </div>
      )}

      {bulkReport && bulkReport.failed > 0 && (
        <SurfaceCard className="border-ops-warn/40 bg-ops-warn-bg/50">
          <div className="flex items-start justify-between gap-2">
            <div>
              <p className="text-sm font-bold text-ops-warn">
                Bulk badge update finished with {bulkReport.failed} error(s)
              </p>
              <ul className="mt-1 list-disc pl-5 text-xs text-ops-ink">
                {bulkReport.results
                  .filter((r) => !r.ok)
                  .map((r) => (
                    <li key={r.person_id}>
                      Member #{r.person_id}: {r.detail}
                    </li>
                  ))}
              </ul>
            </div>
            <button
              type="button"
              onClick={() => setBulkReport(null)}
              className="text-xs font-semibold text-ops-warn underline"
            >
              Dismiss
            </button>
          </div>
        </SurfaceCard>
      )}

      <p className="text-[13px] text-ops-muted">
        Showing {filtered.length} of {people.length} member
        {people.length === 1 ? "" : "s"}
        {badgeFilter
          ? ` with ${BADGE_META[badgeFilter].shortLabel} badge`
          : ""}
      </p>

      {filtered.length === 0 ? (
        <EmptyState
          title="No members match this view"
          detail="Try clearing your search or selecting a different badge."
        />
      ) : (
        <>
          {/* Mobile / Tablet Cards (< lg) */}
          <div className="grid gap-2.5 lg:hidden">
            {filtered.map((m) => {
              const currentBadge = normalizeBadge(m.rank);
              const nextBadge = getNextOperationalBadge(currentBadge);
              const verified = getVerifiedCount(m);
              return (
                <SurfaceCard key={m.id} className="grid gap-3">
                  <div className="flex items-start justify-between gap-3">
                    <button
                      type="button"
                      onClick={() => openMemberDrawer(m)}
                      className="flex min-w-0 flex-1 items-center gap-3 text-left"
                    >
                      <div className="grid size-10 shrink-0 place-items-center rounded-[12px] bg-[#e3f2f1] text-xs font-bold text-ops-accent">
                        {getInitials(m.preferred_name)}
                      </div>
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="truncate text-[16px] font-bold text-ops-ink">
                            {m.preferred_name}
                          </span>
                          {m.is_test && <Chip tone="amber">QA Test</Chip>}
                        </div>
                        <p className="text-xs tabular-nums text-ops-muted">
                          {formatCuId(m.id)} · {verified}/7 CB verified
                        </p>
                      </div>
                    </button>
                    <MemberBadgePill badge={currentBadge} size="md" />
                  </div>

                  {isAdmin ? (
                    <div className="flex flex-wrap items-center gap-2 border-t border-ops-line pt-2.5">
                      <select
                        aria-label={`Assign badge for ${m.preferred_name}`}
                        className={`${opsInputClass} !min-h-[40px] flex-1 !py-1 text-xs`}
                        value={currentBadge}
                        disabled={badgeMutation.isPending}
                        onChange={(e) =>
                          badgeMutation.mutate({
                            personId: m.id,
                            badge: e.target.value as MemberBadge,
                          })
                        }
                      >
                        {MEMBER_BADGES.map((b) => (
                          <option key={b} value={b}>
                            {BADGE_META[b].shortLabel}
                          </option>
                        ))}
                      </select>
                      {nextBadge && (
                        <OpsButton
                          variant="primary"
                          className="!min-h-[40px] !py-1 text-xs"
                          disabled={badgeMutation.isPending}
                          onClick={() =>
                            badgeMutation.mutate({
                              personId: m.id,
                              badge: nextBadge,
                            })
                          }
                        >
                          Promote → {BADGE_META[nextBadge].shortLabel}
                        </OpsButton>
                      )}
                      <OpsButton
                        variant="secondary"
                        className="!min-h-[40px] !py-1 text-xs"
                        onClick={() => openMemberDrawer(m)}
                      >
                        Manage
                      </OpsButton>
                    </div>
                  ) : (
                    <div className="flex items-center justify-between border-t border-ops-line pt-2 text-xs text-ops-muted">
                      <span>
                        {m.rank_updated_at
                          ? `Updated ${formatSgtShortDate(m.rank_updated_at)}${
                              m.rank_updated_by_name
                                ? ` by ${m.rank_updated_by_name}`
                                : ""
                            }`
                          : "Default (Community Cup)"}
                      </span>
                      <button
                        type="button"
                        onClick={() => openMemberDrawer(m)}
                        className="font-semibold text-ops-accent hover:underline"
                      >
                        Details ›
                      </button>
                    </div>
                  )}
                </SurfaceCard>
              );
            })}
          </div>

          {/* Desktop Operational Table (lg+) */}
          <div className="hidden overflow-x-auto rounded-[14px] border border-ops-line bg-ops-panel lg:block">
            <table className="w-full border-collapse text-left text-sm">
              <thead>
                <tr className="border-b border-ops-line bg-[#f8fbfb] text-xs font-semibold uppercase tracking-wider text-ops-muted">
                  {isAdmin && (
                    <th className="w-10 px-3 py-3">
                      <input
                        type="checkbox"
                        aria-label="Select all shown members"
                        className="size-4 accent-ops-accent"
                        checked={
                          filtered.length > 0 &&
                          selectedIds.length === filtered.length
                        }
                        onChange={(e) =>
                          setSelectedIds(
                            e.target.checked ? filtered.map((m) => m.id) : [],
                          )
                        }
                      />
                    </th>
                  )}
                  <th className="px-3 py-3">Member</th>
                  <th className="px-3 py-3">Current Badge</th>
                  <th className="px-3 py-3">Training</th>
                  <th className="px-3 py-3">Last Badge Update</th>
                  <th className="px-4 py-3 text-right">
                    {isAdmin ? "Assign / Promote" : "Details"}
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-ops-line">
                {filtered.map((m) => {
                  const currentBadge = normalizeBadge(m.rank);
                  const nextBadge = getNextOperationalBadge(currentBadge);
                  const verified = getVerifiedCount(m);
                  return (
                    <tr key={m.id} className="transition hover:bg-[#f7fbfa]">
                      {isAdmin && (
                        <td className="px-3 py-3">
                          <input
                            type="checkbox"
                            aria-label={`Select ${m.preferred_name}`}
                            className="size-4 accent-ops-accent"
                            checked={selectedIds.includes(m.id)}
                            onChange={() => toggleSelect(m.id)}
                          />
                        </td>
                      )}
                      <td className="px-3 py-3">
                        <div className="flex items-center gap-2.5">
                          <div className="grid size-9 shrink-0 place-items-center rounded-[10px] bg-[#e3f2f1] text-xs font-bold text-ops-accent">
                            {getInitials(m.preferred_name)}
                          </div>
                          <div className="min-w-0">
                            <button
                              type="button"
                              onClick={() => openMemberDrawer(m)}
                              className="flex items-center gap-1.5 font-semibold text-ops-ink hover:text-ops-accent hover:underline"
                            >
                              <span>{m.preferred_name}</span>
                              {m.is_test && <Chip tone="amber">QA Test</Chip>}
                            </button>
                            <p className="text-xs tabular-nums text-ops-muted">
                              {formatCuId(m.id)}
                              {m.home_zone ? ` · ${m.home_zone}` : ""}
                            </p>
                          </div>
                        </div>
                      </td>
                      <td className="px-3 py-3">
                        <MemberBadgePill badge={currentBadge} size="md" />
                      </td>
                      <td className="w-[160px] px-3 py-3">
                        <div className="grid gap-1">
                          <span className="text-xs font-semibold tabular-nums text-ops-ink">
                            {verified} / 7 verified
                          </span>
                          <ProgressBar
                            percent={(verified / 7) * 100}
                            label={`${m.preferred_name} training progress`}
                          />
                        </div>
                      </td>
                      <td className="px-3 py-3 text-xs text-ops-muted">
                        {m.rank_updated_at ? (
                          <div>
                            <span className="tabular-nums text-ops-ink">
                              {formatSgtShortDate(m.rank_updated_at)}
                            </span>
                            {m.rank_updated_by_name && (
                              <span className="block text-[11px] text-ops-muted">
                                by {m.rank_updated_by_name}
                              </span>
                            )}
                          </div>
                        ) : (
                          <span>Default (White)</span>
                        )}
                      </td>
                      <td className="px-4 py-3 text-right">
                        {isAdmin ? (
                          <div className="inline-flex items-center justify-end gap-2">
                            <select
                              aria-label={`Badge for ${m.preferred_name}`}
                              className={`${opsInputClass} !min-h-[36px] !w-[138px] !py-1 text-xs`}
                              value={currentBadge}
                              disabled={badgeMutation.isPending}
                              onChange={(e) =>
                                badgeMutation.mutate({
                                  personId: m.id,
                                  badge: e.target.value as MemberBadge,
                                })
                              }
                            >
                              {MEMBER_BADGES.map((b) => (
                                <option key={b} value={b}>
                                  {BADGE_META[b].shortLabel}
                                </option>
                              ))}
                            </select>
                            {nextBadge ? (
                              <button
                                type="button"
                                disabled={badgeMutation.isPending}
                                onClick={() =>
                                  badgeMutation.mutate({
                                    personId: m.id,
                                    badge: nextBadge,
                                  })
                                }
                                className="inline-flex min-h-[36px] items-center rounded-lg bg-ops-accent px-2.5 text-xs font-semibold text-white transition hover:bg-[#066d6a] disabled:opacity-50"
                              >
                                Promote → {BADGE_META[nextBadge].shortLabel}
                              </button>
                            ) : (
                              <span className="inline-flex min-h-[36px] items-center px-2 text-xs font-semibold text-ops-muted">
                                {currentBadge === "purple"
                                  ? "Honorary"
                                  : "Top tier"}
                              </span>
                            )}
                            <button
                              type="button"
                              onClick={() => openMemberDrawer(m)}
                              className="inline-flex min-h-[36px] items-center rounded-lg border border-ops-line px-2.5 text-xs font-semibold text-ops-brand hover:border-ops-accent"
                            >
                              Manage
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={() => openMemberDrawer(m)}
                            className="inline-flex min-h-[36px] items-center rounded-lg border border-ops-line px-2.5 text-xs font-semibold text-ops-brand hover:border-ops-accent"
                          >
                            View
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </>
      )}

      {/* Member Badge Detail & Assignment Sheet */}
      <ResponsiveSheet
        open={activePerson !== null}
        onClose={closeMemberDrawer}
        title={activePerson?.preferred_name ?? "Recognition badge"}
        subtitle={
          activePerson
            ? `${formatCuId(activePerson.id)} · ${
                activePerson.tier?.tier_label ?? "Registered"
              }`
            : undefined
        }
      >
        {activePerson && (
          <div className="grid gap-4">
            <div className="flex items-center justify-between gap-3 rounded-[12px] border border-ops-line bg-ops-page px-3.5 py-3">
              <div className="flex items-center gap-3">
                <CupBadgeTile badge={activePerson.rank} size="md" />
                <div>
                  <p className="text-xs text-ops-muted">Current badge</p>
                  <p className="text-sm font-bold text-ops-ink">
                    {getBadgeMeta(activePerson.rank).label}
                  </p>
                  <p className="text-[11px] text-ops-muted">
                    {getBadgeMeta(activePerson.rank).description}
                  </p>
                </div>
              </div>
              <OpsButton
                variant="secondary"
                className="!min-h-[38px] shrink-0 !py-1 text-xs"
                onClick={() => {
                  const id = activePerson.id;
                  closeMemberDrawer();
                  navigate(`/kopinity/members/${id}`, {
                    state: {
                      returnTo: "/kopinity/badges",
                      returnLabel: "Badges",
                    },
                  });
                }}
              >
                360° ›
              </OpsButton>
            </div>

            <div className="grid gap-2">
              <p className="text-xs font-semibold uppercase tracking-wider text-ops-muted">
                Select KOPINITY Recognition Cup badge
              </p>
              <BadgeLadderPicker
                value={draftBadge ?? normalizeBadge(activePerson.rank)}
                disabled={!isAdmin || badgeMutation.isPending}
                onChange={(next) => setDraftBadge(next)}
              />
              <p className="text-[11px] text-ops-muted">
                Colours signify responsibility, not superiority.
              </p>
            </div>

            {isAdmin && (
              <div className="grid gap-3 rounded-[12px] border border-ops-line bg-ops-page p-3.5">
                <label className="grid gap-1 text-xs font-semibold text-ops-ink">
                  Badge note (optional — recorded in Audit Logs)
                  <textarea
                    rows={2}
                    className={`${opsInputClass} min-h-[72px] py-2 text-sm font-normal`}
                    value={draftNote}
                    onChange={(e) => setDraftNote(e.target.value)}
                    placeholder="e.g. Appointed Kopi Corner precinct lead at Blk 622"
                  />
                </label>

                <div className="flex flex-wrap items-center justify-end gap-2">
                  <OpsButton variant="secondary" onClick={closeMemberDrawer}>
                    Cancel
                  </OpsButton>
                  <OpsButton
                    variant="primary"
                    disabled={
                      badgeMutation.isPending ||
                      !draftBadge ||
                      (draftBadge === normalizeBadge(activePerson.rank) &&
                        !draftNote.trim())
                    }
                    onClick={() => {
                      if (!draftBadge) return;
                      badgeMutation.mutate({
                        personId: activePerson.id,
                        badge: draftBadge,
                        note: draftNote,
                      });
                    }}
                  >
                    {badgeMutation.isPending
                      ? "Saving…"
                      : `Save ${BADGE_META[draftBadge ?? normalizeBadge(activePerson.rank)].shortLabel} badge`}
                  </OpsButton>
                </div>
              </div>
            )}

            <SurfaceCard className="grid gap-1">
              <LabelPair
                label="Last updated"
                value={
                  activePerson.rank_updated_at
                    ? formatSgtDateTime(activePerson.rank_updated_at)
                    : "Default (White — Community Cup)"
                }
              />
              <LabelPair
                label="Updated by"
                value={activePerson.rank_updated_by_name ?? "—"}
              />
              <LabelPair
                label="CB1–CB7 verified"
                value={`${getVerifiedCount(activePerson)} / 7`}
              />
              <LabelPair
                label="Registered"
                value={formatSgtShortDate(activePerson.created_at)}
              />
            </SurfaceCard>
          </div>
        )}
      </ResponsiveSheet>
    </div>
  );
}
