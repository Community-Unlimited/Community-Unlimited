/**
 * User-facing Kopinity Member Passport & Progress Board (/passport).
 *
 * Age-friendly & passwordless:
 *  - PA sign-ups arriving at the event venue scan the Registration QR code
 *    (/register), which unlocks their personal Kopinity Passport.
 *  - Returning participants unlock with Mobile Number + last 3 characters (or
 *    last 3 digits & letter) of NRIC to view their CB1–CB4 Kopinity stamps,
 *    optional CB5–CB7 leadership track, and sessions.
 *  - Post-session feedback forms are intentionally hidden here and only appear
 *    when a participant scans the end-of-session QR code (e.g. /feedback-CB1).
 */

import { useEffect, useState } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import kopinityLogoWhite from "../assets/kopinity-logo-white.png";
import {
  ApiError,
  getPassportToken,
  passportGet,
  passportPost,
  setPassportToken,
} from "../api/client";
import type {
  PassportData,
  PassportLookupResponse,
  PassportStamp,
} from "../api/types";
import {
  ArrowRightIcon,
  CalendarIcon,
  CheckCircleIcon,
  RefreshIcon,
  StampIcon,
} from "../components/icons";
import { Banner, Button, Field, Spinner } from "../components/ui";

const passportInputClass =
  "tap-target w-full rounded-xl border-[1.5px] border-cu-border-strong bg-cu-surface px-4 py-3 text-cu-body text-cu-ink shadow-[0_1px_2px_rgba(5,53,49,0.04)] transition-all duration-150 placeholder:text-cu-muted hover:border-cu-teal-mid focus:border-cu-teal-ink focus:outline-2 focus:outline-transparent focus:ring-4 focus:ring-cu-teal/25";

const MODULE_DESCRIPTIONS: Record<string, string> = {
  CB1: "Learn traditional kopi & teh brewing fundamentals and safe pouring.",
  CB2: "Hands-on espresso extraction, milk texturing, and café consistency.",
  CB3: "Food hygiene, hot-equipment safety, and smooth Kopi Corner operations.",
  CB4: "Live community booth practicum to become a Deployable Community Barista.",
  CB5: "Lead a weekly Kopi Corner shift and support fellow volunteers.",
  CB6: "Coordinate multiple Kopi Corners across your neighbourhood precinct.",
  CB7: "Guide zone-level Kopinity volunteers and new community launches.",
};

function formatDate(iso: string | null): string {
  if (!iso) return "";
  return new Date(iso).toLocaleDateString("en-SG", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    timeZone: "Asia/Singapore",
  });
}

function formatDateTime(iso: string): string {
  return new Date(iso).toLocaleString("en-SG", {
    weekday: "short",
    day: "2-digit",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "Asia/Singapore",
  });
}

function StampSeal({ stamp }: { stamp: PassportStamp }) {
  const isApproved = stamp.status === "approved";
  const isPending = stamp.status === "pending_approval";
  const isEnrolled = stamp.status === "enrolled";
  const isNext = stamp.status === "next";

  const sealClass = isApproved
    ? "border-cu-green bg-cu-green text-white shadow-[0_4px_12px_rgba(23,128,79,0.25)]"
    : isPending
      ? "border-amber-400 bg-cu-amber-tint text-cu-amber"
      : isEnrolled
        ? "border-cu-teal-ink bg-cu-teal-tint text-cu-teal-ink"
        : isNext
          ? "border-dashed border-cu-orange bg-cu-orange-tint text-cu-orange-ink"
          : "border-dashed border-cu-border-strong bg-cu-panel text-cu-body-text";

  return (
    <div
      className={`flex size-16 shrink-0 flex-col items-center justify-center rounded-2xl border-2 text-center ${sealClass}`}
    >
      <span className="text-sm font-extrabold tracking-tight leading-none">
        {stamp.code}
      </span>
      <span className="mt-1 flex items-center justify-center">
        {isApproved ? (
          <CheckCircleIcon className="size-4" />
        ) : isPending ? (
          <StampIcon className="size-4" />
        ) : isEnrolled ? (
          <CalendarIcon className="size-4" />
        ) : (
          <span className="text-[10px] font-bold uppercase tracking-[0.06em]">
            {isNext ? "Next" : "Stamp"}
          </span>
        )}
      </span>
    </div>
  );
}

