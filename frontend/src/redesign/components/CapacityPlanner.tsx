/**
 * Isolated What-If Capacity Planner (Spec 6.5).
 *
 * Pure read-only simulator seeded from authoritative Launch Control & scheduled
 * event data. Never writes to the production calendar.
 */

import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { get } from "../../api/client";
import type {
  LaunchControl,
  Module,
  PipelineSummary,
  ProgrammeConfig,
  ScheduledEvent,
} from "../../api/types";
import {
  Chip,
  ErrorState,
  LoadingSkeleton,
  MetricTile,
  OpsButton,
  ProgressBar,
  SectionHead,
  SurfaceCard,
} from "../primitives";
import { opsInputClass } from "../utils";

export function CapacityPlanner() {
  const launchQuery = useQuery({
    queryKey: ["launch-control"],
    queryFn: () => get<LaunchControl>("/api/launch-control"),
  });
  const eventsQuery = useQuery({
    queryKey: ["events"],
    queryFn: () => get<ScheduledEvent[]>("/api/events?limit=1000"),
  });
  const pipelineQuery = useQuery({
    queryKey: ["pipeline"],
    queryFn: () => get<PipelineSummary>("/api/people-summary/pipeline"),
  });

  const configQuery = useQuery({
    queryKey: ["admin-config"],
    queryFn: () => get<ProgrammeConfig>("/api/admin/config"),
  });
  const modulesQuery = useQuery({
    queryKey: ["modules"],
    queryFn: () => get<Module[]>("/api/modules"),
  });

  const defaultTarget = configQuery.data?.target_deployable_people ?? 0;
  const defaultSlots = launchQuery.data?.headline.training_slots ?? 0;
  const defaultSeats = configQuery.data?.max_class_size ?? 1;
  const defaultModules = configQuery.data?.modules_required_for_deployment ?? 1;

  const [target, setTarget] = useState<number | null>(null);
  const [slots, setSlots] = useState<number | null>(null);
  const [seats, setSeats] = useState<number | null>(null);
  const [modulesCount, setModulesCount] = useState<number | null>(null);
  const [attendanceRate, setAttendanceRate] = useState<number>(100);
  const [usePerModule, setUsePerModule] = useState<boolean>(false);
  const [perModuleSlots, setPerModuleSlots] = useState<Record<string, number>>({});

  const effectiveTarget = target ?? defaultTarget;
  const effectiveSeats = Math.max(1, seats ?? defaultSeats);
  const effectiveModules = modulesCount ?? defaultModules;
  const moduleCodes = (modulesQuery.data ?? []).map((module) => module.code);
  const scenarioModules = moduleCodes.slice(0, effectiveModules);

  const scheduledByModule = useMemo(() => {
    const map: Record<string, { sessions: number; seats: number }> = {};
    for (const ev of eventsQuery.data ?? []) {
      if (
        ev.kind === "training" &&
        ev.status !== "cancelled" &&
        ev.module_code
      ) {
        const totals = (map[ev.module_code] ??= { sessions: 0, seats: 0 });
        totals.sessions += 1;
        totals.seats += ev.capacity;
      }
    }
    return map;
  }, [eventsQuery.data]);

  const moduleSlots = (code: string) =>
    perModuleSlots[code] ?? scheduledByModule[code]?.sessions ?? 0;
  const effectiveSlots = usePerModule
    ? scenarioModules.reduce((sum, code) => sum + moduleSlots(code), 0)
    : slots ?? defaultSlots;
  const effectiveSeatsPerSession =
    (effectiveSeats * Math.max(10, Math.min(100, attendanceRate))) / 100;

  const requiredSeats = effectiveTarget * effectiveModules;
  const availableSeats = Math.round(effectiveSlots * effectiveSeatsPerSession);
  const shortfall = Math.max(0, requiredSeats - availableSeats);
  const additionalSessions =
    effectiveSeatsPerSession > 0
      ? Math.ceil(shortfall / effectiveSeatsPerSession)
      : 0;
  const aggregateUpperBound = Math.floor(availableSeats / effectiveModules);

  const perModuleAvailable = scenarioModules.map(
    (code) => ({
      code,
      simSeats: Math.floor(
        (usePerModule
          ? moduleSlots(code)
          : effectiveSlots / effectiveModules) * effectiveSeatsPerSession,
      ),
      scheduledSeats: scheduledByModule[code]?.seats ?? 0,
      scheduledSessions: scheduledByModule[code]?.sessions ?? 0,
      alreadyVerified: pipelineQuery.data?.by_module[code] ?? 0,
    }),
  );

  const bottleneck = usePerModule
    ? perModuleAvailable.reduce<(typeof perModuleAvailable)[number] | null>(
        (min, row) => (!min || row.simSeats < min.simSeats ? row : min),
        null,
      )
    : null;
  const theoreticalMaxCompleters = Math.min(
    effectiveTarget,
    aggregateUpperBound,
    bottleneck?.simSeats ?? aggregateUpperBound,
  );

  const resetDefaults = () => {
    setTarget(null);
    setSlots(null);
    setSeats(null);
    setModulesCount(null);
    setAttendanceRate(100);
    setUsePerModule(false);
    setPerModuleSlots({});
  };

  const queries = [launchQuery, eventsQuery, pipelineQuery, configQuery, modulesQuery];
  if (queries.some((query) => query.isError)) {
    return (
      <ErrorState
        message="Could not load programme capacity and training data."
        onRetry={() => void Promise.all(queries.map((query) => query.refetch()))}
      />
    );
  }
  if (queries.some((query) => query.isPending)) return <LoadingSkeleton />;

  return (
    <div className="grid gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-[12px] border border-ops-line bg-[#eaf1f0] px-3.5 py-2.5 text-xs text-ops-muted">
        <span>
          <strong>Read-only what-if simulator:</strong> adjusting inputs never
          modifies the production calendar or real enrolments.
        </span>
        <button
          type="button"
          onClick={resetDefaults}
          className="font-semibold text-ops-accent hover:underline"
        >
          Reset to live defaults
        </button>
      </div>

      <div className="grid gap-4 lg:grid-cols-12">
        {/* Controls panel */}
        <SurfaceCard className="grid content-start gap-3.5 lg:col-span-5">
          <SectionHead title="Scenario inputs" />

          <label className="grid gap-1 text-[13px] font-semibold text-ops-ink">
            Target volunteers
            <input
              type="number"
              min={1}
              max={10000}
              className={opsInputClass}
              value={effectiveTarget}
              onChange={(e) =>
                setTarget(Math.max(1, Number(e.target.value) || 1))
              }
            />
          </label>

          <div className="grid grid-cols-2 gap-3">
            <label className="grid gap-1 text-[13px] font-semibold text-ops-ink">
              Mandatory modules
              <input
                type="number"
                min={1}
                max={moduleCodes.length}
                className={opsInputClass}
                value={effectiveModules}
                onChange={(e) =>
                  setModulesCount(
                    Math.max(1, Math.min(moduleCodes.length, Number(e.target.value) || 1)),
                  )
                }
              />
            </label>
            <label className="grid gap-1 text-[13px] font-semibold text-ops-ink">
              Seats per session
              <input
                type="number"
                min={1}
                max={500}
                className={opsInputClass}
                value={effectiveSeats}
                onChange={(e) =>
                  setSeats(Math.max(1, Number(e.target.value) || 1))
                }
              />
            </label>
          </div>

          {!usePerModule && (
            <label className="grid gap-1 text-[13px] font-semibold text-ops-ink">
              Training sessions (slots)
              <input
                type="number"
                min={0}
                max={10000}
                className={opsInputClass}
                value={effectiveSlots}
                onChange={(e) =>
                  setSlots(Math.max(0, Number(e.target.value) || 0))
                }
              />
            </label>
          )}

          <label className="grid gap-1 text-[13px] font-semibold text-ops-ink">
            <span className="flex justify-between">
              <span>Expected attendance rate (assumption)</span>
              <span className="tabular-nums text-ops-accent">
                {attendanceRate}%
              </span>
            </span>
            <input
              type="range"
              min={50}
              max={100}
              step={5}
              className="w-full accent-ops-accent"
              value={attendanceRate}
              onChange={(e) => setAttendanceRate(Number(e.target.value))}
            />
          </label>

          <label className="flex min-h-[40px] items-center gap-2 text-xs font-semibold text-ops-ink">
            <input
              type="checkbox"
              className="size-4 accent-ops-accent"
              checked={usePerModule}
              onChange={(e) => setUsePerModule(e.target.checked)}
            />
            Specify per-module session counts (bottleneck check)
          </label>

          {usePerModule && (
            <div className="grid grid-cols-2 gap-2.5 rounded-[10px] border border-ops-line bg-ops-page p-3">
              {scenarioModules.map((code) => (
                <label
                  key={code}
                  className="grid gap-1 text-xs font-semibold text-ops-ink"
                >
                  {code} sessions
                  <input
                    type="number"
                    min={0}
                    max={500}
                    className={`${opsInputClass} !min-h-[40px] !py-1.5`}
                    value={moduleSlots(code)}
                    onChange={(e) =>
                      setPerModuleSlots((prev) => ({
                        ...prev,
                        [code]: Math.max(0, Number(e.target.value) || 0),
                      }))
                    }
                  />
                </label>
              ))}
            </div>
          )}

          {/* Preset comparison quick buttons */}
          <div className="grid gap-1.5 border-t border-ops-line pt-3">
            <span className="text-[11px] font-bold uppercase tracking-wider text-ops-muted">
              Quick comparison scenarios
            </span>
            <div className="flex flex-wrap gap-1.5">
              <OpsButton
                variant="secondary"
                className="!min-h-[36px] !px-2.5 !py-1 text-xs"
                onClick={resetDefaults}
              >
                Programme plan ({defaultSlots} × {defaultSeats})
              </OpsButton>
              <OpsButton
                variant="secondary"
                className="!min-h-[36px] !px-2.5 !py-1 text-xs"
                onClick={() => {
                  setUsePerModule(false);
                  setSlots(defaultSlots);
                  setSeats(defaultSeats * 2);
                }}
              >
                Double seats per slot
              </OpsButton>
              <OpsButton
                variant="secondary"
                className="!min-h-[36px] !px-2.5 !py-1 text-xs"
                onClick={() => {
                  setUsePerModule(false);
                  setSlots(defaultSlots + Math.ceil(defaultSlots / 2));
                  setSeats(defaultSeats);
                }}
              >
                50% more slots
              </OpsButton>
            </div>
          </div>
        </SurfaceCard>

        {/* Derived Outputs */}
        <div className="grid content-start gap-4 lg:col-span-7">
          <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-2">
            <MetricTile
              label="Required learner-seats"
              value={requiredSeats.toLocaleString()}
              detail={`${effectiveTarget.toLocaleString()} target × ${effectiveModules} modules`}
            />
            <MetricTile
              label="Available learner-seats"
              value={availableSeats.toLocaleString()}
              detail={`${effectiveSlots} sessions × ${effectiveSeats} seats${
                attendanceRate < 100 ? ` @ ${attendanceRate}%` : ""
              }`}
              percent={
                requiredSeats > 0
                  ? Math.min(100, (availableSeats / requiredSeats) * 100)
                  : 100
              }
            />
            <MetricTile
              label="Seat shortfall"
              value={shortfall.toLocaleString()}
              detail={
                shortfall > 0
                  ? `${additionalSessions.toLocaleString()} additional session(s) needed`
                  : "Target capacity covered"
              }
              danger={shortfall > 0}
            />
            <MetricTile
              label={
                usePerModule
                  ? "Theoretical max completers"
                  : "Aggregate upper bound (optimistic)"
              }
              value={theoreticalMaxCompleters.toLocaleString()}
              detail={
                usePerModule && bottleneck
                  ? `Constrained by ${bottleneck.code} (${bottleneck.simSeats} seats)`
                  : "Optimistic estimate without a per-module constraint"
              }
              danger={theoreticalMaxCompleters < effectiveTarget}
            />
          </div>

          {/* Per-Module Required vs Available Breakdown */}
          <SurfaceCard className="grid gap-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-[15px] font-bold text-ops-ink">
                Per-module capacity vs scheduled &amp; verified progress
              </h3>
              <Chip tone={usePerModule ? "teal" : "amber"}>
                {usePerModule ? "Per-module constrained" : "Even-split assumption"}
              </Chip>
            </div>

            <div className="grid gap-3">
              {perModuleAvailable.map((row) => {
                const forwardNeed = Math.max(
                  0,
                  effectiveTarget - row.alreadyVerified,
                );
                const pct =
                  forwardNeed > 0
                    ? Math.min(100, (row.simSeats / forwardNeed) * 100)
                    : 100;
                const short = Math.max(0, forwardNeed - row.simSeats);
                return (
                  <div key={row.code} className="grid gap-1">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                      <span className="font-bold text-ops-ink">
                        {row.code}{" "}
                        <span className="font-normal text-ops-muted">
                          ({row.alreadyVerified} already verified ·{" "}
                          {row.scheduledSessions} real session
                          {row.scheduledSessions === 1 ? "" : "s"} ·{" "}
                          {row.scheduledSeats} scheduled seats)
                        </span>
                      </span>
                      <span
                        className={`font-semibold tabular-nums ${
                          short > 0 ? "text-ops-danger" : "text-ops-success"
                        }`}
                      >
                        {row.simSeats} sim / {forwardNeed} needed
                      </span>
                    </div>
                    <ProgressBar
                      percent={pct}
                      label={`${row.code} capacity`}
                      tone={short > 0 ? "danger" : "success"}
                    />
                  </div>
                );
              })}
            </div>

            <p className="text-xs leading-relaxed text-ops-muted">
              Theoretical upper bound only. Actual completion also depends on
              chronological prerequisites, instructor &amp; venue availability,
              repeat attendance, and member schedule matching.
            </p>
          </SurfaceCard>
        </div>
      </div>
    </div>
  );
}
