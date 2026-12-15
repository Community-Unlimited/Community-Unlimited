/**
 * Admin Feedback & Priority Contact Queue (/kopinity/feedback).
 *
 * Surfaces 2-minute post-session check-ins with strict priority ordering:
 *   1. Participants who tapped "I'm keen — contact me!" are pinned at the TOP
 *      with 1-click WhatsApp, Call, and Enrol actions for CB2 / next modules.
 *   2. Participants who chose "Not right now / Maybe later" are visibly pushed
 *      BELOW the keen list.
 */

import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { get, post } from "../api/client";
import type {
  CB1Analytics,
  FeedbackQueueItem,
  FeedbackQueueResponse,
  ScheduledEvent,
} from "../api/types";
import {
  CheckCircleIcon,
  DownloadIcon,
  PhoneIcon,
  RefreshIcon,
  WhatsAppIcon,
} from "../components/icons";
import {
  Banner,
  EmeraldBand,
  EmeraldSearch,
  FilterPill,
  PageContent,
  RosterHeader,
  Spinner,
  TelemetryBar,
  TelemetryStat,
} from "../components/ui";

type QueueFilter =
  | "all"
  | "keen"
  | "not_keen"
  | "after_cb1"
  | "after_cb2"
  | "volunteer_yes";

const ENJOYMENT_LABELS: Record<string, string> = {
  loved: "Loved it!",
  good: "Pretty good!",
  okay: "Not quite my cup of kopi",
};

const CONFIDENCE_LABELS: Record<string, string> = {
  confident: "Bring on the beans!",
  getting_there: "Getting there!",
  needs_guidance: "Kopi lifeline",
};

const IMPROVEMENT_LABELS: Record<string, string> = {
  more_hands_on: "More hands-on brewing",
  more_tasting: "More kopi tasting",
  more_tips: "More tips & explanations",
  slower_pace: "A slower pace",
  more_questions: "More time for questions",
  just_right: "Just right for me",
  something_else: "Something else",
};

const SOURCE_LABELS: Record<string, string> = {
  friend_family: "Friend / neighbour / family",
  whatsapp: "WhatsApp",
  facebook_instagram: "Facebook / Instagram",
  poster_flyer: "Poster / banner / flyer",
  aac_rn_cc: "AAC / RN / CC",
  onepa: "onePA",
  kopinity_event: "KOPINITY event / demo",
  kopinity_website: "KOPINITY website",
  something_else: "Something else",
  unknown: "Can't quite remember",
};

const INTEREST_LABELS: Record<string, string> = {
  yes: "Yes",
  maybe: "Maybe",
  no: "Not right now",
};

const SHARE_LINKS = [
  { label: "Member Passport (/passport)", path: "/passport" },
  { label: "Event Registration (/register)", path: "/register" },
  { label: "CB1 Feedback QR (/feedback-CB1)", path: "/feedback-CB1" },
  { label: "CB2 Feedback QR (/feedback-CB2)", path: "/feedback-CB2" },
  { label: "CB3 Feedback QR (/feedback-CB3)", path: "/feedback-CB3" },
  { label: "CB4 Feedback QR (/feedback-CB4)", path: "/feedback-CB4" },
];

function formatDateTime(iso: string): string {
  return new Date(iso).toLocaleString("en-SG", {
    day: "2-digit",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "Asia/Singapore",
  });
}

function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "CU";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
}

function csvCell(value: string | number | boolean | null | undefined): string {
  const str = String(value ?? "");
  const safe = /^[=+\-@]/.test(str) ? `'${str}` : str;
  return `"${safe.replaceAll('"', '""')}"`;
}