function StampStatusPill({ stamp }: { stamp: PassportStamp }) {
  if (stamp.status === "approved") {
    return (
      <span className="inline-flex items-center gap-1.5 rounded-full border border-cu-green/30 bg-cu-green-tint px-3 py-1 text-xs font-bold text-cu-green">
        <span aria-hidden="true" className="size-2 rounded-full bg-cu-green" />
        Stamped &amp; Approved
      </span>
    );
  }
  if (stamp.status === "pending_approval") {
    return (
      <span className="inline-flex items-center gap-1.5 rounded-full border border-cu-amber/30 bg-cu-amber-tint px-3 py-1 text-xs font-bold text-cu-amber">
        <span aria-hidden="true" className="size-2 rounded-full bg-cu-amber" />
        Attended · Trainer Sign-off Pending
      </span>
    );
  }
  if (stamp.status === "enrolled") {
    return (
      <span className="inline-flex items-center gap-1.5 rounded-full border border-cu-teal-edge bg-cu-teal-tint px-3 py-1 text-xs font-bold text-cu-teal-ink">
        <span aria-hidden="true" className="size-2 rounded-full bg-cu-teal-ink" />
        Session Booked
      </span>
    );
  }
  if (stamp.status === "next") {
    return (
      <span className="inline-flex items-center gap-1.5 rounded-full border border-cu-orange/40 bg-cu-orange-tint px-3 py-1 text-xs font-bold text-cu-orange-ink">
        <span aria-hidden="true" className="size-2 rounded-full bg-cu-orange" />
        Up Next
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1.5 rounded-full border border-cu-border bg-cu-line-soft px-3 py-1 text-xs font-semibold text-cu-body-text">
      Waiting to stamp
    </span>
  );
}

interface FeedbackSubmittedState {
  moduleCode: string;
  priorityBanner?: string;
  stampAwarded?: boolean;
  alreadySubmitted?: boolean;
}

export default function Passport() {
  const navigate = useNavigate();
  const location = useLocation();
  const queryClient = useQueryClient();
  const [hasToken, setHasToken] = useState<boolean>(() =>
    Boolean(getPassportToken()),
  );
  const [feedbackNotice, setFeedbackNotice] =
    useState<FeedbackSubmittedState | null>(
      () =>
        ((location.state as { feedbackSubmitted?: FeedbackSubmittedState } | null)
          ?.feedbackSubmitted ?? null),
    );

  useEffect(() => {
    const incoming = (
      location.state as { feedbackSubmitted?: FeedbackSubmittedState } | null
    )?.feedbackSubmitted;
    if (incoming) {
      window.scrollTo({ top: 0, behavior: "auto" });
      navigate(location.pathname, { replace: true, state: null });
    }
  }, [location.pathname, location.state, navigate]);

  // Lookup form state
  const [phone, setPhone] = useState("");
  const [nricLast4, setNricLast4] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const passportQuery = useQuery({
    queryKey: ["passport-me"],
    queryFn: async () => {
      try {
        return await passportGet<PassportData>("/api/passport/me");
      } catch (err) {
        if (!getPassportToken()) {
          setHasToken(false);
        }
        throw err;
      }
    },
    enabled: hasToken,
    retry: false,
  });

  const passport = hasToken ? (passportQuery.data ?? null) : null;
  const loading = hasToken && passportQuery.isLoading;
  const refreshing =
    hasToken && passportQuery.isFetching && !passportQuery.isLoading;

  async function handleLookup(event: React.FormEvent) {
    event.preventDefault();
    setError(null);

    if (!phone.trim()) {
      setError("Please enter your registered Singapore mobile number.");
      return;
    }
    const cleanedNric = nricLast4.trim().toUpperCase().replace(/\s+/g, "");
    if (cleanedNric.length < 3 || !/^\d{2,3}[A-Z]?$/.test(cleanedNric)) {
      setError(
        "Please enter the last 3 characters or last 3 digits & letter of your NRIC/FIN (e.g. 123A or 23A).",
      );
      return;
    }

    setBusy(true);
    try {
      const res = await passportPost<PassportLookupResponse>(
        "/api/passport/lookup",
        {
          phone: phone.trim(),
          nric_last4: cleanedNric,
        },
      );
      setPassportToken(res.passport_token);
      queryClient.setQueryData(["passport-me"], res.passport);
      queryClient.removeQueries({ queryKey: ["passport-cb2-status"] });
      setHasToken(true);
      setPhone("");
      setNricLast4("");
    } catch (err) {
      if (err instanceof ApiError && err.status === 404) {
        navigate("/register", {
          state: {
            prefillPhone: phone.trim(),
            prefillNric: cleanedNric,
            fromUnregistered: true,
            returnTo: "/passport",
          },
        });
        return;
      }
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  function handleSwitchPerson() {
    setPassportToken(null);
    queryClient.removeQueries({ queryKey: ["passport-me"] });
    queryClient.removeQueries({ queryKey: ["passport-cb2-status"] });
    setHasToken(false);
    setFeedbackNotice(null);
    setError(null);
  }

  if (loading) {
    return <Spinner label="Opening your Kopinity Passport" />;
  }

  // -------------------------------------------------------------------------
  // UNLOCKED PASSPORT & PROGRESS BOARD
  // -------------------------------------------------------------------------
  if (passport) {
    const coreStamps = passport.stamps.filter((s) => s.required_for_deployment);
    const leadershipStamps = passport.stamps.filter(
      (s) => !s.required_for_deployment,
    );

    return (
      <div className="space-y-6">
        {error && <Banner tone="red">{error}</Banner>}

        {feedbackNotice && (
          <section
            role="status"
            aria-live="polite"
            className="rounded-2xl border border-cu-green/45 bg-cu-green-tint p-5 shadow-[0_4px_16px_rgba(23,128,79,0.12)] sm:p-6"
          >
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-start gap-3.5">
                <div className="flex size-11 shrink-0 items-center justify-center rounded-xl bg-cu-green text-white">
                  <CheckCircleIcon className="size-6" />
                </div>
                <div>
                  <p className="text-xs font-bold uppercase tracking-[0.06em] text-cu-green">
                    {feedbackNotice.alreadySubmitted
                      ? `${feedbackNotice.moduleCode} Feedback Already Recorded`
                      : `${feedbackNotice.moduleCode} Feedback Submitted`}
                  </p>
                  <h2 className="mt-0.5 text-cu-h3 font-bold text-cu-ink">
                    Thank you, {passport.preferred_name}!
                  </h2>
                  {feedbackNotice.stampAwarded && (
                    <p className="mt-1 text-cu-body font-medium text-cu-ink">
                      Your <strong>{feedbackNotice.moduleCode}</strong> stamp is
                      now in your Kopinity Passport below.
                    </p>
                  )}
                  {feedbackNotice.priorityBanner && (
                    <p className="mt-1 text-sm leading-relaxed text-cu-body-text">
                      {feedbackNotice.priorityBanner}
                    </p>
                  )}
                </div>
              </div>
              <button
                type="button"
                onClick={() => setFeedbackNotice(null)}
                aria-label="Dismiss confirmation"
                className="rounded-lg px-2 py-1 text-xs font-bold text-cu-body-text transition hover:bg-white/70 hover:text-cu-ink"
              >
                ✕
              </button>
            </div>
          </section>
        )}

        {/* Digital Passport Hero Card */}
        <section className="overflow-hidden rounded-2xl border border-cu-emerald bg-cu-emerald text-white shadow-[0_12px_32px_rgba(5,53,49,0.18)]">
          {/* Decorative Harmony Green accent stripe (never carries text) */}
          <div aria-hidden="true" className="h-2 w-full bg-cu-teal" />

          <div className="p-5 sm:p-7">
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div>
                <p className="text-xs font-bold uppercase tracking-[0.09em] text-cu-teal-edge">
                  Kopinity Digital Passport · {passport.member_code}
                </p>
                <h1 className="mt-1.5 text-[1.75rem] font-bold leading-tight tracking-[-0.015em] text-white sm:text-[2.125rem]">
                  Welcome, {passport.preferred_name}
                </h1>
                <p className="mt-1 text-sm text-cu-teal-edge/90">
                  {passport.phone_masked} · Joined{" "}
                  {formatDate(passport.registered_at)}
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => void passportQuery.refetch()}
                  disabled={refreshing}
                  className="tap-target inline-flex items-center gap-2 rounded-full border border-white/20 bg-white/10 px-4 py-2 text-xs font-semibold whitespace-nowrap text-cu-teal-edge transition hover:bg-white/20 hover:text-white disabled:opacity-50"
                >
                  <RefreshIcon
                    className={`size-4 ${refreshing ? "animate-spin" : ""}`}
                  />
                  <span>{refreshing ? "Refreshing…" : "Refresh"}</span>
                </button>
                <button
                  type="button"
                  onClick={handleSwitchPerson}
                  className="tap-target inline-flex items-center rounded-full border border-white/20 bg-[#032623] px-4 py-2 text-xs font-semibold whitespace-nowrap text-white transition hover:bg-white/15"
                >
                  Switch person
                </button>
              </div>
            </div>

            {/* Tier + Core Stamp Meter */}
            <div className="mt-6 rounded-2xl border border-white/15 bg-[#032623]/80 p-4 sm:p-5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <p className="text-xs font-bold uppercase tracking-[0.06em] text-cu-teal-edge">
                    Current Standing
                  </p>
                  <p className="mt-0.5 text-lg font-bold text-white sm:text-xl">
                    {passport.tier.tier_label}
                  </p>
                </div>

                {passport.tier.deployable ? (
                  <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-400/40 bg-emerald-500/20 px-3.5 py-1 text-xs font-bold text-emerald-200">
                    <CheckCircleIcon className="size-4" />
                    Deployable Community Barista
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1.5 rounded-full border border-cu-teal-edge/40 bg-white/10 px-3.5 py-1 text-xs font-bold text-cu-teal-edge">
                    Up next: {passport.tier.next_module ?? "CB1"}
                  </span>
                )}
              </div>

              <div className="mt-4">
                <div className="flex items-center justify-between text-sm">
                  <span className="font-semibold text-cu-teal-edge">
                    Core Barista Passport (CB1–CB4)
                  </span>
                  <span className="font-bold tabular-nums text-white">
                    {passport.core_progress.completed} of{" "}
                    {passport.core_progress.total} stamps earned (
                    {passport.core_progress.percent}%)
                  </span>
                </div>
                <div
                  role="progressbar"
                  aria-valuenow={passport.core_progress.completed}
                  aria-valuemin={0}
                  aria-valuemax={passport.core_progress.total}
                  aria-label={`Core passport progress: ${passport.core_progress.completed} of ${passport.core_progress.total} stamps`}
                  className="mt-2 h-3.5 w-full overflow-hidden rounded-full bg-white/15"
                >
                  <div
                    className="h-full rounded-full bg-cu-teal transition-all duration-300"
                    style={{ width: `${passport.core_progress.percent}%` }}
                  />
                </div>
                <p className="mt-2.5 text-xs leading-relaxed text-cu-teal-edge/85">
                  Complete CB1, CB2, CB3, and CB4 in any order — scan the
                  end-of-class QR check-in to collect each stamp and become a
                  Deployable Community Barista.
                </p>
              </div>
            </div>
          </div>
        </section>

        {/* Priority Status Banner (only shown when they have already opted in as Keen) */}
        {passport.priority_status.keen_for_next && (
          <section className="rounded-2xl border border-cu-green/40 bg-cu-green-tint p-5 shadow-[0_1px_3px_rgba(31,42,46,0.06)] sm:p-6">
            <div className="flex items-start gap-3.5">
              <div className="flex size-11 shrink-0 items-center justify-center rounded-xl bg-cu-green text-white">
                <CheckCircleIcon className="size-6" />
              </div>
              <div>
                <p className="text-xs font-bold uppercase tracking-[0.06em] text-cu-green">
                  Priority Contact List Active
                </p>
                <h2 className="mt-0.5 text-cu-h3 font-bold text-cu-ink">
                  You&apos;re keen — we&apos;ll contact you first!
                </h2>
                <p className="mt-1 text-cu-body text-cu-body-text">
                  {passport.priority_status.message}
                </p>
              </div>
            </div>
          </section>
        )}

        {/* Core Kopinity Barista Passport Stamp Board (CB1–CB4) */}
        <section className="rounded-2xl border border-cu-border bg-cu-surface p-5 shadow-[0_1px_3px_rgba(31,42,46,0.06)] sm:p-7">
          <div className="mb-5 border-b-[3px] border-cu-teal pb-3">
            <h2 className="text-cu-h2 font-bold leading-tight tracking-[-0.015em] text-cu-emerald">
              Core Kopinity Passport (CB1–CB4)
            </h2>
            <p className="mt-1 text-cu-body text-cu-body-text">
              Collect all 4 stamps to serve at Community Unlimited Kopi Corners.
            </p>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            {coreStamps.map((stamp) => {
              const cardClass =
                stamp.status === "approved"
                  ? "border-cu-green/45 bg-cu-green-tint/35"
                  : stamp.status === "pending_approval"
                    ? "border-amber-300 bg-cu-amber-tint/45"
                    : stamp.status === "enrolled"
                      ? "border-cu-teal-ink/45 bg-cu-teal-tint/35"
                      : stamp.status === "next"
                        ? "border-cu-orange/60 bg-cu-orange-tint/30"
                        : "border-cu-border bg-cu-page";

              return (
                <article
                  key={stamp.code}
                  className={`flex flex-col justify-between rounded-2xl border-[1.5px] p-4 sm:p-5 ${cardClass}`}
                >
                  <div>
                    <div className="flex items-start gap-3.5">
                      <StampSeal stamp={stamp} />
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <StampStatusPill stamp={stamp} />
                        </div>
                        <h3 className="mt-2 text-lg font-bold leading-snug text-cu-ink">
                          {stamp.code} — {stamp.name}
                        </h3>
                        <p className="mt-1 text-sm leading-relaxed text-cu-body-text">
                          {MODULE_DESCRIPTIONS[stamp.code] ??
                            "Core Community Barista module."}
                        </p>
                      </div>
                    </div>

                    {stamp.approved_at && (
                      <p className="mt-3 text-xs font-semibold text-cu-green">
                        Approved on {formatDate(stamp.approved_at)}
                      </p>
                    )}
                    {!stamp.approved_at && stamp.achieved_at && (
                      <p className="mt-3 text-xs font-semibold text-cu-amber">
                        Attended on {formatDate(stamp.achieved_at)} · Awaiting
                        trainer sign-off
                      </p>
                    )}
                    {stamp.upcoming_event && (
                      <div className="mt-3 rounded-xl border border-cu-teal-edge bg-white px-3.5 py-2.5 text-xs text-cu-ink">
                        <p className="font-bold text-cu-teal-ink">
                          Upcoming: {formatDateTime(stamp.upcoming_event.starts_at)}
                        </p>
                        <p className="mt-0.5 text-cu-body-text">
                          {stamp.upcoming_event.venue}
                        </p>
                      </div>
                    )}
                  </div>

                  {stamp.code === "CB2" && stamp.status === "next" && (
                    <div className="mt-4 border-t border-cu-line pt-3">
                      <Link
                        to="/register-CB2"
                        className="tap-target inline-flex items-center justify-center gap-1.5 rounded-xl bg-cu-orange px-4 py-2 text-sm font-bold text-cu-emerald-ink shadow-[0_3px_10px_rgba(234,92,42,0.18)] transition hover:brightness-110"
                      >
                        Register for CB2
                        <ArrowRightIcon className="size-4" />
                      </Link>
                    </div>
                  )}

                  {stamp.feedback_submitted && (
                    <div className="mt-4 border-t border-cu-line pt-3">
                      <span
                        className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs font-bold ${
                          stamp.feedback_keen
                            ? "border-cu-green/30 bg-cu-green-tint text-cu-green"
                            : "border-cu-border bg-white text-cu-body-text"
                        }`}
                      >
                        {stamp.feedback_keen
                          ? "★ Check-in sent · Priority Contact"
                          : "✓ Session check-in recorded"}
                      </span>
                    </div>
                  )}
                </article>
              );
            })}
          </div>
        </section>

        {/* Optional Leadership Progression (CB5–CB7) */}
        {leadershipStamps.length > 0 && (
          <section className="rounded-2xl border border-cu-border bg-cu-surface p-5 shadow-[0_1px_3px_rgba(31,42,46,0.06)] sm:p-7">
            <div className="mb-4">
              <p className="text-xs font-bold uppercase tracking-[0.06em] text-cu-teal-ink">
                Optional Next Chapter
              </p>
              <h2 className="mt-0.5 text-cu-h3 font-bold text-cu-emerald">
                Leadership Track (CB5–CB7)
              </h2>
              <p className="mt-1 text-sm text-cu-body-text">
                Not required to volunteer — available for Community Baristas who
                want to lead a Kopi Corner shift or mentor new volunteers.
              </p>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              {leadershipStamps.map((stamp) => (
                <div
                  key={stamp.code}
                  className={`rounded-xl border p-4 ${
                    stamp.status === "approved"
                      ? "border-cu-green/40 bg-cu-green-tint/40"
                      : stamp.status === "pending_approval"
                        ? "border-amber-300 bg-cu-amber-tint/40"
                        : "border-cu-border bg-cu-page"
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="rounded-lg bg-cu-emerald px-2.5 py-1 text-xs font-bold text-white">
                      {stamp.code}
                    </span>
                    <span className="text-xs font-semibold text-cu-body-text">
                      {stamp.status === "approved"
                        ? "Earned"
                        : stamp.status === "pending_approval"
                          ? "Pending sign-off"
                          : "Optional"}
                    </span>
                  </div>
                  <h3 className="mt-2.5 text-base font-bold text-cu-ink">
                    {stamp.name}
                  </h3>
                  <p className="mt-1 text-xs leading-relaxed text-cu-body-text">
                    {MODULE_DESCRIPTIONS[stamp.code]}
                  </p>
                </div>
              ))}
            </div>
          </section>
        )}

        {/* Your Sessions (clean progress view — no unprompted feedback links) */}
        <section className="rounded-2xl border border-cu-border bg-cu-surface p-5 shadow-[0_1px_3px_rgba(31,42,46,0.06)] sm:p-7">
          <h2 className="text-cu-h3 font-bold text-cu-emerald">Your Sessions</h2>
          <p className="mt-1 text-sm text-cu-body-text">
            Upcoming bookings and sessions you&apos;ve attended. At the end of a
            workshop, scan the venue QR code to complete your 2-minute check-in.
          </p>

          {passport.enrollments.length === 0 ? (
            <div className="mt-4 rounded-xl border border-dashed border-cu-border-strong bg-cu-page p-4 text-sm text-cu-body-text">
              No sessions booked in CU-OS yet. Once a Kopinity coordinator
              schedules your next workshop, it will appear right here.
            </div>
          ) : (
            <ul className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
              {passport.enrollments.map((enr) => (
                <li
                  key={enr.enrollment_id}
                  className="rounded-xl border border-cu-line bg-cu-page p-4"
                >
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <p className="text-sm font-bold text-cu-ink">
                        {enr.title}
                      </p>
                      <p className="mt-0.5 text-xs font-medium text-cu-teal-ink">
                        {formatDateTime(enr.starts_at)}
                      </p>
                      <p className="text-xs text-cu-body-text">{enr.venue}</p>
                    </div>
                    <span className="rounded-md border border-cu-border bg-white px-2 py-0.5 text-xs font-bold uppercase text-cu-body-text">
                      {enr.status.replaceAll("_", " ")}
                    </span>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>

        {/* Read-only record of check-ins already submitted (hidden if empty) */}
        {passport.feedback_entries.length > 0 && (
          <section className="rounded-2xl border border-cu-border bg-cu-surface p-5 shadow-[0_1px_3px_rgba(31,42,46,0.06)] sm:p-7">
            <h2 className="text-cu-h3 font-bold text-cu-emerald">
              Completed Post-Session Check-Ins
            </h2>
            <p className="mt-1 text-sm text-cu-body-text">
              A record of the session check-ins you&apos;ve completed.
            </p>
            <ul className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
              {passport.feedback_entries.map((fb) => (
                <li
                  key={fb.id}
                  className={`rounded-xl border p-4 ${
                    fb.keen_to_be_contacted
                      ? "border-cu-green/35 bg-cu-green-tint/40"
                      : "border-cu-line bg-cu-page"
                  }`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-sm font-bold text-cu-ink">
                      {fb.module_code} Check-In
                    </span>
                    <span
                      className={`rounded-full px-2.5 py-0.5 text-xs font-bold ${
                        fb.keen_to_be_contacted
                          ? "bg-cu-green text-white"
                          : "border border-cu-border bg-white text-cu-body-text"
                      }`}
                    >
                      {fb.keen_to_be_contacted
                        ? "★ I'm keen — contact me!"
                        : "Maybe later"}
                    </span>
                  </div>
                  <p className="mt-1.5 text-xs text-cu-body-text">
                    More kopi:{" "}
                    <strong className="text-cu-ink">{fb.wants_more_kopi}</strong>{" "}
                    · Volunteer for Kopinity:{" "}
                    <strong className="text-cu-ink">
                      {fb.wants_to_volunteer}
                    </strong>
                  </p>
                  <p className="mt-1.5 text-xs text-cu-body-text">
                    Submitted {formatDate(fb.submitted_at)}
                  </p>
                </li>
              ))}
            </ul>
          </section>
        )}
      </div>
    );
  }

  // -------------------------------------------------------------------------
  // CLEAN SINGLE-CARD PASSPORT LOGIN (auto-routes to /register if not found)
  // -------------------------------------------------------------------------
  return (
    <div className="mx-auto max-w-[460px] pt-2 sm:pt-8">
      <section className="overflow-hidden rounded-2xl border border-cu-border bg-cu-surface shadow-[0_20px_56px_rgba(5,53,49,0.12)]">
        <div className="flex items-center justify-between gap-3 bg-cu-emerald px-6 py-4 text-white">
          <img
            src={kopinityLogoWhite}
            alt="Kopinity"
            className="h-6 w-auto max-w-[132px] object-contain object-left"
          />
          <span className="rounded-full border border-cu-teal-edge/35 bg-white/10 px-2.5 py-0.5 text-[11px] font-bold uppercase tracking-[0.07em] text-cu-teal-edge">
            Member Passport
          </span>
        </div>

        <div className="p-6 sm:p-8">
          <h1 className="text-[1.625rem] font-bold leading-tight tracking-[-0.015em] text-cu-ink">
            Kopinity Passport
          </h1>
          <p className="mt-2 text-cu-body leading-relaxed text-cu-body-text">
            Track your CB1–CB4 training stamps and upcoming sessions. New here?
            Enter your details below and we&apos;ll bring you straight to
            registration.
          </p>

          <form onSubmit={handleLookup} noValidate className="mt-6 space-y-4">
            {error && <Banner tone="red">{error}</Banner>}

            <Field label="Mobile number" required>
              <input
                className={passportInputClass}
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                required
                inputMode="tel"
                autoComplete="tel"
                placeholder="e.g. 9123 4567"
              />
            </Field>

            <Field
              label="Last 3–4 characters of NRIC"
              required
              hint="Do not enter your full NRIC."
            >
              <input
                className={`${passportInputClass} uppercase`}
                value={nricLast4}
                onChange={(e) => setNricLast4(e.target.value.toUpperCase())}
                required
                maxLength={4}
                placeholder="e.g. 123A or 23A"
              />
            </Field>

            <Button
              type="submit"
              disabled={busy}
              className="mt-1 w-full py-3.5 text-[1.0625rem] shadow-[0_6px_18px_rgba(234,92,42,0.22)]"
            >
              {busy ? "Checking…" : "Continue"}
              <ArrowRightIcon className="size-4" />
            </Button>
          </form>

          <p className="mt-6 border-t border-cu-line pt-4 text-xs leading-relaxed text-cu-body-text">
            No password needed · Signed up via PA? Enter your mobile number and
            NRIC above to register or open your passport.
          </p>
        </div>
      </section>
    </div>
  );
}
