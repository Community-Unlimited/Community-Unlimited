/**
 * Programme / Workspace Hub (/).
 * Shows active Kopinity workspace with live headline metrics alongside
 * isolated upcoming Fitness workspace.
 */

import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { get } from "../../api/client";
import type { LaunchControl, PipelineSummary } from "../../api/types";
import kopinityLogo from "../../assets/kopinity-logo.png";
import { OpsIcon } from "../icons";
import { Chip, PageHead, SurfaceCard } from "../primitives";

export function WorkspaceHub() {
  const launch = useQuery({
    queryKey: ["launch-control"],
    queryFn: () => get<LaunchControl>("/api/launch-control"),
  });
  const pipeline = useQuery({
    queryKey: ["pipeline"],
    queryFn: () => get<PipelineSummary>("/api/people-summary/pipeline"),
  });

  const h = launch.data?.headline;
  const byBadge = pipeline.data?.by_badge ?? pipeline.data?.by_rank;
  const awardedCount =
    (byBadge?.green ?? 0) +
    (byBadge?.gold ?? 0) +
    (byBadge?.platinum ?? 0) +
    (byBadge?.black ?? 0) +
    (byBadge?.purple ?? 0);

  return (
    <div className="grid gap-5">
      <PageHead
        title="Workspaces"
        subtitle="Select a Community Unlimited programme workspace."
      />

      <div className="grid gap-4 md:grid-cols-2">
        <Link
          to="/kopinity"
          className="group flex flex-col justify-between rounded-[14px] border border-ops-line bg-ops-panel p-5 transition hover:border-ops-accent hover:shadow-sm"
        >
          <div className="grid gap-4">
            <div className="flex items-center justify-between gap-2">
              <Chip tone="green">Active programme</Chip>
              {h && h.red_findings > 0 && (
                <Chip tone="red">{h.red_findings} blockers</Chip>
              )}
            </div>

            <div className="flex min-h-[100px] items-center justify-center rounded-[12px] border border-ops-line bg-ops-page px-6 py-5">
              <img
                src={kopinityLogo}
                alt="Kopinity by Community Unlimited"
                className="max-h-[60px] w-auto object-contain"
              />
            </div>

            <div>
              <h2 className="text-xl font-bold text-ops-ink">Kopinity</h2>
              <p className="mt-1 text-sm text-ops-muted">
                Community Barista training, recognition badges, Academy
                scheduling, WhatsApp outreach, and site readiness.
              </p>
            </div>

            {h && (
              <div className="grid grid-cols-3 gap-2 rounded-[10px] border border-ops-line bg-ops-page p-3 text-center">
                <div>
                  <p className="text-[11px] font-medium text-ops-muted">
                    Members
                  </p>
                  <p className="text-lg font-bold tabular-nums text-ops-ink">
                    {h.registered}
                  </p>
                </div>
                <div>
                  <p className="text-[11px] font-medium text-ops-muted">
                    Ready
                  </p>
                  <p className="text-lg font-bold tabular-nums text-ops-ink">
                    {h.deployable}/{h.deployable_target}
                  </p>
                </div>
                <div>
                  <p className="text-[11px] font-medium text-ops-muted">
                    Badges
                  </p>
                  <p className="text-lg font-bold tabular-nums text-ops-ink">
                    {awardedCount}
                  </p>
                </div>
              </div>
            )}
          </div>

          <div className="mt-5 flex items-center justify-between border-t border-ops-line pt-3.5 text-sm font-semibold text-ops-accent">
            <span>Open Kopinity Command Centre</span>
            <OpsIcon
              name="right"
              className="size-4 transition-transform group-hover:translate-x-0.5"
            />
          </div>
        </Link>

        <SurfaceCard className="flex flex-col justify-between p-5">
          <div className="grid gap-4">
            <div className="flex items-center justify-between gap-2">
              <Chip tone="amber">Coming soon</Chip>
              <span className="text-xs font-medium text-ops-muted">
                Workspace isolated
              </span>
            </div>

            <div className="flex min-h-[100px] flex-col items-center justify-center gap-2 rounded-[12px] border border-dashed border-ops-line bg-ops-page px-6 py-5 text-ops-muted">
              <OpsIcon name="building" className="size-8 text-ops-accent/70" />
              <span className="text-xs font-semibold uppercase tracking-wider">
                Not yet activated
              </span>
            </div>

            <div>
              <h2 className="text-xl font-bold text-ops-ink">Fitness</h2>
              <p className="mt-1 text-sm text-ops-muted">
                Community workout programme workspace. Isolated from Kopinity
                data and enabled once programme rules are configured.
              </p>
            </div>
          </div>

          <div className="mt-5 flex items-center justify-between border-t border-ops-line pt-3.5">
            <Link
              to="/fitness"
              className="inline-flex min-h-[40px] items-center gap-1 text-sm font-semibold text-ops-muted hover:text-ops-accent"
            >
              View workspace status ›
            </Link>
          </div>
        </SurfaceCard>
      </div>
    </div>
  );
}
