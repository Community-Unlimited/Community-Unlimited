/**
 * Shared Action Queue (/kopinity/tasks).
 *
 * Unifies follow-ups from feedback opt-ins, pending qualification approvals,
 * unreconciled past sessions, and Launch Control blockers with ownership,
 * optimistic concurrency, deduplication, bulk actions, and contact logging.
 */

import { useMemo, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { get, patch, post } from "../../api/client";
import type {
  ActionTask,
  ActionTaskBulkResult,
  StaffMe,
  StaffUser,
} from "../../api/types";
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
  ResponsiveSheet,
  SurfaceCard,
} from "../primitives";
import {
  formatSgtDateTime,
  formatSgtShortDate,
  opsInputClass,
  useToast,
} from "../utils";
import { RecordContactSheet } from "../components/RecordContactSheet";

type OwnerTab = "all" | "me" | "unassigned";

const PRIORITY_TONE = {
  critical: "red",
  high: "amber",
  normal: "neutral",
  low: "neutral",
} as const;

const STATUS_TONE = {
  open: "teal",
  assigned: "teal",
  in_progress: "amber",
  waiting: "neutral",
  resolved: "green",
  cancelled: "neutral",
} as const;

const TASK_TYPE_LABEL: Record<string, string> = {
  feedback_followup: "Feedback follow-up",
  qualification_approval: "Qualification approval",
  attendance_reconciliation: "Attendance reconciliation",
  session_rsvp: "Session RSVP",
  readiness_blocker: "Readiness blocker",
  channel_health: "Channel health",
  general: "General",
};

function isOverdue(task: ActionTask, nowMs: number): boolean {
  if (!task.due_at) return false;
  if (task.status === "resolved" || task.status === "cancelled") return false;
  return new Date(task.due_at).getTime() < nowMs;
}

