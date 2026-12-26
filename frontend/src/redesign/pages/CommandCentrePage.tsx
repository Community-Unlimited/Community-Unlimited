/**
 * Action-first Command Centre (/kopinity).
 *
 * Mirrors the mobile prototype hierarchy (4 interactive KPI tiles -> Requires
 * attention -> Upcoming sessions -> Training progression & Deployment summary)
 * and scales into a 2-column operational workspace on desktop.
 */

import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { get, post } from "../../api/client";
import type {
  ActionTask,
  FeedbackQueueResponse,
  Finding,
  LaunchControl,
  PendingQualification,
  PipelineSummary,
  ScheduledEvent,
  WhatsAppAdminStatus,
} from "../../api/types";
import { OpsIcon, type OpsIconName } from "../icons";
import {
  Chip,
  EmptyState,
  ErrorState,
  LoadingSkeleton,
  MetricTile,
  OpsButton,
  PageHead,
  ProgressBar,
  RowItem,
  SectionHead,
  SurfaceCard,
} from "../primitives";
import {
  formatSgtDateTime,
  formatSgtShortDate,
  formatSgtTimeRange,
  useToast,
} from "../utils";
import { AddMemberSheet } from "../components/AddMemberSheet";

const MILESTONES = [
  { date: "1 Oct 2026", label: "Training window starts" },
  { date: "31 Jan 2027", label: "Training window closes" },
  { date: "6–7 Feb 2027", label: "CNY 2027 — 300 target" },
  { date: "31 Mar 2027", label: "All 17 assets live" },
];

function findingDestination(code: string): {
  path: string;
  cta: string;
  icon: OpsIconName;
} {
  switch (code) {
    case "training_capacity":
      return {
        path: "/kopinity/events?tab=planner",
        cta: "Plan capacity",
        icon: "alert",
      };
    case "leader_coverage":
    case "ready_without_leaders":
    case "asset_rollout":
      return {
        path: "/kopinity/deployment",
        cta: "Review readiness",
        icon: "building",
      };
    case "deployable_progress":
      return {
        path: "/kopinity/members?view=qualifications",
        cta: "View pipeline",
        icon: "members",
      };
    case "class_over_capacity":
    case "holiday_conflict":
      return {
        path: "/kopinity/events",
        cta: "Open Academy",
        icon: "academy",
      };
    default:
      return {
        path: "/kopinity/tasks",
        cta: "View queue",
        icon: "alert",
      };
  }
}

