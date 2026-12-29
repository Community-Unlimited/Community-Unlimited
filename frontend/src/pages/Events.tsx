/**
 * Events & Academy.
 *
 * Uses the unified CU-OS command layout: emerald search & session-type
 * filter band, collapsible schedule-creation & calendar telemetry bar,
 * uniform session cards with capacity/RSVP tracks, and inline attendance.
 */

import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { del, get, patch, post } from "../api/client";
import type {
  Enrollment,
  EventDeleteResult,
  Module,
  Person,
  ScheduledEvent,
} from "../api/types";
import {
  AlertTriangleIcon,
  CalendarIcon,
  CheckCircleIcon,
  PencilIcon,
  TrashIcon,
  WhatsAppIcon,
} from "../components/icons";
import {
  Banner,
  Button,
  EmeraldBand,
  EmeraldSearch,
  Field,
  FilterPill,
  PageContent,
  RosterHeader,
  Spinner,
  TelemetryBar,
  TelemetryStat,
  inputClass,
} from "../components/ui";

/** datetime-local gives wall-clock text; stamp it as Singapore time. */
const toSgtIso = (local: string) => `${local}:00+08:00`;

function toSgtInput(iso: string): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Singapore",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(new Date(iso));
  const map = Object.fromEntries(parts.map((p) => [p.type, p.value]));
  return `${map.year}-${map.month}-${map.day}T${map.hour}:${map.minute}`;
}

const formatWhen = (iso: string) =>
  new Date(iso).toLocaleString("en-SG", {
    weekday: "short",
    day: "2-digit",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "Asia/Singapore",
  });

type KindFilter = "all" | "training" | "community" | "briefing";
type SortOption = "upcoming" | "most_enrolled" | "title";

