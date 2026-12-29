/**
 * Academy & Events (/kopinity/events).
 *
 * Combines Week Calendar strip (matching mobile prototype) & List view,
 * Upcoming/Past reconciliation filter, Session Detail drawer (roster, eligible
 * enrolment + bulk enrol, waitlist review/promotion, attendance marking,
 * safe WhatsApp invite review and session edits or cancellations,
 * shareable 2-min feedback link), and the isolated Capacity Planner.
 */

import { useMemo, useState } from "react";
import { useLocation, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { get, patch, post } from "../../api/client";
import type {
  BulkEnrollResult,
  Enrollment,
  InvitePreview,
  Module,
  Person,
  ScheduledEvent,
} from "../../api/types";
import { formatWhatsAppProvider } from "../../utils/whatsapp";
import { OpsIcon } from "../icons";
import {
  Chip,
  EmptyState,
  ErrorState,
  FilterChipBar,
  LabelPair,
  LoadingSkeleton,
  OpsButton,
  PageHead,
  ProgressBar,
  ResponsiveSheet,
  SectionHead,
  SurfaceCard,
} from "../primitives";
import {
  formatSgtDateTime,
  formatSgtTimeRange,
  opsInputClass,
  toSgtDateKey,
  toSgtInputValue,
  useToast,
} from "../utils";
import { CapacityPlanner } from "../components/CapacityPlanner";

const toSgtIso = (local: string) => `${local}:00+08:00`;

function addDays(dateKey: string, delta: number): string {
  const [y, m, d] = dateKey.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + delta));
  return dt.toISOString().slice(0, 10);
}

function getMondayOfWeek(dateKey: string): string {
  const [y, m, d] = dateKey.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  const day = dt.getUTCDay(); // 0=Sun..6=Sat
  const diff = day === 0 ? -6 : 1 - day;
  dt.setUTCDate(dt.getUTCDate() + diff);
  return dt.toISOString().slice(0, 10);
}

function formatWeekLabel(mondayKey: string): string {
  const sunKey = addDays(mondayKey, 6);
  const fmt = (k: string) =>
    new Date(`${k}T00:00:00+08:00`).toLocaleDateString("en-SG", {
      day: "numeric",
      month: "short",
      year: "numeric",
      timeZone: "Asia/Singapore",
    });
  return `${fmt(mondayKey).replace(/ \d{4}$/, "")} – ${fmt(sunKey)}`;
}

const WEEKDAY_SHORT = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