export function ActionQueuePage({
  lockedTaskType,
  embedded = false,
}: {
  lockedTaskType?: string;
  embedded?: boolean;
}) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { announce } = useToast();
  const [searchParams, setSearchParams] = useSearchParams();

  const [ownerTab, setOwnerTab] = useState<OwnerTab>("all");
  const [priorityFilter, setPriorityFilter] = useState("");
  const [typeFilter, setTypeFilter] = useState(lockedTaskType ?? "");
  const [statusFilter, setStatusFilter] = useState("");
  const [assigneeFilter, setAssigneeFilter] = useState("");
  const [dueFilter, setDueFilter] = useState("");
  const [includeResolved, setIncludeResolved] = useState(false);
  const [search, setSearch] = useState("");
  const [filtersOpen, setFiltersOpen] = useState(false);

  const [nowMs] = useState(() => Date.now());
  const [embeddedTaskId, setEmbeddedTaskId] = useState<number | null>(null);
  const rawTaskParam = searchParams.get("task");
  const selectedTaskId = embedded
    ? embeddedTaskId
    : rawTaskParam && /^\d+$/.test(rawTaskParam)
      ? Number(rawTaskParam)
      : null;

  const [selectedIds, setSelectedIds] = useState<number[]>([]);
  const [bulkResolveOpen, setBulkResolveOpen] = useState(false);
  const [bulkNote, setBulkNote] = useState("");
  const [bulkReport, setBulkReport] = useState<ActionTaskBulkResult | null>(
    null,
  );

  const [newTaskOpen, setNewTaskOpen] = useState(false);
  const [newTitle, setNewTitle] = useState("");
  const [newDescription, setNewDescription] = useState("");
  const [newPriority, setNewPriority] = useState<
    "critical" | "high" | "normal" | "low"
  >("normal");
  const [newType, setNewType] = useState(lockedTaskType ?? "general");
  const [newDue, setNewDue] = useState("");

  const [noteDraft, setNoteDraft] = useState<string | null>(null);
  const [conflictError, setConflictError] = useState<string | null>(null);
  const [contactSheetTask, setContactSheetTask] = useState<ActionTask | null>(
    null,
  );

  const meQuery = useQuery({
    queryKey: ["auth-me"],
    queryFn: () => get<StaffMe>("/api/auth/me"),
    staleTime: 5 * 60_000,
  });

  const staffQuery = useQuery({
    queryKey: ["admin-staff"],
    queryFn: () => get<StaffUser[]>("/api/admin/staff"),
    staleTime: 60_000,
  });

  const tasksQuery = useQuery({
    queryKey: ["tasks", includeResolved, lockedTaskType ?? "all"],
    queryFn: () => {
      const qs = new URLSearchParams({ workspace: "kopinity" });
      if (includeResolved) qs.set("include_resolved", "true");
      if (lockedTaskType) qs.set("task_type", lockedTaskType);
      return get<ActionTask[]>(`/api/tasks?${qs.toString()}`);
    },
  });

  const allTasks = useMemo(() => tasksQuery.data ?? [], [tasksQuery.data]);
  const myId = meQuery.data?.id;

  const taskQuery = useQuery({
    queryKey: ["tasks", "detail", selectedTaskId],
    queryFn: () => get<ActionTask>(`/api/tasks/${selectedTaskId}`),
    enabled: selectedTaskId !== null,
  });
  const activeTask = taskQuery.data ?? null;
  const resolutionNote = noteDraft ?? activeTask?.resolution_note ?? "";

  const counts = useMemo(() => {
    return {
      all: allTasks.length,
      me: allTasks.filter((t) => myId !== undefined && t.owner_id === myId)
        .length,
      unassigned: allTasks.filter((t) => t.owner_id === null).length,
    };
  }, [allTasks, myId]);

  const filteredTasks = useMemo(() => {
    const q = search.trim().toLowerCase();
    return allTasks.filter((t) => {
      if (ownerTab === "me" && t.owner_id !== myId) return false;
      if (ownerTab === "unassigned" && t.owner_id !== null) return false;
      if (priorityFilter && t.priority !== priorityFilter) return false;
      if (typeFilter && t.task_type !== typeFilter) return false;
      if (statusFilter && t.status !== statusFilter) return false;
      if (assigneeFilter && String(t.owner_id) !== assigneeFilter) return false;
      if (dueFilter === "overdue" && !isOverdue(t, nowMs)) return false;
      if (dueFilter === "unscheduled" && t.due_at) return false;
      if (!q) return true;
      return [
        t.title,
        t.description,
        t.person_name,
        t.member_code,
        t.owner_name,
        t.event_title,
        TASK_TYPE_LABEL[t.task_type],
      ]
        .filter(Boolean)
        .join(" ")
        .toLowerCase()
        .includes(q);
    });
  }, [allTasks, ownerTab, myId, priorityFilter, typeFilter, statusFilter, assigneeFilter, dueFilter, nowMs, search]);

  const invalidateTasks = () => {
    queryClient.invalidateQueries({ queryKey: ["tasks"] });
  };

  const updateMutation = useMutation({
    mutationFn: ({
      taskId,
      body,
    }: {
      taskId: number;
      body: Record<string, unknown>;
    }) => patch<ActionTask>(`/api/tasks/${taskId}`, body),
    onSuccess: (updated) => {
      queryClient.setQueryData(["tasks", "detail", updated.id], updated);
      setConflictError(null);
      setNoteDraft(null);
      invalidateTasks();
      announce(`Task updated (${updated.status.replaceAll("_", " ")}).`);
    },
    onError: (err) => {
      const msg = (err as Error).message;
      setConflictError(msg);
      announce(msg, "danger");
    },
  });

  const createMutation = useMutation({
    mutationFn: () =>
      post<ActionTask>("/api/tasks", {
        workspace: "kopinity",
        task_type: newType,
        title: newTitle.trim(),
        description: newDescription.trim() || null,
        priority: newPriority,
        due_at: newDue ? `${newDue}T17:00:00+08:00` : null,
      }),
    onSuccess: (created) => {
      setNewTitle("");
      setNewDescription("");
      setNewDue("");
      setNewTaskOpen(false);
      openTaskSheet(created.id);
      invalidateTasks();
      announce("Task added to the shared Action Queue.");
    },
    onError: (err) => announce((err as Error).message, "danger"),
  });

  const bulkMutation = useMutation({
    mutationFn: (payload: {
      action: "assign_me" | "unassign" | "resolve";
      resolution_note?: string;
    }) =>
      post<ActionTaskBulkResult>("/api/tasks/bulk", {
        task_ids: selectedIds,
        ...payload,
      }),
    onSuccess: (res) => {
      setBulkReport(res);
      setBulkResolveOpen(false);
      setBulkNote("");
      setSelectedIds([]);
      invalidateTasks();
      announce(
        `Bulk action: ${res.succeeded} updated${
          res.failed ? `, ${res.failed} skipped/failed` : ""
        }.`,
        res.failed > 0 ? "danger" : "default",
      );
    },
    onError: (err) => announce((err as Error).message, "danger"),
  });

  const openTaskSheet = (id: number) => {
    setNoteDraft(null);
    setConflictError(null);
    if (embedded) {
      setEmbeddedTaskId(id);
    } else {
      const next = new URLSearchParams(searchParams);
      next.set("task", String(id));
      setSearchParams(next, { replace: true });
    }
  };

  const closeTaskSheet = () => {
    setNoteDraft(null);
    setConflictError(null);
    if (embedded) {
      setEmbeddedTaskId(null);
    } else if (searchParams.has("task")) {
      const next = new URLSearchParams(searchParams);
      next.delete("task");
      setSearchParams(next, { replace: true });
    }
  };

  const toggleSelect = (id: number) => {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id],
    );
  };

  if (tasksQuery.isLoading) {
    return <LoadingSkeleton rows={4} />;
  }
  if (tasksQuery.error) {
    return (
      <ErrorState
        message={(tasksQuery.error as Error).message}
        onRetry={() => void tasksQuery.refetch()}
      />
    );
  }

  return (
    <div className="grid gap-4">
      {!embedded && (
        <PageHead
          title="Action Queue"
          subtitle="Assign, track, and resolve shared coordinator follow-ups."
          action={
            <div className="flex items-center gap-2">
              <OpsButton
                variant="secondary"
                onClick={() => setFiltersOpen(true)}
              >
                <OpsIcon name="sliders" className="size-4" />
                Filters
              </OpsButton>
              <OpsButton variant="primary" onClick={() => setNewTaskOpen(true)}>
                + New task
              </OpsButton>
            </div>
          }
        />
      )}

      {/* Quick Owner Tabs matching mobile prototype */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <FilterChipBar
          ariaLabel="Task ownership filter"
          value={ownerTab}
          onChange={setOwnerTab}
          options={[
            { value: "all", label: "All tasks", count: counts.all },
            { value: "me", label: "My tasks", count: counts.me },
            {
              value: "unassigned",
              label: "Unassigned",
              count: counts.unassigned,
            },
          ]}
        />

        <div className="flex flex-wrap items-center gap-2">
          <label className="inline-flex min-h-[40px] items-center gap-2 text-xs font-medium text-ops-muted">
            <input
              type="checkbox"
              className="size-4 accent-ops-accent"
              checked={includeResolved}
              onChange={(e) => setIncludeResolved(e.target.checked)}
            />
            Show resolved
          </label>
          {embedded && (
            <>
            <OpsButton variant="secondary" onClick={() => setFiltersOpen(true)}>
              Filters
            </OpsButton>
            <OpsButton
              variant="secondary"
              onClick={() => setNewTaskOpen(true)}
              className="!min-h-[38px] !py-1 text-xs"
            >
              + New task
            </OpsButton>
            </>
          )}
        </div>
      </div>

      {/* Desktop inline search & filter bar */}
      <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
        <input
          type="search"
          aria-label="Search action queue"
          className={opsInputClass}
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Search task, member, owner…"
        />
        <select
          aria-label="Filter by priority"
          className={`hidden lg:block ${opsInputClass}`}
          value={priorityFilter}
          onChange={(e) => setPriorityFilter(e.target.value)}
        >
          <option value="">All priorities</option>
          <option value="critical">Critical</option>
          <option value="high">High</option>
          <option value="normal">Normal</option>
          <option value="low">Low</option>
        </select>
        {!lockedTaskType && (
          <select
            aria-label="Filter by task type"
            className={`hidden lg:block ${opsInputClass}`}
            value={typeFilter}
            onChange={(e) => setTypeFilter(e.target.value)}
          >
            <option value="">All task types</option>
            {Object.entries(TASK_TYPE_LABEL).map(([val, label]) => (
              <option key={val} value={val}>
                {label}
              </option>
            ))}
          </select>
        )}
        {(priorityFilter || (typeFilter && !lockedTaskType) || search) && (
          <OpsButton
            variant="secondary"
            onClick={() => {
              setPriorityFilter("");
              if (!lockedTaskType) setTypeFilter("");
              setSearch("");
            }}
          >
            Reset filters
          </OpsButton>
        )}
      </div>

      {/* Bulk action bar */}
      {selectedIds.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-[12px] border border-ops-accent/40 bg-ops-accent-soft/70 px-3.5 py-2.5 text-sm">
          <span className="font-semibold text-[#075f5d]">
            {selectedIds.length} task{selectedIds.length === 1 ? "" : "s"}{" "}
            selected
          </span>
          <div className="flex flex-wrap gap-2">
            <OpsButton
              variant="secondary"
              className="!min-h-[38px] !py-1 text-xs"
              disabled={bulkMutation.isPending}
              onClick={() => bulkMutation.mutate({ action: "assign_me" })}
            >
              Assign to me
            </OpsButton>
            <OpsButton
              variant="secondary"
              className="!min-h-[38px] !py-1 text-xs"
              disabled={bulkMutation.isPending}
              onClick={() => bulkMutation.mutate({ action: "unassign" })}
            >
              Unassign
            </OpsButton>
            <OpsButton
              variant="primary"
              className="!min-h-[38px] !py-1 text-xs"
              disabled={bulkMutation.isPending}
              onClick={() => setBulkResolveOpen(true)}
            >
              Resolve selected
            </OpsButton>
            <OpsButton
              variant="quiet"
              className="!min-h-[38px] !py-1 text-xs"
              onClick={() => setSelectedIds([])}
            >
              Clear
            </OpsButton>
          </div>
        </div>
      )}

      {/* Bulk partial failure report */}
      {bulkReport && bulkReport.failed > 0 && (
        <SurfaceCard className="border-ops-warn/40 bg-ops-warn-bg/50">
          <div className="flex items-start justify-between gap-2">
            <div>
              <p className="text-sm font-bold text-ops-warn">
                Bulk update completed with {bulkReport.failed} item error(s)
              </p>
              <ul className="mt-1 list-disc pl-5 text-xs text-ops-ink">
                {bulkReport.results
                  .filter((r) => !r.ok)
                  .map((r) => (
                    <li key={r.task_id}>
                      Task #{r.task_id}: {r.detail}
                    </li>
                  ))}
              </ul>
            </div>
            <button
              type="button"
              onClick={() => setBulkReport(null)}
              className="text-xs font-semibold text-ops-warn underline"
            >
              Dismiss
            </button>
          </div>
        </SurfaceCard>
      )}

      <p className="text-[13px] text-ops-muted">
        {filteredTasks.length} task{filteredTasks.length === 1 ? "" : "s"}
      </p>

      {filteredTasks.length === 0 ? (
        <EmptyState
          title="No tasks in this view"
          detail="Try switching filters or create a new coordinator task."
        />
      ) : (
        <>
          {/* Mobile / Tablet Card List (prototype layout) */}
          <div className="grid gap-2.5 lg:hidden">
            {filteredTasks.map((t) => {
              const overdue = isOverdue(t, nowMs);
              return (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => openTaskSheet(t.id)}
                  className="grid w-full gap-2 rounded-[14px] border border-ops-line bg-ops-panel p-3.5 text-left transition hover:border-ops-accent"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <Chip tone={PRIORITY_TONE[t.priority]}>
                        {t.priority[0].toUpperCase() + t.priority.slice(1)}
                      </Chip>
                      {overdue && <Chip tone="red">Overdue</Chip>}
                    </div>
                    <Chip tone={STATUS_TONE[t.status]}>
                      {t.status.replaceAll("_", " ")}
                    </Chip>
                  </div>
                  <h3 className="text-[16px] font-semibold leading-snug text-ops-ink">
                    {t.title}
                  </h3>
                  <p className="text-[13px] text-ops-muted">
                    {TASK_TYPE_LABEL[t.task_type] ?? t.task_type}
                    {t.person_name ? ` · ${t.person_name}` : ""}
                    {t.event_title ? ` · ${t.event_title}` : ""}
                  </p>
                  <div className="flex items-center justify-between gap-2 text-xs text-ops-muted">
                    <span>
                      {t.owner_name ?? "Unassigned"} ·{" "}
                      {t.due_at
                        ? `Due ${formatSgtShortDate(t.due_at)}`
                        : "No due date"}
                    </span>
                    <span aria-hidden="true" className="text-lg leading-none">
                      ›
                    </span>
                  </div>
                </button>
              );
            })}
          </div>

          {/* Desktop Dense Table */}
          <div className="hidden overflow-x-auto rounded-[14px] border border-ops-line bg-ops-panel lg:block">
            <table className="w-full border-collapse text-left text-sm">
              <thead>
                <tr className="border-b border-ops-line bg-[#f8fbfb] text-xs font-semibold uppercase tracking-wider text-ops-muted">
                  <th className="w-10 px-3 py-3">
                    <input
                      type="checkbox"
                      aria-label="Select all shown tasks"
                      className="size-4 accent-ops-accent"
                      checked={
                        filteredTasks.length > 0 &&
                        selectedIds.length === filteredTasks.length
                      }
                      onChange={(e) =>
                        setSelectedIds(
                          e.target.checked
                            ? filteredTasks.map((t) => t.id)
                            : [],
                        )
                      }
                    />
                  </th>
                  <th className="px-3 py-3">Priority</th>
                  <th className="px-3 py-3">Task</th>
                  <th className="px-3 py-3">Related</th>
                  <th className="px-3 py-3">Status</th>
                  <th className="px-3 py-3">Owner</th>
                  <th className="px-3 py-3">Due</th>
                  <th className="px-3 py-3">Last action</th>
                  <th className="px-3 py-3 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-ops-line">
                {filteredTasks.map((t) => {
                  const overdue = isOverdue(t, nowMs);
                  return (
                    <tr
                      key={t.id}
                      className="transition hover:bg-[#f7fbfa]"
                    >
                      <td className="px-3 py-3">
                        <input
                          type="checkbox"
                          aria-label={`Select ${t.title}`}
                          className="size-4 accent-ops-accent"
                          checked={selectedIds.includes(t.id)}
                          onChange={() => toggleSelect(t.id)}
                        />
                      </td>
                      <td className="px-3 py-3">
                        <Chip tone={PRIORITY_TONE[t.priority]}>
                          {t.priority[0].toUpperCase() + t.priority.slice(1)}
                        </Chip>
                      </td>
                      <td className="max-w-[280px] px-3 py-3">
                        <button
                          type="button"
                          onClick={() => openTaskSheet(t.id)}
                          className="text-left font-semibold text-ops-ink hover:text-ops-accent hover:underline"
                        >
                          {t.title}
                        </button>
                        <p className="truncate text-xs text-ops-muted">
                          {TASK_TYPE_LABEL[t.task_type] ?? t.task_type}
                        </p>
                      </td>
                      <td className="px-3 py-3 text-xs">
                        {t.person_id ? (
                          <button
                            type="button"
                            onClick={() =>
                              navigate(`/kopinity/members/${t.person_id}`)
                            }
                            className="font-semibold text-ops-accent hover:underline"
                          >
                            {t.person_name} ({t.member_code})
                          </button>
                        ) : t.event_id ? (
                          <button
                            type="button"
                            onClick={() =>
                              navigate(`/kopinity/events?session=${t.event_id}`)
                            }
                            className="font-semibold text-ops-accent hover:underline"
                          >
                            {t.event_title ?? `Session #${t.event_id}`}
                          </button>
                        ) : (
                          <span className="text-ops-muted">
                            {t.source_id ?? "Programme"}
                          </span>
                        )}
                      </td>
                      <td className="px-3 py-3">
                        <Chip tone={STATUS_TONE[t.status]}>
                          {t.status.replaceAll("_", " ")}
                        </Chip>
                      </td>
                      <td className="px-3 py-3 text-xs text-ops-ink">
                        {t.owner_name ?? (
                          <span className="text-ops-muted">Unassigned</span>
                        )}
                      </td>
                      <td className="px-3 py-3 text-xs tabular-nums">
                        {t.due_at ? (
                          <span
                            className={
                              overdue
                                ? "font-bold text-ops-danger"
                                : "text-ops-muted"
                            }
                          >
                            {formatSgtShortDate(t.due_at)}
                            {overdue ? " · Overdue" : ""}
                          </span>
                        ) : (
                          <span className="text-ops-muted">—</span>
                        )}
                      </td>
                      <td className="px-3 py-3 text-xs text-ops-muted">
                        {t.latest_contact_outcome ? (
                          <span>
                            Contact: {t.latest_contact_outcome.replaceAll("_", " ")}
                          </span>
                        ) : t.last_action_by_name ? (
                          <span>{t.last_action_by_name}</span>
                        ) : (
                          "—"
                        )}
                      </td>
                      <td className="px-3 py-3 text-right">
                        <button
                          type="button"
                          onClick={() => openTaskSheet(t.id)}
                          className="inline-flex min-h-[36px] items-center rounded-lg border border-ops-line px-2.5 text-xs font-semibold text-ops-brand hover:border-ops-accent"
                        >
                          Open
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </>
      )}

      {/* Task Detail Sheet / Drawer */}
      <ResponsiveSheet
        open={selectedTaskId !== null}
        onClose={closeTaskSheet}
        title={activeTask?.title ?? "Task"}
        subtitle={
          activeTask
            ? `${TASK_TYPE_LABEL[activeTask.task_type] ?? activeTask.task_type} · v${activeTask.version}`
            : undefined
        }
      >
        {taskQuery.isPending && <LoadingSkeleton rows={1} />}
        {taskQuery.error && (
          <ErrorState message={taskQuery.error.message} onRetry={() => void taskQuery.refetch()} />
        )}
        {activeTask && (
          <div className="grid gap-4">
            <div className="flex flex-wrap items-center gap-2">
              <Chip tone={PRIORITY_TONE[activeTask.priority]}>
                {activeTask.priority[0].toUpperCase() +
                  activeTask.priority.slice(1)}
              </Chip>
              <Chip tone={STATUS_TONE[activeTask.status]}>
                {activeTask.status.replaceAll("_", " ")}
              </Chip>
              {isOverdue(activeTask, nowMs) && <Chip tone="red">Overdue</Chip>}
            </div>

            {conflictError && (
              <div
                role="alert"
                className="flex flex-wrap items-center justify-between gap-2 rounded-[10px] border border-ops-danger/30 bg-ops-danger-bg p-3 text-xs text-ops-danger"
              >
                <span>{conflictError}</span>
                <OpsButton
                  variant="secondary"
                  className="!min-h-[36px] !py-1 text-xs"
                  onClick={() => {
                    setConflictError(null);
                    void tasksQuery.refetch();
                  }}
                >
                  Reload latest
                </OpsButton>
              </div>
            )}

            {activeTask.description && (
              <p className="text-sm leading-relaxed text-ops-ink">
                {activeTask.description}
              </p>
            )}

            <SurfaceCard className="!p-3.5">
              <LabelPair
                label="Owner"
                value={activeTask.owner_name ?? "Unassigned"}
              />
              <LabelPair
                label="Due"
                value={
                  activeTask.due_at
                    ? formatSgtDateTime(activeTask.due_at)
                    : "No deadline"
                }
              />
              {activeTask.person_id && (
                <LabelPair
                  label="Member"
                  value={
                    <button
                      type="button"
                      onClick={() => {
                        closeTaskSheet();
                        navigate(`/kopinity/members/${activeTask.person_id}`);
                      }}
                      className="text-ops-accent underline"
                    >
                      {activeTask.person_name} ({activeTask.member_code})
                    </button>
                  }
                />
              )}
              {activeTask.whatsapp_consent !== null && (
                <LabelPair
                  label="Contact consent"
                  value={
                    activeTask.whatsapp_consent ? (
                      <Chip tone="green">WhatsApp permitted</Chip>
                    ) : (
                      <Chip tone="amber">No WhatsApp consent</Chip>
                    )
                  }
                />
              )}
              {activeTask.event_id && (
                <LabelPair
                  label="Session"
                  value={
                    <button
                      type="button"
                      onClick={() => {
                        closeTaskSheet();
                        navigate(`/kopinity/events?session=${activeTask.event_id}`);
                      }}
                      className="text-ops-accent underline"
                    >
                      {activeTask.event_title ?? `Session #${activeTask.event_id}`}
                    </button>
                  }
                />
              )}
              {activeTask.latest_contact_outcome && (
                <LabelPair
                  label="Latest contact"
                  value={`${activeTask.latest_contact_outcome.replaceAll(
                    "_",
                    " ",
                  )} (${formatSgtShortDate(activeTask.latest_contact_at)})`}
                />
              )}
              {activeTask.last_action_by_name && (
                <LabelPair
                  label="Last updated by"
                  value={`${activeTask.last_action_by_name} · ${formatSgtShortDate(
                    activeTask.last_action_at,
                  )}`}
                />
              )}
            </SurfaceCard>

            {/* Assignment & Status controls */}
            <div className="grid gap-3">
              <label className="grid gap-1 text-xs font-semibold text-ops-ink">
                Assign administrator
                <select
                  className={opsInputClass}
                  value={activeTask.owner_id ?? ""}
                  onChange={(e) => {
                    const val = e.target.value;
                    updateMutation.mutate({
                      taskId: activeTask.id,
                      body: val
                        ? {
                            owner_id: Number(val),
                            expected_version: activeTask.version,
                          }
                        : {
                            unassign: true,
                            expected_version: activeTask.version,
                          },
                    });
                  }}
                >
                  <option value="">Unassigned</option>
                  {(staffQuery.data ?? []).map((u) => (
                    <option key={u.id} value={u.id}>
                      {u.full_name} ({u.role.replaceAll("_", " ")})
                    </option>
                  ))}
                </select>
              </label>

              <label className="grid gap-1 text-xs font-semibold text-ops-ink">
                Workflow status
                <select
                  className={opsInputClass}
                  value={activeTask.status}
                  onChange={(e) =>
                    updateMutation.mutate({
                      taskId: activeTask.id,
                      body: {
                        status: e.target.value,
                        resolution_note: resolutionNote || undefined,
                        expected_version: activeTask.version,
                      },
                    })
                  }
                >
                  <option value="open">Open</option>
                  <option value="assigned">Assigned</option>
                  <option value="in_progress">In progress</option>
                  <option value="waiting">Waiting on response</option>
                  <option value="resolved">Resolved</option>
                  <option value="cancelled">Cancelled</option>
                </select>
              </label>

              <label className="grid gap-1 text-xs font-semibold text-ops-ink">
                Resolution / handoff note
                <textarea
                  rows={2}
                  className={`${opsInputClass} min-h-[72px] py-2`}
                  value={resolutionNote}
                  onChange={(e) => setNoteDraft(e.target.value)}
                  placeholder="Record what was done so other administrators have full context…"
                />
              </label>
            </div>

            {activeTask.person_id && (
              <OpsButton
                variant="secondary"
                className="w-full"
                onClick={() => setContactSheetTask(activeTask)}
              >
                <OpsIcon name="phone" className="size-4" />
                Record contact outcome
              </OpsButton>
            )}

            <div className="flex gap-2">
              <OpsButton
                variant="secondary"
                className="flex-1"
                disabled={
                  updateMutation.isPending || !myId ||
                  (activeTask.owner_id !== null && activeTask.owner_id !== myId) ||
                  activeTask.status === "resolved" || activeTask.status === "cancelled"
                }
                onClick={() =>
                  updateMutation.mutate({
                    taskId: activeTask.id,
                    body:
                      activeTask.owner_id === myId
                        ? {
                            unassign: true,
                            expected_version: activeTask.version,
                          }
                        : {
                            owner_id: myId,
                            expected_version: activeTask.version,
                          },
                  })
                }
              >
                {activeTask.owner_id === myId ? "Unassign" : "Assign to me"}
              </OpsButton>
              <OpsButton
                variant="primary"
                className="flex-1"
                disabled={
                  updateMutation.isPending || activeTask.status === "resolved" ||
                  activeTask.status === "cancelled"
                }
                onClick={() =>
                  updateMutation.mutate({
                    taskId: activeTask.id,
                    body: {
                      status: "resolved",
                      resolution_note:
                        resolutionNote.trim() || "Resolved by administrator",
                      expected_version: activeTask.version,
                    },
                  })
                }
              >
                Mark resolved
              </OpsButton>
            </div>
          </div>
        )}
      </ResponsiveSheet>

      {/* Mobile Filters Sheet */}
      <ResponsiveSheet
        open={filtersOpen}
        onClose={() => setFiltersOpen(false)}
        title="Filter tasks"
      >
        <div className="grid gap-3.5">
          <label className="grid gap-1 text-xs font-semibold text-ops-ink">
            Priority
            <select
              className={opsInputClass}
              value={priorityFilter}
              onChange={(e) => setPriorityFilter(e.target.value)}
            >
              <option value="">All priorities</option>
              <option value="critical">Critical</option>
              <option value="high">High</option>
              <option value="normal">Normal</option>
              <option value="low">Low</option>
            </select>
          </label>
          {!lockedTaskType && (
            <label className="grid gap-1 text-xs font-semibold text-ops-ink">
              Task type
              <select
                className={opsInputClass}
                value={typeFilter}
                onChange={(e) => setTypeFilter(e.target.value)}
              >
                <option value="">All task types</option>
                {Object.entries(TASK_TYPE_LABEL).map(([val, label]) => (
                  <option key={val} value={val}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
          )}
          <label className="grid gap-1 text-xs font-semibold text-ops-ink">
            Status
            <select className={opsInputClass} value={statusFilter}
              onChange={(event) => {
                const next = event.target.value;
                setStatusFilter(next);
                if (next === "resolved" || next === "cancelled") setIncludeResolved(true);
              }}>
              <option value="">All statuses</option>
              {Object.keys(STATUS_TONE).map((status) => (
                <option key={status} value={status}>{status.replaceAll("_", " ")}</option>
              ))}
            </select>
          </label>
          <label className="grid gap-1 text-xs font-semibold text-ops-ink">
            Assigned to
            <select className={opsInputClass} value={assigneeFilter}
              onChange={(event) => {
                setAssigneeFilter(event.target.value);
                setOwnerTab("all");
              }}>
              <option value="">Any owner</option>
              {staffQuery.data?.filter((staff) => staff.active).map((staff) => (
                <option key={staff.id} value={staff.id}>{staff.full_name}</option>
              ))}
            </select>
          </label>
          <label className="grid gap-1 text-xs font-semibold text-ops-ink">
            Due
            <select className={opsInputClass} value={dueFilter}
              onChange={(event) => setDueFilter(event.target.value)}>
              <option value="">Any due date</option>
              <option value="overdue">Overdue</option>
              <option value="unscheduled">No due date</option>
            </select>
          </label>
          <div className="flex gap-2 pt-2">
            <OpsButton
              variant="secondary"
              className="flex-1"
              onClick={() => {
                setPriorityFilter("");
                if (!lockedTaskType) setTypeFilter("");
                setStatusFilter("");
                setAssigneeFilter("");
                setDueFilter("");
                setFiltersOpen(false);
              }}
            >
              Reset
            </OpsButton>
            <OpsButton
              variant="primary"
              className="flex-1"
              onClick={() => setFiltersOpen(false)}
            >
              Apply
            </OpsButton>
          </div>
        </div>
      </ResponsiveSheet>

      {/* New Task Sheet */}
      <ResponsiveSheet
        open={newTaskOpen}
        onClose={() => setNewTaskOpen(false)}
        title="Create action task"
      >
        <form
          className="grid gap-3.5"
          onSubmit={(e) => {
            e.preventDefault();
            createMutation.mutate();
          }}
        >
          <label className="grid gap-1 text-xs font-semibold text-ops-ink">
            Title *
            <input
              className={opsInputClass}
              value={newTitle}
              onChange={(e) => setNewTitle(e.target.value)}
              placeholder="e.g. Confirm Saturday CB2 instructor coverage"
              required
            />
          </label>
          <div className="grid grid-cols-2 gap-3">
            <label className="grid gap-1 text-xs font-semibold text-ops-ink">
              Priority
              <select
                className={opsInputClass}
                value={newPriority}
                onChange={(e) =>
                  setNewPriority(
                    e.target.value as "critical" | "high" | "normal" | "low",
                  )
                }
              >
                <option value="critical">Critical</option>
                <option value="high">High</option>
                <option value="normal">Normal</option>
                <option value="low">Low</option>
              </select>
            </label>
            <label className="grid gap-1 text-xs font-semibold text-ops-ink">
              Category
              <select
                className={opsInputClass}
                value={newType}
                onChange={(e) => setNewType(e.target.value)}
              >
                {Object.entries(TASK_TYPE_LABEL).map(([v, label]) => (
                  <option key={v} value={v}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <label className="grid gap-1 text-xs font-semibold text-ops-ink">
            Due date (SGT)
            <input
              type="date"
              className={opsInputClass}
              value={newDue}
              onChange={(e) => setNewDue(e.target.value)}
            />
          </label>
          <label className="grid gap-1 text-xs font-semibold text-ops-ink">
            Notes / recommended next action
            <textarea
              rows={3}
              className={`${opsInputClass} min-h-[84px] py-2`}
              value={newDescription}
              onChange={(e) => setNewDescription(e.target.value)}
            />
          </label>
          <div className="flex gap-2">
            <OpsButton
              variant="secondary"
              className="flex-1"
              onClick={() => setNewTaskOpen(false)}
            >
              Cancel
            </OpsButton>
            <OpsButton
              type="submit"
              variant="primary"
              className="flex-1"
              disabled={createMutation.isPending}
            >
              {createMutation.isPending ? "Creating…" : "Create task"}
            </OpsButton>
          </div>
        </form>
      </ResponsiveSheet>

      {/* Bulk Resolve Sheet */}
      <ResponsiveSheet
        open={bulkResolveOpen}
        onClose={() => setBulkResolveOpen(false)}
        title={`Resolve ${selectedIds.length} task(s)`}
        subtitle="A resolution note is required for auditability."
      >
        <form
          className="grid gap-3.5"
          onSubmit={(e) => {
            e.preventDefault();
            bulkMutation.mutate({
              action: "resolve",
              resolution_note: bulkNote,
            });
          }}
        >
          <label className="grid gap-1 text-xs font-semibold text-ops-ink">
            Resolution note *
            <textarea
              rows={3}
              required
              className={`${opsInputClass} min-h-[84px] py-2`}
              value={bulkNote}
              onChange={(e) => setBulkNote(e.target.value)}
              placeholder="Explain why these tasks are resolved…"
            />
          </label>
          <div className="flex gap-2">
            <OpsButton
              variant="secondary"
              className="flex-1"
              onClick={() => setBulkResolveOpen(false)}
            >
              Cancel
            </OpsButton>
            <OpsButton
              type="submit"
              variant="primary"
              className="flex-1"
              disabled={bulkMutation.isPending}
            >
              Confirm resolve
            </OpsButton>
          </div>
        </form>
      </ResponsiveSheet>

      {contactSheetTask && contactSheetTask.person_id && (
        <RecordContactSheet
          open={true}
          onClose={() => setContactSheetTask(null)}
          personId={contactSheetTask.person_id}
          personName={contactSheetTask.person_name ?? "Member"}
          whatsappConsent={contactSheetTask.whatsapp_consent}
          taskId={contactSheetTask.id}
          eventId={contactSheetTask.event_id}
          defaultPurpose={
            contactSheetTask.task_type === "feedback_followup"
              ? "cb2_followup"
              : "general"
          }
        />
      )}
    </div>
  );
}
