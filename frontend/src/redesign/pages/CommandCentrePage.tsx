/**
 * Simple, uncluttered Command Centre (/kopinity).
 *
 * Focuses on the essential operational overview:
 *  - Next upcoming session (date, time, venue, enrolment)
 *  - Total registered users
 *  - Compact list of additional upcoming sessions when scheduled
 */

import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { get } from "../../api/client";
import type { PipelineSummary, ScheduledEvent } from "../../api/types";
import { OpsIcon } from "../icons";
import {
  Chip,
  ErrorState,
  LabelPair,
  OpsButton,
  PageHead,
  RowItem,
  SectionHead,
  SurfaceCard,
} from "../primitives";
import { formatSgtTimeRange } from "../utils";
import { AddMemberSheet } from "../components/AddMemberSheet";

function formatSessionDate(iso: string): string {
  return new Date(iso).toLocaleDateString("en-SG", {
    weekday: "short",
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "Asia/Singapore",
  });
}

function formatRowTitle(ev: ScheduledEvent): string {
  if (
    ev.module_code &&
    !ev.title.toUpperCase().startsWith(ev.module_code.toUpperCase())
  ) {
    return `${ev.module_code} · ${ev.title}`;
  }
  return ev.title;
}

export function CommandCentrePage() {
  const navigate = useNavigate();
  const [addMemberOpen, setAddMemberOpen] = useState(false);

  const upcomingEvents = useQuery({
    queryKey: ["events", "upcoming"],
    queryFn: () => get<ScheduledEvent[]>("/api/events?upcoming_only=true"),
  });

  const pipeline = useQuery({
    queryKey: ["pipeline"],
    queryFn: () => get<PipelineSummary>("/api/people-summary/pipeline"),
  });

  const activeUpcoming = (upcomingEvents.data ?? []).filter(
    (ev) => ev.status !== "cancelled" && ev.status !== "completed",
  );
  const nextSession = activeUpcoming[0] ?? null;
  const laterSessions = activeUpcoming.slice(1, 4);
  const registeredCount = pipeline.data?.registered ?? 0;

  const isRefreshing = upcomingEvents.isFetching || pipeline.isFetching;

  return (
    <div className="grid gap-5">
      <PageHead
        title="Command Centre"
        subtitle="Kopinity overview"
        action={
          <OpsButton
            variant="secondary"
            disabled={isRefreshing}
            onClick={() => {
              void upcomingEvents.refetch();
              void pipeline.refetch();
            }}
            aria-label="Refresh overview"
            className="!px-3"
          >
            <OpsIcon name="refresh" className="size-4" />
            <span className="hidden sm:inline">Refresh</span>
          </OpsButton>
        }
      />

      <div className="grid gap-4 lg:grid-cols-12">
        {/* Next session */}
        <section aria-label="Next session" className="lg:col-span-7">
          <SurfaceCard className="flex h-full flex-col justify-between gap-4 p-5">
            <div className="grid gap-3.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-semibold uppercase tracking-[0.06em] text-ops-muted">
                  Next session
                </span>
                {nextSession && (
                  <div className="flex flex-wrap items-center gap-1.5">
                    {nextSession.module_code && (
                      <Chip tone="teal">{nextSession.module_code}</Chip>
                    )}
                    {nextSession.status === "draft" ? (
                      <Chip tone="neutral">Draft</Chip>
                    ) : nextSession.seats_available === 0 ? (
                      <Chip tone="amber">Full</Chip>
                    ) : (
                      <Chip tone="green">
                        {nextSession.seats_available} seat
                        {nextSession.seats_available === 1 ? "" : "s"} left
                      </Chip>
                    )}
                  </div>
                )}
              </div>

              {upcomingEvents.isLoading ? (
                <div
                  role="status"
                  aria-label="Loading next session"
                  className="grid gap-2.5 py-2"
                >
                  <div className="h-7 w-2/3 animate-pulse rounded-lg bg-[#e6ecec]" />
                  <div className="h-4 w-full animate-pulse rounded bg-[#edf2f2]" />
                  <div className="h-4 w-5/6 animate-pulse rounded bg-[#edf2f2]" />
                  <div className="h-4 w-3/4 animate-pulse rounded bg-[#edf2f2]" />
                </div>
              ) : upcomingEvents.error ? (
                <ErrorState
                  message={
                    (upcomingEvents.error as Error).message ||
                    "Could not load upcoming sessions."
                  }
                  onRetry={() => void upcomingEvents.refetch()}
                />
              ) : !nextSession ? (
                <div className="grid gap-1.5 py-3">
                  <p className="text-base font-semibold text-ops-ink">
                    No upcoming session scheduled
                  </p>
                  <p className="text-sm text-ops-muted">
                    Schedule a session in Academy to see it here.
                  </p>
                </div>
              ) : (
                <>
                  <h2 className="text-[20px] font-bold leading-snug tracking-[-0.015em] text-ops-ink sm:text-[22px]">
                    {nextSession.title}
                  </h2>
                  <div>
                    <LabelPair
                      label="Date"
                      value={formatSessionDate(nextSession.starts_at)}
                    />
                    <LabelPair
                      label="Time"
                      value={`${formatSgtTimeRange(
                        nextSession.starts_at,
                        nextSession.ends_at,
                      )} SGT`}
                    />
                    <LabelPair
                      label="Venue"
                      value={nextSession.venue || "TBC"}
                    />
                    <LabelPair
                      label="Enrolled"
                      value={
                        <span className="tabular-nums">
                          {nextSession.seats_taken} / {nextSession.capacity}
                          {nextSession.acknowledged_yes > 0
                            ? ` · ${nextSession.acknowledged_yes} confirmed`
                            : ""}
                        </span>
                      }
                    />
                  </div>
                </>
              )}
            </div>

            {!upcomingEvents.isLoading && !upcomingEvents.error && (
              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-ops-line pt-3">
                {nextSession ? (
                  <>
                    <OpsButton
                      variant="primary"
                      onClick={() =>
                        navigate(`/kopinity/events?session=${nextSession.id}`)
                      }
                    >
                      Open session
                    </OpsButton>
                    <button
                      type="button"
                      onClick={() => navigate("/kopinity/events")}
                      className="inline-flex min-h-[44px] items-center px-2 text-sm font-semibold text-ops-accent hover:underline"
                    >
                      All sessions ›
                    </button>
                  </>
                ) : (
                  <OpsButton
                    variant="secondary"
                    onClick={() => navigate("/kopinity/events?new=1")}
                  >
                    + Schedule session
                  </OpsButton>
                )}
              </div>
            )}
          </SurfaceCard>
        </section>

        {/* Registered users */}
        <section aria-label="Registered users" className="lg:col-span-5">
          <SurfaceCard className="flex h-full flex-col justify-between gap-4 p-5">
            <div className="grid gap-4">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold uppercase tracking-[0.06em] text-ops-muted">
                  Registered users
                </span>
                <span className="grid size-9 shrink-0 place-items-center rounded-[10px] bg-[#e7f2f1] text-ops-accent">
                  <OpsIcon name="members" className="size-[19px]" />
                </span>
              </div>

              {pipeline.isLoading ? (
                <div
                  role="status"
                  aria-label="Loading registered users count"
                  className="grid gap-2 py-2"
                >
                  <div className="h-12 w-24 animate-pulse rounded-lg bg-[#e6ecec]" />
                  <div className="h-4 w-44 animate-pulse rounded bg-[#edf2f2]" />
                </div>
              ) : pipeline.error ? (
                <ErrorState
                  message={
                    (pipeline.error as Error).message ||
                    "Could not load registered users count."
                  }
                  onRetry={() => void pipeline.refetch()}
                />
              ) : (
                <div className="grid gap-1.5 py-1">
                  <p className="text-[44px] font-bold leading-none tracking-[-0.04em] tabular-nums text-ops-ink sm:text-[52px]">
                    {registeredCount.toLocaleString()}
                  </p>
                  <p className="text-sm text-ops-muted">
                    Total registered{" "}
                    {registeredCount === 1 ? "member" : "members"}
                  </p>
                </div>
              )}
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-ops-line pt-3">
              <OpsButton
                variant="secondary"
                onClick={() => navigate("/kopinity/members")}
              >
                View members
              </OpsButton>
              <OpsButton
                variant="quiet"
                onClick={() => setAddMemberOpen(true)}
              >
                + Add member
              </OpsButton>
            </div>
          </SurfaceCard>
        </section>
      </div>

      {/* Additional upcoming sessions (only shown when more than one is scheduled) */}
      {laterSessions.length > 0 && (
        <section aria-label="Also coming up" className="grid gap-2.5">
          <SectionHead
            title="Also coming up"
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
          <SurfaceCard>
            {laterSessions.map((ev) => (
              <RowItem
                key={ev.id}
                icon="academy"
                iconTone={ev.seats_available === 0 ? "amber" : "teal"}
                title={formatRowTitle(ev)}
                subtitle={`${formatSessionDate(ev.starts_at)} · ${formatSgtTimeRange(
                  ev.starts_at,
                  ev.ends_at,
                )} · ${ev.seats_taken}/${ev.capacity} enrolled`}
                onClick={() => navigate(`/kopinity/events?session=${ev.id}`)}
              />
            ))}
          </SurfaceCard>
        </section>
      )}

      <AddMemberSheet
        open={addMemberOpen}
        onClose={() => setAddMemberOpen(false)}
      />
    </div>
  );
}