export function CommandCentrePage() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { announce } = useToast();
  const [telemetryOpen, setTelemetryOpen] = useState(false);
  const [addMemberOpen, setAddMemberOpen] = useState(false);

  const launch = useQuery({
    queryKey: ["launch-control"],
    queryFn: () => get<LaunchControl>("/api/launch-control"),
  });
  const tasks = useQuery({
    queryKey: ["tasks", "open-count"],
    queryFn: () => get<ActionTask[]>("/api/tasks?workspace=kopinity"),
  });
  const feedback = useQuery({
    queryKey: ["feedback-queue"],
    queryFn: () => get<FeedbackQueueResponse>("/api/feedback"),
  });
  const upcomingEvents = useQuery({
    queryKey: ["events", "upcoming"],
    queryFn: () => get<ScheduledEvent[]>("/api/events?upcoming_only=true"),
  });
  const pipeline = useQuery({
    queryKey: ["pipeline"],
    queryFn: () => get<PipelineSummary>("/api/people-summary/pipeline"),
  });
  const pendingQuals = useQuery({
    queryKey: ["pending-quals"],
    queryFn: () => get<PendingQualification[]>("/api/qualifications/pending"),
  });
  const waStatus = useQuery({
    queryKey: ["whatsapp-status"],
    queryFn: () => get<WhatsAppAdminStatus>("/api/whatsapp/admin/status"),
    retry: false,
  });

  const createFindingTask = useMutation({
    mutationFn: (finding: Finding) =>
      post<ActionTask>("/api/tasks", {
        workspace: "kopinity",
        task_type: "readiness_blocker",
        source_type: "finding",
        source_id: finding.code,
        title: finding.title,
        description: finding.detail,
        priority: finding.severity === "red" ? "critical" : "high",
      }),
    onSuccess: (created) => {
      queryClient.invalidateQueries({ queryKey: ["tasks"] });
      announce(
        created.already_existed
          ? "An active task already exists — opening it in Action Queue."
          : "Task created in the shared Action Queue.",
      );
      navigate(`/kopinity/tasks?task=${created.id}`);
    },
    onError: (err) => announce((err as Error).message, "danger"),
  });

  if (launch.isLoading) {
    return <LoadingSkeleton rows={4} />;
  }

  if (launch.error || !launch.data) {
    return (
      <ErrorState
        message={
          (launch.error as Error)?.message ??
          "Could not load Command Centre operational data."
        }
        onRetry={() => void launch.refetch()}
      />
    );
  }

  const h = launch.data.headline;
  const openTasks = tasks.data ?? [];
  const unassignedCount = openTasks.filter((t) => t.owner_id === null).length;
  const keenCount = feedback.data?.summary.keen_count ?? 0;
  const requiredSeats = h.learner_seats_total + h.learner_seat_gap;
  const capacityPct =
    requiredSeats > 0
      ? Math.min(100, Math.round((h.learner_seats_total / requiredSeats) * 100))
      : 0;
  const deployablePct =
    h.deployable_target > 0
      ? Math.round((h.deployable / h.deployable_target) * 100)
      : 0;

  const waDisconnected =
    waStatus.data !== undefined &&
    waStatus.data.provider !== "fake" &&
    !waStatus.data.connected;

  const activeUpcoming = (upcomingEvents.data ?? [])
    .filter((ev) => ev.status !== "cancelled")
    .slice(0, 4);

  const pendingApprovalsCount = pendingQuals.data?.length ?? 0;
  const priorityFindings = launch.data.findings.filter(
    (f) => f.severity !== "green",
  );

  return (
    <div className="grid gap-5">
      <PageHead
        title="Command Centre"
        subtitle={`Kopinity · Refreshed ${formatSgtDateTime(launch.data.generated_at)} SGT`}
        action={
          <div className="flex items-center gap-2">
            <OpsButton
              variant="secondary"
              onClick={() => {
                void launch.refetch();
                void tasks.refetch();
                void upcomingEvents.refetch();
                void feedback.refetch();
              }}
              aria-label="Refresh operational data"
              className="!px-3"
            >
              <OpsIcon name="refresh" className="size-4" />
              <span className="hidden sm:inline">Refresh</span>
            </OpsButton>
            <OpsButton
              variant="secondary"
              onClick={() => setAddMemberOpen(true)}
            >
              + Add member
            </OpsButton>
          </div>
        }
      />

      {/* 4 Live Operational KPIs (2x2 mobile, 4-col desktop) */}
      <section aria-label="Key operational metrics">
        <div className="grid grid-cols-2 gap-2.5 lg:grid-cols-4 lg:gap-3.5">
          <MetricTile
            label="Deployment-ready"
            value={`${h.deployable} / ${h.deployable_target}`}
            detail={`${deployablePct}% qualified · ${h.registered} registered`}
            danger={h.deployable === 0}
            onClick={() => navigate("/kopinity/deployment")}
          />
          <MetricTile
            label="Training capacity"
            value={`${h.learner_seats_total.toLocaleString()} / ${requiredSeats.toLocaleString()}`}
            detail={
              h.learner_seat_gap > 0
                ? `${h.learner_seat_gap.toLocaleString()} learner-seats short`
                : "Sufficient learner-seats"
            }
            percent={capacityPct}
            danger={h.learner_seat_gap > 0}
            onClick={() => navigate("/kopinity/events?tab=planner")}
          />
          <MetricTile
            label="Open tasks"
            value={tasks.isSuccess ? String(openTasks.length) : "—"}
            detail={
              tasks.isError ? "Task count unavailable" : unassignedCount > 0
                ? `${unassignedCount} unassigned · Action queue`
                : "Shared action queue"
            }
            onClick={() => navigate("/kopinity/tasks")}
          />
          <MetricTile
            label="Priority follow-ups"
            value={feedback.isSuccess ? String(keenCount) : "—"}
            detail={
              feedback.isError ? "Feedback count unavailable" : pendingApprovalsCount > 0
                ? `${pendingApprovalsCount} approvals pending`
                : "Feedback contact opt-ins"
            }
            onClick={() => navigate("/kopinity/feedback")}
          />
        </div>
      </section>

      {/* Main 2-column operational split on desktop */}
      <div className="grid gap-5 lg:grid-cols-12">
        {/* Left column: Requires attention */}
        <section
          aria-label="Requires attention"
          className="grid content-start gap-2.5 lg:col-span-7"
        >
          <SectionHead
            title="Requires attention"
            action={
              <button
                type="button"
                onClick={() => navigate("/kopinity/tasks")}
                className="min-h-[40px] px-1 text-sm font-semibold text-ops-accent hover:underline"
              >
                All tasks ›
              </button>
            }
          />

          <SurfaceCard>
            {priorityFindings.length === 0 &&
            !waDisconnected &&
            keenCount === 0 &&
            pendingApprovalsCount === 0 ? (
              <p className="py-3 text-sm text-ops-muted">
                All Launch Control checks and operational queues are clear.
              </p>
            ) : (
              <div>
                {priorityFindings.map((finding) => {
                  const dest = findingDestination(finding.code);
                  return (
                    <div
                      key={finding.code}
                      className="border-t border-ops-line py-3 first:border-t-0 first:pt-0 last:pb-0"
                    >
                      <div className="flex items-start gap-3">
                        <div
                          className={`grid size-9 shrink-0 place-items-center rounded-[10px] ${
                            finding.severity === "red"
                              ? "bg-[#fceceb] text-ops-danger"
                              : "bg-[#fff1df] text-ops-warn"
                          }`}
                        >
                          <OpsIcon name={dest.icon} className="size-[19px]" />
                        </div>
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <h3 className="text-[15px] font-semibold leading-snug text-ops-ink">
                              {finding.title}
                            </h3>
                            <Chip
                              tone={finding.severity === "red" ? "red" : "amber"}
                            >
                              {finding.severity === "red" ? "Blocking" : "Watch"}
                            </Chip>
                          </div>
                          <p className="mt-1 text-[13px] leading-relaxed text-ops-muted">
                            {finding.detail}
                          </p>
                          <div className="mt-2 flex flex-wrap items-center gap-2">
                            <button
                              type="button"
                              onClick={() => navigate(dest.path)}
                              className="inline-flex min-h-[36px] items-center rounded-lg bg-ops-accent-soft px-2.5 py-1 text-xs font-semibold text-[#075f5d] hover:bg-[#cfece8]"
                            >
                              {dest.cta} ›
                            </button>
                            <button
                              type="button"
                              disabled={createFindingTask.isPending}
                              onClick={() => createFindingTask.mutate(finding)}
                              className="inline-flex min-h-[36px] items-center rounded-lg border border-ops-line bg-ops-panel px-2.5 py-1 text-xs font-semibold text-ops-ink hover:border-ops-accent"
                            >
                              + Track as task
                            </button>
                          </div>
                        </div>
                      </div>
                    </div>
                  );
                })}

                {waDisconnected && (
                  <RowItem
                    icon="chat"
                    iconTone="amber"
                    title="WhatsApp channel disconnected"
                    subtitle={`State: ${waStatus.data?.state ?? "disconnected"} · Automated invites unavailable`}
                    onClick={() => navigate("/kopinity/whatsapp")}
                  />
                )}

                {pendingApprovalsCount > 0 && (
                  <RowItem
                    icon="check"
                    iconTone="amber"
                    title={`${pendingApprovalsCount} qualification sign-off${
                      pendingApprovalsCount === 1 ? "" : "s"
                    } pending`}
                    subtitle="Completed modules awaiting authorized verification"
                    onClick={() =>
                      navigate("/kopinity/members?view=qualifications&tab=needs_approval")
                    }
                  />
                )}

                {keenCount > 0 && (
                  <RowItem
                    icon="tasks"
                    iconTone="teal"
                    title="Post-session priority follow-ups"
                    subtitle={`${keenCount} participant${
                      keenCount === 1 ? "" : "s"
                    } opted in for next-step contact`}
                    onClick={() => navigate("/kopinity/feedback")}
                  />
                )}
              </div>
            )}
          </SurfaceCard>
        </section>

        {/* Right column: Upcoming sessions */}
        <section
          aria-label="Upcoming sessions"
          className="grid content-start gap-2.5 lg:col-span-5"
        >
          <SectionHead
            title="Upcoming sessions"
            action={
              <button
                type="button"
                onClick={() => navigate("/kopinity/events")}
                className="min-h-[40px] px-1 text-sm font-semibold text-ops-accent hover:underline"
              >
                Calendar ›
              </button>
            }
          />

          {activeUpcoming.length === 0 ? (
            <EmptyState
              title="No upcoming sessions scheduled"
              detail="Schedule a CB training or community session in Academy."
              action={
                <OpsButton
                  variant="secondary"
                  onClick={() => navigate("/kopinity/events?new=1")}
                >
                  + Schedule session
                </OpsButton>
              }
            />
          ) : (
            <SurfaceCard>
              {activeUpcoming.map((ev) => (
                <RowItem
                  key={ev.id}
                  icon="academy"
                  iconTone={ev.seats_available === 0 ? "amber" : "teal"}
                  title={
                    ev.module_code ? `${ev.module_code} · ${ev.title}` : ev.title
                  }
                  subtitle={`${formatSgtShortDate(ev.starts_at)} · ${formatSgtTimeRange(
                    ev.starts_at,
                    ev.ends_at,
                  )} · ${ev.seats_available} seat${
                    ev.seats_available === 1 ? "" : "s"
                  } left · ${ev.acknowledged_yes} RSVP yes`}
                  onClick={() => navigate(`/kopinity/events?session=${ev.id}`)}
                />
              ))}
            </SurfaceCard>
          )}
        </section>
      </div>

      {/* Training progression & Deployment readiness summaries */}
      <div className="grid gap-5 lg:grid-cols-2">
        <SurfaceCard className="grid gap-3">
          <SectionHead
            title="Training progression (CB1–CB7)"
            action={
              <button
                type="button"
                onClick={() => navigate("/kopinity/members?view=qualifications")}
                className="min-h-[36px] text-xs font-semibold text-ops-accent hover:underline"
              >
                Open pipeline ›
              </button>
            }
          />
          <div className="grid grid-cols-4 gap-2 sm:grid-cols-7">
            {(["CB1", "CB2", "CB3", "CB4", "CB5", "CB6", "CB7"] as const).map(
              (code) => {
                const count = pipeline.data?.by_module[code] ?? 0;
                const isCore = ["CB1", "CB2", "CB3", "CB4"].includes(code);
                return (
                  <button
                    key={code}
                    type="button"
                    onClick={() =>
                      navigate(
                        isCore
                          ? `/kopinity/members?view=qualifications&missing=${code}`
                          : "/kopinity/members?view=qualifications",
                      )
                    }
                    className="grid gap-0.5 rounded-[10px] border border-ops-line bg-ops-page p-2.5 text-left transition hover:border-ops-accent"
                  >
                    <span className="text-[11px] font-bold text-ops-muted">
                      {code}
                    </span>
                    <span className="text-lg font-bold tabular-nums text-ops-ink">
                      {count}
                    </span>
                    <span className="text-[10px] text-ops-muted">
                      {isCore ? "verified" : "leader"}
                    </span>
                  </button>
                );
              },
            )}
          </div>
          {pipeline.data &&
            pipeline.data.missing_exactly_one_module.length > 0 && (
              <p className="text-xs text-ops-muted">
                <strong className="text-ops-ink">
                  {pipeline.data.missing_exactly_one_module.length} member(s)
                </strong>{" "}
                are missing only one core module to become deployment-ready.
              </p>
            )}
        </SurfaceCard>

        <SurfaceCard className="grid gap-3">
          <SectionHead
            title="Deployment readiness"
            action={
              <button
                type="button"
                onClick={() => navigate("/kopinity/deployment")}
                className="min-h-[36px] text-xs font-semibold text-ops-accent hover:underline"
              >
                17 assets ›
              </button>
            }
          />
          <div className="grid gap-3">
            <div className="grid gap-1">
              <div className="flex justify-between text-xs">
                <span className="font-medium text-ops-ink">
                  Assets live (target {h.assets_target})
                </span>
                <span className="font-bold tabular-nums text-ops-ink">
                  {h.assets_live} / {h.assets_target}
                </span>
              </div>
              <ProgressBar
                percent={
                  h.assets_target > 0
                    ? (h.assets_live / h.assets_target) * 100
                    : 0
                }
                label="Assets live"
              />
            </div>

            <div className="grid gap-1">
              <div className="flex justify-between text-xs">
                <span className="font-medium text-ops-ink">
                  CB5 team leaders vs weekly duties
                </span>
                <span className="font-bold tabular-nums text-ops-danger">
                  {h.cb5_leaders} / {h.leader_duties_per_week}
                </span>
              </div>
              <ProgressBar
                percent={
                  h.leader_duties_per_week > 0
                    ? (h.cb5_leaders / h.leader_duties_per_week) * 100
                    : 0
                }
                label="CB5 leader coverage"
                tone={h.cb5_leaders === 0 ? "danger" : "accent"}
              />
              <p className="text-[11px] text-ops-muted">
                Assumes 1 weekly team-leader duty per qualified CB5 volunteer
                across {h.assets_target} assets × 7 days.
              </p>
            </div>
          </div>
        </SurfaceCard>
      </div>

      {/* Expandable detailed telemetry (keeps primary view clean & calm) */}
      <SurfaceCard>
        <button
          type="button"
          onClick={() => setTelemetryOpen((v) => !v)}
          aria-expanded={telemetryOpen}
          className="flex min-h-[44px] w-full items-center justify-between gap-3 text-left"
        >
          <div>
            <p className="text-sm font-bold text-ops-ink">
              Launch Control milestones &amp; calendar telemetry
            </p>
            <p className="text-xs text-ops-muted">
              {h.training_slots} locked calendar slots ·{" "}
              {h.learner_seats_remaining} seats remaining · CNY 2027 rollout
              schedule
            </p>
          </div>
          <Chip tone="teal">{telemetryOpen ? "Hide" : "Expand"}</Chip>
        </button>

        {telemetryOpen && (
          <div className="mt-3 grid gap-3 border-t border-ops-line pt-3.5 sm:grid-cols-2 lg:grid-cols-4">
            {MILESTONES.map((m) => (
              <div
                key={m.date}
                className="rounded-[10px] border border-ops-line bg-ops-page p-3"
              >
                <p className="text-sm font-bold text-ops-accent">{m.date}</p>
                <p className="mt-0.5 text-xs text-ops-muted">{m.label}</p>
              </div>
            ))}
          </div>
        )}
      </SurfaceCard>

      <AddMemberSheet
        open={addMemberOpen}
        onClose={() => setAddMemberOpen(false)}
      />
    </div>
  );
}
