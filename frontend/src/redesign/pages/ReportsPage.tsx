/**
 * Reports (/kopinity/reports).
 *
 * Authorized report downloads over live backend endpoints. Excludes confirmed
 * QA/test records and sensitive intake fields (NRIC, health screening,
 * emergency contacts) by default unless explicitly opted in.
 */

import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { get } from "../../api/client";
import type {
  Asset,
  FeedbackQueueResponse,
  Person,
  ScheduledEvent,
} from "../../api/types";
import { OpsIcon } from "../icons";
import { FeedbackDownloads } from "../components/FeedbackDownloads";
import { Chip, ErrorState, OpsButton, PageHead, SurfaceCard } from "../primitives";
import {
  csvCell,
  formatCuId,
  formatSgtDateTime,
  triggerCsvDownload,
  useToast,
} from "../utils";

export function ReportsPage() {
  const { announce } = useToast();
  const [includeTest, setIncludeTest] = useState(false);
  const [includeSensitive, setIncludeSensitive] = useState(false);

  const peopleQuery = useQuery({
    queryKey: ["people", "reports", includeTest],
    queryFn: () =>
      get<Person[]>(
        `/api/people?sort=newest&limit=5000${includeTest ? "&include_test=true" : ""}`,
      ),
  });
  const feedbackQuery = useQuery({
    queryKey: ["feedback-queue", includeTest],
    queryFn: () =>
      get<FeedbackQueueResponse>(
        `/api/feedback${includeTest ? "?include_test=true" : ""}`,
      ),
  });
  const eventsQuery = useQuery({
    queryKey: ["events"],
    queryFn: () => get<ScheduledEvent[]>("/api/events?limit=1000"),
  });
  const assetsQuery = useQuery({
    queryKey: ["assets"],
    queryFn: () => get<Asset[]>("/api/assets"),
  });

  const exportMembers = () => {
    const rows = peopleQuery.data ?? [];
    const baseHeaders = [
      "Member ID",
      "Preferred Name",
      "Status",
      "Tier",
      "Core Verified",
      "Deployable",
      "WhatsApp Consent",
      "Zone",
      "Precinct",
      "Registration Source",
      "Registered (SGT)",
    ];
    const sensitiveHeaders = [
      "Full Name",
      "NRIC Last 4",
      "Phone",
      "Mobility / PMD",
      "Health Alert",
      "Emergency Contact",
    ];
    const headers = includeSensitive
      ? [...baseHeaders, ...sensitiveHeaders]
      : baseHeaders;

    const lines = [
      headers.map(csvCell).join(","),
      ...rows.map((p) => {
        const wa = (p.consents ?? []).some(
          (c) => c.consent_type === "whatsapp_messaging" && c.granted,
        );
        const base = [
          formatCuId(p.id),
          p.preferred_name,
          p.status,
          p.tier?.tier_label ?? "Registered",
          (p.tier?.core_completed ?? []).join("; "),
          p.tier?.deployable ? "Yes" : "No",
          wa ? "Yes" : "No",
          p.home_zone ?? "",
          p.home_precinct ?? "",
          p.registration_source,
          formatSgtDateTime(p.created_at),
        ];
        const extra = [
          p.full_name ?? "",
          p.nric_last4 ?? "",
          p.phone_e164,
          p.requires_pmd ? "PMD" : p.mobility_aid ?? "None",
          p.has_health_conditions ? "Yes" : "No",
          p.emergency_contact_name ?? "",
        ];
        return (includeSensitive ? [...base, ...extra] : base)
          .map(csvCell)
          .join(",");
      }),
    ];
    triggerCsvDownload(
      `kopinity-members-report-${new Date().toISOString().slice(0, 10)}.csv`,
      lines,
    );
    announce(`Exported ${rows.length} member row(s).`);
  };

  const exportSessions = () => {
    const events = eventsQuery.data ?? [];
    const headers = [
      "Event ID",
      "Title",
      "Type",
      "Module",
      "Venue",
      "Starts (SGT)",
      "Status",
      "Enrolled",
      "Capacity",
      "RSVP Yes",
      "RSVP No",
      "Awaiting Reply",
    ];
    const lines = [
      headers.map(csvCell).join(","),
      ...events.map((ev) =>
        [
          ev.id,
          ev.title,
          ev.kind,
          ev.module_code ?? "",
          ev.venue,
          formatSgtDateTime(ev.starts_at),
          ev.status,
          ev.seats_taken,
          ev.capacity,
          ev.acknowledged_yes,
          ev.acknowledged_no,
          ev.awaiting_reply,
        ]
          .map(csvCell)
          .join(","),
      ),
    ];
    triggerCsvDownload(
      `kopinity-sessions-report-${new Date().toISOString().slice(0, 10)}.csv`,
      lines,
    );
    announce(`Exported ${events.length} session row(s).`);
  };

  const exportAssets = () => {
    const assets = assetsQuery.data ?? [];
    const headers = [
      "Code",
      "Name",
      "Zone",
      "Precinct",
      "Status",
      "Gates Met (of 12)",
      "Ready to Launch",
      "Open Blockers",
    ];
    const lines = [
      headers.map(csvCell).join(","),
      ...assets.map((a) =>
        [
          a.code,
          a.name,
          a.zone ?? "",
          a.precinct ?? "",
          a.status,
          a.gates_met,
          a.is_ready_to_launch ? "Yes" : "No",
          a.blockers.join("; "),
        ]
          .map(csvCell)
          .join(","),
      ),
    ];
    triggerCsvDownload(
      `kopinity-assets-report-${new Date().toISOString().slice(0, 10)}.csv`,
      lines,
    );
    announce(`Exported ${assets.length} asset row(s).`);
  };

  return (
    <div className="grid gap-5">
      <PageHead
        title="Reports"
        subtitle="Download programme reports and feedback data."
      />

      <SurfaceCard className="flex flex-wrap items-center gap-4">
        <label className="inline-flex min-h-[40px] items-center gap-2 text-xs font-semibold text-ops-ink">
          <input
            type="checkbox"
            className="size-4 accent-ops-accent"
            checked={includeTest}
            onChange={(e) => setIncludeTest(e.target.checked)}
          />
          Include QA/test records
        </label>
        <label className="inline-flex min-h-[40px] items-center gap-2 text-xs font-semibold text-ops-ink">
          <input
            type="checkbox"
            className="size-4 accent-ops-accent"
            checked={includeSensitive}
            onChange={(e) => setIncludeSensitive(e.target.checked)}
          />
          Include sensitive member intake columns (NRIC partial, health, phone)
        </label>
      </SurfaceCard>

      <div className="grid gap-4 md:grid-cols-2">
        <SurfaceCard className="grid content-between gap-3">
          <div className="grid gap-1">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-[16px] font-bold text-ops-ink">
                Members &amp; qualifications CSV
              </h2>
              <Chip tone="teal">
                {peopleQuery.data?.length ?? 0} rows
              </Chip>
            </div>
            <p className="text-xs text-ops-muted">
              Member IDs, registration status, verified CB modules, consent
              indicators. Sensitive intake columns are{" "}
              {includeSensitive ? "included" : "excluded by default"}.
            </p>
          </div>
          <OpsButton
            variant="primary"
            disabled={(peopleQuery.data?.length ?? 0) === 0}
            onClick={exportMembers}
          >
            <OpsIcon name="download" className="size-4" />
            Download Members CSV
          </OpsButton>
        </SurfaceCard>

        <SurfaceCard className="grid content-between gap-3">
          <div className="grid gap-1">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-[16px] font-bold text-ops-ink">
                Feedback &amp; priority queue
              </h2>
              <Chip tone="teal">
                {feedbackQuery.data?.items.length ?? 0} rows
              </Chip>
            </div>
            <p className="text-xs text-ops-muted">
              Post-session survey responses, interest vs contact opt-in flags,
              satisfaction, and improvement priorities.
            </p>
          </div>
          {feedbackQuery.error ? (
            <ErrorState
              message={feedbackQuery.error.message}
              onRetry={() => void feedbackQuery.refetch()}
            />
          ) : (
            <FeedbackDownloads items={feedbackQuery.data?.items ?? []} report />
          )}
        </SurfaceCard>

        <SurfaceCard className="grid content-between gap-3">
          <div className="grid gap-1">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-[16px] font-bold text-ops-ink">
                Academy schedule &amp; RSVP CSV
              </h2>
              <Chip tone="teal">
                {eventsQuery.data?.length ?? 0} rows
              </Chip>
            </div>
            <p className="text-xs text-ops-muted">
              Training, community, and briefing sessions with occupancy and
              WhatsApp RSVP totals (Singapore time).
            </p>
          </div>
          <OpsButton
            variant="secondary"
            disabled={(eventsQuery.data?.length ?? 0) === 0}
            onClick={exportSessions}
          >
            <OpsIcon name="download" className="size-4" />
            Download Sessions CSV
          </OpsButton>
        </SurfaceCard>

        <SurfaceCard className="grid content-between gap-3">
          <div className="grid gap-1">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-[16px] font-bold text-ops-ink">
                Deployment &amp; 12-point site gates CSV
              </h2>
              <Chip tone="teal">
                {assetsQuery.data?.length ?? 0} rows
              </Chip>
            </div>
            <p className="text-xs text-ops-muted">
              All 17 assets with readiness gate counts, launch status, and open
              blockers.
            </p>
          </div>
          <OpsButton
            variant="secondary"
            disabled={(assetsQuery.data?.length ?? 0) === 0}
            onClick={exportAssets}
          >
            <OpsIcon name="download" className="size-4" />
            Download Assets CSV
          </OpsButton>
        </SurfaceCard>
      </div>
    </div>
  );
}
