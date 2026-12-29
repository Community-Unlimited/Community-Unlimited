/**
 * Authoritative Member 360° Profile (/kopinity/members/:personId).
 *
 * Unifies Overview, Registration & Consent (with masked sensitive-field toggle),
 * CB1–CB7 Training Progress (with approval & audited override), Sessions &
 * Attendance (with quick-enrol), Feedback, Communications (contact log +
 * WhatsApp outbox), and Notes & History (staff notes, QA test-record flag,
 * audit timeline).
 */

import { useState } from "react";
import { useLocation, useNavigate, useParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { get, patch, post } from "../../api/client";
import type {
  Member360,
  MemberBadge,
  Person,
  ScheduledEvent,
  StaffMe,
} from "../../api/types";
import { OpsIcon } from "../icons";
import {
  Chip,
  EmptyState,
  ErrorState,
  LabelPair,
  LoadingSkeleton,
  OpsButton,
  ResponsiveSheet,
  RowItem,
  SectionHead,
  SurfaceCard,
} from "../primitives";
import {
  BADGE_META,
  getBadgeMeta,
  getNextOperationalBadge,
  MEMBER_BADGES,
  normalizeBadge,
} from "../badgeConfig";
import { BadgeLadderPicker, MemberBadgePill } from "../badges";
import {
  formatSgtDateTime,
  formatSgtShortDate,
  getInitials,
  opsInputClass,
  useToast,
} from "../utils";
import { RecordContactSheet } from "../components/RecordContactSheet";
import { DeleteMemberSheet } from "../components/DeleteMemberSheet";

type ProfileTab =
  | "Overview"
  | "Registration & consent"
  | "Training progress"
  | "Sessions & attendance"
  | "Feedback"
  | "Communications"
  | "Notes & history";

const TABS: ProfileTab[] = [
  "Overview",
  "Registration & consent",
  "Training progress",
  "Sessions & attendance",
  "Feedback",
  "Communications",
  "Notes & history",
];

const CONSENT_LABELS: Record<string, string> = {
  participation: "Participation & PDPA",
  health_safety_declaration: "Health & safety declaration",
  whatsapp_messaging: "WhatsApp messaging",
  photo_media: "Photo & media",
};

export function MemberProfilePage() {
  const { personId } = useParams<{ personId: string }>();
  const navigate = useNavigate();
  const location = useLocation();
  const queryClient = useQueryClient();
  const { announce } = useToast();

  const numericId = Number(personId);
  const { returnTo, returnLabel } = (location.state ?? {}) as {
    returnTo?: string;
    returnLabel?: string;
  };

  const [tab, setTab] = useState<ProfileTab>("Overview");
  const [showSensitive, setShowSensitive] = useState(false);
  const [contactOpen, setContactOpen] = useState(false);
  const [enrolOpen, setEnrolOpen] = useState(false);
  const [selectedEventId, setSelectedEventId] = useState("");
  const [overrideCode, setOverrideCode] = useState<string | null>(null);
  const [overrideReason, setOverrideReason] = useState("");
  const [notesDraft, setNotesDraft] = useState<string | null>(null);
  const [deleteOpen, setDeleteOpen] = useState(false);

  const meQuery = useQuery({
    queryKey: ["auth-me"],
    queryFn: () => get<StaffMe>("/api/auth/me"),
    staleTime: 5 * 60_000,
  });
  const isAdmin = meQuery.data?.role === "ops_admin";
  const canDelete =
    meQuery.data?.role === "ops_admin" ||
    meQuery.data?.role === "data_custodian";

  const profileQuery = useQuery({
    queryKey: ["member-360", numericId],
    queryFn: () => get<Member360>(`/api/people/${numericId}/profile`),
    enabled: Number.isFinite(numericId),
  });

  const upcomingEventsQuery = useQuery({
    queryKey: ["events", "upcoming"],
    queryFn: () => get<ScheduledEvent[]>("/api/events?upcoming_only=true"),
    enabled: enrolOpen,
  });

  const effectiveNotes = notesDraft ?? profileQuery.data?.person.notes ?? "";
  const notesDirty = notesDraft !== null;

  const invalidateAll = () => {
    for (const k of [
      "member-360",
      "people",
      "pipeline",
      "pending-quals",
      "launch-control",
      "tasks",
      "feedback-queue",
    ]) {
      queryClient.invalidateQueries({ queryKey: [k] });
    }
  };

  const approveMutation = useMutation({
    mutationFn: ({
      code,
      isOverride = false,
      reason,
    }: {
      code: string;
      isOverride?: boolean;
      reason?: string;
    }) =>
      post("/api/qualifications/approve", {
        person_id: numericId,
        module_code: code,
        is_override: isOverride,
        reason: reason || null,
      }),
    onSuccess: (_d, vars) => {
      setOverrideCode(null);
      setOverrideReason("");
      invalidateAll();
      announce(`${vars.code} qualification verified and approved.`);
    },
    onError: (err) => announce((err as Error).message, "danger"),
  });

  const enrolMutation = useMutation({
    mutationFn: (eventId: number) =>
      post(`/api/events/${eventId}/enroll`, { person_id: numericId }),
    onSuccess: () => {
      setEnrolOpen(false);
      setSelectedEventId("");
      invalidateAll();
      queryClient.invalidateQueries({ queryKey: ["events"] });
      announce("Member enrolled into session.");
    },
    onError: (err) => announce((err as Error).message, "danger"),
  });

  const badgeMutation = useMutation({
    mutationFn: (badge: MemberBadge) =>
      patch<Person>(`/api/people/${numericId}/badge`, { rank: badge }),
    onSuccess: (updated) => {
      invalidateAll();
      announce(
        `${updated.preferred_name} awarded ${getBadgeMeta(updated.rank).shortLabel} badge.`,
      );
    },
    onError: (err) => announce((err as Error).message, "danger"),
  });

  const updatePersonMutation = useMutation({
    mutationFn: (body: Record<string, unknown>) =>
      patch(`/api/people/${numericId}`, body),
    onSuccess: () => {
      setNotesDraft(null);
      invalidateAll();
      announce("Member record updated and audited.");
    },
    onError: (err) => announce((err as Error).message, "danger"),
  });

  if (profileQuery.isLoading) {
    return <LoadingSkeleton rows={4} />;
  }
  if (profileQuery.error || !profileQuery.data) {
    return (
      <ErrorState
        message={
          (profileQuery.error as Error)?.message ??
          "Could not load member profile."
        }
        onRetry={() => void profileQuery.refetch()}
      />
    );
  }

  const data = profileQuery.data;
  const p = data.person;
  const verifiedCount = data.qualifications.filter(
    (q) => q.status === "approved",
  ).length;
  const pendingQuals = data.qualifications.filter(
    (q) => q.status === "pending_approval",
  );
  const nextModule = p.tier?.next_module;

  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
      {/* Back navigation returning cleanly to the filtered list */}
      <button
        type="button"
        onClick={() => (returnTo ? navigate(returnTo) : navigate("/kopinity/members"))}
        className="inline-flex min-h-[44px] w-fit items-center gap-1.5 text-sm font-semibold text-ops-accent hover:underline"
      >
        <OpsIcon name="left" className="size-4" />
        {returnLabel ?? "Members"}
      </button>

      {/* Member Identity Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex min-w-0 items-center gap-3">
          <div className="grid size-12 shrink-0 place-items-center rounded-[14px] bg-[#e3f2f1] text-base font-bold text-ops-accent">
            {getInitials(p.preferred_name)}
          </div>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="wrap-anywhere text-[22px] font-bold leading-tight text-ops-ink">
                {p.preferred_name}
              </h1>
              {p.is_test && <Chip tone="amber">QA / Test Record</Chip>}
            </div>
            <p className="text-xs tabular-nums text-ops-muted">
              {data.member_code} · {p.home_precinct || p.home_zone || "Boon Lay"} ·{" "}
              {p.tier?.tier_label ?? "Registered"}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <MemberBadgePill badge={p.rank} size="md" />
          <Chip tone={p.tier?.deployable ? "green" : "teal"}>
            {p.tier?.deployable ? "Deployment-ready" : `${verifiedCount} / 7 verified`}
          </Chip>
          <Chip tone={data.whatsapp_consent ? "green" : "amber"}>
            {data.whatsapp_consent ? "WhatsApp permitted" : "No WhatsApp consent"}
          </Chip>
        </div>
      </div>

      {/* Scrollable horizontal tab strip matching prototype */}
      <div
        role="tablist"
        aria-label="Member 360 sections"
        className="flex gap-2 overflow-x-auto border-b border-ops-line whitespace-nowrap"
        onKeyDown={(event) => {
          const index = TABS.indexOf(tab);
          const last = TABS.length - 1;
          const targets: Record<string, number> = {
            ArrowLeft: index === 0 ? last : index - 1,
            ArrowRight: index === last ? 0 : index + 1,
            Home: 0,
            End: last,
          };
          const next = targets[event.key];
          if (next === undefined) return;
          event.preventDefault();
          event.currentTarget.querySelectorAll<HTMLButtonElement>("[role=tab]")[next]?.focus();
          setTab(TABS[next]);
        }}
      >
        {TABS.map((t, index) => (
          <button
            key={t}
            id={`member-tab-${index}`}
            type="button"
            role="tab"
            aria-selected={tab === t}
            aria-controls="member-tab-panel"
            tabIndex={tab === t ? 0 : -1}
            onClick={() => setTab(t)}
            className={`min-h-[44px] shrink-0 border-b-[3px] px-2 text-[13px] transition ${
              tab === t
                ? "border-ops-accent font-bold text-ops-accent"
                : "border-transparent font-medium text-ops-muted hover:text-ops-ink"
            }`}
          >
            {t}
          </button>
        ))}
      </div>

      <div id="member-tab-panel" role="tabpanel" aria-labelledby={`member-tab-${TABS.indexOf(tab)}`}>
      {/* TAB 1: Overview */}
      {tab === "Overview" && (
        <div className="grid gap-4 lg:grid-cols-12">
          <div className="grid content-start gap-4 lg:col-span-7">
            <SurfaceCard className="grid gap-3">
              <SectionHead title="Next action" />
              <p className="text-sm text-ops-ink">
                {pendingQuals.length > 0
                  ? `${pendingQuals[0].module_code} completion is awaiting authorized sign-off.`
                  : p.feedback_summary?.keen_for_next
                    ? `Participant opted in for follow-up towards ${
                        p.feedback_summary.keen_target_module ?? "next session"
                      }.`
                    : nextModule
                      ? `Next eligible training module: ${nextModule}.`
                      : "All core requirements completed."}
              </p>

              <div className="flex flex-wrap gap-2">
                <OpsButton
                  variant="secondary"
                  className="flex-1 sm:flex-none"
                  onClick={() => setContactOpen(true)}
                >
                  Record contact
                </OpsButton>
                <OpsButton
                  variant="primary"
                  className="flex-1 sm:flex-none"
                  onClick={() => setEnrolOpen(true)}
                >
                  Enrol in session
                </OpsButton>
              </div>
            </SurfaceCard>

            {/* KOPINITY Recognition Badge Card */}
            <SurfaceCard className="grid gap-3">
              <SectionHead
                title="Recognition badge"
                action={<MemberBadgePill badge={p.rank} size="md" />}
              />
              <p className="text-xs text-ops-muted">
                {getBadgeMeta(p.rank).description}
              </p>
              <BadgeLadderPicker
                value={normalizeBadge(p.rank)}
                disabled={!isAdmin || badgeMutation.isPending}
                onChange={(next) => {
                  if (next !== normalizeBadge(p.rank)) {
                    badgeMutation.mutate(next);
                  }
                }}
              />
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-ops-muted">
                <span>
                  {p.rank_updated_at
                    ? `Updated ${formatSgtShortDate(p.rank_updated_at)}${
                        p.rank_updated_by_name
                          ? ` by ${p.rank_updated_by_name}`
                          : ""
                      }`
                    : "Default: White — Community Cup · Badge updates are admin-only"}
                </span>
                {isAdmin && (() => {
                  const next = getNextOperationalBadge(p.rank);
                  return (
                    <div className="flex items-center gap-2">
                      <select
                        aria-label={`Assign badge for ${p.preferred_name}`}
                        className={`${opsInputClass} !min-h-[36px] !w-[138px] !py-1 text-xs`}
                        value={normalizeBadge(p.rank)}
                        disabled={badgeMutation.isPending}
                        onChange={(e) =>
                          badgeMutation.mutate(e.target.value as MemberBadge)
                        }
                      >
                        {MEMBER_BADGES.map((b) => (
                          <option key={b} value={b}>
                            {BADGE_META[b].shortLabel}
                          </option>
                        ))}
                      </select>
                      {next && (
                        <OpsButton
                          variant="primary"
                          className="!min-h-[36px] !py-1 text-xs"
                          disabled={badgeMutation.isPending}
                          onClick={() => badgeMutation.mutate(next)}
                        >
                          Promote → {BADGE_META[next].shortLabel}
                        </OpsButton>
                      )}
                    </div>
                  );
                })()}
              </div>
            </SurfaceCard>

            <SurfaceCard className="grid gap-3">
              <SectionHead
                title="Training progress"
                action={
                  <span className="text-xs font-semibold tabular-nums text-ops-muted">
                    {verifiedCount} of 7 verified
                  </span>
                }
              />
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                {data.qualifications.map((q) => {
                  const isVerified = q.status === "approved";
                  const isPending = q.status === "pending_approval";
                  const isNext = !isVerified && !isPending && q.module_code === nextModule;
                  return (
                    <div
                      key={q.module_code}
                      className={`grid gap-1 rounded-[10px] border p-2.5 text-[13px] ${
                        isVerified
                          ? "border-[#a5d8bc] bg-[#e7f6ed]"
                          : isPending
                            ? "border-ops-warn/40 bg-ops-warn-bg"
                            : isNext
                              ? "border-[#74c2be] bg-[#e7f5f3]"
                              : "border-ops-line bg-ops-panel"
                      }`}
                    >
                      <strong className="text-ops-ink">
                        {q.module_code} {isVerified ? "✓" : ""}
                      </strong>
                      <span className="text-[11px] text-ops-muted">
                        {isVerified
                          ? "Verified"
                          : isPending
                            ? "Awaiting sign-off"
                            : isNext
                              ? "Next eligible"
                              : "Not started"}
                      </span>
                    </div>
                  );
                })}
              </div>
            </SurfaceCard>
          </div>

          <div className="grid content-start gap-4 lg:col-span-5">
            <SurfaceCard className="grid gap-2">
              <SectionHead title="Recent activity" />
              {data.feedback_entries.slice(0, 2).map((fb) => (
                <RowItem
                  key={`fb-${fb.id}`}
                  icon="tasks"
                  iconTone="teal"
                  title={`${fb.module_code} feedback submitted`}
                  subtitle={`${formatSgtShortDate(fb.submitted_at)} · ${
                    fb.keen_to_be_contacted
                      ? "Opted in for contact"
                      : "No follow-up requested"
                  }`}
                  onClick={() => setTab("Feedback")}
                />
              ))}
              {data.contact_logs.slice(0, 2).map((c) => (
                <RowItem
                  key={`cl-${c.id}`}
                  icon="phone"
                  iconTone="green"
                  title={`Contact (${c.channel})`}
                  subtitle={`${c.outcome.replaceAll("_", " ")} · ${formatSgtShortDate(
                    c.contacted_at,
                  )}`}
                  onClick={() => setTab("Communications")}
                />
              ))}
              {data.feedback_entries.length === 0 &&
                data.contact_logs.length === 0 && (
                  <p className="py-2 text-xs text-ops-muted">
                    Registered {formatSgtDateTime(p.created_at)}.
                  </p>
                )}
            </SurfaceCard>
          </div>
        </div>
      )}

      {/* TAB 2: Registration & consent */}
      {tab === "Registration & consent" && (
        <div className="grid gap-4 lg:grid-cols-2">
          <SurfaceCard className="grid gap-2">
            <SectionHead title="Profile & registration" />
            <LabelPair label="Member ID" value={data.member_code} />
            <LabelPair label="Preferred name" value={p.preferred_name} />
            <LabelPair label="Full legal name" value={p.full_name ?? "—"} />
            <LabelPair label="Phone" value={p.phone_e164} />
            <LabelPair label="Email" value={p.email ?? "—"} />
            <LabelPair label="Age band" value={p.age_band ?? "—"} />
            <LabelPair
              label="Language"
              value={p.preferred_language.toUpperCase()}
            />
            <LabelPair
              label="Zone / Precinct"
              value={
                [p.home_precinct, p.home_zone].filter(Boolean).join(" · ") || "—"
              }
            />
            <LabelPair
              label="Registration source"
              value={`${p.registration_source}${
                p.assisted_by ? ` (by ${p.assisted_by})` : ""
              }`}
            />
            <LabelPair
              label="Registered (SGT)"
              value={formatSgtDateTime(p.created_at)}
            />
          </SurfaceCard>

          <div className="grid content-start gap-4">
            <SurfaceCard className="grid gap-2.5">
              <SectionHead title="Recorded consents" />
              {(p.consents ?? []).length === 0 ? (
                <p className="text-xs text-ops-muted">No consent rows found.</p>
              ) : (
                (p.consents ?? []).map((c) => (
                  <div
                    key={c.consent_type}
                    className="flex items-center justify-between gap-2 border-t border-ops-line pt-2 first:border-t-0 first:pt-0"
                  >
                    <div>
                      <p className="text-sm font-medium text-ops-ink">
                        {CONSENT_LABELS[c.consent_type] ?? c.consent_type}
                      </p>
                      <p className="text-[11px] text-ops-muted">
                        {c.method ?? "recorded"} ·{" "}
                        {formatSgtShortDate(c.granted_at)}
                      </p>
                    </div>
                    <Chip tone={c.granted ? "green" : "neutral"}>
                      {c.granted ? "Granted" : "Declined"}
                    </Chip>
                  </div>
                ))
              )}
            </SurfaceCard>

            {/* Sensitive intake data masked by default */}
            <SurfaceCard className="grid gap-2.5">
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-[16px] font-bold text-ops-ink">
                  Sensitive intake details
                </h2>
                <OpsButton
                  variant="secondary"
                  className="!min-h-[36px] !py-1 text-xs"
                  onClick={() => setShowSensitive((v) => !v)}
                >
                  {showSensitive ? "Mask fields" : "Reveal (need-to-know)"}
                </OpsButton>
              </div>
              {showSensitive ? (
                <div>
                  <LabelPair
                    label="NRIC last 4"
                    value={p.nric_last4 ? `••••${p.nric_last4}` : "—"}
                  />
                  <LabelPair
                    label="Mobility / PMD"
                    value={
                      p.requires_pmd
                        ? "PMD Required"
                        : p.mobility_aid ?? "None"
                    }
                  />
                  <LabelPair
                    label="Health declaration"
                    value={
                      p.has_health_conditions
                        ? (p.health_conditions ?? []).join(", ") || "Declared"
                        : "None declared"
                    }
                  />
                  {p.health_notes && (
                    <LabelPair label="Health notes" value={p.health_notes} />
                  )}
                  <LabelPair
                    label="Emergency contact"
                    value={
                      p.emergency_contact_name
                        ? `${p.emergency_contact_name} (${
                            p.emergency_contact_relationship ?? "NOK"
                          }) · ${p.emergency_contact_phone ?? ""}`
                        : "—"
                    }
                  />
                </div>
              ) : (
                <p className="text-xs text-ops-muted">
                  NRIC partial, mobility, health screening, and emergency
                  contact fields are masked by default to minimize exposure.
                </p>
              )}
            </SurfaceCard>
          </div>
        </div>
      )}

      {/* TAB 3: Training progress (CB1–CB7) */}
      {tab === "Training progress" && (
        <SurfaceCard className="grid gap-3">
          <SectionHead
            title="CB1–CB7 Qualifications"
            action={
              <span className="text-xs text-ops-muted">
                Verified records drive public Passport stamps
              </span>
            }
          />
          <div className="grid gap-2.5">
            {data.qualifications.map((q) => (
              <div
                key={q.module_code}
                className="flex flex-wrap items-center justify-between gap-3 rounded-[12px] border border-ops-line bg-ops-page p-3.5"
              >
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-sm font-bold text-ops-ink">
                      {q.module_code} — {q.module_name}
                    </span>
                    <Chip
                      tone={
                        q.status === "approved"
                          ? "green"
                          : q.status === "pending_approval"
                            ? "amber"
                            : "neutral"
                      }
                    >
                      {q.status.replaceAll("_", " ")}
                    </Chip>
                    {q.is_override && <Chip tone="amber">Override</Chip>}
                  </div>
                  <p className="mt-1 text-xs text-ops-muted">
                    {q.approved_at
                      ? `Approved ${formatSgtShortDate(q.approved_at)}${
                          q.approved_by_name ? ` by ${q.approved_by_name}` : ""
                        }`
                      : q.achieved_at
                        ? `Completed ${formatSgtShortDate(q.achieved_at)} — awaiting human sign-off`
                        : q.required_for_deployment
                          ? "Required for deployment"
                          : "Leadership pathway"}
                    {q.override_reason ? ` · Reason: ${q.override_reason}` : ""}
                  </p>
                </div>

                <div className="flex items-center gap-2">
                  {q.status === "pending_approval" && (
                    <OpsButton
                      variant="primary"
                      className="!min-h-[38px] !py-1 text-xs"
                      disabled={approveMutation.isPending}
                      onClick={() =>
                        approveMutation.mutate({ code: q.module_code })
                      }
                    >
                      Verify &amp; Approve
                    </OpsButton>
                  )}
                  {q.status !== "approved" && (
                    <OpsButton
                      variant="secondary"
                      className="!min-h-[38px] !py-1 text-xs"
                      onClick={() => setOverrideCode(q.module_code)}
                    >
                      Override
                    </OpsButton>
                  )}
                </div>
              </div>
            ))}
          </div>
        </SurfaceCard>
      )}

      {/* TAB 4: Sessions & attendance */}
      {tab === "Sessions & attendance" && (
        <div className="grid gap-3">
          <div className="flex justify-end">
            <OpsButton variant="primary" onClick={() => setEnrolOpen(true)}>
              + Enrol in upcoming session
            </OpsButton>
          </div>
          {data.enrollments.length === 0 ? (
            <EmptyState
              title="No session enrolments yet"
              detail={`Next eligible module: ${nextModule ?? "CB1"}.`}
            />
          ) : (
            <SurfaceCard>
              {data.enrollments.map((enr) => (
                <RowItem
                  key={enr.enrollment_id}
                  icon="academy"
                  iconTone={
                    enr.status === "completed" || enr.status === "attended"
                      ? "green"
                      : enr.status === "no_show" || enr.status === "cancelled"
                        ? "red"
                        : "teal"
                  }
                  title={
                    enr.module_code
                      ? `${enr.module_code} · ${enr.title}`
                      : enr.title
                  }
                  subtitle={`${formatSgtDateTime(enr.starts_at)} · ${
                    enr.venue
                  } · Status: ${enr.status}${
                    enr.rsvp_response ? ` · RSVP: ${enr.rsvp_response}` : ""
                  }`}
                  onClick={() =>
                    navigate(`/kopinity/events?session=${enr.event_id}`)
                  }
                />
              ))}
            </SurfaceCard>
          )}
        </div>
      )}

      {/* TAB 5: Feedback */}
      {tab === "Feedback" && (
        <div className="grid gap-3">
          {data.feedback_entries.length === 0 ? (
            <EmptyState title="No post-session feedback submitted yet" />
          ) : (
            data.feedback_entries.map((fb) => (
              <SurfaceCard key={fb.id} className="grid gap-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <strong className="text-sm text-ops-ink">
                    After {fb.module_code} → {fb.next_module_code ?? "Next step"}
                  </strong>
                  <div className="flex gap-1.5">
                    <Chip tone={fb.keen_to_be_contacted ? "green" : "neutral"}>
                      {fb.keen_to_be_contacted
                        ? "Contact opted in"
                        : "No contact opt-in"}
                    </Chip>
                    <Chip tone="neutral">{formatSgtShortDate(fb.submitted_at)}</Chip>
                  </div>
                </div>
                <p className="text-xs text-ops-muted">
                  Enjoyment: {fb.session_enjoyment} · CB2 interest:{" "}
                  {fb.wants_more_kopi} · Volunteer interest:{" "}
                  {fb.wants_to_volunteer}
                  {fb.brewing_confidence
                    ? ` · Confidence: ${fb.brewing_confidence}`
                    : ""}
                </p>
                {fb.comments && (
                  <p className="rounded-[10px] border border-ops-line bg-ops-page p-2.5 text-xs text-ops-ink">
                    {fb.comments}
                  </p>
                )}
              </SurfaceCard>
            ))
          )}
        </div>
      )}

      {/* TAB 6: Communications */}
      {tab === "Communications" && (
        <div className="grid gap-4 lg:grid-cols-2">
          <SurfaceCard className="grid content-start gap-3">
            <SectionHead
              title="Manual contact attempts"
              action={
                <OpsButton
                  variant="primary"
                  className="!min-h-[38px] !py-1 text-xs"
                  onClick={() => setContactOpen(true)}
                >
                  + Record contact
                </OpsButton>
              }
            />
            {data.contact_logs.length === 0 ? (
              <p className="text-xs text-ops-muted">
                No manual contact outcomes recorded yet.
              </p>
            ) : (
              data.contact_logs.map((c) => (
                <div
                  key={c.id}
                  className="border-t border-ops-line pt-2.5 text-xs first:border-t-0 first:pt-0"
                >
                  <div className="flex items-center justify-between gap-2">
                    <strong className="text-ops-ink">
                      {c.channel.toUpperCase()} ·{" "}
                      {c.outcome.replaceAll("_", " ")}
                    </strong>
                    <span className="text-ops-muted">
                      {formatSgtDateTime(c.contacted_at)}
                    </span>
                  </div>
                  <p className="mt-0.5 text-ops-muted">
                    Purpose: {c.purpose.replaceAll("_", " ")}
                    {c.staff_name ? ` · Logged by ${c.staff_name}` : ""}
                  </p>
                  {c.notes && (
                    <p className="mt-1 text-ops-ink">{c.notes}</p>
                  )}
                </div>
              ))
            )}
          </SurfaceCard>

          <SurfaceCard className="grid content-start gap-3">
            <SectionHead title="Automated WhatsApp messages" />
            {data.outbound_messages.length === 0 ? (
              <p className="text-xs text-ops-muted">
                No automated WhatsApp messages sent to this member yet.
              </p>
            ) : (
              data.outbound_messages.map((m) => (
                <div
                  key={m.id}
                  className="flex items-start justify-between gap-2 border-t border-ops-line pt-2.5 text-xs first:border-t-0 first:pt-0"
                >
                  <div>
                    <strong className="text-ops-ink">
                      {m.kind.replaceAll("_", " ")}
                    </strong>
                    {m.event_title && (
                      <p className="text-ops-muted">{m.event_title}</p>
                    )}
                    <p className="text-ops-muted">
                      {formatSgtDateTime(m.sent_at ?? m.created_at)}
                    </p>
                    {m.error && (
                      <p className="text-ops-danger">Error: {m.error}</p>
                    )}
                  </div>
                  <Chip
                    tone={
                      m.status === "failed"
                        ? "red"
                        : m.status === "sent" ||
                            m.status === "delivered" ||
                            m.status === "read"
                          ? "green"
                          : "neutral"
                    }
                  >
                    {m.status}
                  </Chip>
                </div>
              ))
            )}
          </SurfaceCard>
        </div>
      )}

      {/* TAB 7: Notes & history */}
      {tab === "Notes & history" && (
        <div className="grid gap-4 lg:grid-cols-2">
          <div className="grid content-start gap-4">
            <SurfaceCard className="grid gap-3">
              <SectionHead title="Authorized staff notes" />
              <textarea
                rows={4}
                className={`${opsInputClass} min-h-[110px] py-2.5`}
                value={effectiveNotes}
                onChange={(e) => setNotesDraft(e.target.value)}
                placeholder="Internal coordinator notes (never shown on public Passport)…"
              />
              <OpsButton
                variant="primary"
                disabled={!notesDirty || updatePersonMutation.isPending}
                onClick={() =>
                  updatePersonMutation.mutate({ notes: effectiveNotes })
                }
              >
                {updatePersonMutation.isPending ? "Saving…" : "Save notes"}
              </OpsButton>
            </SurfaceCard>

            <SurfaceCard className="grid gap-2.5">
              <SectionHead title="QA / test record classification" />
              <p className="text-xs leading-relaxed text-ops-muted">
                Confirmed test records are excluded from production KPIs,
                feedback aggregates, and WhatsApp outreach by default without
                deleting history.
              </p>
              <div className="flex items-center justify-between gap-2 pt-1">
                <Chip tone={p.is_test ? "amber" : "green"}>
                  {p.is_test ? "Marked as QA / Test" : "Production member record"}
                </Chip>
                <OpsButton
                  variant="secondary"
                  disabled={updatePersonMutation.isPending}
                  onClick={() =>
                    updatePersonMutation.mutate({ is_test: !p.is_test })
                  }
                >
                  {p.is_test ? "Restore to production" : "Mark as QA test"}
                </OpsButton>
              </div>
            </SurfaceCard>

            {canDelete && (
              <SurfaceCard className="grid gap-2.5 border-ops-danger/30">
                <SectionHead title="Delete member" />
                <p className="text-xs leading-relaxed text-ops-muted">
                  Permanently remove this member record along with their
                  qualifications, session enrolments, feedback, and contact
                  history. This cannot be undone.
                </p>
                <div className="flex justify-end pt-1">
                  <OpsButton
                    variant="danger"
                    onClick={() => setDeleteOpen(true)}
                  >
                    <OpsIcon name="trash" className="size-4" />
                    Delete member
                  </OpsButton>
                </div>
              </SurfaceCard>
            )}
          </div>

          <SurfaceCard className="grid content-start gap-3">
            <SectionHead title="Audit timeline" />
            {data.audit_events.length === 0 ? (
              <p className="text-xs text-ops-muted">No audit events recorded.</p>
            ) : (
              data.audit_events.map((ev) => (
                <div
                  key={ev.id}
                  className="border-t border-ops-line pt-2.5 text-xs first:border-t-0 first:pt-0"
                >
                  <div className="flex items-center justify-between gap-2">
                    <strong className="text-ops-ink">{ev.action}</strong>
                    <span className="text-ops-muted">
                      {formatSgtDateTime(ev.created_at)}
                    </span>
                  </div>
                  {ev.summary && (
                    <p className="mt-0.5 text-ops-muted">{ev.summary}</p>
                  )}
                  {ev.actor_label && (
                    <p className="text-[11px] text-ops-muted">
                      Actor: {ev.actor_label}
                    </p>
                  )}
                </div>
              ))
            )}
          </SurfaceCard>
        </div>
      )}

      </div>

      {/* Record Contact Sheet */}
      <RecordContactSheet
        open={contactOpen}
        onClose={() => setContactOpen(false)}
        personId={p.id}
        personName={p.preferred_name}
        whatsappConsent={data.whatsapp_consent}
      />

      {/* Enrol in Session Sheet */}
      <ResponsiveSheet
        open={enrolOpen}
        onClose={() => setEnrolOpen(false)}
        title={`Enrol ${p.preferred_name}`}
        subtitle={`Next eligible module: ${nextModule ?? "Any open session"}`}
      >
        <form
          className="grid gap-3.5"
          onSubmit={(e) => {
            e.preventDefault();
            if (selectedEventId) enrolMutation.mutate(Number(selectedEventId));
          }}
        >
          <label className="grid gap-1 text-xs font-semibold text-ops-ink">
            Select upcoming session
            <select
              required
              className={opsInputClass}
              value={selectedEventId}
              onChange={(e) => setSelectedEventId(e.target.value)}
            >
              <option value="">Choose a session…</option>
              {(upcomingEventsQuery.data ?? [])
                .filter((ev) => ev.status !== "cancelled")
                .map((ev) => (
                  <option key={ev.id} value={ev.id}>
                    {ev.module_code ? `[${ev.module_code}] ` : ""}
                    {ev.title} · {formatSgtShortDate(ev.starts_at)} (
                    {ev.seats_available} seats left)
                  </option>
                ))}
            </select>
          </label>
          <p className="text-xs text-ops-muted">
            Full sessions place the member on the waitlist rather than
            overselling seats.
          </p>
          <div className="flex gap-2">
            <OpsButton
              variant="secondary"
              className="flex-1"
              onClick={() => setEnrolOpen(false)}
            >
              Cancel
            </OpsButton>
            <OpsButton
              type="submit"
              variant="primary"
              className="flex-1"
              disabled={!selectedEventId || enrolMutation.isPending}
            >
              {enrolMutation.isPending ? "Enrolling…" : "Enrol"}
            </OpsButton>
          </div>
        </form>
      </ResponsiveSheet>

      {/* Delete Member Sheet */}
      <DeleteMemberSheet
        member={
          deleteOpen
            ? {
                id: p.id,
                preferred_name: p.preferred_name,
                phone_e164: p.phone_e164,
                is_test: p.is_test,
              }
            : null
        }
        onClose={() => setDeleteOpen(false)}
        onDeleted={() =>
          navigate(returnTo ?? "/kopinity/members", { replace: true })
        }
      />

      {/* Audited Qualification Override Sheet */}
      <ResponsiveSheet
        open={overrideCode !== null}
        onClose={() => {
          setOverrideCode(null);
          setOverrideReason("");
        }}
        title={`Audited override: ${overrideCode ?? ""}`}
        subtitle="Requires a written reason recorded in the immutable audit log."
      >
        <form
          className="grid gap-3.5"
          onSubmit={(e) => {
            e.preventDefault();
            if (overrideCode) {
              approveMutation.mutate({
                code: overrideCode,
                isOverride: true,
                reason: overrideReason.trim(),
              });
            }
          }}
        >
          <label className="grid gap-1 text-xs font-semibold text-ops-ink">
            Written override justification *
            <textarea
              required
              minLength={5}
              rows={3}
              className={`${opsInputClass} min-h-[90px] py-2`}
              value={overrideReason}
              onChange={(e) => setOverrideReason(e.target.value)}
              placeholder="e.g. Verified equivalent external barista certification sighted on 22 Dec 2026"
            />
          </label>
          <div className="flex gap-2">
            <OpsButton
              variant="secondary"
              className="flex-1"
              onClick={() => setOverrideCode(null)}
            >
              Cancel
            </OpsButton>
            <OpsButton
              type="submit"
              variant="primary"
              className="flex-1"
              disabled={approveMutation.isPending}
            >
              Approve with override
            </OpsButton>
          </div>
        </form>
      </ResponsiveSheet>
    </div>
  );
}
