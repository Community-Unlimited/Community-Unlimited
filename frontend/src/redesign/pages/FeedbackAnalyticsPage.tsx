/**
 * Feedback & Analytics (/kopinity/feedback).
 *
 * Implements Spec 6.7:
 *  1. Summary: consistent denominators, genuine vs excluded test responses,
 *     satisfaction, self-reported brewing confidence, ranked improvements,
 *     CB2/Community interest vs opt-ins vs actual enrolments, attribution,
 *     and shareable participant QR links.
 *  2. Responses: searchable, filterable table/cards linking directly to
 *     Member 360° and quick next-session enrolment; shows "Session unknown"
 *     explicitly when unlinked.
 *  3. Contact opt-ins: preference lists for CB2 class invites and Community
 *     volunteering (no fake overdue tasks).
 */

import { useMemo, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { get, post } from "../../api/client";
import type {
  CB1Analytics,
  FeedbackQueueResponse,
  ScheduledEvent,
} from "../../api/types";
import { FeedbackDownloads } from "../components/FeedbackDownloads";
import {
  Chip,
  EmptyState,
  ErrorState,
  FilterChipBar,
  LabelPair,
  LoadingSkeleton,
  MetricTile,
  OpsButton,
  PageHead,
  SectionHead,
  SurfaceCard,
} from "../primitives";
import {
  formatSgtShortDate,
  opsInputClass,
  toSgtDateKey,
  useToast,
} from "../utils";

type FeedbackTab = "summary" | "responses" | "optins";
type OptInListFilter = "all" | "cb2" | "community";

const ENJOYMENT_LABELS: Record<string, string> = {
  loved: "Loved it",
  good: "Pretty good",
  okay: "Not quite my cup",
};

const CONFIDENCE_LABELS: Record<string, string> = {
  confident: "Bring on the beans",
  getting_there: "Getting there",
  needs_guidance: "Needs guidance",
};

const SHARE_LINKS = [
  { label: "Registration (/register)", path: "/register" },
  { label: "Passport (/passport)", path: "/passport" },
  { label: "CB1 Feedback (/feedback-CB1)", path: "/feedback-CB1" },
  { label: "CB2 Feedback (/feedback-CB2)", path: "/feedback-CB2" },
  { label: "CB3 Feedback (/feedback-CB3)", path: "/feedback-CB3" },
  { label: "CB4 Feedback (/feedback-CB4)", path: "/feedback-CB4" },
];

export function FeedbackAnalyticsPage() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { announce } = useToast();

  const [params, setParams] = useSearchParams();
  const section = params.get("view");
  const tab: FeedbackTab =
    section === "responses"
      ? "responses"
      : section === "optins" || section === "followup"
        ? "optins"
        : "summary";
  const includeTest = params.get("test") === "1";
  const moduleFilter = params.get("module") ?? "";
  const keenFilter = params.get("opt_in") ?? "all";
  const consentFilter = params.get("consent") ?? "all";
  const sessionFilter = params.get("session") ?? "";
  const dateFrom = params.get("from") ?? "";
  const dateTo = params.get("to") ?? "";
  const search = params.get("q") ?? "";
  const [optInList, setOptInList] = useState<OptInListFilter>("all");
  const [enrolPicks, setEnrolPicks] = useState<Record<number, string>>({});

  function updateFilter(key: string, value: string) {
    setParams((current) => {
      const next = new URLSearchParams(current);
      if (value) next.set(key, value);
      else next.delete(key);
      return next;
    }, { replace: key !== "view" });
  }
  const setTab = (value: FeedbackTab) => updateFilter("view", value);

  const queueQuery = useQuery({
    queryKey: ["feedback-queue", includeTest],
    queryFn: () =>
      get<FeedbackQueueResponse>(
        `/api/feedback${includeTest ? "?include_test=true" : ""}`,
      ),
  });

  const analyticsQuery = useQuery({
    queryKey: ["feedback-analytics", includeTest],
    queryFn: () =>
      get<CB1Analytics>(
        `/api/feedback/analytics${includeTest ? "?include_test=true" : ""}`,
      ),
  });

  const eventsQuery = useQuery({
    queryKey: ["events", "upcoming"],
    queryFn: () => get<ScheduledEvent[]>("/api/events?upcoming_only=true"),
  });

  const enrolMutation = useMutation({
    mutationFn: ({ eventId, personId }: { eventId: number; personId: number }) =>
      post<{ status: string }>(`/api/events/${eventId}/enroll`, { person_id: personId }),
    onSuccess: ({ status }) => {
      queryClient.invalidateQueries({ queryKey: ["events"] });
      queryClient.invalidateQueries({ queryKey: ["feedback-queue"] });
      queryClient.invalidateQueries({ queryKey: ["feedback-analytics"] });
      queryClient.invalidateQueries({ queryKey: ["member-360"] });
      announce(`Roster status: ${status.replaceAll("_", " ")}.`);
    },
    onError: (err) => announce((err as Error).message, "danger"),
  });

  const filteredItems = useMemo(() => {
    const items = queueQuery.data?.items ?? [];
    const q = search.trim().toLowerCase();
    return items.filter((item) => {
      if (moduleFilter && item.module_code !== moduleFilter) return false;
      if (keenFilter === "keen" && !item.keen_to_be_contacted) return false;
      if (keenFilter === "not_keen" && item.keen_to_be_contacted) return false;
      if (consentFilter === "yes" && !item.whatsapp_consent) return false;
      if (consentFilter === "no" && item.whatsapp_consent) return false;
      if (sessionFilter && String(item.event_id ?? "unknown") !== sessionFilter) return false;
      if (dateFrom || dateTo) {
        const date = toSgtDateKey(item.submitted_at);
        if ((dateFrom && date < dateFrom) || (dateTo && date > dateTo)) return false;
      }
      if (!q) return true;
      return [
        item.preferred_name,
        item.member_code,
        item.module_code,
        item.comments,
        item.event_title,
      ]
        .filter(Boolean)
        .join(" ")
        .toLowerCase()
        .includes(q);
    });
  }, [queueQuery.data?.items, moduleFilter, keenFilter, consentFilter, sessionFilter, dateFrom, dateTo, search]);

  const sessionOptions = new Map(
    (queueQuery.data?.items ?? [])
      .filter((item) => item.event_id !== null)
      .map((item) => [String(item.event_id), item.event_title ?? `Session #${item.event_id}`]),
  );

  const copyLink = async (path: string, label: string) => {
    const url = `${window.location.origin}${path}`;
    try {
      await navigator.clipboard.writeText(url);
      announce(`Copied ${label}: ${url}`);
    } catch {
      announce(`${label}: ${url}`);
    }
  };

  if (queueQuery.isLoading) return <LoadingSkeleton rows={4} />;
  if (queueQuery.error) {
    return (
      <ErrorState
        message={(queueQuery.error as Error).message}
        onRetry={() => void queueQuery.refetch()}
      />
    );
  }

  const summary = queueQuery.data?.summary;
  const analytics = analyticsQuery.data;
  const excludedTest = summary?.test_responses_excluded ?? 0;
  const testCount = includeTest
    ? queueQuery.data?.items.filter((item) => item.is_test).length ?? 0
    : excludedTest;
  const genuineCount = (summary?.total_responses ?? 0) - (includeTest ? testCount : 0);

  return (
    <div className="grid gap-4">
      <PageHead
        title="Feedback & Analytics"
        subtitle={
          summary
            ? `${genuineCount + testCount} total · ${genuineCount} genuine · ${testCount} QA${
                excludedTest > 0 ? " excluded" : ""
              }`
            : "Post-session feedback, campaign insights, and contact opt-in lists."
        }
        action={<FeedbackDownloads items={filteredItems} />}
      />

      <div className="flex flex-wrap items-center justify-between gap-3">
        <FilterChipBar
          ariaLabel="Feedback section"
          value={tab}
          onChange={setTab}
          options={[
            { value: "summary", label: "Summary" },
            {
              value: "responses",
              label: "Responses",
              count: filteredItems.length,
            },
            {
              value: "optins",
              label: "Contact opt-ins",
              count: summary?.keen_count ?? 0,
            },
          ]}
        />

        <label className="inline-flex min-h-[40px] items-center gap-2 text-xs font-medium text-ops-muted">
          <input
            type="checkbox"
            className="size-4 accent-ops-accent"
            checked={includeTest}
            onChange={(e) => updateFilter("test", e.target.checked ? "1" : "")}
          />
          Include QA/test responses
        </label>
      </div>

      {/* TAB 1: SUMMARY */}
      {tab === "summary" && (
        <div className="grid gap-4">
          <div className="grid grid-cols-2 gap-2.5 lg:grid-cols-4">
            <MetricTile
              label={includeTest ? "Total responses" : "Genuine responses"}
              value={String(summary?.total_responses ?? 0)}
              detail={
                excludedTest > 0
                  ? `${excludedTest} test record excluded`
                  : "Unique member-module entries"
              }
              onClick={() => setTab("responses")}
            />
            <MetricTile
              label="Contact opt-ins"
              value={String(summary?.keen_count ?? 0)}
              detail={`${summary?.cb2_opt_in_count ?? 0} CB2 · ${
                summary?.community_opt_in_count ?? 0
              } community`}
              onClick={() => setTab("optins")}
            />
            <MetricTile
              label="Volunteer interest"
              value={String(summary?.volunteer_yes ?? 0)}
              detail={`Yes · ${summary?.volunteer_maybe ?? 0} maybe`}
            />
            <MetricTile
              label="CB2 enrolments"
              value={String(analytics?.cb2_actual_enrolments ?? 0)}
              detail={`${analytics?.cb2_actual_attendance ?? 0} attended (separate from interest)`}
            />
          </div>

          {analytics && (
            <div className="grid gap-4 md:grid-cols-3">
              <SurfaceCard className="grid content-start gap-2">
                <SectionHead title="CB1 session satisfaction" />
                {(["loved", "good", "okay"] as const).map((k) => (
                  <LabelPair
                    key={k}
                    label={ENJOYMENT_LABELS[k]}
                    value={analytics.satisfaction_counts[k] ?? 0}
                  />
                ))}
              </SurfaceCard>

              <SurfaceCard className="grid content-start gap-2">
                <SectionHead title="CB1 brewing confidence" />
                <p className="text-[11px] text-ops-muted">
                  Self-report only — not a competency verification.
                </p>
                {(["confident", "getting_there", "needs_guidance"] as const).map(
                  (k) => (
                    <LabelPair
                      key={k}
                      label={CONFIDENCE_LABELS[k]}
                      value={analytics.confidence_counts[k] ?? 0}
                    />
                  ),
                )}
              </SurfaceCard>

              <SurfaceCard className="grid content-start gap-2">
                <SectionHead title="Suggested improvements" />
                {analytics.ranked_improvements.length === 0 ? (
                  <p className="text-xs text-ops-muted">
                    No CB1 improvement responses yet.
                  </p>
                ) : (
                  analytics.ranked_improvements.map((imp) => (
                    <LabelPair
                      key={imp.code}
                      label={imp.label}
                      value={imp.count}
                    />
                  ))
                )}
              </SurfaceCard>
            </div>
          )}

          {analytics && analytics.decision_source_channels.length > 0 && (
            <SurfaceCard className="grid gap-3">
              <SectionHead
                title="Campaign attribution channels"
                action={
                  <span className="text-xs text-ops-muted">
                    {analytics.attribution_known_count} known ·{" "}
                    {analytics.attribution_unknown_count} unknown ·{" "}
                    {analytics.attribution_blank_count} blank
                  </span>
                }
              />
              <div className="overflow-x-auto">
                <table className="w-full border-collapse text-left text-xs">
                  <thead>
                    <tr className="border-b border-ops-line text-ops-muted">
                      <th className="py-2 pr-3">Channel</th>
                      <th className="px-3 py-2 text-right">Sign-ups</th>
                      <th className="px-3 py-2 text-right">CB1 Attended</th>
                      <th className="px-3 py-2 text-right">CB1 Feedback</th>
                      <th className="px-3 py-2 text-right">CB2 Enrols</th>
                      <th className="pl-3 py-2 text-right">Deployable</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-ops-line">
                    {analytics.decision_source_channels.map((ch) => (
                      <tr key={ch.channel}>
                        <td className="py-2 pr-3 font-semibold text-ops-ink">
                          {ch.label}
                        </td>
                        <td className="px-3 py-2 text-right tabular-nums">
                          {ch.registrations}
                        </td>
                        <td className="px-3 py-2 text-right tabular-nums">
                          {ch.cb1_attendees}
                        </td>
                        <td className="px-3 py-2 text-right tabular-nums">
                          {ch.cb1_feedback_count}
                        </td>
                        <td className="px-3 py-2 text-right tabular-nums">
                          {ch.cb2_enrolments}
                        </td>
                        <td className="pl-3 py-2 text-right font-semibold tabular-nums text-ops-success">
                          {ch.deployable_volunteers}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </SurfaceCard>
          )}

          {/* Shareable Participant QR Links */}
          <SurfaceCard className="grid gap-3">
            <SectionHead title="Shareable participant links (preserved public routes)" />
            <div className="flex flex-wrap gap-2">
              {SHARE_LINKS.map((link) => (
                <OpsButton
                  key={link.path}
                  variant="secondary"
                  className="!min-h-[40px] !py-1.5 text-xs"
                  onClick={() => void copyLink(link.path, link.label)}
                >
                  Copy {link.label}
                </OpsButton>
              ))}
            </div>
          </SurfaceCard>
        </div>
      )}

      {/* TAB 2: RESPONSES */}
      {tab === "responses" && (
        <div className="grid gap-3.5">
          <div className="grid gap-2 sm:grid-cols-3">
            <input
              type="search"
              aria-label="Search feedback responses"
              className={opsInputClass}
              value={search}
              onChange={(e) => updateFilter("q", e.target.value)}
              placeholder="Search member, ID, comment…"
            />
            <select
              aria-label="Filter by module"
              className={opsInputClass}
              value={moduleFilter}
              onChange={(e) => updateFilter("module", e.target.value)}
            >
              <option value="">All modules</option>
              {["CB1", "CB2", "CB3", "CB4", "CB5", "CB6", "CB7", "COMMUNITY"].map(
                (m) => (
                  <option key={m} value={m}>
                    {m}
                  </option>
                ),
              )}
            </select>
            <select
              aria-label="Filter by contact opt-in"
              className={opsInputClass}
              value={keenFilter}
              onChange={(e) => updateFilter("opt_in", e.target.value)}
            >
              <option value="all">All opt-in states</option>
              <option value="keen">Contact opted in (priority)</option>
              <option value="not_keen">No contact opt-in</option>
            </select>
            <select
              aria-label="Filter by WhatsApp consent"
              className={opsInputClass}
              value={consentFilter}
              onChange={(e) => updateFilter("consent", e.target.value)}
            >
              <option value="all">All WhatsApp consent states</option>
              <option value="yes">WhatsApp consent granted</option>
              <option value="no">No WhatsApp consent</option>
            </select>
            <select
              aria-label="Filter by session"
              className={opsInputClass}
              value={sessionFilter}
              onChange={(e) => updateFilter("session", e.target.value)}
            >
              <option value="">All sessions</option>
              <option value="unknown">Session unknown</option>
              {[...sessionOptions].map(([id, title]) => (
                <option key={id} value={id}>{title}</option>
              ))}
            </select>
            <div className="grid grid-cols-2 gap-2">
              <label className="grid min-w-0 gap-1 text-xs text-ops-muted">
                From (SGT)
                <input type="date" className={opsInputClass} value={dateFrom}
                  max={dateTo || undefined} onChange={(e) => updateFilter("from", e.target.value)} />
              </label>
              <label className="grid min-w-0 gap-1 text-xs text-ops-muted">
                Through (SGT)
                <input type="date" className={opsInputClass} value={dateTo}
                  min={dateFrom || undefined} onChange={(e) => updateFilter("to", e.target.value)} />
              </label>
            </div>
          </div>

          {filteredItems.length === 0 ? (
            <EmptyState title="No feedback responses match these filters" />
          ) : (
            <div className="grid gap-3">
              {filteredItems.map((item) => {
                const openEvents = (eventsQuery.data ?? []).filter(
                  (ev) => ev.status !== "cancelled" &&
                    (!item.next_module_code || ev.module_code === item.next_module_code),
                );
                return (
                  <SurfaceCard key={item.feedback_id} className="grid gap-2.5">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div>
                        <button
                          type="button"
                          onClick={() =>
                            navigate(`/kopinity/members/${item.person_id}`)
                          }
                          className="text-[16px] font-bold text-ops-ink hover:text-ops-accent hover:underline"
                        >
                          {item.preferred_name}
                        </button>
                        <p className="text-xs text-ops-muted">
                          {item.member_code} · After {item.module_code} ·{" "}
                          {item.event_id ? (
                            <Link to={`/kopinity/events/${item.event_id}`} className="text-ops-accent underline">
                              {item.event_title ?? `Session #${item.event_id}`}
                            </Link>
                          ) : "Session unknown"} ·{" "}
                          {formatSgtShortDate(item.submitted_at)}
                        </p>
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        {item.is_test && <Chip tone="amber">QA Test</Chip>}
                        <Chip
                          tone={item.keen_to_be_contacted ? "green" : "neutral"}
                        >
                          {item.keen_to_be_contacted
                            ? "Opted in for follow-up"
                            : "No opt-in"}
                        </Chip>
                        <Chip tone={item.whatsapp_consent ? "teal" : "neutral"}>
                          {item.whatsapp_consent ? "WA consent" : "No WA"}
                        </Chip>
                      </div>
                    </div>

                    <div className="flex flex-wrap gap-1.5 text-xs">
                      <Chip tone="neutral">
                        Satisfaction:{" "}
                        {ENJOYMENT_LABELS[item.session_enjoyment] ??
                          item.session_enjoyment}
                      </Chip>
                      <Chip tone="neutral">
                        CB2 interest: {item.wants_more_kopi}
                      </Chip>
                      <Chip tone="neutral">
                        Volunteer: {item.wants_to_volunteer}
                      </Chip>
                    </div>

                    {item.comments && (
                      <p className="rounded-[10px] border border-ops-line bg-ops-page px-3 py-2 text-xs text-ops-ink">
                        {item.comments}
                      </p>
                    )}

                    {openEvents.length > 0 && (
                      <div className="flex flex-wrap items-center gap-2 pt-1">
                        <select
                          aria-label={`Enrol ${item.preferred_name} into upcoming session`}
                          className={`${opsInputClass} !min-h-[40px] flex-1 !py-1 text-xs`}
                          value={enrolPicks[item.feedback_id] ?? ""}
                          onChange={(e) =>
                            setEnrolPicks((prev) => ({
                              ...prev,
                              [item.feedback_id]: e.target.value,
                            }))
                          }
                        >
                          <option value="">
                            Enrol in upcoming {item.next_module_code ?? "session"}…
                          </option>
                          {openEvents.map((ev) => (
                            <option key={ev.id} value={ev.id}>
                              {ev.module_code ? `[${ev.module_code}] ` : ""}
                              {ev.title} · {formatSgtShortDate(ev.starts_at)} (
                              {ev.seats_available} left)
                            </option>
                          ))}
                        </select>
                        <OpsButton
                          variant="primary"
                          className="!min-h-[40px] !py-1 text-xs"
                          disabled={
                            !enrolPicks[item.feedback_id] ||
                            enrolMutation.isPending
                          }
                          onClick={() => {
                            enrolMutation.mutate({
                              eventId: Number(enrolPicks[item.feedback_id]),
                              personId: item.person_id,
                            });
                            setEnrolPicks((prev) => ({
                              ...prev,
                              [item.feedback_id]: "",
                            }));
                          }}
                        >
                          Enrol
                        </OpsButton>
                      </div>
                    )}
                  </SurfaceCard>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* TAB 3: CONTACT OPT-IN PREFERENCE LISTS (CB2 & Volunteering) */}
      {tab === "optins" && (() => {
        const optedInItems = (queueQuery.data?.items ?? []).filter((item) => {
          if (!item.keen_to_be_contacted) return false;
          if (optInList === "cb2") return item.contact_opt_in_cb2 === true;
          if (optInList === "community")
            return item.contact_opt_in_community === true;
          return true;
        });
        const allKeen = (queueQuery.data?.items ?? []).filter(
          (i) => i.keen_to_be_contacted,
        );
        const cb2Count = allKeen.filter((i) => i.contact_opt_in_cb2 === true).length;
        const commCount = allKeen.filter(
          (i) => i.contact_opt_in_community === true,
        ).length;

        return (
          <div className="grid gap-3.5">
            <SurfaceCard className="grid gap-2 py-3">
              <p className="text-xs text-ops-muted">
                Saved participant preferences from post-session feedback — use
                these lists when opening CB2 classes or recruiting community
                volunteers.
              </p>
              <FilterChipBar
                ariaLabel="Filter contact opt-in list"
                value={optInList}
                onChange={setOptInList}
                options={[
                  { value: "all", label: "All opt-ins", count: allKeen.length },
                  { value: "cb2", label: "CB2 priority list", count: cb2Count },
                  {
                    value: "community",
                    label: "Community volunteering",
                    count: commCount,
                  },
                ]}
              />
            </SurfaceCard>

            {optedInItems.length === 0 ? (
              <EmptyState title="No participants in this opt-in list" />
            ) : (
              <div className="grid gap-2.5">
                {optedInItems.map((item) => {
                  const openCb2 = (eventsQuery.data ?? []).filter(
                    (ev) =>
                      ev.status !== "cancelled" &&
                      (!item.next_module_code ||
                        ev.module_code === item.next_module_code),
                  );
                  return (
                    <SurfaceCard key={item.feedback_id} className="grid gap-2.5">
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div>
                          <button
                            type="button"
                            onClick={() =>
                              navigate(`/kopinity/members/${item.person_id}`)
                            }
                            className="text-[15px] font-bold text-ops-ink hover:text-ops-accent hover:underline"
                          >
                            {item.preferred_name}
                          </button>
                          <p className="text-xs text-ops-muted">
                            {item.member_code} · After {item.module_code} ·{" "}
                            {formatSgtShortDate(item.submitted_at)}
                          </p>
                        </div>
                        <div className="flex flex-wrap gap-1.5">
                          {item.contact_opt_in_cb2 === true && (
                            <Chip tone="teal">CB2 opt-in</Chip>
                          )}
                          {item.contact_opt_in_community === true && (
                            <Chip tone="green">Volunteering opt-in</Chip>
                          )}
                          <Chip tone={item.whatsapp_consent ? "green" : "neutral"}>
                            {item.whatsapp_consent ? "WA OK" : "No WA"}
                          </Chip>
                        </div>
                      </div>

                      {item.contact_opt_in_cb2 === true && openCb2.length > 0 && (
                        <div className="flex flex-wrap items-center gap-2 pt-1">
                          <select
                            aria-label={`Enrol ${item.preferred_name} into upcoming session`}
                            className={`${opsInputClass} !min-h-[38px] flex-1 !py-1 text-xs`}
                            value={enrolPicks[item.feedback_id] ?? ""}
                            onChange={(e) =>
                              setEnrolPicks((prev) => ({
                                ...prev,
                                [item.feedback_id]: e.target.value,
                              }))
                            }
                          >
                            <option value="">
                              Enrol in upcoming {item.next_module_code ?? "CB2"}…
                            </option>
                            {openCb2.map((ev) => (
                              <option key={ev.id} value={ev.id}>
                                {ev.module_code ? `[${ev.module_code}] ` : ""}
                                {ev.title} · {formatSgtShortDate(ev.starts_at)} (
                                {ev.seats_available} left)
                              </option>
                            ))}
                          </select>
                          <OpsButton
                            variant="primary"
                            className="!min-h-[38px] !py-1 text-xs"
                            disabled={
                              !enrolPicks[item.feedback_id] ||
                              enrolMutation.isPending
                            }
                            onClick={() => {
                              enrolMutation.mutate({
                                eventId: Number(enrolPicks[item.feedback_id]),
                                personId: item.person_id,
                              });
                              setEnrolPicks((prev) => ({
                                ...prev,
                                [item.feedback_id]: "",
                              }));
                            }}
                          >
                            Enrol
                          </OpsButton>
                        </div>
                      )}
                    </SurfaceCard>
                  );
                })}
              </div>
            )}
          </div>
        );
      })()}
    </div>
  );
}
