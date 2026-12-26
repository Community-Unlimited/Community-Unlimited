/**
 * Communications (/kopinity/whatsapp & /kopinity/communications).
 *
 * Preserves the coordinator WhatsApp bridge pairing/health workflow, adds
 * consent-aware pre-send Recipient Review for session invitations, and displays
 * authoritative Outbound delivery states, RSVPs, and manual Contact Logs.
 */

import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { get, post } from "../../api/client";
import type {
  CommunicationsActivity,
  ScheduledEvent,
  WhatsAppAdminStatus,
} from "../../api/types";
import { OpsIcon } from "../icons";
import {
  Chip,
  EmptyState,
  FilterChipBar,
  MetricTile,
  OpsButton,
  PageHead,
  SectionHead,
  SurfaceCard,
} from "../primitives";
import {
  formatSgtDateTime,
  formatSgtShortDate,
  opsInputClass,
  useToast,
} from "../utils";

export function CommunicationsPage() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { announce } = useToast();

  const [confirmUnlink, setConfirmUnlink] = useState(false);
  const [selectedEventId, setSelectedEventId] = useState("");
  const [logTab, setLogTab] = useState<"outbound" | "rsvps" | "manual">(
    "outbound",
  );

  const statusQuery = useQuery<WhatsAppAdminStatus>({
    queryKey: ["whatsapp-status"],
    queryFn: () => get<WhatsAppAdminStatus>("/api/whatsapp/admin/status"),
    refetchInterval: (q) => {
      const st = q.state.data?.state;
      return st === "qr" || st === "starting" ? 3000 : 30000;
    },
  });

  const activityQuery = useQuery({
    queryKey: ["communications-activity"],
    queryFn: () => get<CommunicationsActivity>("/api/whatsapp/admin/messages"),
  });

  const upcomingEventsQuery = useQuery({
    queryKey: ["events", "upcoming"],
    queryFn: () => get<ScheduledEvent[]>("/api/events?upcoming_only=true"),
  });


  const connectMutation = useMutation({
    mutationFn: () => post<WhatsAppAdminStatus>("/api/whatsapp/admin/connect"),
    onSuccess: (data) => {
      queryClient.setQueryData(["whatsapp-status"], data);
      void statusQuery.refetch();
      announce("WhatsApp pairing requested.");
    },
    onError: (err) => announce((err as Error).message, "danger"),
  });

  const disconnectMutation = useMutation({
    mutationFn: () =>
      post<WhatsAppAdminStatus>("/api/whatsapp/admin/disconnect"),
    onSuccess: (data) => {
      setConfirmUnlink(false);
      queryClient.setQueryData(["whatsapp-status"], data);
      void statusQuery.refetch();
      announce("WhatsApp device unlinked.");
    },
    onError: (err) => announce((err as Error).message, "danger"),
  });

  const st = statusQuery.data;
  const usesDevicePairing = st?.provider === "oracle";
  const isSimulated = st?.provider === "fake";
  const isConnected = st?.connected === true && st?.state === "connected";
  const isQr = st?.state === "qr" && Boolean(st?.qrDataUrl);
  const isStarting = st?.state === "starting" || connectMutation.isPending;

  const counts = activityQuery.data?.counts;

  return (
    <div className="grid gap-5">
      <PageHead
        title="Communications"
        subtitle="Coordinator WhatsApp bridge, consent-aware invitations, and contact history."
        action={
          <OpsButton
            variant="secondary"
            onClick={() => {
              void statusQuery.refetch();
              void activityQuery.refetch();
            }}
          >
            <OpsIcon name="refresh" className="size-4" />
            Refresh
          </OpsButton>
        }
      />

      {/* Bridge Health Card */}
      <SurfaceCard className="grid gap-3.5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="grid gap-1">
            <div className="flex flex-wrap items-center gap-2">
              <Chip
                tone={isConnected ? "green" : isQr || isStarting ? "amber" : "red"}
              >
                {isSimulated ? "Simulation" : isConnected
                  ? "Connected"
                  : isQr
                    ? "Awaiting QR scan"
                    : isStarting
                      ? "Starting bridge"
                      : "Not linked"}
              </Chip>
              <span className="text-xs text-ops-muted">
                Provider: {st?.provider ?? "checking…"}
              </span>
            </div>
            <h2 className="text-[18px] font-bold text-ops-ink">
              {isSimulated ? "Simulated WhatsApp channel" : isConnected
                ? st?.displayName || "Coordinator WhatsApp Account"
                : usesDevicePairing ? "WhatsApp bridge requires linking" : "Device pairing status unavailable"}
            </h2>
            <p className="text-xs leading-relaxed text-ops-muted">
              {isSimulated ? "Messages are handled by the local test provider." : isConnected
                ? `Active coordinator channel (+${st?.phone ?? "connected"}). Automated session invites and RSVP capture are enabled.`
                : usesDevicePairing ? "Link the coordinator device to send WhatsApp invitations."
                  : "Pairing and delivery status depend on the configured provider."}
            </p>
            {statusQuery.dataUpdatedAt > 0 && (
              <p className="text-xs text-ops-muted">
                Checked {formatSgtDateTime(new Date(statusQuery.dataUpdatedAt).toISOString())} SGT
              </p>
            )}
          </div>

          {usesDevicePairing && (isConnected ? (
            confirmUnlink ? (
              <div className="flex items-center gap-2">
                <OpsButton
                  variant="danger"
                  disabled={disconnectMutation.isPending}
                  onClick={() => disconnectMutation.mutate()}
                >
                  Confirm unlink
                </OpsButton>
                <OpsButton
                  variant="secondary"
                  onClick={() => setConfirmUnlink(false)}
                >
                  Cancel
                </OpsButton>
              </div>
            ) : (
              <OpsButton
                variant="secondary"
                onClick={() => setConfirmUnlink(true)}
              >
                Unlink device
              </OpsButton>
            )
          ) : (
            <OpsButton
              variant="primary"
              disabled={isStarting}
              onClick={() => connectMutation.mutate()}
            >
              {isStarting ? "Starting…" : isQr ? "Regenerate QR" : "Link WhatsApp device"}
            </OpsButton>
          ))}
        </div>

        {isQr && st?.qrDataUrl && (
          <div className="flex flex-col items-center gap-4 rounded-[12px] border border-ops-line bg-ops-page p-4 sm:flex-row">
            <img
              src={st.qrDataUrl}
              alt="WhatsApp pairing QR code"
              className="size-48 rounded-xl border border-ops-line bg-white p-2"
            />
            <ol className="grid gap-1.5 text-xs text-ops-ink">
              <li>1. Open WhatsApp on the coordinator mobile phone.</li>
              <li>2. Open Settings / Menu → Linked Devices.</li>
              <li>3. Tap Link a Device and scan this QR code.</li>
            </ol>
          </div>
        )}
      </SurfaceCard>

      {/* Delivery Metrics */}
      {counts && (
        <div className="grid grid-cols-2 gap-2.5 lg:grid-cols-4">
          <MetricTile
            label="Sent / Delivered"
            value={String(counts.sent + counts.delivered + counts.read)}
            detail={`${counts.queued} queued`}
          />
          <MetricTile
            label="Failed deliveries"
            value={String(counts.failed)}
            detail="Requires review or retry"
            danger={counts.failed > 0}
          />
          <MetricTile
            label="Inbound replies"
            value={String(counts.inbound)}
            detail="Captured via webhook"
          />
          <MetricTile
            label="Manual contacts"
            value={String(activityQuery.data?.manual_contacts.length ?? 0)}
            detail="Calls & WhatsApp logged"
          />
        </div>
      )}

      {/* Consent-Aware Session Invite Review & Send */}
      <SurfaceCard className="grid gap-3.5">
        <SectionHead title="Send session invitations (recipient review)" />
        <label className="grid gap-1 text-xs font-semibold text-ops-ink">
          Choose upcoming session to review recipients
          <select
            className={opsInputClass}
            value={selectedEventId}
            onChange={(e) => setSelectedEventId(e.target.value)}
          >
            <option value="">Select a scheduled session…</option>
            {(upcomingEventsQuery.data ?? [])
              .filter((ev) => ev.status !== "cancelled")
              .map((ev) => (
                <option key={ev.id} value={ev.id}>
                  {ev.module_code ? `[${ev.module_code}] ` : ""}
                  {ev.title} · {formatSgtShortDate(ev.starts_at)} ({ev.seats_taken}{" "}
                  enrolled)
                </option>
              ))}
          </select>
        </label>

        <OpsButton
          disabled={!selectedEventId}
          className="justify-self-start"
          onClick={() => navigate(`/kopinity/events/${selectedEventId}?invite=1`)}
        >
          Review recipients
        </OpsButton>
      </SurfaceCard>

      {/* Activity Feed */}
      <div className="grid gap-3">
        <FilterChipBar
          ariaLabel="Communications activity view"
          value={logTab}
          onChange={setLogTab}
          options={[
            {
              value: "outbound",
              label: "Outbound messages",
              count: activityQuery.data?.outbound.length ?? 0,
            },
            {
              value: "rsvps",
              label: "RSVPs",
              count: activityQuery.data?.rsvps.length ?? 0,
            },
            {
              value: "manual",
              label: "Manual contact logs",
              count: activityQuery.data?.manual_contacts.length ?? 0,
            },
          ]}
        />

        {logTab === "outbound" &&
          ((activityQuery.data?.outbound.length ?? 0) === 0 ? (
            <EmptyState title="No outbound WhatsApp messages recorded yet" />
          ) : (
            <SurfaceCard>
              {activityQuery.data!.outbound.map((m) => (
                <div
                  key={m.id}
                  className="flex flex-wrap items-center justify-between gap-2 border-t border-ops-line py-2.5 text-xs first:border-t-0 first:pt-0 last:pb-0"
                >
                  <div>
                    <button
                      type="button"
                      onClick={() => navigate(`/kopinity/members/${m.person_id}`)}
                      className="font-bold text-ops-ink hover:text-ops-accent hover:underline"
                    >
                      {m.person_name} ({m.member_code})
                    </button>
                    <p className="text-ops-muted">
                      {m.kind.replaceAll("_", " ")}
                      {m.event_title ? ` · ${m.event_title}` : ""} ·{" "}
                      {formatSgtDateTime(m.sent_at ?? m.created_at)}
                    </p>
                    {m.error && (
                      <p className="text-ops-danger">{m.error}</p>
                    )}
                  </div>
                  <Chip
                    tone={
                      m.status === "failed"
                        ? "red"
                        : m.status === "queued" || m.status === "sending"
                          ? "amber"
                          : m.status === "cancelled" ? "neutral" : "green"
                    }
                  >
                    {m.status === "sending" ? "Awaiting provider outcome" : m.status}
                  </Chip>
                </div>
              ))}
            </SurfaceCard>
          ))}

        {logTab === "rsvps" &&
          ((activityQuery.data?.rsvps.length ?? 0) === 0 ? (
            <EmptyState title="No RSVP responses recorded yet" />
          ) : (
            <SurfaceCard>
              {activityQuery.data!.rsvps.map((r) => (
                <div
                  key={r.id}
                  className="flex items-center justify-between gap-2 border-t border-ops-line py-2.5 text-xs first:border-t-0 first:pt-0 last:pb-0"
                >
                  <div>
                    <button
                      type="button"
                      onClick={() => navigate(`/kopinity/members/${r.person_id}`)}
                      className="font-bold text-ops-ink hover:text-ops-accent hover:underline"
                    >
                      {r.person_name} ({r.member_code})
                    </button>
                    <p className="text-ops-muted">
                      {r.event_title ?? `Session #${r.event_id}`} ·{" "}
                      {formatSgtDateTime(r.responded_at)}
                    </p>
                  </div>
                  <Chip
                    tone={
                      r.response === "yes"
                        ? "green"
                        : r.response === "no"
                          ? "red"
                          : "amber"
                    }
                  >
                    {r.response.toUpperCase()}
                  </Chip>
                </div>
              ))}
            </SurfaceCard>
          ))}

        {logTab === "manual" &&
          ((activityQuery.data?.manual_contacts.length ?? 0) === 0 ? (
            <EmptyState
              title="No manual contact logs recorded yet"
              detail="Record a call or WhatsApp outcome from Member 360° or any Action Queue task."
            />
          ) : (
            <SurfaceCard>
              {activityQuery.data!.manual_contacts.map((c) => (
                <div
                  key={c.id}
                  className="border-t border-ops-line py-2.5 text-xs first:border-t-0 first:pt-0 last:pb-0"
                >
                  <div className="flex items-center justify-between gap-2">
                    <button
                      type="button"
                      onClick={() => navigate(`/kopinity/members/${c.person_id}`)}
                      className="font-bold text-ops-ink hover:text-ops-accent hover:underline"
                    >
                      {c.person_name} ({c.member_code})
                    </button>
                    <Chip tone="teal">{c.outcome.replaceAll("_", " ")}</Chip>
                  </div>
                  <p className="mt-0.5 text-ops-muted">
                    {c.channel} · {c.purpose.replaceAll("_", " ")} ·{" "}
                    {c.staff_name ?? "Staff"} ·{" "}
                    {formatSgtDateTime(c.contacted_at)}
                  </p>
                  {c.notes && <p className="mt-1 text-ops-ink">{c.notes}</p>}
                </div>
              ))}
            </SurfaceCard>
          ))}
      </div>
    </div>
  );
}
