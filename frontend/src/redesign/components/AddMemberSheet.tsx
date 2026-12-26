/**
 * Admin-assisted member registration sheet (POST /api/people), plus direct
 * link to the preserved public participant registration form (/register).
 */

import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { post } from "../../api/client";
import type { Person } from "../../api/types";
import { OpsIcon } from "../icons";
import { OpsButton, ResponsiveSheet } from "../primitives";
import { opsInputClass, useToast } from "../utils";

export function AddMemberSheet({
  open,
  onClose,
}: {
  open: boolean;
  onClose: () => void;
}) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { announce } = useToast();

  const [preferredName, setPreferredName] = useState("");
  const [fullName, setFullName] = useState("");
  const [phone, setPhone] = useState("");
  const [nricLast4, setNricLast4] = useState("");
  const [ageBand, setAgeBand] = useState("60-69");
  const [language, setLanguage] = useState("en");
  const [homeZone, setHomeZone] = useState("Boon Lay");
  const [consentParticipation, setConsentParticipation] = useState(true);
  const [consentSafety, setConsentSafety] = useState(true);
  const [consentWhatsapp, setConsentWhatsapp] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const mutation = useMutation({
    mutationFn: () =>
      post<Person>("/api/people", {
        preferred_name: preferredName.trim(),
        full_name: fullName.trim() || null,
        phone: phone.trim(),
        nric_last4: nricLast4.trim() || null,
        age_band: ageBand || null,
        preferred_language: language,
        home_zone: homeZone.trim() || null,
        interests: ["coffee"],
        consent_participation: consentParticipation,
        consent_health_safety: consentSafety,
        consent_whatsapp: consentWhatsapp,
        assisted_registration: true,
      }),
    onSuccess: (created) => {
      setError(null);
      setPreferredName("");
      setFullName("");
      setPhone("");
      setNricLast4("");
      for (const k of ["people", "signups", "pipeline", "launch-control"]) {
        queryClient.invalidateQueries({ queryKey: [k] });
      }
      announce(`Registered ${created.preferred_name}.`);
      onClose();
      navigate(`/kopinity/members/${created.id}`);
    },
    onError: (err) => setError((err as Error).message),
  });

  return (
    <ResponsiveSheet
      open={open}
      onClose={onClose}
      title="Add member (assisted intake)"
      subtitle="Records an administrator-assisted registration with explicit consent."
    >
      <div className="mb-4 flex items-center justify-between gap-2 rounded-[10px] border border-ops-line bg-[#f7fbfa] p-3 text-xs">
        <span className="text-ops-muted">
          Need the full participant self-registration form (health, PMD &amp;
          availability)?
        </span>
        <Link
          to="/register"
          onClick={onClose}
          className="inline-flex shrink-0 items-center gap-1 font-semibold text-ops-accent hover:underline"
        >
          Open /register
          <OpsIcon name="external" className="size-3.5" />
        </Link>
      </div>

      <form
        className="grid gap-3.5"
        onSubmit={(e) => {
          e.preventDefault();
          mutation.mutate();
        }}
      >
        {error && (
          <div
            role="alert"
            className="rounded-[10px] border border-ops-danger/30 bg-ops-danger-bg p-3 text-xs font-semibold text-ops-danger"
          >
            {error}
          </div>
        )}

        <label className="grid gap-1 text-[13px] font-semibold text-ops-ink">
          Preferred name *
          <input
            className={opsInputClass}
            value={preferredName}
            onChange={(e) => setPreferredName(e.target.value)}
            placeholder="e.g. Mary Tan"
            required
          />
        </label>

        <label className="grid gap-1 text-[13px] font-semibold text-ops-ink">
          Full legal name (optional)
          <input
            className={opsInputClass}
            value={fullName}
            onChange={(e) => setFullName(e.target.value)}
            placeholder="As per NRIC"
          />
        </label>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <label className="grid gap-1 text-[13px] font-semibold text-ops-ink">
            Singapore mobile *
            <input
              type="tel"
              className={opsInputClass}
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              placeholder="9123 4567"
              required
            />
          </label>
          <label className="grid gap-1 text-[13px] font-semibold text-ops-ink">
            NRIC last 4 (e.g. 123A)
            <input
              className={opsInputClass}
              value={nricLast4}
              onChange={(e) => setNricLast4(e.target.value.toUpperCase())}
              placeholder="123A"
              maxLength={4}
            />
          </label>
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <label className="grid gap-1 text-[13px] font-semibold text-ops-ink">
            Age band
            <select
              className={opsInputClass}
              value={ageBand}
              onChange={(e) => setAgeBand(e.target.value)}
            >
              <option value="<30">&lt;30</option>
              <option value="30-40">30-40</option>
              <option value="40-50">40-50</option>
              <option value="50-59">50-59</option>
              <option value="60-69">60-69</option>
              <option value="70-79">70-79</option>
              <option value="80+">80+</option>
            </select>
          </label>
          <label className="grid gap-1 text-[13px] font-semibold text-ops-ink">
            Preferred language
            <select
              className={opsInputClass}
              value={language}
              onChange={(e) => setLanguage(e.target.value)}
            >
              <option value="en">English</option>
              <option value="zh">Chinese</option>
              <option value="ms">Malay</option>
              <option value="ta">Tamil</option>
              <option value="other">Other</option>
            </select>
          </label>
        </div>

        <label className="grid gap-1 text-[13px] font-semibold text-ops-ink">
          Home zone
          <input
            className={opsInputClass}
            value={homeZone}
            onChange={(e) => setHomeZone(e.target.value)}
            placeholder="Boon Lay"
          />
        </label>

        <fieldset className="grid gap-2 rounded-[10px] border border-ops-line bg-[#f8fbfb] p-3">
          <legend className="px-1 text-xs font-bold uppercase tracking-wider text-ops-muted">
            Verbal / Assisted Consents
          </legend>
          <label className="flex min-h-[36px] items-center gap-2.5 text-[13px] text-ops-ink">
            <input
              type="checkbox"
              className="size-4 accent-ops-accent"
              checked={consentParticipation}
              onChange={(e) => setConsentParticipation(e.target.checked)}
              required
            />
            <span>Participation &amp; PDPA consent obtained *</span>
          </label>
          <label className="flex min-h-[36px] items-center gap-2.5 text-[13px] text-ops-ink">
            <input
              type="checkbox"
              className="size-4 accent-ops-accent"
              checked={consentSafety}
              onChange={(e) => setConsentSafety(e.target.checked)}
              required
            />
            <span>Health &amp; safety declaration acknowledged *</span>
          </label>
          <label className="flex min-h-[36px] items-center gap-2.5 text-[13px] text-ops-ink">
            <input
              type="checkbox"
              className="size-4 accent-ops-accent"
              checked={consentWhatsapp}
              onChange={(e) => setConsentWhatsapp(e.target.checked)}
            />
            <span>WhatsApp session invitations permitted</span>
          </label>
        </fieldset>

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
            {mutation.isPending ? "Registering…" : "Register member"}
          </OpsButton>
        </div>
      </form>
    </ResponsiveSheet>
  );
}
