/**
 * Shared consent-aware manual contact recording drawer/sheet.
 * Used from Member 360°, Action Queue, and Communications.
 */

import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { post } from "../../api/client";
import type { ContactLog } from "../../api/types";
import { Chip, OpsButton, ResponsiveSheet } from "../primitives";
import { opsInputClass, useToast } from "../utils";

export function RecordContactSheet({
  open,
  onClose,
  personId,
  personName,
  whatsappConsent,
  taskId,
  eventId,
  defaultPurpose = "general",
}: {
  open: boolean;
  onClose: () => void;
  personId: number;
  personName: string;
  whatsappConsent: boolean | null;
  taskId?: number | null;
  eventId?: number | null;
  defaultPurpose?:
    | "cb2_followup"
    | "session_invite"
    | "rsvp_check"
    | "qualification"
    | "community_outreach"
    | "general";
}) {
  const queryClient = useQueryClient();
  const { announce } = useToast();
  const [channel, setChannel] = useState<
    "whatsapp" | "phone" | "in_person" | "email" | "other"
  >(whatsappConsent ? "whatsapp" : "phone");
  const [purpose, setPurpose] = useState<string>(defaultPurpose);
  const [outcome, setOutcome] = useState<string>("reached");
  const [notes, setNotes] = useState("");
  const [error, setError] = useState<string | null>(null);

  const mutation = useMutation({
    mutationFn: () =>
      post<ContactLog>(`/api/people/${personId}/contacts`, {
        channel,
        purpose,
        outcome,
        notes: notes.trim() || null,
        task_id: taskId ?? null,
        event_id: eventId ?? null,
      }),
    onSuccess: () => {
      setError(null);
      setNotes("");
      for (const k of [
        "member-360",
        "tasks",
        "communications-activity",
        "people",
      ]) {
        queryClient.invalidateQueries({ queryKey: [k] });
      }
      announce(`Contact outcome recorded for ${personName}.`);
      onClose();
    },
    onError: (err) => setError((err as Error).message),
  });

  return (
    <ResponsiveSheet
      open={open}
      onClose={onClose}
      title="Record contact outcome"
      subtitle={personName}
    >
      <form
        className="grid gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          mutation.mutate();
        }}
      >
        <div className="flex flex-wrap items-center gap-2 rounded-[10px] border border-ops-line bg-[#f8fbfb] p-3 text-xs">
          <span className="font-semibold text-ops-ink">Contact permission:</span>
          {whatsappConsent === true ? (
            <Chip tone="green">WhatsApp consent granted</Chip>
          ) : whatsappConsent === false ? (
            <Chip tone="amber">No WhatsApp consent — call / in-person only</Chip>
          ) : (
            <Chip tone="neutral">Verify consent in Member 360°</Chip>
          )}
        </div>

        {channel === "whatsapp" && whatsappConsent === false && (
          <div
            role="alert"
            className="rounded-[10px] border border-ops-warn/40 bg-ops-warn-bg p-3 text-xs font-medium text-ops-warn"
          >
            This member has not granted WhatsApp messaging consent. Only log a
            WhatsApp entry if they initiated contact, or switch channel to Phone
            / In-person.
          </div>
        )}

        {error && (
          <div
            role="alert"
            className="rounded-[10px] border border-ops-danger/30 bg-ops-danger-bg p-3 text-xs font-semibold text-ops-danger"
          >
            {error}
          </div>
        )}

        <label className="grid gap-1.5 text-[13px] font-semibold text-ops-ink">
          Channel
          <select
            className={opsInputClass}
            value={channel}
            onChange={(e) =>
              setChannel(
                e.target.value as
                  | "whatsapp"
                  | "phone"
                  | "in_person"
                  | "email"
                  | "other",
              )
            }
          >
            <option value="whatsapp">WhatsApp</option>
            <option value="phone">Phone call</option>
            <option value="in_person">In-person</option>
            <option value="email">Email</option>
            <option value="other">Other</option>
          </select>
        </label>

        <label className="grid gap-1.5 text-[13px] font-semibold text-ops-ink">
          Purpose
          <select
            className={opsInputClass}
            value={purpose}
            onChange={(e) => setPurpose(e.target.value)}
          >
            <option value="cb2_followup">CB2 / next module follow-up</option>
            <option value="session_invite">Session invitation</option>
            <option value="rsvp_check">RSVP confirmation</option>
            <option value="qualification">Qualification / verification</option>
            <option value="community_outreach">Community volunteering</option>
            <option value="general">General coordination</option>
          </select>
        </label>

        <label className="grid gap-1.5 text-[13px] font-semibold text-ops-ink">
          Outcome
          <select
            className={opsInputClass}
            value={outcome}
            onChange={(e) => setOutcome(e.target.value)}
          >
            <option value="reached">Reached — spoke with member</option>
            <option value="confirmed">Confirmed attendance / next step</option>
            <option value="callback_requested">Callback requested</option>
            <option value="message_sent">Message sent (awaiting reply)</option>
            <option value="no_answer">No answer</option>
            <option value="voicemail">Voicemail left</option>
            <option value="declined">Declined for now</option>
            <option value="opted_out">Opted out of outreach</option>
          </select>
        </label>

        <label className="grid gap-1.5 text-[13px] font-semibold text-ops-ink">
          Notes (optional)
          <textarea
            rows={3}
            className={`${opsInputClass} min-h-[88px] py-2.5`}
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            placeholder="Summary of conversation, preferred session dates, or follow-up needed..."
          />
        </label>

        <div className="flex gap-2 pt-1">
          <OpsButton variant="secondary" className="flex-1" onClick={onClose}>
            Cancel
          </OpsButton>
          <OpsButton
            type="submit"
            variant="primary"
            className="flex-1"
            disabled={mutation.isPending}
          >
            {mutation.isPending ? "Saving…" : "Save contact log"}
          </OpsButton>
        </div>
      </form>
    </ResponsiveSheet>
  );
}
