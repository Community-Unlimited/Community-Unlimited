/**
 * Administration & Settings (/kopinity/admin/users, /kopinity/admin/audit, /kopinity/admin/settings).
 *
 * Surfaces real StaffUser accounts, server-authorized AuditEvent logs,
 * authoritative Programme Configuration, and the Instant Classic UI Revert switch.
 */

import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { get } from "../../api/client";
import type {
  AuditEventItem,
  ProgrammeConfig,
  StaffUser,
} from "../../api/types";
import { formatWhatsAppProvider } from "../../utils/whatsapp";
import {
  Chip,
  EmptyState,
  ErrorState,
  FilterChipBar,
  LabelPair,
  LoadingSkeleton,
  OpsButton,
  PageHead,
  SectionHead,
  SurfaceCard,
} from "../primitives";
import { formatSgtDateTime, opsInputClass, useToast } from "../utils";

type AdminSection = "users" | "audit" | "settings";

export function AdminSettingsPage({
  section = "settings",
  onUseClassic,
}: {
  section?: AdminSection;
  onUseClassic: () => void;
}) {
  const navigate = useNavigate();
  const { announce } = useToast();
  const [auditEntity, setAuditEntity] = useState("");
  const [auditAction, setAuditAction] = useState("");

  const staffQuery = useQuery({
    queryKey: ["admin-staff"],
    queryFn: () => get<StaffUser[]>("/api/admin/staff"),
    enabled: section === "users",
  });

  const auditQuery = useQuery({
    queryKey: ["admin-audit", auditEntity, auditAction],
    queryFn: () => {
      const qs = new URLSearchParams({ limit: "100" });
      if (auditEntity) qs.set("entity_type", auditEntity);
      if (auditAction.trim()) qs.set("action", auditAction.trim());
      return get<AuditEventItem[]>(`/api/admin/audit-logs?${qs.toString()}`);
    },
    enabled: section === "audit",
  });

  const configQuery = useQuery({
    queryKey: ["admin-config"],
    queryFn: () => get<ProgrammeConfig>("/api/admin/config"),
    enabled: section === "settings",
  });

  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-5">
      <PageHead
        title="Administration"
        subtitle="Users & permissions, immutable audit trail, and workspace configuration."
      />

      <FilterChipBar
        ariaLabel="Administration section"
        value={section}
        onChange={(next) => navigate(`/kopinity/admin/${next}`)}
        options={[
          { value: "users", label: "Users & Permissions" },
          { value: "audit", label: "Audit Logs" },
          { value: "settings", label: "Settings" },
        ]}
      />

      {/* USERS & PERMISSIONS */}
      {section === "users" &&
        (staffQuery.isLoading ? (
          <LoadingSkeleton rows={3} />
        ) : staffQuery.error ? (
          <ErrorState
            message={(staffQuery.error as Error).message}
            onRetry={() => void staffQuery.refetch()}
          />
        ) : (
          <div className="grid gap-4">
            <SurfaceCard className="grid gap-3">
              <SectionHead
                title="Staff accounts"
                action={
                  <Chip tone="teal">
                    {staffQuery.data?.length ?? 0} accounts
                  </Chip>
                }
              />
              <div className="overflow-x-auto">
                <table className="w-full border-collapse text-left text-sm">
                  <thead>
                    <tr className="border-b border-ops-line text-xs font-semibold uppercase tracking-wider text-ops-muted">
                      <th className="py-2 pr-3">Name</th>
                      <th className="px-3 py-2">Email</th>
                      <th className="px-3 py-2">Role</th>
                      <th className="pl-3 py-2">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-ops-line">
                    {(staffQuery.data ?? []).map((u) => (
                      <tr key={u.id}>
                        <td className="py-2.5 pr-3 font-semibold text-ops-ink">
                          {u.full_name}
                        </td>
                        <td className="px-3 py-2.5 text-xs text-ops-muted">
                          {u.email}
                        </td>
                        <td className="px-3 py-2.5">
                          <Chip tone="teal">
                            {u.role.replaceAll("_", " ")}
                          </Chip>
                        </td>
                        <td className="pl-3 py-2.5">
                          <Chip tone={u.active ? "green" : "red"}>
                            {u.active ? "Active" : "Disabled"}
                          </Chip>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <p className="text-xs text-ops-muted">
                All role checks are enforced server-side against staff account
                role codes. Only <code>ops_admin</code> accounts can assign or
                update member recognition badges; partner accounts have
                read-only access and no access to audit logs.
              </p>
            </SurfaceCard>
          </div>
        ))}

      {/* AUDIT LOGS */}
      {section === "audit" && (
        <div className="grid grid-cols-[minmax(0,1fr)] gap-3.5">
          <div className="grid gap-2 sm:grid-cols-2">
            <select
              aria-label="Filter audit logs by entity type"
              className={opsInputClass}
              value={auditEntity}
              onChange={(e) => setAuditEntity(e.target.value)}
            >
              <option value="">All entity types</option>
              <option value="person">Member (person)</option>
              <option value="action_task">Action Queue task</option>
              <option value="qualification">Qualification</option>
              <option value="scheduled_event">Scheduled event</option>
              <option value="enrollment">Enrollment</option>
              <option value="asset">Asset</option>
            </select>
            <input
              type="search"
              aria-label="Filter audit logs by action"
              className={opsInputClass}
              value={auditAction}
              onChange={(e) => setAuditAction(e.target.value)}
              placeholder="Filter action (e.g. rank_updated, approved, gate_changed)…"
            />
          </div>

          {auditQuery.isLoading ? (
            <LoadingSkeleton rows={4} />
          ) : auditQuery.error ? (
            <ErrorState
              message={(auditQuery.error as Error).message}
              onRetry={() => void auditQuery.refetch()}
            />
          ) : (auditQuery.data?.length ?? 0) === 0 ? (
            <EmptyState title="No audit events match that filter" />
          ) : (
            <SurfaceCard>
              {auditQuery.data!.map((ev) => (
                <div
                  key={ev.id}
                  className="border-t border-ops-line py-2.5 text-xs first:border-t-0 first:pt-0 last:pb-0"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <Chip tone="teal">{ev.action}</Chip>
                      <span className="font-semibold text-ops-ink">
                        {ev.entity_type}
                        {ev.entity_id ? ` #${ev.entity_id}` : ""}
                      </span>
                    </div>
                    <span className="tabular-nums text-ops-muted">
                      {formatSgtDateTime(ev.created_at)}
                    </span>
                  </div>
                  {ev.summary && (
                    <p className="mt-1 text-ops-ink">{ev.summary}</p>
                  )}
                  <p className="mt-0.5 text-[11px] text-ops-muted">
                    Actor: {ev.actor_label ?? ev.actor_type}
                  </p>
                </div>
              ))}
            </SurfaceCard>
          )}
        </div>
      )}

      {/* SETTINGS & INSTANT REVERT */}
      {section === "settings" && (
        <div className="grid gap-4 lg:grid-cols-2">
          <SurfaceCard className="grid content-start gap-3">
            <SectionHead title="Interface version & instant rollback" />
            <p className="text-xs leading-relaxed text-ops-muted">
              Both the responsive mobile-first redesign and the preserved
              Classic CU-OS interface share the same backend API, authentication,
              and database. You can revert to the Classic UI at any time without
              affecting live data.
            </p>
            <LabelPair
              label="Active interface"
              value={
                <Chip tone="green">
                  Responsive redesign
                </Chip>
              }
            />
            <div className="flex flex-wrap gap-2 pt-1">
              <OpsButton
                variant="secondary"
                onClick={onUseClassic}
              >
                Switch to Classic CU-OS UI ↺
              </OpsButton>
            </div>
          </SurfaceCard>

          <SurfaceCard className="grid content-start gap-2">
            <SectionHead title="Authoritative programme configuration" />
            {configQuery.isLoading ? (
              <p className="text-xs text-ops-muted">Loading configuration…</p>
            ) : configQuery.data ? (
              <>
                <LabelPair
                  label="Workspace"
                  value={configQuery.data.workspace}
                />
                <LabelPair
                  label="Training window"
                  value={`${configQuery.data.training_window_start} → ${configQuery.data.training_window_end}`}
                />
                <LabelPair
                  label="Default training venue"
                  value={configQuery.data.training_venue}
                />
                <LabelPair
                  label="Max seats per session"
                  value={configQuery.data.max_class_size}
                />
                <LabelPair
                  label="Deployment target"
                  value={`${configQuery.data.target_deployable_people} volunteers (${configQuery.data.modules_required_for_deployment} core modules)`}
                />
                <LabelPair
                  label="Target assets"
                  value={`${configQuery.data.target_asset_count} sites (by ${configQuery.data.full_rollout_target})`}
                />
                <LabelPair
                  label="WhatsApp provider"
                  value={formatWhatsAppProvider(configQuery.data.whatsapp_provider)}
                />
                <LabelPair
                  label="Signed-in role"
                  value={configQuery.data.current_user_role.replaceAll("_", " ")}
                />
              </>
            ) : null}
          </SurfaceCard>

          <SurfaceCard className="grid content-start gap-2.5 lg:col-span-2">
            <SectionHead title="Preserved participant-facing public routes" />
            <div className="flex flex-wrap gap-2">
              <Link
                to="/register"
                className="inline-flex min-h-[40px] items-center rounded-[10px] border border-ops-line bg-ops-page px-3.5 text-xs font-semibold text-ops-brand hover:border-ops-accent"
              >
                Public Registration (/register) ›
              </Link>
              <Link
                to="/register-CB2"
                className="inline-flex min-h-[40px] items-center rounded-[10px] border border-ops-line bg-ops-page px-3.5 text-xs font-semibold text-ops-brand hover:border-ops-accent"
              >
                CB2 Registration (/register-CB2) ›
              </Link>
              <OpsButton
                variant="secondary"
                className="!min-h-[40px] !py-1.5 text-xs"
                onClick={() => {
                  const url = `${window.location.origin}/register-CB2`;
                  navigator.clipboard
                    ?.writeText(url)
                    .then(() => announce(`Copied CB2 registration link: ${url}`))
                    .catch(() => announce(`CB2 registration link: ${url}`));
                }}
              >
                Copy CB2 Registration Link
              </OpsButton>
              <Link
                to="/passport"
                className="inline-flex min-h-[40px] items-center rounded-[10px] border border-ops-line bg-ops-page px-3.5 text-xs font-semibold text-ops-brand hover:border-ops-accent"
              >
                Member Passport (/passport) ›
              </Link>
              <Link
                to="/feedback-CB1"
                className="inline-flex min-h-[40px] items-center rounded-[10px] border border-ops-line bg-ops-page px-3.5 text-xs font-semibold text-ops-brand hover:border-ops-accent"
              >
                CB1 Feedback QR (/feedback-CB1) ›
              </Link>
            </div>
          </SurfaceCard>
        </div>
      )}
    </div>
  );
}
