/**
 * Deployment & Assets (/kopinity/deployment).
 *
 * Exposes the real 17-asset register and 12-point Site Ready Gate checklist
 * backed by GET /api/assets, GET /api/assets/gates, and PATCH /api/assets/:id/gate.
 */

import { useMemo, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { get, patch } from "../../api/client";
import type {
  Asset,
  AssetGateDefinition,
  LaunchControl,
} from "../../api/types";
import {
  Chip,
  EmptyState,
  ErrorState,
  FilterChipBar,
  LoadingSkeleton,
  MetricTile,
  OpsButton,
  PageHead,
  ProgressBar,
  SurfaceCard,
} from "../primitives";
import { opsInputClass, useToast } from "../utils";

export function DeploymentAssetsPage() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { announce } = useToast();
  const [searchParams] = useSearchParams();

  const [statusFilter, setStatusFilter] = useState<string>("all");
  const [search, setSearch] = useState(searchParams.get("asset") ?? "");
  const [expandedId, setExpandedId] = useState<number | null>(null);

  const launchQuery = useQuery({
    queryKey: ["launch-control"],
    queryFn: () => get<LaunchControl>("/api/launch-control"),
  });
  const assetsQuery = useQuery({
    queryKey: ["assets"],
    queryFn: () => get<Asset[]>("/api/assets"),
  });
  const gatesQuery = useQuery({
    queryKey: ["asset-gates"],
    queryFn: () => get<AssetGateDefinition[]>("/api/assets/gates"),
  });

  const toggleGate = useMutation({
    mutationFn: ({
      assetId,
      gate,
      value,
    }: {
      assetId: number;
      gate: string;
      value: boolean;
    }) => patch<Asset>(`/api/assets/${assetId}/gate`, { gate, value }),
    onSuccess: (updated) => {
      queryClient.invalidateQueries({ queryKey: ["assets"] });
      queryClient.invalidateQueries({ queryKey: ["launch-control"] });
      announce(
        `${updated.code} has met ${updated.gates_met} readiness gates.`,
      );
    },
    onError: (err) => announce((err as Error).message, "danger"),
  });

  const assets = useMemo(() => assetsQuery.data ?? [], [assetsQuery.data]);
  const gates = gatesQuery.data ?? [];

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return assets.filter((a) => {
      if (statusFilter !== "all" && a.status !== statusFilter) return false;
      if (!q) return true;
      return [a.code, a.name, a.zone, a.precinct, a.block_address]
        .filter(Boolean)
        .join(" ")
        .toLowerCase()
        .includes(q);
    });
  }, [assets, statusFilter, search]);

  if (assetsQuery.isLoading || launchQuery.isLoading || gatesQuery.isLoading) {
    return <LoadingSkeleton rows={4} />;
  }
  const queryError = assetsQuery.error ?? gatesQuery.error ?? launchQuery.error;
  if (queryError) {
    return (
      <ErrorState
        message={queryError.message}
        onRetry={() => void Promise.all([assetsQuery.refetch(), gatesQuery.refetch(), launchQuery.refetch()])}
      />
    );
  }

  const h = launchQuery.data?.headline;
  const readyCount = assets.filter(
    (a) => a.is_ready_to_launch && a.status !== "live",
  ).length;
  const liveCount = assets.filter((a) => a.status === "live").length;

  return (
    <div className="grid gap-5">
      <PageHead
        title="Deployment & Assets"
        subtitle="Site readiness and CB5 leader coverage."
        action={
          <OpsButton
            variant="secondary"
            onClick={() => navigate("/kopinity/events?tab=planner")}
          >
            Plan capacity
          </OpsButton>
        }
      />

      {h && (
        <div className="grid grid-cols-2 gap-2.5 lg:grid-cols-4">
          <MetricTile
            label="Deployment-ready"
            value={`${h.deployable} / ${h.deployable_target}`}
            detail="Core CB1–CB4 verified"
            danger={h.deployable === 0}
            onClick={() =>
              navigate("/kopinity/members?view=qualifications")
            }
          />
          <MetricTile
            label="Assets live"
            value={`${liveCount} / ${h.assets_target}`}
            detail={`${readyCount} ready to launch`}
            danger={liveCount === 0}
          />
          <MetricTile
            label="CB5 Team Leaders"
            value={`${h.cb5_leaders} / ${h.leader_duties_per_week}`}
            detail="Weekly duties (1 duty/leader assumption)"
            danger={h.cb5_leaders < h.leader_duties_per_week}
            onClick={() =>
              navigate("/kopinity/members?view=qualifications")
            }
          />
          <MetricTile
            label="Learner-seat deficit"
            value={Math.max(0, h.learner_seat_gap).toLocaleString()}
            detail="From locked calendar rules"
            danger={h.learner_seat_gap > 0}
            onClick={() => navigate("/kopinity/events?tab=planner")}
          />
        </div>
      )}

      <div className="grid gap-3">
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <FilterChipBar
            ariaLabel="Asset status filter"
            value={statusFilter}
            onChange={setStatusFilter}
            options={[
              { value: "all", label: "All assets", count: assets.length },
              {
                value: "not_started",
                label: "Not started",
                count: assets.filter((a) => a.status === "not_started").length,
              },
              {
                value: "preparing",
                label: "Preparing",
                count: assets.filter((a) => a.status === "preparing").length,
              },
              {
                value: "ready",
                label: "Ready",
                count: assets.filter((a) => a.status === "ready").length,
              },
              { value: "live", label: "Live", count: liveCount },
            ]}
          />
          <input
            type="search"
            aria-label="Search assets"
            className={`${opsInputClass} sm:max-w-[260px]`}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search A01, Boon Lay, address…"
          />
        </div>

        {filtered.length === 0 ? (
          <EmptyState title="No assets match that filter" />
        ) : (
          <div className="grid gap-3">
            {filtered.map((asset) => {
              const isExpanded = expandedId === asset.id;
              return (
                <SurfaceCard key={asset.id} className="grid gap-3">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <Chip tone="teal">{asset.code}</Chip>
                        <h3 className="text-[16px] font-bold text-ops-ink">
                          {asset.name}
                        </h3>
                      </div>
                      <p className="mt-0.5 text-xs text-ops-muted">
                        {[asset.zone, asset.precinct, asset.block_address]
                          .filter(Boolean)
                          .join(" · ") || "Site details pending confirmation"}
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      <Chip
                        tone={
                          asset.status === "live" || asset.is_ready_to_launch
                            ? "green"
                            : asset.gates_met > 0
                              ? "amber"
                              : "neutral"
                        }
                      >
                        {asset.status.replaceAll("_", " ")} · {asset.gates_met}
                        /12
                      </Chip>
                      <OpsButton
                        variant="secondary"
                        className="!min-h-[38px] !py-1 text-xs"
                        onClick={() =>
                          setExpandedId(isExpanded ? null : asset.id)
                        }
                      >
                        {isExpanded ? "Hide gates" : "Review gates"}
                      </OpsButton>
                    </div>
                  </div>

                  <ProgressBar
                    percent={gates.length > 0 ? (asset.gates_met / gates.length) * 100 : 0}
                    label={`${asset.code} readiness gates`}
                    tone={asset.is_ready_to_launch ? "success" : "accent"}
                  />

                  {!isExpanded && asset.blockers.length > 0 && (
                    <p className="text-xs text-ops-muted">
                      Open blockers ({asset.blockers.length}):{" "}
                      {asset.blockers.slice(0, 3).join(" · ")}
                      {asset.blockers.length > 3
                        ? ` + ${asset.blockers.length - 3} more`
                        : ""}
                    </p>
                  )}

                  {isExpanded && (
                    <div className="grid gap-2 border-t border-ops-line pt-3 sm:grid-cols-2 lg:grid-cols-3">
                      {gates.map((g) => {
                        const checked = Boolean(asset.gates?.[g.gate]);
                        return (
                          <label
                            key={g.gate}
                            className={`flex min-h-[44px] cursor-pointer items-center gap-2.5 rounded-[10px] border px-3 py-2 text-xs transition ${
                              checked
                                ? "border-[#a5d8bc] bg-[#e7f6ed] text-ops-ink"
                                : "border-ops-line bg-ops-page text-ops-muted hover:border-ops-accent"
                            }`}
                          >
                            <input
                              type="checkbox"
                              className="size-4 shrink-0 accent-ops-accent"
                              checked={checked}
                              disabled={toggleGate.isPending}
                              onChange={(e) =>
                                toggleGate.mutate({
                                  assetId: asset.id,
                                  gate: g.gate,
                                  value: e.target.checked,
                                })
                              }
                            />
                            <span className="font-medium">
                              {g.gate
                                .replaceAll("_", " ")
                                .replace(/^\w/, (c) => c.toUpperCase())}
                            </span>
                          </label>
                        );
                      })}
                    </div>
                  )}
                </SurfaceCard>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
