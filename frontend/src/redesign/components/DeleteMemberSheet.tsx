/**
 * Confirmation sheet for permanently deleting a member record.
 *
 * Enforces an explicit confirmation step with full member identity details
 * before calling DELETE /api/people/:id.
 */

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { del } from "../../api/client";
import { OpsIcon } from "../icons";
import { Chip, OpsButton, ResponsiveSheet } from "../primitives";
import { formatCuId, useToast } from "../utils";

export interface DeleteMemberTarget {
  id: number;
  preferred_name: string;
  phone_e164?: string | null;
  is_test?: boolean;
}

export function DeleteMemberSheet({
  member,
  onClose,
  onDeleted,
}: {
  member: DeleteMemberTarget | null;
  onClose: () => void;
  onDeleted?: (deletedId: number) => void;
}) {
  const queryClient = useQueryClient();
  const { announce } = useToast();

  const deleteMutation = useMutation({
    mutationFn: (personId: number) => del(`/api/people/${personId}`),
    onSuccess: (_data, personId) => {
      const label = member
        ? `${member.preferred_name} (${formatCuId(personId)})`
        : formatCuId(personId);
      queryClient.removeQueries({ queryKey: ["member-360", personId] });
      for (const key of [
        "people",
        "pipeline",
        "pending-quals",
        "launch-control",
        "tasks",
        "feedback-queue",
        "feedback-analytics",
        "events",
        "admin-audit",
        "global-search",
      ]) {
        queryClient.invalidateQueries({ queryKey: [key] });
      }
      announce(`Deleted ${label}.`);
      onClose();
      onDeleted?.(personId);
    },
    onError: (err) => {
      announce((err as Error).message, "danger");
    },
  });

  const handleClose = () => {
    if (deleteMutation.isPending) return;
    onClose();
  };

  return (
    <ResponsiveSheet
      open={member !== null}
      onClose={handleClose}
      title="Delete member"
      subtitle="This action permanently removes the member record."
    >
      {member && (
        <div className="grid gap-4">
          <div className="flex items-start gap-3 rounded-[12px] border border-ops-danger/30 bg-ops-danger-bg p-3.5 text-sm text-ops-danger">
            <OpsIcon name="alert" className="mt-0.5 size-5 shrink-0" />
            <div className="grid gap-1">
              <p className="font-bold">Permanent deletion cannot be undone</p>
              <p className="text-xs leading-relaxed text-ops-ink">
                Deleting this member removes their registration, consents,
                CB1–CB7 qualifications and Passport stamps, session enrolments,
                post-session feedback, and contact logs. Open follow-up tasks
                for this member will be cancelled, and an entry will remain in
                the audit log.
              </p>
            </div>
          </div>

          <div className="rounded-[12px] border border-ops-line bg-ops-page p-3.5">
            <div className="flex flex-wrap items-center gap-2">
              <p className="text-[15px] font-bold text-ops-ink">
                {member.preferred_name}
              </p>
              {member.is_test && <Chip tone="amber">QA Test</Chip>}
            </div>
            <p className="mt-0.5 text-xs tabular-nums text-ops-muted">
              {formatCuId(member.id)}
              {member.phone_e164 ? ` · ${member.phone_e164}` : ""}
            </p>
          </div>

          <div className="flex flex-col-reverse gap-2 pt-1 sm:flex-row">
            <OpsButton
              variant="secondary"
              className="flex-1"
              disabled={deleteMutation.isPending}
              onClick={handleClose}
            >
              Cancel
            </OpsButton>
            <OpsButton
              variant="danger"
              className="flex-1"
              disabled={deleteMutation.isPending}
              onClick={() => deleteMutation.mutate(member.id)}
            >
              <OpsIcon name="trash" className="size-4" />
              {deleteMutation.isPending ? "Deleting…" : "Delete member"}
            </OpsButton>
          </div>
        </div>
      )}
    </ResponsiveSheet>
  );
}