export default function Events() {
  const queryClient = useQueryClient();
  const [search, setSearch] = useState("");
  const [kindFilter, setKindFilter] = useState<KindFilter>("all");
  const [sortBy, setSortBy] = useState<SortOption>("upcoming");
  const [telemetryOpen, setTelemetryOpen] = useState(false);

  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [picks, setPicks] = useState<Record<number, string>>({});
  const [expanded, setExpanded] = useState<number | null>(null);

  const [title, setTitle] = useState("");
  const [kind, setKind] = useState("training");
  const [moduleCode, setModuleCode] = useState("");
  const [venue, setVenue] = useState("BLCC Culinary Studio");
  const [start, setStart] = useState("");
  const [end, setEnd] = useState("");
  const [capacity, setCapacity] = useState(10);

  const [editingEvent, setEditingEvent] = useState<ScheduledEvent | null>(null);
  const [editTitle, setEditTitle] = useState("");
  const [editKind, setEditKind] = useState("training");
  const [editModuleCode, setEditModuleCode] = useState("");
  const [editVenue, setEditVenue] = useState("");
  const [editStart, setEditStart] = useState("");
  const [editEnd, setEditEnd] = useState("");
  const [editCapacity, setEditCapacity] = useState(10);
  const [editError, setEditError] = useState<string | null>(null);

  const [deletingEvent, setDeletingEvent] = useState<ScheduledEvent | null>(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const openEditModal = (ev: ScheduledEvent) => {
    setEditError(null);
    setEditingEvent(ev);
    setEditTitle(ev.title);
    setEditKind(ev.kind);
    setEditModuleCode(ev.module_code ?? "");
    setEditVenue(ev.venue);
    setEditStart(toSgtInput(ev.starts_at));
    setEditEnd(toSgtInput(ev.ends_at));
    setEditCapacity(ev.capacity);
  };

  const openDeleteModal = (ev: ScheduledEvent) => {
    setDeleteError(null);
    setDeletingEvent(ev);
  };

  const events = useQuery({
    queryKey: ["events"],
    queryFn: () => get<ScheduledEvent[]>("/api/events"),
  });
  const modules = useQuery({
    queryKey: ["modules"],
    queryFn: () => get<Module[]>("/api/modules"),
  });
  const people = useQuery({
    queryKey: ["people"],
    queryFn: () => get<Person[]>("/api/people"),
  });
  const enrollments = useQuery({
    queryKey: ["enrollments", expanded],
    queryFn: () => get<Enrollment[]>(`/api/events/${expanded}/enrollments`),
    enabled: expanded !== null,
  });

  const refresh = (...keys: string[]) => {
    for (const k of keys) queryClient.invalidateQueries({ queryKey: [k] });
  };

  const createEvent = useMutation({
    mutationFn: () =>
      post<ScheduledEvent>("/api/events", {
        title,
        kind,
        module_code: kind === "training" && moduleCode ? moduleCode : null,
        venue,
        starts_at: toSgtIso(start),
        ends_at: toSgtIso(end),
        capacity,
      }),
    onSuccess: (created) => {
      setError(null);
      setNotice(`Created “${created.title}”.`);
      setTitle("");
      setStart("");
      setEnd("");
      setTelemetryOpen(false);
      refresh("events", "launch-control");
    },
    onError: (err) => {
      setNotice(null);
      setError((err as Error).message);
    },
  });

  const enroll = useMutation({
    mutationFn: ({ eventId, personId }: { eventId: number; personId: number }) =>
      post(`/api/events/${eventId}/enroll`, { person_id: personId }),
    onSuccess: () => refresh("events", "enrollments", "launch-control"),
    onError: (err) => setError((err as Error).message),
  });

  const invite = useMutation({
    mutationFn: (eventId: number) =>
      post<{ queued: number; skipped_no_consent: number }>(
        `/api/events/${eventId}/invite`,
        { send_now: true },
      ),
    onSuccess: (r) => {
      setError(null);
      setNotice(
        `Queued ${r.queued} WhatsApp invite(s).` +
          (r.skipped_no_consent
            ? ` ${r.skipped_no_consent} skipped — no messaging consent.`
            : ""),
      );
      refresh("events");
    },
    onError: (err) => setError((err as Error).message),
  });

  const mark = useMutation({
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
    onSuccess: () => {
      setNotice("Attendance recorded. The completion now awaits approval.");
      refresh("enrollments", "launch-control", "pending-quals", "people");
    },
    onError: (err) => setError((err as Error).message),
  });

  const updateEvent = useMutation({
    mutationFn: () => {
      if (!editingEvent) throw new Error("No session selected");
      return patch<ScheduledEvent>(`/api/events/${editingEvent.id}`, {
        title: editTitle,
        kind: editKind,
        module_code: editKind === "training" && editModuleCode ? editModuleCode : null,
        venue: editVenue,
        starts_at: toSgtIso(editStart),
        ends_at: toSgtIso(editEnd),
        capacity: editCapacity,
      });
    },
    onSuccess: (updated) => {
      setError(null);
      setEditError(null);
      setEditingEvent(null);
      const renotified = updated.renotified_count ?? 0;
      const failed = updated.notification_failed_count ?? 0;
      if (renotified > 0) {
        setNotice(
          `Updated “${updated.title}”. Renotified ${renotified} participant(s) on WhatsApp with the change notice and a new availability poll.` +
            (failed > 0 ? ` (${failed} message send(s) failed.)` : ""),
        );
      } else {
        setNotice(
          `Updated “${updated.title}”. No WhatsApp notifications were sent because invites have not been sent yet (or schedule/venue/title did not change).`,
        );
      }
      refresh("events", "enrollments", "launch-control");
    },
    onError: (err) => setEditError((err as Error).message),
  });

  const deleteEvent = useMutation({
    mutationFn: (eventId: number) =>
      del<EventDeleteResult>(`/api/events/${eventId}`),
    onSuccess: (res) => {
      const deletedTitle = deletingEvent?.title ?? "session";
      setError(null);
      setDeleteError(null);
      if (expanded === res.event_id) setExpanded(null);
      setDeletingEvent(null);
      if (res.notified_count > 0) {
        setNotice(
          `Deleted “${deletedTitle}” and notified ${res.notified_count} participant(s) on WhatsApp.` +
            (res.failed_count > 0
              ? ` (${res.failed_count} notification send(s) failed.)`
              : ""),
        );
      } else {
        setNotice(
          `Deleted “${deletedTitle}”. No WhatsApp notifications were sent because invites had not been sent yet.`,
        );
      }
      refresh("events", "enrollments", "launch-control");
    },
    onError: (err) => setDeleteError((err as Error).message),
  });

  const counts = useMemo(() => {
    const list = events.data ?? [];
    let training = 0;
    let community = 0;
    let briefing = 0;
    let totalSeats = 0;
    let seatsTaken = 0;
    for (const ev of list) {
      if (ev.kind === "training") training += 1;
      else if (ev.kind === "community") community += 1;
      else briefing += 1;
      totalSeats += ev.capacity;
      seatsTaken += ev.seats_taken;
    }
    return {
      all: list.length,
      training,
      community,
      briefing,
      totalSeats,
      seatsTaken,
    };
  }, [events.data]);

  const filteredEvents = useMemo(() => {
    const list = events.data ?? [];
    const q = search.trim().toLowerCase();

    const matched = list.filter((ev) => {
      if (kindFilter !== "all" && ev.kind !== kindFilter) return false;
      if (!q) return true;
      return [ev.title, ev.venue, ev.module_code, ev.kind]
        .filter(Boolean)
        .join(" ")
        .toLowerCase()
        .includes(q);
    });

    return [...matched].sort((a, b) => {
      if (sortBy === "most_enrolled") return b.seats_taken - a.seats_taken;
      if (sortBy === "title") return a.title.localeCompare(b.title);
      return new Date(a.starts_at).getTime() - new Date(b.starts_at).getTime();
    });
  }, [events.data, search, kindFilter, sortBy]);

  if (events.isLoading) return <Spinner label="Loading events" />;

  return (
    <>
      <EmeraldBand>
        <EmeraldSearch
          value={search}
          onChange={setSearch}
          label="Search events"
          placeholder="Search sessions by title, venue, or CB module..."
        />

        <div
          role="tablist"
          aria-label="Filter sessions by type"
          className="mt-3 flex gap-2 overflow-x-auto pb-1"
        >
          <FilterPill
            active={kindFilter === "all"}
            onClick={() => setKindFilter("all")}
            label="All Sessions"
            count={counts.all}
          />
          <FilterPill
            active={kindFilter === "training"}
            onClick={() => setKindFilter("training")}
            label="Training"
            count={counts.training}
            tone="green"
            icon={
              <CheckCircleIcon
                className={`size-3.5 ${
                  kindFilter === "training" ? "text-white" : "text-emerald-300"
                }`}
              />
            }
          />
          <FilterPill
            active={kindFilter === "community"}
            onClick={() => setKindFilter("community")}
            label="Community"
            count={counts.community}
            tone="amber"
            icon={
              <span
                aria-hidden="true"
                className={`size-2 rounded-full ${
                  kindFilter === "community" ? "bg-cu-emerald" : "bg-amber-400"
                }`}
              />
            }
          />
          <FilterPill
            active={kindFilter === "briefing"}
            onClick={() => setKindFilter("briefing")}
            label="Briefing"
            count={counts.briefing}
          />
        </div>
      </EmeraldBand>

      <PageContent>
        <TelemetryBar
          title="Schedule New Session & Calendar Telemetry"
          open={telemetryOpen}
          onToggle={() => setTelemetryOpen((v) => !v)}
        >
          <div className="space-y-4">
            <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
              <TelemetryStat label="On Calendar" value={counts.all} />
              <TelemetryStat
                label="Training Slots"
                value={counts.training}
                tone="teal"
              />
              <TelemetryStat
                label="Seats Taken"
                value={`${counts.seatsTaken} / ${counts.totalSeats}`}
                tone="green"
              />
              <TelemetryStat
                label="Community Events"
                value={counts.community}
                tone="amber"
              />
            </div>

            <div className="rounded-xl border border-cu-line-soft bg-[#f8fafb] p-4">
              <div className="mb-3">
                <h2 className="text-sm font-bold text-cu-ink">
                  Schedule an event
                </h2>
                <p className="text-xs text-cu-body-text">
                  Locked calendar: Mon–Wed 0900–1200, Thu 1400–1700, one
                  Saturday a month, max 10 a session, no public holidays.
                </p>
              </div>
              <form
                className="grid gap-3.5 md:grid-cols-2"
                onSubmit={(e) => {
                  e.preventDefault();
                  createEvent.mutate();
                }}
              >
                <Field label="Title" required>
                  <input
                    className={inputClass}
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                    required
                  />
                </Field>
                <Field label="Type">
                  <select
                    className={inputClass}
                    value={kind}
                    onChange={(e) => setKind(e.target.value)}
                  >
                    <option value="training">Training (CB module)</option>
                    <option value="community">Community event</option>
                    <option value="briefing">Briefing</option>
                  </select>
                </Field>
                {kind === "training" && (
                  <Field
                    label="Module"
                    hint="Leave blank to keep the slot unassigned."
                  >
                    <select
                      className={inputClass}
                      value={moduleCode}
                      onChange={(e) => setModuleCode(e.target.value)}
                    >
                      <option value="">Not assigned yet</option>
                      {modules.data?.map((m) => (
                        <option key={m.code} value={m.code}>
                          {m.code} — {m.name}
                        </option>
                      ))}
                    </select>
                  </Field>
                )}
                <Field label="Venue" required>
                  <input
                    className={inputClass}
                    value={venue}
                    onChange={(e) => setVenue(e.target.value)}
                    required
                  />
                </Field>
                <Field label="Starts (Singapore time)" required>
                  <input
                    type="datetime-local"
                    className={inputClass}
                    value={start}
                    onChange={(e) => setStart(e.target.value)}
                    required
                  />
                </Field>
                <Field label="Ends (Singapore time)" required>
                  <input
                    type="datetime-local"
                    className={inputClass}
                    value={end}
                    onChange={(e) => setEnd(e.target.value)}
                    required
                  />
                </Field>
                <Field label="Capacity">
                  <input
                    type="number"
                    min={1}
                    className={inputClass}
                    value={capacity}
                    onChange={(e) => setCapacity(Number(e.target.value))}
                  />
                </Field>
                <div className="flex items-end">
                  <Button type="submit" disabled={createEvent.isPending}>
                    {createEvent.isPending ? "Creating…" : "Create event"}
                  </Button>
                </div>
              </form>
            </div>
          </div>
        </TelemetryBar>

        {error && <Banner tone="red">{error}</Banner>}
        {notice && (
          <Banner tone="green" onDismiss={() => setNotice(null)}>
            {notice}
          </Banner>
        )}

        <RosterHeader
          title="Scheduled Sessions"
          countLabel={`${filteredEvents.length} shown`}
          right={
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => setTelemetryOpen(true)}
                className="inline-flex items-center gap-1.5 rounded-xl bg-cu-teal-ink px-3 py-1.5 text-xs font-bold text-white transition hover:brightness-110"
              >
                <CalendarIcon className="size-3.5" />
                + Schedule
              </button>
              <label className="flex items-center gap-2 text-xs text-cu-body-text sm:text-sm">
                <span>Sort:</span>
                <select
                  value={sortBy}
                  onChange={(e) => setSortBy(e.target.value as SortOption)}
                  className="rounded-xl border border-cu-border-strong bg-cu-surface px-3 py-1.5 text-xs font-semibold text-cu-ink focus:border-cu-teal-ink focus:outline-none sm:text-sm"
                >
                  <option value="upcoming">Upcoming First</option>
                  <option value="most_enrolled">Most Enrolled</option>
                  <option value="title">Title (A–Z)</option>
                </select>
              </label>
            </div>
          }
        />

        <section aria-label="Scheduled sessions" className="flex flex-col gap-3.5">
          {filteredEvents.slice(0, 40).map((ev) => {
            const pct = ev.capacity
              ? Math.min(100, Math.round((ev.seats_taken / ev.capacity) * 100))
              : 0;
            const open = expanded === ev.id;
            const isTraining = ev.kind === "training";
            const isCommunity = ev.kind === "community";

            const badgeBg = isTraining
              ? "bg-[#0e6e68]"
              : isCommunity
                ? "bg-[#d97706]"
                : "bg-[#475569]";
            const dotTone = isTraining
              ? "bg-emerald-500"
              : isCommunity
                ? "bg-amber-400"
                : "bg-slate-400";
            const cardBorder = isCommunity
              ? "border-amber-300/90"
              : isTraining
                ? "border-emerald-200"
                : "border-cu-border";
            const kindPill = isTraining
              ? "border-emerald-300 bg-emerald-50 text-emerald-800"
              : isCommunity
                ? "border-amber-300 bg-amber-50 text-amber-800"
                : "border-cu-border bg-cu-line-soft text-cu-body-text";

            return (
              <article
                key={ev.id}
                className={`rounded-2xl border bg-cu-surface p-4 shadow-[0_1px_3px_rgba(31,42,46,0.06)] sm:p-5 ${cardBorder}`}
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="flex min-w-0 items-start gap-3">
                    <div
                      className={`relative flex size-12 shrink-0 items-center justify-center rounded-2xl text-xs font-extrabold tracking-tight text-white shadow-xs ${badgeBg}`}
                    >
                      {ev.module_code || (isCommunity ? "COM" : "BRF")}
                      <span
                        aria-hidden="true"
                        className={`absolute -right-0.5 -top-0.5 size-3 rounded-full ring-2 ring-white ${dotTone}`}
                      />
                    </div>

                    <div className="min-w-0">
                      <h2 className="text-[1.0625rem] font-bold leading-snug text-cu-ink">
                        {ev.title}
                      </h2>
                      <p className="mt-0.5 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-xs sm:text-sm">
                        <span className="font-medium text-cu-teal-ink">
                          {formatWhen(ev.starts_at)}
                        </span>
                        <span aria-hidden="true" className="text-cu-muted">
                          •
                        </span>
                        <span className="text-cu-body-text">{ev.venue}</span>
                      </p>
                    </div>
                  </div>

                  <div className="flex shrink-0 flex-col items-end gap-1">
                    <span
                      className={`rounded-lg border px-2.5 py-0.5 text-xs font-bold ${kindPill}`}
                    >
                      {ev.module_code ? `${ev.module_code} • ${ev.kind}` : ev.kind}
                    </span>
                    <span className="text-[11px] font-medium tabular-nums text-cu-muted">
                      {ev.seats_taken}/{ev.capacity} seats
                    </span>
                  </div>
                </div>

                {/* Enrolment & WhatsApp RSVP Track */}
                <div className="mt-3.5 rounded-xl border border-cu-line-soft bg-[#f8fafb] px-3.5 py-3">
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span className="font-medium text-cu-body-text">
                      Enrolment &amp; WhatsApp RSVP
                    </span>
                    <span className="font-bold tabular-nums text-cu-ink">
                      {ev.seats_taken} of {ev.capacity} enrolled ({pct}%)
                    </span>
                  </div>
                  <div className="mt-2 flex h-2 w-full overflow-hidden rounded-full bg-slate-200">
                    <div
                      className={`h-full rounded-full ${
                        pct >= 100 ? "bg-[#d97706]" : "bg-[#0f8a5f]"
                      }`}
                      style={{ width: `${pct}%` }}
                    />
                  </div>
                  <p className="mt-2 flex flex-wrap items-center justify-between gap-2 text-xs tabular-nums text-cu-body-text">
                    <span>
                      <span className="font-semibold text-cu-green">
                        {ev.acknowledged_yes} yes
                      </span>
                      {" · "}
                      <span className="font-semibold text-cu-red">
                        {ev.acknowledged_no} no
                      </span>
                      {" · "}
                      <span>{ev.awaiting_reply} awaiting reply</span>
                    </span>
                    <span
                      className={`rounded-md px-2 py-0.5 text-[11px] font-semibold ${
                        ev.invites_sent_count > 0
                          ? "bg-emerald-50 text-emerald-700 border border-emerald-200"
                          : "bg-slate-100 text-slate-600 border border-slate-200"
                      }`}
                    >
                      {ev.invites_sent_count > 0
                        ? `WhatsApp sent (${ev.invites_sent_count})`
                        : "WhatsApp not sent yet"}
                    </span>
                  </p>
                </div>

                {/* Enrol someone row — sorted with Keen respondents on top, non-keen pushed below */}
                <div className="mt-3 flex flex-wrap items-center gap-2 rounded-xl border border-cu-line-soft bg-cu-page px-3 py-2">
                  <select
                    aria-label={`Choose a person to enrol in ${ev.title}`}
                    className="min-w-0 flex-1 rounded-lg border border-cu-border-strong bg-white px-3 py-1.5 text-xs font-medium text-cu-ink focus:border-cu-teal-ink focus:outline-none sm:text-sm"
                    value={picks[ev.id] ?? ""}
                    onChange={(e) =>
                      setPicks({ ...picks, [ev.id]: e.target.value })
                    }
                  >
                    <option value="">Add someone to this session…</option>
                    {[...(people.data ?? [])]
                      .sort((a, b) => {
                        const score = (p: Person) => {
                          const fs = p.feedback_summary;
                          if (
                            fs?.keen_for_next &&
                            ev.module_code &&
                            fs.keen_target_module === ev.module_code
                          ) {
                            return 0;
                          }
                          if (fs?.keen_for_next) return 1;
                          if (fs?.priority_tier === "declined") return 3;
                          return 2;
                        };
                        const diff = score(a) - score(b);
                        return diff !== 0
                          ? diff
                          : a.preferred_name.localeCompare(b.preferred_name);
                      })
                      .map((p) => {
                        const fs = p.feedback_summary;
                        const prefix =
                          fs?.keen_for_next &&
                          ev.module_code &&
                          fs.keen_target_module === ev.module_code
                            ? `★ KEEN FOR ${ev.module_code} — `
                            : fs?.keen_for_next
                              ? "★ KEEN — "
                              : fs?.priority_tier === "declined"
                                ? "[Lower priority] "
                                : "";
                        return (
                          <option key={p.id} value={p.id}>
                            {prefix}
                            {p.preferred_name} — {p.phone_e164}
                          </option>
                        );
                      })}
                  </select>
                  <button
                    type="button"
                    disabled={!picks[ev.id] || enroll.isPending}
                    onClick={() => {
                      enroll.mutate({
                        eventId: ev.id,
                        personId: Number(picks[ev.id]),
                      });
                      setPicks({ ...picks, [ev.id]: "" });
                    }}
                    className="rounded-xl bg-cu-teal-ink px-3.5 py-1.5 text-xs font-bold text-white transition hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-45"
                  >
                    Enrol
                  </button>
                </div>

                {/* Bottom action row */}
                <div className="mt-3.5 flex flex-wrap items-center justify-between gap-2 border-t border-cu-line-soft pt-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      disabled={invite.isPending}
                      onClick={() => invite.mutate(ev.id)}
                      className="inline-flex items-center gap-1.5 rounded-xl border border-emerald-200 bg-emerald-50/80 px-3 py-1.5 text-xs font-semibold text-emerald-700 transition hover:bg-emerald-100 disabled:opacity-50"
                    >
                      <WhatsAppIcon />
                      Send WhatsApp Invites
                    </button>

                    {ev.module_code === "CB2" && (
                      <button
                        type="button"
                        onClick={() => {
                          const url = `${window.location.origin}/register-CB2?event_id=${ev.id}`;
                          navigator.clipboard
                            ?.writeText(url)
                            .then(() =>
                              setNotice(
                                `Copied CB2 registration link for “${ev.title}”: ${url}`,
                              ),
                            )
                            .catch(() =>
                              setNotice(`CB2 registration link: ${url}`),
                            );
                        }}
                        className="inline-flex items-center gap-1.5 rounded-xl border border-cu-orange/45 bg-cu-orange-tint/70 px-3 py-1.5 text-xs font-semibold text-cu-orange-ink transition hover:bg-cu-orange-tint"
                      >
                        Copy CB2 Registration Link
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={() => {
                        const mod = ev.module_code || "COMMUNITY";
                        const url = `${window.location.origin}/feedback-${mod}?event_id=${ev.id}`;
                        navigator.clipboard
                          ?.writeText(url)
                          .then(() =>
                            setNotice(
                              `Copied 2-min feedback link for “${ev.title}”: ${url}`,
                            ),
                          )
                          .catch(() =>
                            setNotice(`2-min feedback link: ${url}`),
                          );
                      }}
                      className="inline-flex items-center gap-1.5 rounded-xl border border-cu-teal-edge bg-cu-teal-tint/60 px-3 py-1.5 text-xs font-semibold text-cu-teal-ink transition hover:bg-cu-teal-tint"
                    >
                      Copy 2-Min Feedback Link
                    </button>

                    <button
                      type="button"
                      onClick={() => openEditModal(ev)}
                      title={
                        ev.invites_sent_count > 0
                          ? "Edit session (will renotify invited users on WhatsApp with a new availability poll)"
                          : "Edit session (no WhatsApp notifications will be sent yet)"
                      }
                      className="inline-flex items-center gap-1.5 rounded-xl border border-cu-border-strong bg-white px-3 py-1.5 text-xs font-semibold text-cu-ink transition hover:bg-cu-line-soft"
                    >
                      <PencilIcon />
                      Edit
                    </button>

                    <button
                      type="button"
                      onClick={() => openDeleteModal(ev)}
                      title={
                        ev.invites_sent_count > 0
                          ? "Delete session (will notify invited users on WhatsApp)"
                          : "Delete session (no WhatsApp notifications will be sent yet)"
                      }
                      className="inline-flex items-center gap-1.5 rounded-xl border border-cu-red/30 bg-white px-3 py-1.5 text-xs font-semibold text-cu-red transition hover:bg-cu-red-tint"
                    >
                      <TrashIcon />
                      Delete
                    </button>
                  </div>

                  <button
                    type="button"
                    onClick={() => setExpanded(open ? null : ev.id)}
                    className="text-xs font-bold text-cu-teal-ink transition hover:underline sm:text-sm"
                  >
                    {open ? "Hide Attendance ↑" : `Attendance (${ev.seats_taken}) →`}
                  </button>
                </div>

                {open && (
                  <div className="mt-3.5 rounded-xl border border-cu-line-soft bg-[#f8fafb] p-3.5">
                    {enrollments.isLoading ? (
                      <Spinner label="Loading attendance" />
                    ) : enrollments.data?.length ? (
                      <ul className="divide-y divide-cu-border">
                        {enrollments.data.map((row) => (
                          <li
                            key={row.id}
                            className="flex flex-wrap items-center justify-between gap-3 py-2.5 first:pt-0 last:pb-0"
                          >
                            <div>
                              <p className="text-sm font-bold text-cu-ink">
                                {row.preferred_name}
                              </p>
                              <p className="text-xs text-cu-body-text">
                                Status: {row.status}
                              </p>
                            </div>
                            <div className="flex gap-2">
                              <button
                                type="button"
                                disabled={mark.isPending}
                                onClick={() =>
                                  mark.mutate({
                                    eventId: ev.id,
                                    personId: row.person_id,
                                    attended: true,
                                    outcome: ev.assessment_required
                                      ? "pass"
                                      : undefined,
                                  })
                                }
                                className="rounded-xl bg-[#0e6e68] px-3 py-1.5 text-xs font-bold text-white transition hover:brightness-110 disabled:opacity-50"
                              >
                                Attended
                              </button>
                              <button
                                type="button"
                                disabled={mark.isPending}
                                onClick={() =>
                                  mark.mutate({
                                    eventId: ev.id,
                                    personId: row.person_id,
                                    attended: false,
                                  })
                                }
                                className="rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 transition hover:bg-slate-100 disabled:opacity-50"
                              >
                                No show
                              </button>
                            </div>
                          </li>
                        ))}
                      </ul>
                    ) : (
                      <p className="text-xs text-cu-body-text">
                        Nobody enrolled yet.
                      </p>
                    )}
                  </div>
                )}
              </article>
            );
          })}

          {filteredEvents.length === 0 && (
            <p className="rounded-2xl border border-cu-border bg-cu-surface p-8 text-center text-base text-cu-body-text">
              No sessions match your current filter.
            </p>
          )}
        </section>
      </PageContent>

      {/* Edit Session Modal */}
      {editingEvent && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="edit-session-title"
          onClick={() => {
            if (!updateEvent.isPending) setEditingEvent(null);
          }}
        >
          <div
            className="max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-2xl border border-cu-border bg-cu-surface p-5 shadow-xl sm:p-6"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3 border-b border-cu-line-soft pb-3.5">
              <div>
                <h2
                  id="edit-session-title"
                  className="text-lg font-bold text-cu-ink"
                >
                  Edit Session
                </h2>
                <p className="mt-0.5 text-xs text-cu-body-text">
                  Update the session details below.
                </p>
              </div>
              <button
                type="button"
                disabled={updateEvent.isPending}
                onClick={() => setEditingEvent(null)}
                className="rounded-xl border border-cu-border-strong px-3 py-1.5 text-xs font-semibold text-cu-body-text hover:bg-cu-line-soft disabled:opacity-50"
              >
                Close
              </button>
            </div>

            {/* User-side WhatsApp implication notice */}
            <div
              className={`mt-4 rounded-xl border p-3.5 text-xs leading-relaxed ${
                editingEvent.invites_sent_count > 0
                  ? "border-amber-300 bg-[#fffbeb] text-amber-950"
                  : "border-cu-border bg-[#f8fafb] text-cu-body-text"
              }`}
            >
              <div className="flex items-start gap-2.5">
                {editingEvent.invites_sent_count > 0 ? (
                  <AlertTriangleIcon className="mt-0.5 size-4 text-amber-600" />
                ) : (
                  <WhatsAppIcon className="mt-0.5 size-4 text-cu-teal-ink" />
                )}
                <div className="space-y-1">
                  <p className="font-bold text-cu-ink">
                    {editingEvent.invites_sent_count > 0
                      ? `User Impact: Will renotify ${editingEvent.invites_sent_count} participant(s) on WhatsApp`
                      : "User Impact: Nothing will happen on WhatsApp yet"}
                  </p>
                  {editingEvent.invites_sent_count > 0 ? (
                    <p>
                      WhatsApp messages have already been sent for this session.
                      Saving changes to the title, date/time, or venue will{" "}
                      <strong>renotify</strong> invited participants with the
                      change (e.g.{" "}
                      <em>
                        &ldquo;{editingEvent.title} on DD/MM/YYYY has been moved
                        to DD/MM/YYYY&rdquo;
                      </em>
                      ) and send a <strong>new availability poll</strong>. Prior
                      RSVP counts will reset so they can confirm for the new
                      details.
                    </p>
                  ) : (
                    <p>
                      WhatsApp messages have <strong>not been sent yet</strong>{" "}
                      for this session, so editing now will{" "}
                      <strong>not notify</strong> anyone on WhatsApp. (Note:
                      once WhatsApp invites are sent, any future edit will
                      automatically renotify participants and send a new
                      availability poll.)
                    </p>
                  )}
                </div>
              </div>
            </div>

            {editError && (
              <div className="mt-3">
                <Banner tone="red">{editError}</Banner>
              </div>
            )}

            <form
              className="mt-4 grid gap-3.5 md:grid-cols-2"
              onSubmit={(e) => {
                e.preventDefault();
                updateEvent.mutate();
              }}
            >
              <Field label="Title" required>
                <input
                  className={inputClass}
                  value={editTitle}
                  onChange={(e) => setEditTitle(e.target.value)}
                  required
                />
              </Field>
              <Field label="Type">
                <select
                  className={inputClass}
                  value={editKind}
                  onChange={(e) => setEditKind(e.target.value)}
                >
                  <option value="training">Training (CB module)</option>
                  <option value="community">Community event</option>
                  <option value="briefing">Briefing</option>
                </select>
              </Field>
              {editKind === "training" && (
                <Field
                  label="Module"
                  hint="Leave blank to keep the slot unassigned."
                >
                  <select
                    className={inputClass}
                    value={editModuleCode}
                    onChange={(e) => setEditModuleCode(e.target.value)}
                  >
                    <option value="">Not assigned yet</option>
                    {modules.data?.map((m) => (
                      <option key={m.code} value={m.code}>
                        {m.code} — {m.name}
                      </option>
                    ))}
                  </select>
                </Field>
              )}
              <Field label="Venue" required>
                <input
                  className={inputClass}
                  value={editVenue}
                  onChange={(e) => setEditVenue(e.target.value)}
                  required
                />
              </Field>
              <Field label="Starts (Singapore time)" required>
                <input
                  type="datetime-local"
                  className={inputClass}
                  value={editStart}
                  onChange={(e) => setEditStart(e.target.value)}
                  required
                />
              </Field>
              <Field label="Ends (Singapore time)" required>
                <input
                  type="datetime-local"
                  className={inputClass}
                  value={editEnd}
                  onChange={(e) => setEditEnd(e.target.value)}
                  required
                />
              </Field>
              <Field label="Capacity">
                <input
                  type="number"
                  min={1}
                  className={inputClass}
                  value={editCapacity}
                  onChange={(e) => setEditCapacity(Number(e.target.value))}
                />
              </Field>

              <div className="mt-2 flex flex-wrap items-center justify-end gap-2 md:col-span-2">
                <Button
                  type="button"
                  variant="ghost"
                  disabled={updateEvent.isPending}
                  onClick={() => setEditingEvent(null)}
                >
                  Cancel
                </Button>
                <Button type="submit" disabled={updateEvent.isPending}>
                  {updateEvent.isPending
                    ? "Saving…"
                    : editingEvent.invites_sent_count > 0
                      ? "Save & Renotify Users"
                      : "Save Changes"}
                </Button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Delete Session Modal */}
      {deletingEvent && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="delete-session-title"
          onClick={() => {
            if (!deleteEvent.isPending) setDeletingEvent(null);
          }}
        >
          <div
            className="w-full max-w-lg rounded-2xl border border-cu-border bg-cu-surface p-5 shadow-xl sm:p-6"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3 border-b border-cu-line-soft pb-3.5">
              <div>
                <h2
                  id="delete-session-title"
                  className="text-lg font-bold text-cu-ink"
                >
                  Delete Session
                </h2>
                <p className="mt-0.5 text-xs text-cu-body-text">
                  This action permanently removes the event and its enrollments.
                </p>
              </div>
              <button
                type="button"
                disabled={deleteEvent.isPending}
                onClick={() => setDeletingEvent(null)}
                className="rounded-xl border border-cu-border-strong px-3 py-1.5 text-xs font-semibold text-cu-body-text hover:bg-cu-line-soft disabled:opacity-50"
              >
                Close
              </button>
            </div>

            <div className="mt-4 rounded-xl border border-cu-line-soft bg-cu-page p-3.5 text-xs">
              <p className="text-sm font-bold text-cu-ink">
                {deletingEvent.title}
              </p>
              <p className="mt-1 text-cu-body-text">
                {formatWhen(deletingEvent.starts_at)} • {deletingEvent.venue}
              </p>
              <p className="mt-1 text-cu-muted">
                {deletingEvent.seats_taken} enrolled participant(s)
              </p>
            </div>

            {/* User-side WhatsApp implication notice */}
            <div
              className={`mt-4 rounded-xl border p-3.5 text-xs leading-relaxed ${
                deletingEvent.invites_sent_count > 0
                  ? "border-cu-red/30 bg-cu-red-tint/60 text-cu-ink"
                  : "border-cu-border bg-[#f8fafb] text-cu-body-text"
              }`}
            >
              <div className="flex items-start gap-2.5">
                {deletingEvent.invites_sent_count > 0 ? (
                  <AlertTriangleIcon className="mt-0.5 size-4 text-cu-red" />
                ) : (
                  <WhatsAppIcon className="mt-0.5 size-4 text-cu-teal-ink" />
                )}
                <div className="space-y-1">
                  <p className="font-bold text-cu-ink">
                    {deletingEvent.invites_sent_count > 0
                      ? `User Impact: Will notify ${deletingEvent.invites_sent_count} participant(s) on WhatsApp`
                      : "User Impact: Nothing will happen on WhatsApp yet"}
                  </p>
                  {deletingEvent.invites_sent_count > 0 ? (
                    <p>
                      WhatsApp messages have already been sent for this session.
                      Deleting it will automatically send a{" "}
                      <strong>cancellation message</strong> on WhatsApp to all{" "}
                      {deletingEvent.invites_sent_count} invited participant(s).
                      (If WhatsApp messages had not been sent yet, nothing would
                      be sent.)
                    </p>
                  ) : (
                    <p>
                      WhatsApp messages have <strong>not been sent yet</strong>{" "}
                      for this session, so deleting it now will{" "}
                      <strong>not notify</strong> anyone on WhatsApp. (Note: if
                      you delete a session after WhatsApp messages are sent,
                      participants will be notified of the cancellation.)
                    </p>
                  )}
                </div>
              </div>
            </div>

            {deleteError && (
              <div className="mt-3">
                <Banner tone="red">{deleteError}</Banner>
              </div>
            )}

            <div className="mt-5 flex flex-wrap items-center justify-end gap-2">
              <Button
                type="button"
                variant="ghost"
                disabled={deleteEvent.isPending}
                onClick={() => setDeletingEvent(null)}
              >
                Cancel
              </Button>
              <Button
                type="button"
                variant="danger"
                disabled={deleteEvent.isPending}
                onClick={() => deleteEvent.mutate(deletingEvent.id)}
              >
                {deleteEvent.isPending
                  ? "Deleting…"
                  : deletingEvent.invites_sent_count > 0
                    ? "Delete & Notify Users"
                    : "Delete Session"}
              </Button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