function exportPriorityCsv(items: FeedbackQueueItem[]) {
  const headers = [
    "Priority Rank",
    "Priority Group",
    "Member ID",
    "Preferred Name",
    "Phone",
    "WhatsApp Consent",
    "Session Completed",
    "Next Step Target",
    "CB2 Contact Opt-In",
    "Community Contact Opt-In",
    "Overall Priority Opt-In",
    "CB2 Interest",
    "Community Interest",
    "Session Satisfaction",
    "Brewing Confidence (Self-Report)",
    "Improvement Priority",
    "Improvement Detail",
    "Decision Source",
    "Decision Source Detail",
    "Reflection (Private)",
    "Submitted (SGT)",
  ];
  const lines = [
    headers.map(csvCell).join(","),
    ...items.map((item) =>
      [
        item.priority_rank,
        item.priority_group === "keen" ? "PRIORITY — KEEN" : "LOWER — NOT KEEN",
        item.member_code,
        item.preferred_name,
        item.phone_e164,
        item.whatsapp_consent ? "Yes" : "No",
        item.module_code,
        item.next_module_code ?? "",
        item.contact_opt_in_cb2 === true
          ? "Yes"
          : item.contact_opt_in_cb2 === false
            ? "No"
            : "",
        item.contact_opt_in_community === true
          ? "Yes"
          : item.contact_opt_in_community === false
            ? "No"
            : "",
        item.keen_to_be_contacted ? "Yes" : "No",
        INTEREST_LABELS[item.wants_more_kopi] ?? item.wants_more_kopi,
        INTEREST_LABELS[item.wants_to_volunteer] ?? item.wants_to_volunteer,
        ENJOYMENT_LABELS[item.session_enjoyment] ?? item.session_enjoyment,
        item.brewing_confidence
          ? (CONFIDENCE_LABELS[item.brewing_confidence] ?? item.brewing_confidence)
          : "",
        item.improvement_priority
          ? (IMPROVEMENT_LABELS[item.improvement_priority] ??
              item.improvement_priority)
          : "",
        item.improvement_other ?? "",
        item.decision_source
          ? (SOURCE_LABELS[item.decision_source] ?? item.decision_source)
          : "",
        item.decision_source_other ?? "",
        item.comments ?? "",
        formatDateTime(item.submitted_at),
      ]
        .map(csvCell)
        .join(","),
    ),
  ];

  const blob = new Blob([lines.join("\r\n")], {
    type: "text/csv;charset=utf-8;",
  });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = `kopinity-priority-queue-${new Date().toISOString().slice(0, 10)}.csv`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

export default function FeedbackQueue() {
  const queryClient = useQueryClient();
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<QueueFilter>("all");
  const [telemetryOpen, setTelemetryOpen] = useState(true);
  const [intelligenceOpen, setIntelligenceOpen] = useState(false);
  const [enrolPicks, setEnrolPicks] = useState<Record<number, string>>({});
  const [copiedPath, setCopiedPath] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const feedback = useQuery({
    queryKey: ["feedback-queue"],
    queryFn: () => get<FeedbackQueueResponse>("/api/feedback"),
  });

  const analytics = useQuery({
    queryKey: ["feedback-analytics"],
    queryFn: () => get<CB1Analytics>("/api/feedback/analytics"),
  });

  const events = useQuery({
    queryKey: ["events", "upcoming"],
    queryFn: () => get<ScheduledEvent[]>("/api/events?upcoming_only=true"),
  });

  const enrolMutation = useMutation({
    mutationFn: ({ eventId, personId }: { eventId: number; personId: number }) =>
      post(`/api/events/${eventId}/enroll`, { person_id: personId }),
    onSuccess: () => {
      setError(null);
      setNotice("Participant enrolled into the upcoming session.");
      queryClient.invalidateQueries({ queryKey: ["events"] });
      queryClient.invalidateQueries({ queryKey: ["feedback-queue"] });
    },
    onError: (err) => setError((err as Error).message),
  });

  async function copyPublicLink(path: string, label: string) {
    const fullUrl = `${window.location.origin}${path}`;
    try {
      await navigator.clipboard.writeText(fullUrl);
      setCopiedPath(path);
      setNotice(`Copied ${label} link: ${fullUrl}`);
      window.setTimeout(() => setCopiedPath((prev) => (prev === path ? null : prev)), 2500);
    } catch {
      setNotice(`Shareable link for ${label}: ${fullUrl}`);
    }
  }

  const filteredItems = useMemo(() => {
    const items = feedback.data?.items ?? [];
    const q = search.trim().toLowerCase();

    return items.filter((item) => {
      if (filter === "keen" && !item.keen_to_be_contacted) return false;
      if (filter === "not_keen" && item.keen_to_be_contacted) return false;
      if (filter === "after_cb1" && item.module_code !== "CB1") return false;
      if (filter === "after_cb2" && item.module_code !== "CB2") return false;
      if (filter === "volunteer_yes" && item.wants_to_volunteer !== "yes")
        return false;

      if (!q) return true;
      const haystack = [
        item.preferred_name,
        item.full_name ?? "",
        item.phone_e164,
        item.member_code,
        item.module_code,
        item.next_module_code ?? "",
        item.comments ?? "",
      ]
        .join(" ")
        .toLowerCase();
      return haystack.includes(q);
    });
  }, [feedback.data?.items, filter, search]);

  const keenItems = useMemo(
    () => filteredItems.filter((i) => i.keen_to_be_contacted),
    [filteredItems],
  );
  const notKeenItems = useMemo(
    () => filteredItems.filter((i) => !i.keen_to_be_contacted),
    [filteredItems],
  );

  const summary = feedback.data?.summary;
  const cb1Count = summary?.by_module["CB1"]?.total ?? 0;
  const cb2Count = summary?.by_module["CB2"]?.total ?? 0;

  if (feedback.isLoading) {
    return <Spinner label="Loading post-session feedback queue" />;
  }

  const renderCard = (item: FeedbackQueueItem, indexInGroup: number) => {
    const isKeen = item.keen_to_be_contacted;
    const whatsappDigits = item.phone_e164.replace(/\D/g, "");
    const targetLabel =
      item.next_module_code === "VOLUNTEER"
        ? "Kopinity Volunteering"
        : item.next_module_code || "Next Session";

    const matchingEvents = (events.data ?? [])
      .filter((ev) => ev.status !== "cancelled")
      .sort((a, b) => {
        const aMatch =
          item.next_module_code && a.module_code === item.next_module_code ? 0 : 1;
        const bMatch =
          item.next_module_code && b.module_code === item.next_module_code ? 0 : 1;
        if (aMatch !== bMatch) return aMatch - bMatch;
        return new Date(a.starts_at).getTime() - new Date(b.starts_at).getTime();
      });

    return (
      <article
        key={item.feedback_id}
        className={`rounded-2xl border p-4 shadow-[0_1px_3px_rgba(31,42,46,0.06)] sm:p-5 ${
          isKeen
            ? "border-emerald-300 bg-cu-surface"
            : "border-cu-border bg-cu-page/90 opacity-95"
        }`}
      >
        <div className="flex items-start justify-between gap-3">
          <div className="flex min-w-0 items-start gap-3">
            <div
              className={`relative flex size-12 shrink-0 items-center justify-center rounded-2xl text-base font-bold text-white shadow-xs ${
                isKeen ? "bg-[#0e6e68]" : "bg-[#64748b]"
              }`}
            >
              {isKeen ? `#${indexInGroup + 1}` : getInitials(item.preferred_name)}
              <span
                aria-hidden="true"
                className={`absolute -right-0.5 -top-0.5 size-3 rounded-full ring-2 ring-white ${
                  isKeen ? "bg-emerald-400" : "bg-slate-300"
                }`}
              />
            </div>

            <div className="min-w-0">
              <h3 className="truncate text-[1.0625rem] font-bold leading-snug text-cu-ink">
                {item.preferred_name}
              </h3>
              <p className="mt-0.5 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-xs sm:text-sm">
                <span className="font-semibold text-cu-teal-ink">
                  After {item.module_code}
                </span>
                <span aria-hidden="true" className="text-cu-muted">
                  •
                </span>
                <span className="text-cu-body-text">
                  Next: <strong className="text-cu-ink">{targetLabel}</strong>
                </span>
              </p>
              <p className="mt-0.5 text-[11px] text-cu-muted">
                Submitted {formatDateTime(item.submitted_at)} · {item.phone_e164}
              </p>
            </div>
          </div>

          <div className="flex shrink-0 flex-col items-end gap-1">
            {isKeen ? (
              <span className="rounded-lg border border-emerald-300 bg-emerald-50 px-2.5 py-0.5 text-xs font-bold text-emerald-800">
                ★ Keen — Contact First
              </span>
            ) : (
              <span className="rounded-lg border border-cu-border bg-cu-line-soft px-2.5 py-0.5 text-xs font-semibold text-cu-body-text">
                Not Keen (Lower Priority)
              </span>
            )}
            <span className="text-[11px] font-medium tabular-nums text-cu-muted">
              {item.member_code}
            </span>
          </div>
        </div>

        {/* Response summary pills */}
        <div className="mt-3 flex flex-wrap gap-1.5">
          {item.contact_opt_in_cb2 === true && (
            <span className="rounded-md border border-cu-green/35 bg-cu-green-tint px-2 py-0.5 text-[11px] font-bold text-cu-green">
              ★ CB2 Contact Opt-In
            </span>
          )}
          {item.contact_opt_in_community === true && (
            <span className="rounded-md border border-cu-teal-edge bg-cu-teal-tint px-2 py-0.5 text-[11px] font-bold text-cu-teal-ink">
              ★ Community Contact Opt-In
            </span>
          )}

          <span
            className={`rounded-md border px-2 py-0.5 text-[11px] font-bold ${
              item.wants_to_volunteer === "yes"
                ? "border-cu-green/35 bg-cu-green-tint text-cu-green"
                : item.wants_to_volunteer === "maybe"
                  ? "border-cu-amber/30 bg-cu-amber-tint text-cu-amber"
                  : "border-cu-border bg-cu-line-soft text-cu-body-text"
            }`}
          >
            Community Interest:{" "}
            {INTEREST_LABELS[item.wants_to_volunteer] ?? item.wants_to_volunteer}
          </span>

          <span
            className={`rounded-md border px-2 py-0.5 text-[11px] font-semibold ${
              item.wants_more_kopi === "yes"
                ? "border-cu-teal-edge bg-cu-teal-tint text-cu-teal-ink"
                : "border-cu-border bg-cu-line-soft text-cu-body-text"
            }`}
          >
            CB2 Interest:{" "}
            {INTEREST_LABELS[item.wants_more_kopi] ?? item.wants_more_kopi}
          </span>

          <span className="rounded-md border border-cu-border bg-white px-2 py-0.5 text-[11px] font-medium text-cu-body-text">
            Satisfaction:{" "}
            {ENJOYMENT_LABELS[item.session_enjoyment] ?? item.session_enjoyment}
          </span>

          {item.brewing_confidence && (
            <span className="rounded-md border border-cu-border bg-white px-2 py-0.5 text-[11px] font-medium text-cu-body-text">
              Confidence:{" "}
              {CONFIDENCE_LABELS[item.brewing_confidence] ??
                item.brewing_confidence}
            </span>
          )}

          {item.improvement_priority && (
            <span className="rounded-md border border-cu-amber/25 bg-cu-amber-tint/50 px-2 py-0.5 text-[11px] font-medium text-cu-amber">
              Improve:{" "}
              {IMPROVEMENT_LABELS[item.improvement_priority] ??
                item.improvement_priority}
              {item.improvement_other ? ` (${item.improvement_other})` : ""}
            </span>
          )}

          {item.decision_source && (
            <span className="rounded-md border border-cu-border bg-cu-page px-2 py-0.5 text-[11px] font-medium text-cu-body-text">
              Source:{" "}
              {SOURCE_LABELS[item.decision_source] ?? item.decision_source}
              {item.decision_source_other
                ? ` (${item.decision_source_other})`
                : ""}
            </span>
          )}

          <span
            className={`rounded-md border px-2 py-0.5 text-[11px] font-semibold ${
              item.whatsapp_consent
                ? "border-emerald-200 bg-emerald-50 text-emerald-700"
                : "border-cu-border bg-cu-line-soft text-cu-body-text"
            }`}
          >
            {item.whatsapp_consent ? "WhatsApp OK" : "Call Preferred"}
          </span>
        </div>

        {item.comments && (
          <p className="mt-3 rounded-xl border border-cu-line-soft bg-[#f8fafb] px-3.5 py-2.5 text-xs leading-relaxed text-cu-body-text">
            <strong className="text-cu-ink">Note:</strong> {item.comments}
          </p>
        )}

        {/* Quick Enrol into Upcoming Session (e.g. CB2) */}
        {matchingEvents.length > 0 && (
          <div className="mt-3 flex flex-wrap items-center gap-2 rounded-xl border border-cu-line-soft bg-cu-page px-3 py-2">
            <select
              aria-label={`Enrol ${item.preferred_name} into an upcoming session`}
              value={enrolPicks[item.feedback_id] ?? ""}
              onChange={(e) =>
                setEnrolPicks({
                  ...enrolPicks,
                  [item.feedback_id]: e.target.value,
                })
              }
              className="min-w-0 flex-1 rounded-lg border border-cu-border-strong bg-white px-3 py-1.5 text-xs font-medium text-cu-ink focus:border-cu-teal-ink focus:outline-none sm:text-sm"
            >
              <option value="">
                Enrol in upcoming {item.next_module_code || "session"}…
              </option>
              {matchingEvents.map((ev) => (
                <option key={ev.id} value={ev.id}>
                  {ev.module_code ? `[${ev.module_code}] ` : ""}
                  {ev.title} · {formatDateTime(ev.starts_at)} ({ev.seats_available}{" "}
                  seats left)
                </option>
              ))}
            </select>
            <button
              type="button"
              disabled={!enrolPicks[item.feedback_id] || enrolMutation.isPending}
              onClick={() => {
                enrolMutation.mutate({
                  eventId: Number(enrolPicks[item.feedback_id]),
                  personId: item.person_id,
                });
                setEnrolPicks({ ...enrolPicks, [item.feedback_id]: "" });
              }}
              className="rounded-xl bg-cu-teal-ink px-3.5 py-1.5 text-xs font-bold text-white transition hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-45"
            >
              Enrol
            </button>
          </div>
        )}

        {/* Bottom contact row */}
        <div className="mt-3.5 flex flex-wrap items-center justify-between gap-2 border-t border-cu-line-soft pt-3">
          <div className="flex items-center gap-2">
            <a
              href={`https://wa.me/${whatsappDigits}`}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1.5 rounded-xl border border-emerald-200 bg-emerald-50/80 px-3 py-1.5 text-xs font-semibold text-emerald-700 transition hover:bg-emerald-100"
            >
              <WhatsAppIcon />
              WhatsApp
            </a>
            <a
              href={`tel:${item.phone_e164}`}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-slate-100 px-3 py-1.5 text-xs font-semibold text-slate-700 transition hover:bg-slate-200"
            >
              <PhoneIcon />
              Call
            </a>
          </div>

          <span className="text-xs font-semibold text-cu-body-text">
            Tier: {item.tier.tier_label}
          </span>
        </div>
      </article>
    );
  };

  return (
    <>
      <EmeraldBand>
        <EmeraldSearch
          value={search}
          onChange={setSearch}
          label="Search feedback responses"
          placeholder="Search respondents by name, phone, module (CB1/CB2), or comments..."
        />

        <div
          role="tablist"
          aria-label="Filter post-session feedback"
          className="mt-3 flex gap-2 overflow-x-auto pb-1"
        >
          <FilterPill
            active={filter === "all"}
            onClick={() => setFilter("all")}
            label="All Responses"
            count={summary?.total_responses ?? 0}
          />
          <FilterPill
            active={filter === "keen"}
            onClick={() => setFilter("keen")}
            label="Keen — Contact First"
            count={summary?.keen_count ?? 0}
            tone="green"
            icon={
              <CheckCircleIcon
                className={`size-3.5 ${
                  filter === "keen" ? "text-white" : "text-emerald-300"
                }`}
              />
            }
          />
          <FilterPill
            active={filter === "not_keen"}
            onClick={() => setFilter("not_keen")}
            label="Not Keen (Below List)"
            count={summary?.not_keen_count ?? 0}
            tone="amber"
          />
          <FilterPill
            active={filter === "after_cb1"}
            onClick={() => setFilter("after_cb1")}
            label="After CB1 → CB2"
            count={cb1Count}
          />
          <FilterPill
            active={filter === "after_cb2"}
            onClick={() => setFilter("after_cb2")}
            label="After CB2 → CB3"
            count={cb2Count}
          />
          <FilterPill
            active={filter === "volunteer_yes"}
            onClick={() => setFilter("volunteer_yes")}
            label="Volunteer Keen"
            count={summary?.volunteer_yes ?? 0}
          />
        </div>
      </EmeraldBand>

      <PageContent>
        <TelemetryBar
          title="Post-Session Feedback Stats & Shareable Participant Links"
          open={telemetryOpen}
          onToggle={() => setTelemetryOpen((v) => !v)}
        >
          <div className="space-y-4">
            {summary && (
              <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
                <TelemetryStat
                  label="Total Check-Ins"
                  value={summary.total_responses}
                />
                <TelemetryStat
                  label="Keen — Contact First"
                  value={summary.keen_count}
                  tone="green"
                  hint="Pinned to top of list"
                />
                <TelemetryStat
                  label="Volunteer Keen"
                  value={summary.volunteer_yes}
                  tone="teal"
                  hint={`${summary.volunteer_maybe} maybe`}
                />
                <TelemetryStat
                  label="Want More Kopi"
                  value={summary.more_kopi_yes}
                  tone="amber"
                  hint={`${summary.not_keen_count} pushed below`}
                />
              </div>
            )}

            <div className="rounded-xl border border-cu-line-soft bg-[#f8fafb] p-3.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <p className="text-xs font-bold uppercase tracking-[0.06em] text-cu-body-text">
                    Shareable User-Facing Links (for QR codes &amp; WhatsApp)
                  </p>
                  <p className="mt-0.5 text-xs text-cu-body-text">
                    Share Registration for PA walk-ins, Passport for progress
                    tracking, or CB1/CB2 Feedback right after class.
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      feedback.refetch();
                      analytics.refetch();
                    }}
                    disabled={feedback.isFetching}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-cu-border-strong bg-white px-3 py-1.5 text-xs font-semibold text-cu-teal-ink transition hover:bg-cu-teal-tint disabled:opacity-50"
                  >
                    <RefreshIcon
                      className={feedback.isFetching ? "animate-spin" : ""}
                    />
                    Refresh
                  </button>
                  <button
                    type="button"
                    onClick={() => exportPriorityCsv(filteredItems)}
                    disabled={filteredItems.length === 0}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-cu-teal-ink px-3 py-1.5 text-xs font-bold text-white transition hover:brightness-110 disabled:opacity-50"
                  >
                    <DownloadIcon />
                    Export Priority CSV ({filteredItems.length})
                  </button>
                </div>
              </div>

              <div className="mt-3 flex flex-wrap gap-2">
                {SHARE_LINKS.map((link) => {
                  const isCopied = copiedPath === link.path;
                  return (
                    <button
                      key={link.path}
                      type="button"
                      onClick={() => void copyPublicLink(link.path, link.label)}
                      className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-semibold transition ${
                        isCopied
                          ? "border-cu-green bg-cu-green-tint text-cu-green"
                          : "border-cu-border-strong bg-white text-cu-ink hover:border-cu-teal-ink hover:bg-cu-teal-tint/50"
                      }`}
                    >
                      {isCopied ? "✓ Copied!" : `Copy ${link.label}`}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        </TelemetryBar>

        {/* Section 07 Aggregate CB1 Cohort & Campaign Intelligence */}
        {analytics.data && (
          <TelemetryBar
            title="CB1 Cohort & Campaign Channel Intelligence (Aggregate)"
            badge="INSIGHTS"
            open={intelligenceOpen}
            onToggle={() => setIntelligenceOpen((v) => !v)}
          >
            <div className="space-y-4">
              <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
                <TelemetryStat
                  label="CB1 Completion"
                  value={
                    analytics.data.feedback_completion_pct !== null
                      ? `${analytics.data.feedback_completion_pct}%`
                      : "N/A"
                  }
                  hint={`${analytics.data.cb1_feedback_count} feedback / ${analytics.data.cb1_attendees} attended`}
                  tone="teal"
                />
                <TelemetryStat
                  label="CB2 Opt-Ins vs Enrols"
                  value={`${analytics.data.cb2_contact_opt_ins} → ${analytics.data.cb2_actual_enrolments}`}
                  hint={`${analytics.data.cb2_interest_counts.yes ?? 0} yes · ${analytics.data.cb2_interest_counts.maybe ?? 0} maybe · ${analytics.data.cb2_actual_attendance} attended`}
                  tone="green"
                />
                <TelemetryStat
                  label="Community Opt-Ins"
                  value={analytics.data.community_contact_opt_ins}
                  hint={`${analytics.data.community_interest_counts.yes ?? 0} yes · ${analytics.data.community_interest_counts.maybe ?? 0} maybe · ${analytics.data.actual_deployable_volunteers} deployable`}
                  tone="amber"
                />
                <TelemetryStat
                  label="Attribution Coverage"
                  value={
                    analytics.data.attribution_coverage_pct !== null
                      ? `${analytics.data.attribution_coverage_pct}%`
                      : "N/A"
                  }
                  hint={`${analytics.data.attribution_known_count} known · ${analytics.data.attribution_unknown_count} unknown · ${analytics.data.attribution_blank_count} blank`}
                />
              </div>

              <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
                {/* Satisfaction */}
                <div className="rounded-xl border border-cu-line-soft bg-[#f8fafb] p-3.5 text-xs">
                  <p className="font-bold uppercase tracking-[0.06em] text-cu-body-text">
                    Q1 · Satisfaction
                  </p>
                  <ul className="mt-2 space-y-1.5">
                    {(["loved", "good", "okay"] as const).map((k) => (
                      <li key={k} className="flex justify-between gap-2">
                        <span className="text-cu-ink">{ENJOYMENT_LABELS[k]}</span>
                        <span className="font-bold tabular-nums text-cu-teal-ink">
                          {analytics.data.satisfaction_counts[k] ?? 0}
                        </span>
                      </li>
                    ))}
                  </ul>
                </div>

                {/* Confidence (Self-report) */}
                <div className="rounded-xl border border-cu-line-soft bg-[#f8fafb] p-3.5 text-xs">
                  <p className="font-bold uppercase tracking-[0.06em] text-cu-body-text">
                    Q2 · Brewing Confidence
                  </p>
                  <p className="text-[11px] text-cu-muted">
                    Self-report only (not competency)
                  </p>
                  <ul className="mt-2 space-y-1.5">
                    {(["confident", "getting_there", "needs_guidance"] as const).map(
                      (k) => (
                        <li key={k} className="flex justify-between gap-2">
                          <span className="text-cu-ink">{CONFIDENCE_LABELS[k]}</span>
                          <span className="font-bold tabular-nums text-cu-teal-ink">
                            {analytics.data.confidence_counts[k] ?? 0}
                          </span>
                        </li>
                      ),
                    )}
                  </ul>
                </div>

                {/* Ranked Improvement Priorities */}
                <div className="rounded-xl border border-cu-line-soft bg-[#f8fafb] p-3.5 text-xs">
                  <p className="font-bold uppercase tracking-[0.06em] text-cu-body-text">
                    Q3 · Ranked Improvements
                  </p>
                  {analytics.data.ranked_improvements.length === 0 ? (
                    <p className="mt-2 text-cu-body-text">No CB1 responses yet.</p>
                  ) : (
                    <ol className="mt-2 space-y-1.5">
                      {analytics.data.ranked_improvements.map((imp, idx) => (
                        <li key={imp.code} className="flex justify-between gap-2">
                          <span className="text-cu-ink">
                            {idx + 1}. {imp.label}
                          </span>
                          <span className="font-bold tabular-nums text-cu-teal-ink">
                            {imp.count}
                          </span>
                        </li>
                      ))}
                    </ol>
                  )}
                </div>
              </div>

              {/* Channel Attribution Table (Decision Source separate from First Awareness & UTM) */}
              <div className="rounded-xl border border-cu-line-soft bg-[#f8fafb] p-3.5 text-xs">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <p className="font-bold uppercase tracking-[0.06em] text-cu-body-text">
                    Q6 · Decision-Source Channel Performance
                  </p>
                  <span className="text-[11px] text-cu-body-text">
                    Spend / staff hours not recorded yet (cost metrics marked N/A)
                  </span>
                </div>

                {analytics.data.decision_source_channels.length === 0 ? (
                  <p className="mt-2 text-cu-body-text">
                    No attributed channels recorded yet.
                  </p>
                ) : (
                  <div className="mt-2.5 overflow-x-auto">
                    <table className="w-full min-w-[540px] border-collapse text-left">
                      <thead>
                        <tr className="border-b border-cu-border text-[11px] font-bold uppercase text-cu-body-text">
                          <th className="py-1.5 pr-3">Channel</th>
                          <th className="py-1.5 px-2 text-right">Registered</th>
                          <th className="py-1.5 px-2 text-right">CB1 Attended</th>
                          <th className="py-1.5 px-2 text-right">CB1 Feedback</th>
                          <th className="py-1.5 px-2 text-right">CB2 Enrols</th>
                          <th className="py-1.5 px-2 text-right">Deployable</th>
                          <th className="py-1.5 pl-2 text-right">Cost / Learner</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-cu-line-soft">
                        {analytics.data.decision_source_channels.map((row) => (
                          <tr key={row.channel}>
                            <td className="py-1.5 pr-3 font-semibold text-cu-ink">
                              {row.label}
                            </td>
                            <td className="py-1.5 px-2 text-right tabular-nums">
                              {row.registrations}
                            </td>
                            <td className="py-1.5 px-2 text-right tabular-nums">
                              {row.cb1_attendees}
                            </td>
                            <td className="py-1.5 px-2 text-right tabular-nums">
                              {row.cb1_feedback_count}
                            </td>
                            <td className="py-1.5 px-2 text-right tabular-nums font-bold text-cu-green">
                              {row.cb2_enrolments}
                            </td>
                            <td className="py-1.5 px-2 text-right tabular-nums">
                              {row.deployable_volunteers}
                            </td>
                            <td className="py-1.5 pl-2 text-right text-cu-muted">
                              {row.cost_per_converted !== null
                                ? `$${row.cost_per_converted.toFixed(2)}`
                                : "N/A"}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}

                {(Object.keys(analytics.data.first_awareness_channels).length > 0 ||
                  Object.keys(analytics.data.observed_utm_channels).length > 0) && (
                  <div className="mt-3 flex flex-wrap gap-4 border-t border-cu-line pt-2.5 text-[11px] text-cu-body-text">
                    {Object.keys(analytics.data.first_awareness_channels).length >
                      0 && (
                      <div>
                        <strong className="text-cu-ink">
                          First Awareness (separate):
                        </strong>{" "}
                        {Object.entries(analytics.data.first_awareness_channels)
                          .map(
                            ([k, v]) => `${SOURCE_LABELS[k] ?? k} (${v})`,
                          )
                          .join(" · ")}
                      </div>
                    )}
                    {Object.keys(analytics.data.observed_utm_channels).length >
                      0 && (
                      <div>
                        <strong className="text-cu-ink">
                          Observed QR / UTM Links (separate):
                        </strong>{" "}
                        {Object.entries(analytics.data.observed_utm_channels)
                          .map(([k, v]) => `${k} (${v})`)
                          .join(" · ")}
                      </div>
                    )}
                  </div>
                )}
              </div>
            </div>
          </TelemetryBar>
        )}

        {error && <Banner tone="red">{error}</Banner>}
        {notice && (
          <Banner tone="green" onDismiss={() => setNotice(null)}>
            {notice}
          </Banner>
        )}

        {/* Section 1: Priority Contact List (Keen) */}
        {(filter === "all" ||
          filter === "keen" ||
          filter === "after_cb1" ||
          filter === "after_cb2" ||
          filter === "volunteer_yes") && (
          <section aria-label="Priority keen contact list" className="space-y-3.5">
            <RosterHeader
              title="Priority Contact List — “I'm Keen, Contact Me!”"
              countLabel={`${keenItems.length} keen`}
              right={
                <span className="text-xs font-semibold text-cu-green">
                  Contact these participants first for CB2 &amp; Kopinity
                </span>
              }
            />

            {keenItems.length > 0 ? (
              <div className="flex flex-col gap-3.5">
                {keenItems.map((item, idx) => renderCard(item, idx))}
              </div>
            ) : (
              <p className="rounded-2xl border border-cu-border bg-cu-surface p-6 text-center text-sm text-cu-body-text">
                No &ldquo;I&apos;m keen — contact me!&rdquo; responses match this
                filter yet.
              </p>
            )}
          </section>
        )}

        {/* Section 2: Pushed Below — Not Keen / Maybe Later */}
        {filter !== "keen" && (
          <section
            aria-label="Lower priority not keen list"
            className="space-y-3.5 pt-2"
          >
            <div className="flex flex-wrap items-center justify-between gap-2 border-t-2 border-dashed border-cu-border-strong pt-5">
              <div className="flex items-center gap-2.5">
                <h2 className="text-lg font-bold text-cu-body-text sm:text-xl">
                  Pushed Below Keen List — Not Keen / Maybe Later
                </h2>
                <span className="rounded-full bg-slate-200 px-2.5 py-0.5 text-xs font-bold tabular-nums text-slate-700">
                  {notKeenItems.length} lower priority
                </span>
              </div>
              <span className="text-xs text-cu-body-text">
                Only reach out after all keen participants have been contacted
              </span>
            </div>

            {notKeenItems.length > 0 ? (
              <div className="flex flex-col gap-3">
                {notKeenItems.map((item, idx) => renderCard(item, idx))}
              </div>
            ) : (
              <p className="rounded-2xl border border-cu-border bg-cu-surface p-6 text-center text-sm text-cu-body-text">
                No lower-priority (&ldquo;Not right now&rdquo;) responses in this
                filter.
              </p>
            )}
          </section>
        )}
      </PageContent>
    </>
  );
}
