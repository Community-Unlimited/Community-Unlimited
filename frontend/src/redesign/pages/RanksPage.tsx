/**
 * Member Rank Management (/kopinity/ranks).
 *
 * Replaces the Action Queue as the dedicated operational progression screen.
 * Rank ladder (low -> high): Nothing -> Green -> White -> Gold -> Black.
 * Everyone starts at Green on registration; only ops_admin accounts can assign
 * or promote ranks, and every change is written to Audit Logs.
 */

import { useMemo, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { get, patch, post } from "../../api/client";
import type {
  BulkRankUpdateResult,
  MemberRank,
  Person,
  StaffMe,
} from "../../api/types";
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
  compareRanks,
  getNextRank,
  getRankMeta,
  MEMBER_RANKS,
  normalizeRank,
  RANK_META,
} from "../rankConfig";
import { RankBadge, RankLadderPicker } from "../ranks";
import {
  formatCuId,
  formatSgtDateTime,
  formatSgtShortDate,
  getInitials,
  opsInputClass,
  useToast,
} from "../utils";

type SortMode =
  | "rank_desc"
  | "rank_asc"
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

export function RanksPage() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { announce } = useToast();
  const [searchParams, setSearchParams] = useSearchParams();

  const rankParam = searchParams.get("rank") ?? "";
  const rankFilter: MemberRank | "" = MEMBER_RANKS.includes(
    rankParam as MemberRank,
  )
    ? (rankParam as MemberRank)
    : "";
  const includeTest = searchParams.get("test") === "1";

  const [search, setSearch] = useState("");
  const [sortBy, setSortBy] = useState<SortMode>("rank_desc");
  const [selectedIds, setSelectedIds] = useState<number[]>([]);
  const [bulkRank, setBulkRank] = useState<MemberRank>("white");
  const [bulkNote, setBulkNote] = useState("");
  const [bulkReport, setBulkReport] = useState<BulkRankUpdateResult | null>(
    null,
  );

  const [activePersonId, setActivePersonId] = useState<number | null>(null);
  const [draftRank, setDraftRank] = useState<MemberRank | null>(null);
  const [draftNote, setDraftNote] = useState("");

  const meQuery = useQuery({
    queryKey: ["auth-me"],
    queryFn: () => get<StaffMe>("/api/auth/me"),
    staleTime: 5 * 60_000,
  });

  const isAdmin = meQuery.data?.role === "ops_admin";

  const peopleQuery = useQuery({
    queryKey: ["people", "ranks", includeTest],
    queryFn: () => {
      const qs = new URLSearchParams({ sort: "name", limit: "5000" });
      if (includeTest) qs.set("include_test", "true");
      return get<Person[]>(`/api/people?${qs.toString()}`);
    },
  });

  const people = useMemo(() => peopleQuery.data ?? [], [peopleQuery.data]);

  const countsByRank = useMemo(() => {
    const counts: Record<MemberRank, number> = {
      none: 0,
      green: 0,
      white: 0,
      gold: 0,
      black: 0,
    };
    for (const p of people) {
      counts[normalizeRank(p.rank)] += 1;
    }
    return counts;
  }, [people]);

  const activePerson = useMemo(
    () => people.find((p) => p.id === activePersonId) ?? null,
    [people, activePersonId],
  );

  const updateParam = (key: string, val: string | null) => {
    const next = new URLSearchParams(searchParams);
    if (!val) next.delete(key);
    else next.set(key, val);
    setSearchParams(next, { replace: true });
  };

  const invalidateRankData = () => {
    for (const key of ["people", "pipeline", "member-360", "admin-audit"]) {
      queryClient.invalidateQueries({ queryKey: [key] });
    }
  };

  const rankMutation = useMutation({
    mutationFn: ({
      personId,
      rank,
      note,
    }: {
      personId: number;
      rank: MemberRank;
      note?: string;
    }) =>
      patch<Person>(`/api/people/${personId}/rank`, {
        rank,
        note: note?.trim() || null,
      }),
    onSuccess: (updated) => {
      invalidateRankData();
      setDraftRank(null);
      setDraftNote("");
      announce(
        `${updated.preferred_name} is now ${getRankMeta(updated.rank).label} rank.`,
      );
    },
    onError: (err) => announce((err as Error).message, "danger"),
  });

  const bulkMutation = useMutation({
    mutationFn: ({
      personIds,
      rank,
      note,
    }: {
      personIds: number[];
      rank: MemberRank;
      note?: string;
    }) =>
      post<BulkRankUpdateResult>("/api/people/ranks/bulk", {
        person_ids: personIds,
        rank,
        note: note?.trim() || null,
      }),
    onSuccess: (res, vars) => {
      invalidateRankData();
      setBulkReport(res);
      setSelectedIds([]);
      setBulkNote("");
      announce(
        `Assigned ${RANK_META[vars.rank].label} rank to ${res.succeeded} member${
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
      const r = normalizeRank(p.rank);
      if (rankFilter && r !== rankFilter) return false;
      if (!q) return true;
      return [
        p.preferred_name,
        p.full_name,
        formatCuId(p.id),
        p.home_zone,
        p.home_precinct,
        getRankMeta(r).label,
        p.rank_updated_by_name,
      ]
        .filter(Boolean)
        .join(" ")
        .toLowerCase()
        .includes(q);
    });

    const sorted = [...list];
    sorted.sort((a, b) => {
      if (sortBy === "rank_desc") {
        const diff = compareRanks(b.rank, a.rank);
        return diff !== 0
          ? diff
          : a.preferred_name.localeCompare(b.preferred_name);
      }
      if (sortBy === "rank_asc") {
        const diff = compareRanks(a.rank, b.rank);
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
  }, [people, rankFilter, search, sortBy]);

  const toggleSelect = (id: number) => {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id],
    );
  };

  const openMemberDrawer = (person: Person) => {
    setActivePersonId(person.id);
    setDraftRank(normalizeRank(person.rank));
    setDraftNote("");
  };

  const closeMemberDrawer = () => {
    setActivePersonId(null);
    setDraftRank(null);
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
        title="Member Ranks"
        subtitle="Nothing → Green → White → Gold → Black. Everyone starts at Green; promotions are granted by admins only."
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
            can assign or promote member ranks.
          </p>
        </SurfaceCard>
      )}

      {/* Interactive Rank Progression Strip (Nothing -> Green -> White -> Gold -> Black) */}
      <section aria-label="Rank distribution">
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-5">
          {MEMBER_RANKS.map((r, index) => {
            const meta = RANK_META[r];
            const selected = rankFilter === r;
            const count = countsByRank[r];
            return (
              <button
                key={r}
                type="button"
                aria-pressed={selected}
                onClick={() => updateParam("rank", selected ? null : r)}
                className={`grid min-h-[92px] content-between gap-2 rounded-[14px] border p-3.5 text-left transition ${
                  selected
                    ? `${meta.activeCardClass} ring-2 ring-ops-accent/35`
                    : "border-ops-line bg-ops-panel hover:border-ops-accent/60"
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <RankBadge rank={r} />
                  <span className="text-[11px] font-medium tabular-nums text-ops-muted">
                    #{index}
                  </span>
                </div>
                <div className="flex items-baseline justify-between gap-2">
                  <span className="text-[24px] font-bold leading-none tracking-[-0.03em] tabular-nums text-ops-ink">
                    {count}
                  </span>
                  <span className="truncate text-[11px] text-ops-muted">
                    {meta.subtitle}
                  </span>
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
          aria-label="Search members by name, ID, or rank"
          className={opsInputClass}
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Search member name, CU-ID, zone…"
        />
        <select
          aria-label="Filter by rank"
          className={opsInputClass}
          value={rankFilter}
          onChange={(e) => updateParam("rank", e.target.value || null)}
        >
          <option value="">All ranks ({people.length})</option>
          {MEMBER_RANKS.map((r) => (
            <option key={r} value={r}>
              {RANK_META[r].label} ({countsByRank[r]})
            </option>
          ))}
        </select>
        <select
          aria-label="Sort members"
          className={opsInputClass}
          value={sortBy}
          onChange={(e) => setSortBy(e.target.value as SortMode)}
        >
          <option value="rank_desc">Rank: highest first</option>
          <option value="rank_asc">Rank: lowest first</option>
          <option value="name">Name (A–Z)</option>
          <option value="recently_updated">Recently promoted</option>
          <option value="newest">Newest registered</option>
        </select>
        {(rankFilter || search) && (
          <OpsButton
            variant="secondary"
            onClick={() => {
              setSearch("");
              updateParam("rank", null);
            }}
          >
            Reset filters
          </OpsButton>
        )}
      </div>

      {/* Admin Bulk Rank Assignment Bar */}
      {isAdmin && selectedIds.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-2.5 rounded-[12px] border border-ops-accent/40 bg-ops-accent-soft/70 px-3.5 py-2.5 text-sm">
          <span className="font-semibold text-[#075f5d]">
            {selectedIds.length} member{selectedIds.length === 1 ? "" : "s"}{" "}
            selected
          </span>
          <div className="flex flex-wrap items-center gap-2">
            <select
              aria-label="Bulk target rank"
              className={`${opsInputClass} !min-h-[38px] !w-auto !py-1 text-xs`}
              value={bulkRank}
              onChange={(e) => setBulkRank(e.target.value as MemberRank)}
            >
              {MEMBER_RANKS.map((r) => (
                <option key={r} value={r}>
                  Set to {RANK_META[r].label}
                </option>
              ))}
            </select>
            <input
              type="text"
              aria-label="Optional bulk rank note"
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
                  rank: bulkRank,
                  note: bulkNote,
                })
              }
            >
              Apply rank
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
                Bulk rank update finished with {bulkReport.failed} error(s)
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
        {rankFilter ? ` with ${RANK_META[rankFilter].label} rank` : ""}
      </p>

      {filtered.length === 0 ? (
        <EmptyState
          title="No members match this view"
          detail="Try clearing your search or selecting a different rank."
        />
      ) : (
        <>
          {/* Mobile / Tablet Cards (< lg) */}
          <div className="grid gap-2.5 lg:hidden">
            {filtered.map((m) => {
              const currentRank = normalizeRank(m.rank);
              const nextRank = getNextRank(currentRank);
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
                    <RankBadge rank={currentRank} size="md" />
                  </div>

                  {isAdmin ? (
                    <div className="flex flex-wrap items-center gap-2 border-t border-ops-line pt-2.5">
                      <select
                        aria-label={`Assign rank for ${m.preferred_name}`}
                        className={`${opsInputClass} !min-h-[40px] flex-1 !py-1 text-xs`}
                        value={currentRank}
                        disabled={rankMutation.isPending}
                        onChange={(e) =>
                          rankMutation.mutate({
                            personId: m.id,
                            rank: e.target.value as MemberRank,
                          })
                        }
                      >
                        {MEMBER_RANKS.map((r) => (
                          <option key={r} value={r}>
                            {RANK_META[r].label}
                          </option>
                        ))}
                      </select>
                      {nextRank && (
                        <OpsButton
                          variant="primary"
                          className="!min-h-[40px] !py-1 text-xs"
                          disabled={rankMutation.isPending}
                          onClick={() =>
                            rankMutation.mutate({
                              personId: m.id,
                              rank: nextRank,
                            })
                          }
                        >
                          Promote → {RANK_META[nextRank].label}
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
                          : "Starting rank"}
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
                  <th className="px-3 py-3">Current Rank</th>
                  <th className="px-3 py-3">Training</th>
                  <th className="px-3 py-3">Last Rank Update</th>
                  <th className="px-4 py-3 text-right">
                    {isAdmin ? "Assign / Promote" : "Details"}
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-ops-line">
                {filtered.map((m) => {
                  const currentRank = normalizeRank(m.rank);
                  const nextRank = getNextRank(currentRank);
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
                        <RankBadge rank={currentRank} size="md" />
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
                          <span>Starting rank</span>
                        )}
                      </td>
                      <td className="px-4 py-3 text-right">
                        {isAdmin ? (
                          <div className="inline-flex items-center justify-end gap-2">
                            <select
                              aria-label={`Rank for ${m.preferred_name}`}
                              className={`${opsInputClass} !min-h-[36px] !w-[116px] !py-1 text-xs`}
                              value={currentRank}
                              disabled={rankMutation.isPending}
                              onChange={(e) =>
                                rankMutation.mutate({
                                  personId: m.id,
                                  rank: e.target.value as MemberRank,
                                })
                              }
                            >
                              {MEMBER_RANKS.map((r) => (
                                <option key={r} value={r}>
                                  {RANK_META[r].label}
                                </option>
                              ))}
                            </select>
                            {nextRank ? (
                              <button
                                type="button"
                                disabled={rankMutation.isPending}
                                onClick={() =>
                                  rankMutation.mutate({
                                    personId: m.id,
                                    rank: nextRank,
                                  })
                                }
                                className="inline-flex min-h-[36px] items-center rounded-lg bg-ops-accent px-2.5 text-xs font-semibold text-white transition hover:bg-[#066d6a] disabled:opacity-50"
                              >
                                Promote → {RANK_META[nextRank].label}
                              </button>
                            ) : (
                              <span className="inline-flex min-h-[36px] items-center px-2 text-xs font-semibold text-ops-muted">
                                Max rank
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

      {/* Member Rank Detail & Promotion Sheet */}
      <ResponsiveSheet
        open={activePerson !== null}
        onClose={closeMemberDrawer}
        title={activePerson?.preferred_name ?? "Member rank"}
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
            <div className="flex items-center justify-between gap-2 rounded-[12px] border border-ops-line bg-ops-page px-3.5 py-3">
              <div>
                <p className="text-xs text-ops-muted">Current rank</p>
                <p className="mt-1">
                  <RankBadge rank={activePerson.rank} size="md" />
                </p>
              </div>
              <OpsButton
                variant="secondary"
                className="!min-h-[38px] !py-1 text-xs"
                onClick={() => {
                  const id = activePerson.id;
                  closeMemberDrawer();
                  navigate(`/kopinity/members/${id}`, {
                    state: { returnTo: "/kopinity/ranks", returnLabel: "Ranks" },
                  });
                }}
              >
                Open Member 360° ›
              </OpsButton>
            </div>

            <div className="grid gap-2">
              <p className="text-xs font-semibold uppercase tracking-wider text-ops-muted">
                Rank progression (Nothing → Green → White → Gold → Black)
              </p>
              <RankLadderPicker
                value={draftRank ?? normalizeRank(activePerson.rank)}
                disabled={!isAdmin || rankMutation.isPending}
                onChange={(next) => setDraftRank(next)}
              />
            </div>

            {isAdmin && (
              <div className="grid gap-3 rounded-[12px] border border-ops-line bg-ops-page p-3.5">
                <label className="grid gap-1 text-xs font-semibold text-ops-ink">
                  Promotion / change note (optional — recorded in Audit Logs)
                  <textarea
                    rows={2}
                    className={`${opsInputClass} min-h-[72px] py-2 text-sm font-normal`}
                    value={draftNote}
                    onChange={(e) => setDraftNote(e.target.value)}
                    placeholder="e.g. Promoted after leading Saturday brewing shift"
                  />
                </label>

                <div className="flex flex-wrap items-center justify-end gap-2">
                  <OpsButton variant="secondary" onClick={closeMemberDrawer}>
                    Cancel
                  </OpsButton>
                  <OpsButton
                    variant="primary"
                    disabled={
                      rankMutation.isPending ||
                      !draftRank ||
                      (draftRank === normalizeRank(activePerson.rank) &&
                        !draftNote.trim())
                    }
                    onClick={() => {
                      if (!draftRank) return;
                      rankMutation.mutate({
                        personId: activePerson.id,
                        rank: draftRank,
                        note: draftNote,
                      });
                    }}
                  >
                    {rankMutation.isPending
                      ? "Saving…"
                      : `Save ${RANK_META[draftRank ?? normalizeRank(activePerson.rank)].label} rank`}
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
                    : "Default (starting rank)"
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