export function AcademyPage() {
  const navigate = useNavigate();
  const location = useLocation();
  const { eventId: routeEventId } = useParams<{ eventId?: string }>();
  const [searchParams, setSearchParams] = useSearchParams();
  const queryClient = useQueryClient();
  const { announce } = useToast();

  const activeTab =
    searchParams.get("tab") === "planner" ? "planner" : "schedule";
  const viewMode = searchParams.get("view") === "list" ? "list" : "week";
  const scope = searchParams.get("scope");
  const timeScope = scope === "past" || scope === "all" ? scope : "upcoming";
  const sessionKind = searchParams.get("kind");
  const kindFilter = sessionKind === "training" || sessionKind === "community" ||
    sessionKind === "briefing" ? sessionKind : "all";
  const search = searchParams.get("q") ?? "";
  function setScheduleParam(key: string, value: string) {
    setSearchParams((params) => {
      const next = new URLSearchParams(params);
      if (value) next.set(key, value);
      else next.delete(key);
      return next;
    }, { replace: true });
  }
  const setViewMode = (value: string) => setScheduleParam("view", value);
  const setTimeScope = (value: string) => setScheduleParam("scope", value);
  const setKindFilter = (value: string) => setScheduleParam("kind", value);

  const [nowMs] = useState(() => Date.now());
  const todayKey = useMemo(
    () => toSgtDateKey(new Date(nowMs).toISOString()),
    [nowMs],
  );
  const rawDay = searchParams.get("date");
  const pickedDayKey = rawDay && /^\d{4}-\d{2}-\d{2}$/.test(rawDay) &&
    Number.isFinite(Date.parse(rawDay)) ? rawDay : null;
  const setPickedDayKey = (value: string | null) => setScheduleParam("date", value ?? "");

  const rawSessionParam = routeEventId ?? searchParams.get("session");
  const selectedSessionId =
    rawSessionParam && /^\d+$/.test(rawSessionParam)
      ? Number(rawSessionParam)
      : null;
  const [scheduleOpen, setScheduleOpen] = useState(
    () => searchParams.get("new") === "1",
  );
  const [inviteReviewEventId, setInviteReviewEventId] = useState<number | null>(
    () => searchParams.get("invite") === "1" ? selectedSessionId : null,
  );
  function closeInviteReview() {
    setInviteReviewEventId(null);
    if (searchParams.has("invite")) {
      const next = new URLSearchParams(searchParams);
      next.delete("invite");
      setSearchParams(next, { replace: true });
    }
  }
  const [editingEvent, setEditingEvent] = useState<ScheduledEvent | null>(null);
  const [cancellingEvent, setCancellingEvent] = useState<ScheduledEvent | null>(
    null,
  );

  // Create session form state
  const [title, setTitle] = useState("");
  const [kind, setKind] = useState<"training" | "community" | "briefing">(
    "training",
  );
  const [moduleCode, setModuleCode] = useState("");
  const [venue, setVenue] = useState("BLCC Culinary Studio");
  const [start, setStart] = useState("");
  const [end, setEnd] = useState("");
  const [capacity, setCapacity] = useState(10);

  // Edit session form state
  const [editTitle, setEditTitle] = useState("");
  const [editKind, setEditKind] = useState<"training" | "community" | "briefing">(
    "training",
  );
  const [editModuleCode, setEditModuleCode] = useState("");
  const [editVenue, setEditVenue] = useState("");
  const [editStart, setEditStart] = useState("");
  const [editEnd, setEditEnd] = useState("");
  const [editCapacity, setEditCapacity] = useState(10);

  // Enrol picker in session detail
  const [memberSearch, setMemberSearch] = useState("");
  const [bulkPicks, setBulkPicks] = useState<number[]>([]);

  const eventsQuery = useQuery({
    queryKey: ["events"],
    queryFn: () => get<ScheduledEvent[]>("/api/events?limit=1000"),
  });
  const sessionQuery = useQuery({
    queryKey: ["events", "detail", selectedSessionId],
    queryFn: () => get<ScheduledEvent>(`/api/events/${selectedSessionId}`),
    enabled: selectedSessionId !== null,
  });
  const modulesQuery = useQuery({
    queryKey: ["modules"],
    queryFn: () => get<Module[]>("/api/modules"),
  });
  const peopleQuery = useQuery({
    queryKey: ["people", "for-enrol"],
    queryFn: () => get<Person[]>("/api/people?limit=5000"),
    enabled: selectedSessionId !== null,
  });
  const enrollmentsQuery = useQuery({
    queryKey: ["enrollments", selectedSessionId],
    queryFn: () =>
      get<Enrollment[]>(`/api/events/${selectedSessionId}/enrollments`),
    enabled: selectedSessionId !== null,
  });
  const invitePreviewQuery = useQuery({
    queryKey: ["invite-preview", inviteReviewEventId],
    queryFn: () =>
      get<InvitePreview>(`/api/events/${inviteReviewEventId}/invite-preview`),
    enabled: inviteReviewEventId !== null,
  });

  const allEvents = useMemo(() => eventsQuery.data ?? [], [eventsQuery.data]);

  const defaultDayKey = useMemo(() => {
    if (allEvents.length === 0) return todayKey;
    const nextUpcoming = allEvents.find(
      (e) =>
        e.status !== "cancelled" && new Date(e.starts_at).getTime() >= nowMs,
    );
    if (nextUpcoming) return toSgtDateKey(nextUpcoming.starts_at);
    return toSgtDateKey(allEvents[allEvents.length - 1].starts_at);
  }, [allEvents, nowMs, todayKey]);

  const selectedDayKey = pickedDayKey ?? defaultDayKey;

  const activeSession = sessionQuery.data ?? null;

  const mondayKey = getMondayOfWeek(selectedDayKey);
  const weekDays = useMemo(
    () => Array.from({ length: 7 }, (_, i) => addDays(mondayKey, i)),
    [mondayKey],
  );

  const eventsByDateKey = useMemo(() => {
    const map = new Map<string, ScheduledEvent[]>();
    for (const ev of allEvents) {
      const k = toSgtDateKey(ev.starts_at);
      const list = map.get(k) ?? [];
      list.push(ev);
      map.set(k, list);
    }
    return map;
  }, [allEvents]);

  const filteredListEvents = useMemo(() => {
    const q = search.trim().toLowerCase();
    return allEvents.filter((ev) => {
      if (kindFilter !== "all" && ev.kind !== kindFilter) return false;
      const startMs = new Date(ev.starts_at).getTime();
      if (timeScope === "upcoming" && startMs < nowMs) return false;
      if (timeScope === "past" && startMs >= nowMs) return false;
      if (!q) return true;
      return [ev.title, ev.venue, ev.module_code, ev.kind]
        .filter(Boolean)
        .join(" ")
        .toLowerCase()
        .includes(q);
    });
  }, [allEvents, kindFilter, timeScope, search, nowMs]);

  const daySessions = useMemo(() => {
    return (eventsByDateKey.get(selectedDayKey) ?? []).filter((ev) =>
      kindFilter === "all" ? true : ev.kind === kindFilter,
    );
  }, [eventsByDateKey, selectedDayKey, kindFilter]);

  const refreshAll = () => {
    for (const k of [
      "events",
      "enrollments",
      "launch-control",
      "pending-quals",
      "people",
      "tasks",
      "invite-preview",
      "communications-activity",
    ]) {
      queryClient.invalidateQueries({ queryKey: [k] });
    }
  };

  const createEvent = useMutation({
    mutationFn: () =>
      post<ScheduledEvent>("/api/events", {
        title: title.trim(),
        kind,
        module_code: kind === "training" && moduleCode ? moduleCode : null,
        venue: venue.trim(),
        starts_at: toSgtIso(start),
        ends_at: toSgtIso(end),
        capacity,
      }),
    onSuccess: (created) => {
      setTitle("");
      setStart("");
      setEnd("");
      setScheduleOpen(false);
      const next = new URLSearchParams(searchParams);
      next.delete("new");
      next.set("date", toSgtDateKey(created.starts_at));
      setSearchParams(next, { replace: true });
      refreshAll();
      announce(`Scheduled “${created.title}”.`);
    },
    onError: (err) => announce((err as Error).message, "danger"),
  });

  const updateEvent = useMutation({
    mutationFn: () => {
      if (!editingEvent) throw new Error("No session selected");
      return patch<ScheduledEvent>(`/api/events/${editingEvent.id}`, {
        title: editTitle.trim(),
        kind: editKind,
        module_code:
          editKind === "training" && editModuleCode ? editModuleCode : null,
        venue: editVenue.trim(),
        starts_at: toSgtIso(editStart),
        ends_at: toSgtIso(editEnd),
        capacity: editCapacity,
      });
    },
    onSuccess: (updated) => {
      setEditingEvent(null);
      refreshAll();
      const extra = updated.renotified_count
        ? ` Renotified ${updated.renotified_count} participant(s) on WhatsApp.`
        : "";
      announce(`Updated “${updated.title}”.${extra}`);
    },
    onError: (err) => announce((err as Error).message, "danger"),
  });

  const cancelEvent = useMutation({
    mutationFn: (id: number) =>
      patch<ScheduledEvent>(`/api/events/${id}`, { status: "cancelled" }),
    onSuccess: (res) => {
      setCancellingEvent(null);
      refreshAll();
      announce(
        `Session cancelled.${
          res.renotified_count
            ? ` ${res.renotified_count} cancellation notice(s) queued.`
            : ""
        }${
          res.notification_failed_count
            ? ` ${res.notification_failed_count} notification(s) failed.`
            : ""
        }`,
      );
    },
    onError: (err) => announce((err as Error).message, "danger"),
  });

  const bulkEnroll = useMutation({
    mutationFn: ({
      eventId,
      personIds,
    }: {
      eventId: number;
      personIds: number[];
    }) =>
      post<BulkEnrollResult>(`/api/events/${eventId}/enroll-bulk`, {
        person_ids: personIds,
      }),
    onSuccess: (res) => {
      setBulkPicks([]);
      setMemberSearch("");
      refreshAll();
      announce(
        `Enrolled ${res.enrolled}${
          res.waitlisted ? `, waitlisted ${res.waitlisted}` : ""
        }${res.already_enrolled ? `, ${res.already_enrolled} already on roster` : ""}.`,
      );
    },
    onError: (err) => announce((err as Error).message, "danger"),
  });

  const updateEnrollmentStatus = useMutation({
    mutationFn: ({
      eventId,
      enrollmentId,
      status,
    }: {
      eventId: number;
      enrollmentId: number;
      status: "registered" | "cancelled";
    }) =>
      patch(`/api/events/${eventId}/enrollments/${enrollmentId}`, { status }),
    onSuccess: (_d, vars) => {
      refreshAll();
      announce(
        vars.status === "registered"
          ? "Promoted waitlisted member to confirmed roster."
          : "Enrolment cancelled and seat released.",
      );
    },
    onError: (err) => announce((err as Error).message, "danger"),
  });

  const markAttendance = useMutation({
    mutationFn: (v: {
      eventId: number;
      personId: number;
      attended: boolean;
      outcome?: string;
    }) =>
      post(`/api/events/${v.eventId}/attendance`, {
        person_id: v.personId,
        attended: v.attended,
        assessment_outcome: v.outcome ?? null,
      }),
    onSuccess: (_d, vars) => {
      refreshAll();
      announce(
        vars.attended
          ? "Attendance recorded. Module completion awaits human verification."
          : "Marked as no-show.",
      );
    },
    onError: (err) => announce((err as Error).message, "danger"),
  });

  const sendInvites = useMutation({
    mutationFn: (review: InvitePreview) =>
      post<{
        queued: number;
        skipped_no_consent: number;
        skipped_test?: number;
        flush: { sent: number; failed: number; unknown: number };
      }>(`/api/events/${review.event_id}/invite`, {
        send_now: true,
        roster_only: true,
        person_ids: review.recipients.filter((person) => person.eligible).map((person) => person.person_id),
      }),
    onSuccess: (r) => {
      closeInviteReview();
      refreshAll();
      announce(
        `${r.queued} invite(s) queued. Provider accepted ${r.flush.sent}, failed ${r.flush.failed}.${
          r.skipped_no_consent
            ? ` ${r.skipped_no_consent} skipped (no consent).`
            : ""
        }${r.flush.unknown ? ` ${r.flush.unknown} provider outcome(s) unknown.` : ""}`,
      );
    },
    onError: (err) => announce((err as Error).message, "danger"),
  });

  const openSession = (id: number) => {
    const next = new URLSearchParams(searchParams);
    next.set("session", String(id));
    setSearchParams(next, { replace: true });
  };

  const closeSession = () => {
    setBulkPicks([]);
    setMemberSearch("");
    const next = new URLSearchParams(searchParams);
    next.delete("session");
    next.delete("invite");
    if (routeEventId) {
      navigate({ pathname: "/kopinity/events", search: next.toString() }, { replace: true });
    } else {
      setSearchParams(next, { replace: true });
    }
  };

  const closeSchedule = () => {
    setScheduleOpen(false);
    if (searchParams.has("new")) setScheduleParam("new", "");
  };

  const openEdit = (ev: ScheduledEvent) => {
    setEditingEvent(ev);
    setEditTitle(ev.title);
    setEditKind(ev.kind as "training" | "community" | "briefing");
    setEditModuleCode(ev.module_code ?? "");
    setEditVenue(ev.venue);
    setEditStart(toSgtInputValue(ev.starts_at));
    setEditEnd(toSgtInputValue(ev.ends_at));
    setEditCapacity(ev.capacity);
  };

  const copyFeedbackLink = async (ev: ScheduledEvent) => {
    const mod = ev.module_code || "COMMUNITY";
    const url = `${window.location.origin}/feedback-${mod}?event_id=${ev.id}`;
    try {
      await navigator.clipboard.writeText(url);
      announce(`Copied 2-min feedback link: ${url}`);
    } catch {
      announce(`Feedback link: ${url}`);
    }
  };

  const copyCb2RegistrationLink = async (ev: ScheduledEvent) => {
    const url = `${window.location.origin}/register-CB2?event_id=${ev.id}`;
    try {
      await navigator.clipboard.writeText(url);
      announce(`Copied CB2 registration link: ${url}`);
    } catch {
      announce(`CB2 registration link: ${url}`);
    }
  };

  const enrolledPersonIds = useMemo(
    () =>
      new Set((enrollmentsQuery.data ?? []).map((e) => e.person_id)),
    [enrollmentsQuery.data],
  );

  const eligibleCandidates = useMemo(() => {
    const q = memberSearch.trim().toLowerCase();
    const targetMod = activeSession?.module_code;
    return (peopleQuery.data ?? [])
      .filter((p) => !enrolledPersonIds.has(p.id))
      .filter((p) => {
        if (!q) return true;
        return `${p.preferred_name} ${p.phone_e164} CU-${String(p.id).padStart(4, "0")}`
          .toLowerCase()
          .includes(q);
      })
      .sort((a, b) => {
        const rank = (p: Person) => {
          const fs = p.feedback_summary;
          if (fs?.keen_for_next && targetMod && fs.keen_target_module === targetMod)
            return 0;
          if (fs?.keen_for_next) return 1;
          return 2;
        };
        return rank(a) - rank(b) || a.preferred_name.localeCompare(b.preferred_name);
      });
  }, [peopleQuery.data, enrolledPersonIds, memberSearch, activeSession?.module_code]);

  if (eventsQuery.isLoading) return <LoadingSkeleton rows={4} />;
  if (eventsQuery.error) {
    return (
      <ErrorState
        message={(eventsQuery.error as Error).message}
        onRetry={() => void eventsQuery.refetch()}
      />
    );
  }

  const renderSessionCard = (ev: ScheduledEvent) => {
    const pct =
      ev.capacity > 0
        ? Math.min(100, Math.round((ev.seats_taken / ev.capacity) * 100))
        : 0;
    const isFull = ev.seats_taken >= ev.capacity;
    const isPast = new Date(ev.ends_at).getTime() < nowMs;
    return (
      <SurfaceCard key={ev.id} className="grid gap-2.5">
        <div className="flex items-center justify-between gap-2">
          <span className="text-[13px] font-medium tabular-nums text-ops-muted">
            {viewMode === "list"
              ? formatSgtDateTime(ev.starts_at)
              : formatSgtTimeRange(ev.starts_at, ev.ends_at)}
          </span>
          <div className="flex gap-1.5">
            {ev.module_code && <Chip tone="teal">{ev.module_code}</Chip>}
            <Chip
              tone={
                ev.status === "cancelled"
                  ? "red"
                  : isPast
                    ? "neutral"
                    : isFull
                      ? "red"
                      : "green"
              }
            >
              {ev.status === "cancelled"
                ? "Cancelled"
                : isPast
                  ? "Past"
                  : isFull
                    ? "Full"
                    : "Booking open"}
            </Chip>
          </div>
        </div>

        <h3 className="text-[17px] font-bold leading-snug text-ops-ink">
          {ev.title}
        </h3>
        <p className="text-[13px] text-ops-muted">
          {ev.venue} · {ev.seats_taken} / {ev.capacity} enrolled ·{" "}
          {ev.acknowledged_yes} RSVP yes · {ev.awaiting_reply} awaiting
        </p>

        <ProgressBar
          percent={pct}
          label={`${ev.title} occupancy`}
          tone={isFull ? "danger" : "accent"}
        />

        <div className="flex items-center justify-between gap-2 pt-0.5">
          <span className="text-xs font-medium text-ops-muted">
            {ev.seats_available} seat{ev.seats_available === 1 ? "" : "s"} left
          </span>
          <OpsButton
            variant="primary"
            className="!min-h-[40px] !py-1.5 text-xs"
            onClick={() => openSession(ev.id)}
          >
            Open session
          </OpsButton>
        </div>
      </SurfaceCard>
    );
  };

  return (
    <div className="grid gap-4">
      <PageHead
        title="Academy & Events"
        subtitle="Training schedule, session rosters, attendance, and capacity planning."
        action={
          <OpsButton variant="secondary" onClick={() => setScheduleOpen(true)}>
            + Schedule
          </OpsButton>
        }
      />

      {/* Top mode switcher matching HTML prototype */}
      <FilterChipBar
        ariaLabel="Academy view"
        value={activeTab}
        onChange={(next) => {
          const p = new URLSearchParams(searchParams);
          if (next === "schedule") p.delete("tab");
          else p.set("tab", next);
          setSearchParams(p, { replace: true });
        }}
        options={[
          { value: "schedule", label: "Schedule" },
          { value: "planner", label: "Capacity planner" },
        ]}
      />

      {activeTab === "planner" ? (
        <CapacityPlanner />
      ) : (
        <div className="grid gap-4">
          {/* Calendar/List & Filter Controls */}
          <div className="flex flex-wrap items-center justify-between gap-2.5">
            <FilterChipBar
              ariaLabel="Calendar or list layout"
              value={viewMode}
              onChange={setViewMode}
              options={[
                { value: "week", label: "Week calendar" },
                { value: "list", label: "All sessions list" },
              ]}
            />
            <div className="flex flex-wrap items-center gap-2">
              <select
                aria-label="Filter session type"
                className={`${opsInputClass} !min-h-[40px] w-auto !py-1.5 text-xs`}
                value={kindFilter}
                onChange={(e) =>
                  setKindFilter(
                    e.target.value as
                      | "all"
                      | "training"
                      | "community"
                      | "briefing",
                  )
                }
              >
                <option value="all">All types</option>
                <option value="training">Training (CB)</option>
                <option value="community">Community</option>
                <option value="briefing">Briefing</option>
              </select>
              {viewMode === "list" && (
                <select
                  aria-label="Filter upcoming or past sessions"
                  className={`${opsInputClass} !min-h-[40px] w-auto !py-1.5 text-xs`}
                  value={timeScope}
                  onChange={(e) =>
                    setTimeScope(
                      e.target.value as "upcoming" | "past" | "all",
                    )
                  }
                >
                  <option value="upcoming">Upcoming</option>
                  <option value="past">Past (reconciliation)</option>
                  <option value="all">All dates</option>
                </select>
              )}
            </div>
          </div>

          {viewMode === "week" ? (
            <>
              {/* 7-day interactive Week Strip matching HTML prototype */}
              <SurfaceCard className="grid gap-3">
                <div className="flex items-center justify-between gap-2">
                  <h2 className="text-[16px] font-bold text-ops-ink sm:text-[18px]">
                    {formatWeekLabel(mondayKey)}
                  </h2>
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      aria-label="Previous week"
                      onClick={() => setPickedDayKey(addDays(selectedDayKey, -7))}
                      className="grid size-10 place-items-center rounded-lg border border-ops-line hover:border-ops-accent"
                    >
                      <OpsIcon name="left" className="size-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => setPickedDayKey(todayKey)}
                      className="min-h-[40px] rounded-lg border border-ops-line px-2.5 text-xs font-semibold text-ops-brand hover:border-ops-accent"
                    >
                      Today
                    </button>
                    <button
                      type="button"
                      aria-label="Next week"
                      onClick={() => setPickedDayKey(addDays(selectedDayKey, 7))}
                      className="grid size-10 place-items-center rounded-lg border border-ops-line hover:border-ops-accent"
                    >
                      <OpsIcon name="right" className="size-4" />
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-7 gap-1 sm:gap-2">
                  {weekDays.map((dayKey, idx) => {
                    const selected = dayKey === selectedDayKey;
                    const count = (eventsByDateKey.get(dayKey) ?? []).filter(
                      (ev) =>
                        kindFilter === "all" ? true : ev.kind === kindFilter,
                    ).length;
                    const dayNum = Number(dayKey.slice(-2));
                    return (
                      <button
                        key={dayKey}
                        type="button"
                        aria-pressed={selected}
                        onClick={() => setPickedDayKey(dayKey)}
                        className={`grid min-h-[56px] content-center justify-items-center rounded-[10px] border p-1 transition ${
                          selected
                            ? "border-ops-brand bg-ops-brand text-white"
                            : "border-ops-line bg-ops-panel text-ops-ink hover:border-ops-accent"
                        }`}
                      >
                        <span className="text-[11px] opacity-85">
                          {WEEKDAY_SHORT[idx]}
                        </span>
                        <strong className="text-[15px] tabular-nums">
                          {dayNum}
                        </strong>
                        {count > 0 && (
                          <span
                            aria-label={`${count} session${count === 1 ? "" : "s"}`}
                            className={`mt-0.5 size-1.5 rounded-full ${
                              selected ? "bg-[#a7e8df]" : "bg-ops-accent"
                            }`}
                          />
                        )}
                      </button>
                    );
                  })}
                </div>
              </SurfaceCard>

              <SectionHead
                title={`${new Date(
                  `${selectedDayKey}T00:00:00+08:00`,
                ).toLocaleDateString("en-SG", {
                  weekday: "short",
                  day: "numeric",
                  month: "long",
                  timeZone: "Asia/Singapore",
                })} sessions`}
                action={
                  <span className="text-xs text-ops-muted">
                    {daySessions.length} scheduled
                  </span>
                }
              />

              {daySessions.length === 0 ? (
                <EmptyState
                  title="No sessions scheduled for this day"
                  detail="Pick another highlighted day, switch to All sessions list, or schedule a new session."
                  action={
                    <div className="flex gap-2">
                      <OpsButton
                        variant="secondary"
                        onClick={() => setViewMode("list")}
                      >
                        View all sessions
                      </OpsButton>
                      <OpsButton
                        variant="primary"
                        onClick={() => setScheduleOpen(true)}
                      >
                        + Schedule
                      </OpsButton>
                    </div>
                  }
                />
              ) : (
                <div className="grid gap-3 md:grid-cols-2">
                  {daySessions.map(renderSessionCard)}
                </div>
              )}
            </>
          ) : (
            <div className="grid gap-3">
              <input
                type="search"
                aria-label="Search sessions"
                className={opsInputClass}
                value={search}
                onChange={(e) => setScheduleParam("q", e.target.value)}
                placeholder="Search session title, module (CB1–CB4), or venue…"
              />
              {filteredListEvents.length === 0 ? (
                <EmptyState title="No sessions match these filters" />
              ) : (
                <div className="grid gap-3 md:grid-cols-2">
                  {filteredListEvents.slice(0, 60).map(renderSessionCard)}
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* Session Detail & Roster Drawer / Bottom Sheet */}
      <ResponsiveSheet
        open={selectedSessionId !== null}
        onClose={closeSession}
        width="lg"
        title={activeSession?.title ?? "Session"}
        subtitle={
          activeSession
            ? `${formatSgtDateTime(activeSession.starts_at)} · ${activeSession.venue}`
            : undefined
        }
      >
        {sessionQuery.isPending && <LoadingSkeleton rows={1} />}
        {sessionQuery.error && (
          <ErrorState message={sessionQuery.error.message} onRetry={() => void sessionQuery.refetch()} />
        )}
        {activeSession && (
          <div className="grid gap-4">
            {/* Occupancy & RSVP Summary */}
            <SurfaceCard className="grid gap-2.5 !p-3.5">
              <div className="flex items-center justify-between gap-2">
                <strong className="text-base tabular-nums text-ops-ink">
                  {activeSession.seats_taken} / {activeSession.capacity} enrolled
                </strong>
                <Chip
                  tone={activeSession.seats_available === 0 ? "red" : "green"}
                >
                  {activeSession.status === "cancelled"
                    ? "Cancelled"
                    : `${activeSession.seats_available} seats available`}
                </Chip>
              </div>
              <ProgressBar
                percent={
                  activeSession.capacity > 0
                    ? (activeSession.seats_taken / activeSession.capacity) * 100
                    : 0
                }
                label="Session capacity"
              />
              <div className="grid grid-cols-4 gap-2 pt-1 text-center text-xs">
                <div className="rounded-lg bg-ops-success-bg/70 p-2">
                  <p className="font-bold tabular-nums text-ops-success">
                    {activeSession.acknowledged_yes}
                  </p>
                  <p className="text-[11px] text-ops-muted">RSVP Yes</p>
                </div>
                <div className="rounded-lg bg-ops-page p-2">
                  <p className="font-bold tabular-nums text-ops-ink">
                    {activeSession.awaiting_reply}
                  </p>
                  <p className="text-[11px] text-ops-muted">Awaiting</p>
                </div>
                <div className="rounded-lg bg-ops-warn-bg/70 p-2">
                  <p className="font-bold tabular-nums text-ops-warn">
                    {activeSession.acknowledged_maybe}
                  </p>
                  <p className="text-[11px] text-ops-muted">Maybe</p>
                </div>
                <div className="rounded-lg bg-ops-danger-bg/70 p-2">
                  <p className="font-bold tabular-nums text-ops-danger">
                    {activeSession.acknowledged_no}
                  </p>
                  <p className="text-[11px] text-ops-muted">Declined</p>
                </div>
              </div>
            </SurfaceCard>

            {/* Quick session actions */}
            <div className="flex flex-wrap gap-2">
              <OpsButton
                variant="primary"
                className="!min-h-[40px] !py-1.5 text-xs"
                disabled={activeSession.status === "cancelled"}
                onClick={() => setInviteReviewEventId(activeSession.id)}
              >
                <OpsIcon name="chat" className="size-4" />
                Review &amp; Send Invites
              </OpsButton>
              {activeSession.module_code === "CB2" && (
                <OpsButton
                  variant="secondary"
                  className="!min-h-[40px] !py-1.5 text-xs"
                  onClick={() => void copyCb2RegistrationLink(activeSession)}
                >
                  Copy CB2 Registration Link
                </OpsButton>
              )}
              <OpsButton
                variant="secondary"
                className="!min-h-[40px] !py-1.5 text-xs"
                onClick={() => void copyFeedbackLink(activeSession)}
              >
                Copy Feedback QR Link
              </OpsButton>
              <OpsButton
                variant="secondary"
                className="!min-h-[40px] !py-1.5 text-xs"
                onClick={() => openEdit(activeSession)}
              >
                Edit
              </OpsButton>
              <OpsButton
                variant="danger"
                className="!min-h-[40px] !py-1.5 text-xs"
                disabled={activeSession.status === "cancelled"}
                onClick={() => setCancellingEvent(activeSession)}
              >
                Cancel session
              </OpsButton>
            </div>

            {/* Enrol eligible members (single or bulk) */}
            {activeSession.status !== "cancelled" && <SurfaceCard className="grid gap-2.5 !p-3.5">
              <h3 className="text-sm font-bold text-ops-ink">
                Add eligible members to roster
              </h3>
              <input
                type="search"
                className={`${opsInputClass} !min-h-[40px] text-sm`}
                value={memberSearch}
                onChange={(e) => setMemberSearch(e.target.value)}
                placeholder="Search members to enrol (keen priority shown first)…"
              />
              <div className="max-h-44 overflow-y-auto rounded-[10px] border border-ops-line">
                {eligibleCandidates.slice(0, 15).map((p) => {
                  const checked = bulkPicks.includes(p.id);
                  return (
                    <label
                      key={p.id}
                      className="flex min-h-[42px] cursor-pointer items-center justify-between gap-2 border-t border-ops-line px-3 py-1.5 text-xs first:border-t-0 hover:bg-ops-page"
                    >
                      <span className="flex min-w-0 items-center gap-2">
                        <input
                          type="checkbox"
                          className="size-4 accent-ops-accent"
                          checked={checked}
                          onChange={() =>
                            setBulkPicks((prev) =>
                              checked
                                ? prev.filter((x) => x !== p.id)
                                : [...prev, p.id],
                            )
                          }
                        />
                        <span className="truncate font-semibold text-ops-ink">
                          {p.preferred_name}
                        </span>
                      </span>
                      {p.feedback_summary?.keen_for_next && (
                        <Chip tone="green">Keen</Chip>
                      )}
                    </label>
                  );
                })}
                {eligibleCandidates.length === 0 && (
                  <p className="p-3 text-center text-xs text-ops-muted">
                    No matching unenrolled members.
                  </p>
                )}
              </div>
              <OpsButton
                variant="primary"
                disabled={bulkPicks.length === 0 || bulkEnroll.isPending}
                onClick={() =>
                  bulkEnroll.mutate({
                    eventId: activeSession.id,
                    personIds: bulkPicks,
                  })
                }
              >
                {bulkEnroll.isPending
                  ? "Enrolling…"
                  : `Enrol ${bulkPicks.length} selected member${
                      bulkPicks.length === 1 ? "" : "s"
                    }`}
              </OpsButton>
            </SurfaceCard>}

            {/* Attendance & Verification Roster */}
            <div className="grid gap-2.5">
              <SectionHead
                title="Roster & attendance"
                action={
                  <span className="text-xs text-ops-muted">
                    {(enrollmentsQuery.data ?? []).length} total
                  </span>
                }
              />

              {(enrollmentsQuery.data ?? []).length === 0 ? (
                <p className="rounded-[12px] border border-ops-line bg-ops-page p-4 text-center text-xs text-ops-muted">
                  Nobody enrolled.
                </p>
              ) : (
                <div className="grid gap-2">
                  {(enrollmentsQuery.data ?? []).map((enr) => (
                    <div
                      key={enr.id}
                      className="grid gap-2 rounded-[12px] border border-ops-line bg-ops-panel p-3"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <button
                            type="button"
                            onClick={() => navigate(`/kopinity/members/${enr.person_id}`, {
                              state: { returnTo: location.pathname + location.search, returnLabel: "Session roster" },
                            })}
                            className="text-sm font-bold text-ops-ink hover:text-ops-accent hover:underline"
                          >
                            {enr.preferred_name ?? `Member #${enr.person_id}`}
                          </button>
                          <p className="text-[11px] text-ops-muted">
                            {enr.member_code}
                            {enr.rsvp_response
                              ? ` · RSVP: ${enr.rsvp_response.toUpperCase()}`
                              : " · RSVP pending"}
                            {enr.has_health_conditions ? " · Health note" : ""}
                            {enr.requires_pmd ? " · PMD" : ""}
                          </p>
                        </div>
                        <Chip
                          tone={
                            enr.status === "completed" ||
                            enr.status === "attended"
                              ? "green"
                              : enr.status === "waitlisted"
                                ? "amber"
                                : enr.status === "no_show" ||
                                    enr.status === "cancelled"
                                  ? "red"
                                  : "teal"
                          }
                        >
                          {enr.status.replaceAll("_", " ")}
                        </Chip>
                      </div>

                      <div className="flex flex-wrap gap-1.5">
                        {activeSession.status === "cancelled" ? null : ["waitlisted", "cancelled"].includes(enr.status) ? (
                          <OpsButton
                            variant="primary"
                            className="!min-h-[36px] !px-2.5 !py-1 text-xs"
                            disabled={
                              activeSession.seats_available === 0 ||
                              updateEnrollmentStatus.isPending
                            }
                            onClick={() =>
                              updateEnrollmentStatus.mutate({
                                eventId: activeSession.id,
                                enrollmentId: enr.id,
                                status: "registered",
                              })
                            }
                          >
                            {enr.status === "waitlisted" ? "Promote to seat" : "Reinstate enrolment"}
                          </OpsButton>
                        ) : enr.status !== "cancelled" ? (
                          <>
                            <OpsButton
                              variant="secondary"
                              className="!min-h-[36px] !px-2.5 !py-1 text-xs"
                              disabled={markAttendance.isPending}
                              onClick={() =>
                                markAttendance.mutate({
                                  eventId: activeSession.id,
                                  personId: enr.person_id,
                                  attended: true,
                                  outcome: activeSession.assessment_required
                                    ? "pass"
                                    : "not_required",
                                })
                              }
                            >
                              ✓ Attended
                              {activeSession.assessment_required
                                ? " (Pass)"
                                : ""}
                            </OpsButton>
                            {activeSession.assessment_required && (
                              <OpsButton
                                variant="secondary"
                                className="!min-h-[36px] !px-2.5 !py-1 text-xs"
                                disabled={markAttendance.isPending}
                                onClick={() =>
                                  markAttendance.mutate({
                                    eventId: activeSession.id,
                                    personId: enr.person_id,
                                    attended: true,
                                    outcome: "fail",
                                  })
                                }
                              >
                                Needs reassessment
                              </OpsButton>
                            )}
                            <OpsButton
                              variant="secondary"
                              className="!min-h-[36px] !px-2.5 !py-1 text-xs"
                              disabled={markAttendance.isPending}
                              onClick={() =>
                                markAttendance.mutate({
                                  eventId: activeSession.id,
                                  personId: enr.person_id,
                                  attended: false,
                                })
                              }
                            >
                              No-show
                            </OpsButton>
                            <OpsButton
                              variant="quiet"
                              className="!min-h-[36px] !px-2 !py-1 text-xs text-ops-danger"
                              disabled={updateEnrollmentStatus.isPending}
                              onClick={() =>
                                updateEnrollmentStatus.mutate({
                                  eventId: activeSession.id,
                                  enrollmentId: enr.id,
                                  status: "cancelled",
                                })
                              }
                            >
                              Cancel
                            </OpsButton>
                          </>
                        ) : null}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}
      </ResponsiveSheet>

      {/* Safe WhatsApp Invite Recipient Review Sheet (Spec 6.6) */}
      <ResponsiveSheet
        open={inviteReviewEventId !== null && activeSession !== null}
        onClose={closeInviteReview}
        title="Review WhatsApp recipients"
        subtitle="Verify consent, exclusions, and message preview before sending."
      >
        {invitePreviewQuery.isLoading ? (
          <p className="text-sm text-ops-muted">Checking recipients &amp; bridge…</p>
        ) : invitePreviewQuery.data ? (
          <div className="grid gap-4">
            <SurfaceCard className="!p-3.5">
              <LabelPair
                label="Session"
                value={invitePreviewQuery.data.event_title}
              />
              <LabelPair
                label="WhatsApp channel"
                value={
                  <Chip
                    tone={
                      invitePreviewQuery.data.bridge_connected ? "green" : "red"
                    }
                  >
                    {invitePreviewQuery.data.bridge_connected
                      ? `Ready (${formatWhatsAppProvider(invitePreviewQuery.data.whatsapp_provider)})`
                      : `Unavailable (${invitePreviewQuery.data.bridge_state})`}
                  </Chip>
                }
              />
              <LabelPair
                label="Eligible to send"
                value={`${invitePreviewQuery.data.eligible_count} recipient(s)`}
              />
              <LabelPair
                label="Excluded / already sent"
                value={`${invitePreviewQuery.data.excluded_count} recipient(s)`}
              />
            </SurfaceCard>

            {!invitePreviewQuery.data.bridge_connected && (
              <div
                role="alert"
                className="rounded-[10px] border border-ops-danger/30 bg-ops-danger-bg p-3 text-xs font-medium text-ops-danger"
              >
                WhatsApp channel is not linked. Sending is disabled until the
                coordinator device is paired in Communications.
              </div>
            )}

            <div className="grid gap-1.5">
              <span className="text-xs font-bold uppercase tracking-wider text-ops-muted">
                Message preview
              </span>
              <p className="rounded-[10px] border border-ops-line bg-ops-page p-3 text-xs leading-relaxed text-ops-ink">
                {invitePreviewQuery.data.message_preview}
              </p>
            </div>

            <div className="grid gap-1.5">
              <span className="text-xs font-bold uppercase tracking-wider text-ops-muted">
                Recipient check ({invitePreviewQuery.data.recipients.length})
              </span>
              <div className="max-h-52 overflow-y-auto rounded-[10px] border border-ops-line">
                {invitePreviewQuery.data.recipients.map((r) => (
                  <div
                    key={r.person_id}
                    className="flex items-center justify-between gap-2 border-t border-ops-line px-3 py-2 text-xs first:border-t-0"
                  >
                    <div className="min-w-0">
                      <p className="truncate font-semibold text-ops-ink">
                        {r.preferred_name}{" "}
                        <span className="font-normal text-ops-muted">
                          ({r.member_code})
                        </span>
                      </p>
                      <p className="text-[11px] text-ops-muted">
                        {r.reason ?? `Eligible · ${r.phone_masked}`}
                      </p>
                    </div>
                    <Chip tone={r.eligible ? "green" : "amber"}>
                      {r.eligible ? "Send" : "Skip"}
                    </Chip>
                  </div>
                ))}
                {invitePreviewQuery.data.recipients.length === 0 && (
                  <p className="p-3 text-center text-xs text-ops-muted">
                    No active roster members enrolled in this session.
                  </p>
                )}
              </div>
            </div>

            <div className="flex gap-2">
              <OpsButton
                variant="secondary"
                className="flex-1"
                onClick={closeInviteReview}
              >
                Cancel
              </OpsButton>
              <OpsButton
                variant="primary"
                className="flex-1"
                disabled={
                  !invitePreviewQuery.data.bridge_connected ||
                  invitePreviewQuery.data.eligible_count === 0 ||
                  sendInvites.isPending
                }
                onClick={() => sendInvites.mutate(invitePreviewQuery.data!)}
              >
                {sendInvites.isPending
                  ? "Sending…"
                  : `Send ${invitePreviewQuery.data.eligible_count} invite(s)`}
              </OpsButton>
            </div>
          </div>
        ) : null}
      </ResponsiveSheet>

      {/* Schedule New Session Sheet */}
      <ResponsiveSheet
        open={scheduleOpen}
        fullScreenMobile
        onClose={closeSchedule}
        title="Schedule session"
        subtitle="Locked rule: no training scheduled on Singapore public holidays."
      >
        <form
          className="grid gap-3.5"
          onSubmit={(e) => {
            e.preventDefault();
            createEvent.mutate();
          }}
        >
          <label className="grid gap-1 text-xs font-semibold text-ops-ink">
            Session title *
            <input
              required
              className={opsInputClass}
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="e.g. CB2 · Espresso Techniques"
            />
          </label>
          <div className="grid grid-cols-2 gap-3">
            <label className="grid gap-1 text-xs font-semibold text-ops-ink">
              Type
              <select
                className={opsInputClass}
                value={kind}
                onChange={(e) =>
                  setKind(e.target.value as "training" | "community" | "briefing")
                }
              >
                <option value="training">Training (CB)</option>
                <option value="community">Community</option>
                <option value="briefing">Briefing</option>
              </select>
            </label>
            <label className="grid gap-1 text-xs font-semibold text-ops-ink">
              Capacity
              <input
                type="number"
                min={1}
                max={500}
                className={opsInputClass}
                value={capacity}
                onChange={(e) => setCapacity(Number(e.target.value))}
              />
            </label>
          </div>
          {kind === "training" && (
            <label className="grid gap-1 text-xs font-semibold text-ops-ink">
              Module
              <select
                className={opsInputClass}
                value={moduleCode}
                onChange={(e) => setModuleCode(e.target.value)}
              >
                <option value="">Not assigned yet</option>
                {(modulesQuery.data ?? []).map((m) => (
                  <option key={m.code} value={m.code}>
                    {m.code} — {m.name}
                  </option>
                ))}
              </select>
            </label>
          )}
          <label className="grid gap-1 text-xs font-semibold text-ops-ink">
            Venue *
            <input
              required
              className={opsInputClass}
              value={venue}
              onChange={(e) => setVenue(e.target.value)}
            />
          </label>
          <label className="grid gap-1 text-xs font-semibold text-ops-ink">
            Starts (Singapore time) *
            <input
              type="datetime-local"
              required
              className={opsInputClass}
              value={start}
              onChange={(e) => setStart(e.target.value)}
            />
          </label>
          <label className="grid gap-1 text-xs font-semibold text-ops-ink">
            Ends (Singapore time) *
            <input
              type="datetime-local"
              required
              className={opsInputClass}
              value={end}
              onChange={(e) => setEnd(e.target.value)}
            />
          </label>
          <div className="flex gap-2 pt-1">
            <OpsButton
              variant="secondary"
              className="flex-1"
              onClick={closeSchedule}
            >
              Cancel
            </OpsButton>
            <OpsButton
              type="submit"
              variant="primary"
              className="flex-1"
              disabled={createEvent.isPending}
            >
              {createEvent.isPending ? "Creating…" : "Create session"}
            </OpsButton>
          </div>
        </form>
      </ResponsiveSheet>

      {/* Edit Session Sheet */}
      <ResponsiveSheet
        open={editingEvent !== null}
        onClose={() => setEditingEvent(null)}
        title="Edit session"
        subtitle={
          editingEvent && editingEvent.invites_sent_count > 0
            ? `Changing details will renotify ${editingEvent.invites_sent_count} invited participant(s) on WhatsApp.`
            : "No WhatsApp invites have been sent yet."
        }
      >
        {editingEvent && (
          <form
            className="grid gap-3.5"
            onSubmit={(e) => {
              e.preventDefault();
              updateEvent.mutate();
            }}
          >
            <label className="grid gap-1 text-xs font-semibold text-ops-ink">
              Title *
              <input
                required
                className={opsInputClass}
                value={editTitle}
                onChange={(e) => setEditTitle(e.target.value)}
              />
            </label>
            <div className="grid grid-cols-2 gap-3">
              <label className="grid gap-1 text-xs font-semibold text-ops-ink">
                Type
                <select
                  className={opsInputClass}
                  value={editKind}
                  onChange={(e) =>
                    setEditKind(
                      e.target.value as "training" | "community" | "briefing",
                    )
                  }
                >
                  <option value="training">Training</option>
                  <option value="community">Community</option>
                  <option value="briefing">Briefing</option>
                </select>
              </label>
              <label className="grid gap-1 text-xs font-semibold text-ops-ink">
                Capacity
                <input
                  type="number"
                  min={1}
                  className={opsInputClass}
                  value={editCapacity}
                  onChange={(e) => setEditCapacity(Number(e.target.value))}
                />
              </label>
            </div>
            {editKind === "training" && (
              <label className="grid gap-1 text-xs font-semibold text-ops-ink">
                Module
                <select
                  className={opsInputClass}
                  value={editModuleCode}
                  onChange={(e) => setEditModuleCode(e.target.value)}
                >
                  <option value="">Unassigned</option>
                  {(modulesQuery.data ?? []).map((m) => (
                    <option key={m.code} value={m.code}>
                      {m.code} — {m.name}
                    </option>
                  ))}
                </select>
              </label>
            )}
            <label className="grid gap-1 text-xs font-semibold text-ops-ink">
              Venue *
              <input
                required
                className={opsInputClass}
                value={editVenue}
                onChange={(e) => setEditVenue(e.target.value)}
              />
            </label>
            <label className="grid gap-1 text-xs font-semibold text-ops-ink">
              Starts (SGT) *
              <input
                type="datetime-local"
                required
                className={opsInputClass}
                value={editStart}
                onChange={(e) => setEditStart(e.target.value)}
              />
            </label>
            <label className="grid gap-1 text-xs font-semibold text-ops-ink">
              Ends (SGT) *
              <input
                type="datetime-local"
                required
                className={opsInputClass}
                value={editEnd}
                onChange={(e) => setEditEnd(e.target.value)}
              />
            </label>
            <div className="flex gap-2">
              <OpsButton
                variant="secondary"
                className="flex-1"
                onClick={() => setEditingEvent(null)}
              >
                Cancel
              </OpsButton>
              <OpsButton
                type="submit"
                variant="primary"
                className="flex-1"
                disabled={updateEvent.isPending}
              >
                {updateEvent.isPending ? "Saving…" : "Save changes"}
              </OpsButton>
            </div>
          </form>
        )}
      </ResponsiveSheet>

      {/* Cancel Confirmation Sheet */}
      <ResponsiveSheet
        open={cancellingEvent !== null}
        onClose={() => setCancellingEvent(null)}
        title="Cancel session?"
      >
        {cancellingEvent && (
          <div className="grid gap-4">
            <p className="text-sm text-ops-ink">
              Cancel{" "}
              <strong>{cancellingEvent.title}</strong> ({cancellingEvent.seats_taken}{" "}
              enrolled)? The roster and attendance history will be kept.
            </p>
            {cancellingEvent.invites_sent_count > 0 && (
              <div
                role="alert"
                className="rounded-[10px] border border-ops-warn/40 bg-ops-warn-bg p-3 text-xs font-medium text-ops-warn"
              >
                Previously invited participants with WhatsApp consent will be
                queued for a cancellation notice.
              </div>
            )}
            <div className="flex gap-2">
              <OpsButton
                variant="secondary"
                className="flex-1"
                onClick={() => setCancellingEvent(null)}
              >
                Keep session
              </OpsButton>
              <OpsButton
                variant="danger"
                className="flex-1"
                disabled={cancelEvent.isPending}
                onClick={() => cancelEvent.mutate(cancellingEvent.id)}
              >
                {cancelEvent.isPending ? "Cancelling…" : "Confirm cancellation"}
              </OpsButton>
            </div>
          </div>
        )}
      </ResponsiveSheet>
    </div>
  );
}
