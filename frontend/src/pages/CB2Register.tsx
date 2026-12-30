/**
 * Public shareable CB2 Workshop Registration page (/register-CB2).
 *
 * Passwordless & age-friendly:
 *  - Participants verify with their registered mobile number + last 3–4
 *    characters of NRIC (or continue seamlessly if their Kopinity Passport is
 *    already unlocked on this device).
 *  - Server-enforced eligibility: only registered Kopinity members with an
 *    approved CB1 (Brew Techniques) stamp can apply.
 *  - Eligible members choose an upcoming scheduled CB2 session and enrol
 *    directly into the Academy roster (or join the waitlist automatically if
 *    the session is full).
 */

import { useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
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
  CB2Eligibility,
  CB2EnrollmentSummary,
  CB2RegisterResponse,
  CB2SessionOption,
  PassportLookupResponse,
  PublicEventInfo,
} from "../api/types";
import {
  AlertTriangleIcon,
  ArrowRightIcon,
  CalendarIcon,
  CheckCircleIcon,
  RefreshIcon,
  StampIcon,
} from "../components/icons";
import { Banner, Button, Field, Spinner } from "../components/ui";

const formInputClass =
  "tap-target w-full rounded-xl border-[1.5px] border-cu-border-strong bg-cu-surface px-4 py-3 text-cu-body text-cu-ink shadow-[0_1px_2px_rgba(5,53,49,0.04)] transition-all duration-150 placeholder:text-cu-muted hover:border-cu-teal-mid focus:border-cu-teal-ink focus:outline-2 focus:outline-transparent focus:ring-4 focus:ring-cu-teal/25";

function formatLongDate(iso: string): string {
  return new Date(iso).toLocaleDateString("en-SG", {
    weekday: "long",
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "Asia/Singapore",
  });
}

function formatTimeRange(startIso: string, endIso: string): string {
  const fmt = (iso: string) =>
    new Date(iso)
      .toLocaleTimeString("en-SG", {
        hour: "numeric",
        minute: "2-digit",
        hour12: true,
        timeZone: "Asia/Singapore",
      })
      .replace(/\b(am|pm)\b/gi, (m) => m.toUpperCase());
  return `${fmt(startIso)} – ${fmt(endIso)} SGT`;
}

function getSessionSlotMeta(startIso: string): {
  badge: string;
  label: string;
  period: "morning" | "afternoon" | "evening";
} {
  const hourStr = new Intl.DateTimeFormat("en-GB", {
    hour: "numeric",
    hour12: false,
    timeZone: "Asia/Singapore",
  }).format(new Date(startIso));
  const hour = Number.parseInt(hourStr, 10);
  if (hour < 12) {
    return {
      badge: "MORNING SESSION",
      label: "Morning Session",
      period: "morning",
    };
  }
  if (hour < 17) {
    return {
      badge: "AFTERNOON SESSION",
      label: "Afternoon Session",
      period: "afternoon",
    };
  }
  return {
    badge: "EVENING SESSION",
    label: "Evening Session",
    period: "evening",
  };
}

function getFirstName(preferredName: string): string {
  const cleaned = preferredName.trim();
  if (!cleaned) return "friend";
  return cleaned.split(/\s+/)[0] || cleaned;
}

/* -------------------------------------------------------------------------
 * Bespoke crisp line icons & warm latte art illustration
 * ---------------------------------------------------------------------- */

function MapPinIcon({ className = "size-4" }: { className?: string }) {
  return (
    <svg
      aria-hidden="true"
      className={`shrink-0 ${className}`}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.9}
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M20 10c0 6-8 12-8 12s-8-6-8-12a8 8 0 0 1 16 0Z" />
      <circle cx="12" cy="10" r="3" />
    </svg>
  );
}

function StopwatchIcon({ className = "size-4" }: { className?: string }) {
  return (
    <svg
      aria-hidden="true"
      className={`shrink-0 ${className}`}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.9}
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <line x1="10" x2="14" y1="2" y2="2" />
      <line x1="12" x2="15" y1="14" y2="11" />
      <circle cx="12" cy="14" r="8" />
    </svg>
  );
}

function SunSlotIcon({
  period,
  className = "size-3.5",
}: {
  period: "morning" | "afternoon" | "evening";
  className?: string;
}) {
  if (period === "morning") {
    return (
      <svg
        aria-hidden="true"
        className={`shrink-0 ${className}`}
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth={2.1}
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <circle cx="12" cy="12" r="4" fill="currentColor" fillOpacity="0.25" />
        <path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41" />
      </svg>
    );
  }
  if (period === "afternoon") {
    return (
      <svg
        aria-hidden="true"
        className={`shrink-0 ${className}`}
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth={2.1}
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <path d="M12 2v2M4.93 7.93l1.41 1.41M19.07 7.93l-1.41 1.41M2 16h20" />
        <path
          d="M16 16a4 4 0 0 0-8 0"
          fill="currentColor"
          fillOpacity="0.25"
        />
        <path d="M6 20h12" />
      </svg>
    );
  }
  return (
    <svg
      aria-hidden="true"
      className={`shrink-0 ${className}`}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2.1}
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path
        d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z"
        fill="currentColor"
        fillOpacity="0.22"
      />
    </svg>
  );
}

function SmallCheckIcon({ className = "size-3.5" }: { className?: string }) {
  return (
    <svg
      aria-hidden="true"
      className={`shrink-0 ${className}`}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2.8}
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M5 13l4 4L19 7" />
    </svg>
  );
}

function LatteArtIllustration() {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 240 185"
      className="h-full w-full select-none"
      fill="none"
    >
      {/* Warm cream curved backdrop */}
      <path d="M46 0H240V185H14C6 122 14 54 46 0Z" fill="#F4EDE0" />

      {/* Decorative roasted coffee beans */}
      <g opacity="0.45">
        <g transform="translate(64 40) rotate(-32)">
          <ellipse cx="0" cy="0" rx="11" ry="7.5" fill="#DFD1BA" />
          <path
            d="M-8 0C-3 -2 3 2 8 0"
            stroke="#C7B59A"
            strokeWidth="1.5"
            strokeLinecap="round"
          />
        </g>
        <g transform="translate(92 64) rotate(24)">
          <ellipse cx="0" cy="0" rx="9.5" ry="6.5" fill="#E3D6C0" />
          <path
            d="M-6.5 0C-2 1.8 2 -1.8 6.5 0"
            stroke="#C7B59A"
            strokeWidth="1.4"
            strokeLinecap="round"
          />
        </g>
        <g transform="translate(52 108) rotate(-18)">
          <ellipse cx="0" cy="0" rx="10" ry="7" fill="#E2D5BE" />
          <path
            d="M-7 0C-2.5 -1.8 2.5 1.8 7 0"
            stroke="#C7B59A"
            strokeWidth="1.4"
            strokeLinecap="round"
          />
        </g>
        <g transform="translate(86 126) rotate(40)">
          <ellipse cx="0" cy="0" rx="8.5" ry="5.8" fill="#E6DAC6" />
          <path
            d="M-5.5 0C-2 -1.5 2 1.5 5.5 0"
            stroke="#C7B59A"
            strokeWidth="1.3"
            strokeLinecap="round"
          />
        </g>
        <g transform="translate(216 32) rotate(28)">
          <ellipse cx="0" cy="0" rx="9" ry="6.2" fill="#E3D6C0" />
          <path
            d="M-6 0C-2 -1.5 2 1.5 6 0"
            stroke="#C7B59A"
            strokeWidth="1.3"
            strokeLinecap="round"
          />
        </g>
        <g transform="translate(226 84) rotate(-36)">
          <ellipse cx="0" cy="0" rx="8.5" ry="5.8" fill="#DFD1BA" />
          <path
            d="M-5.5 0C-2 -1.5 2 1.5 5.5 0"
            stroke="#C7B59A"
            strokeWidth="1.3"
            strokeLinecap="round"
          />
        </g>
      </g>

      {/* Soft rising steam wisps */}
      <g stroke="#DDD0BC" strokeWidth="3" strokeLinecap="round" opacity="0.8">
        <path d="M134 52C129 41 139 32 135 20" />
        <path d="M150 47C145 35 156 26 151 12" />
        <path d="M166 53C162 42 171 34 167 22" />
      </g>

      {/* Saucer */}
      <ellipse cx="152" cy="162" rx="74" ry="22" fill="#E2D5C2" opacity="0.55" />
      <ellipse
        cx="150"
        cy="158"
        rx="72"
        ry="21"
        fill="#FAF6EE"
        stroke="#C5B6A2"
        strokeWidth="2.2"
      />
      <ellipse
        cx="150"
        cy="158"
        rx="44"
        ry="12"
        fill="#EFE6D7"
        stroke="#D4C6B2"
        strokeWidth="1.4"
      />

      {/* Cup handle */}
      <path
        d="M196 105C216 104 221 128 205 138C198 142 192 141 189 138"
        stroke="#C5B6A2"
        strokeWidth="8.5"
        strokeLinecap="round"
      />
      <path
        d="M196 105C215 104 220 128 204 138C198 141 193 140 190 138"
        stroke="#FAF6EE"
        strokeWidth="4.8"
        strokeLinecap="round"
      />

      {/* Cup body */}
      <path
        d="M99 90C99 136 116 158 150 158C184 158 201 136 201 90Z"
        fill="#FCF9F3"
        stroke="#C5B6A2"
        strokeWidth="2.2"
      />
      {/* Gentle porcelain shading */}
      <path
        d="M174 94C174 133 164 152 150 156C182 155 198 134 199 94Z"
        fill="#EFE6D8"
        opacity="0.7"
      />

      {/* Cup rim */}
      <ellipse
        cx="150"
        cy="90"
        rx="51"
        ry="19"
        fill="#FCF9F3"
        stroke="#C5B6A2"
        strokeWidth="2.2"
      />

      {/* Rich espresso crema surface */}
      <ellipse cx="150" cy="90" rx="45.5" ry="15.5" fill="#B57947" />
      <ellipse cx="150" cy="90.5" rx="42" ry="13.5" fill="#C48956" />

      {/* Rosetta latte art in creamy microfoam */}
      <g fill="#FBF5EA">
        {/* Heart top */}
        <path d="M150 83C146 78.5 138.5 79.5 139.5 84C140.5 87.5 147 89 150 91C153 89 159.5 87.5 160.5 84C161.5 79.5 154 78.5 150 83Z" />
        {/* Rosetta leaves */}
        <path d="M150 92.5C143 89 131 89.5 129.5 93C133 95 143 95 150 93.5C157 95 167 95 170.5 93C169 89.5 157 89 150 92.5Z" />
        <path d="M150 96.5C144 94.5 136 95.5 135.5 98C139 99.5 145 99 150 97.5C155 99 161 99.5 164.5 98C164 95.5 156 94.5 150 96.5Z" />
        <ellipse cx="150" cy="100.5" rx="5.5" ry="1.8" />
      </g>
      {/* Subtle latte art center line */}
      <path
        d="M150 83.5V101.5"
        stroke="#B57947"
        strokeWidth="1.2"
        strokeLinecap="round"
        opacity="0.7"
      />
    </svg>
  );
}

/* -------------------------------------------------------------------------
 * Reusable full-bleed top navigation bar matching mockup
 * ---------------------------------------------------------------------- */

function CB2TopBar({
  cb1Verified,
  cb1Pending,
  showRefresh,
  refreshing,
  onRefresh,
}: {
  cb1Verified: boolean;
  cb1Pending?: boolean;
  showRefresh?: boolean;
  refreshing?: boolean;
  onRefresh?: () => void;
}) {
  return (
    <header className="sticky top-0 z-30 bg-[#0A3A2E] text-white shadow-[0_2px_12px_rgba(5,53,49,0.18)]">
      <div className="mx-auto flex max-w-5xl flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-6">
        {/* Left: Kopinity brand */}
        <Link
          to="/passport"
          className="flex flex-none flex-col justify-center focus-visible:outline-white"
        >
          <img
            src={kopinityLogoWhite}
            alt="Kopinity"
            className="h-6 w-auto max-w-[132px] object-contain object-left sm:h-7 sm:max-w-[148px]"
          />
          <span className="mt-0.5 text-[11px] font-medium leading-none text-emerald-100/80">
            by Community Unlimited
          </span>
        </Link>

        {/* Center: Step pill progress indicator (phone-first single-row fit) */}
        <div className="order-3 flex w-full items-center justify-center gap-1.5 border-t border-white/10 pt-2 sm:order-2 sm:w-auto sm:gap-2 sm:border-t-0 sm:pt-0">
          <span
            className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-semibold whitespace-nowrap sm:px-3 sm:text-xs ${
              cb1Verified
                ? "border-emerald-300/30 bg-white/10 text-emerald-100"
                : cb1Pending
                  ? "border-amber-300/40 bg-amber-400/15 text-amber-100"
                  : "border-white/20 bg-white/10 text-emerald-100/90"
            }`}
          >
            {cb1Verified ? (
              <CheckCircleIcon className="size-3.5 text-emerald-300" />
            ) : cb1Pending ? (
              <StampIcon className="size-3.5 text-amber-300" />
            ) : (
              <span
                aria-hidden="true"
                className="size-1.5 rounded-full bg-emerald-300/70"
              />
            )}
            {cb1Verified ? (
              <>
                <span className="sm:hidden">CB1 Verified</span>
                <span className="hidden sm:inline">
                  CB1 Completed &amp; Verified
                </span>
              </>
            ) : cb1Pending ? (
              <>
                <span className="sm:hidden">CB1 Pending</span>
                <span className="hidden sm:inline">CB1 Approval Pending</span>
              </>
            ) : (
              "CB1 Verification"
            )}
          </span>

          <span aria-hidden="true" className="text-xs text-white/45">
            →
          </span>

          <span className="inline-flex items-center gap-1.5 rounded-full bg-[#1E856F] px-3 py-1 text-[11px] font-bold whitespace-nowrap text-white shadow-xs sm:px-3.5 sm:text-xs">
            <span aria-hidden="true" className="size-2 rounded-full bg-white" />
            CB2 Registration
          </span>
        </div>

        {/* Right: Refresh dates or Passport shortcut */}
        <div className="order-2 flex items-center gap-2 sm:order-3">
          {showRefresh && onRefresh ? (
            <button
              type="button"
              onClick={onRefresh}
              disabled={refreshing}
              className="tap-target inline-flex items-center gap-1.5 rounded-xl border border-white/25 bg-white/10 px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-white/20 disabled:opacity-55 sm:gap-2 sm:px-3.5 sm:text-sm"
            >
              <span className="sm:hidden">
                {refreshing ? "Refreshing…" : "Refresh"}
              </span>
              <span className="hidden sm:inline">
                {refreshing ? "Refreshing…" : "Refresh dates"}
              </span>
              <RefreshIcon
                className={`size-3.5 ${refreshing ? "animate-spin" : ""}`}
              />
            </button>
          ) : (
            <Link
              to="/passport"
              className="tap-target inline-flex items-center rounded-xl border border-white/25 bg-white/10 px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-white/20 sm:px-3.5 sm:text-sm"
            >
              My Passport
            </Link>
          )}
        </div>
      </div>
    </header>
  );
}

function SessionSummaryBox({
  title,
  startsAt,
  endsAt,
  venue,
  statusLabel,
  tone = "green",
}: {
  title: string;
  startsAt: string;
  endsAt: string;
  venue: string;
  statusLabel: string;
  tone?: "green" | "amber" | "teal";
}) {
  const badgeClass =
    tone === "amber"
      ? "border-cu-amber/35 bg-cu-amber-tint text-cu-amber"
      : tone === "teal"
        ? "border-cu-teal-edge bg-cu-teal-tint text-cu-teal-ink"
        : "border-[#BFE3D6] bg-[#E8F6F1] text-[#156955]";

  const slot = getSessionSlotMeta(startsAt);

  return (
    <div className="rounded-2xl border border-[#DCE4E2] bg-[#FAF7F0] p-5">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <span className="inline-flex items-center gap-1.5 rounded-full bg-[#FEF3C7] px-2.5 py-0.5 text-[11px] font-bold uppercase tracking-[0.04em] text-[#8A5300]">
            <SunSlotIcon period={slot.period} />
            {slot.badge}
          </span>
          <p className="mt-2 text-lg font-extrabold text-[#0F2C27]">{title}</p>
        </div>
        <span
          className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-bold ${badgeClass}`}
        >
          {statusLabel}
        </span>
      </div>
      <div className="mt-3.5 flex flex-wrap items-center gap-x-5 gap-y-2 border-t border-[#E8E2D4] pt-3 text-sm text-slate-700">
        <span className="inline-flex items-center gap-1.5">
          <CalendarIcon className="size-4 text-slate-500" />
          <strong className="font-semibold text-[#0F2C27]">Date:</strong>{" "}
          {formatLongDate(startsAt)}
        </span>
        <span className="inline-flex items-center gap-1.5">
          <StopwatchIcon className="size-4 text-slate-500" />
          <strong className="font-semibold text-[#0F2C27]">Time:</strong>{" "}
          {formatTimeRange(startsAt, endsAt)}
        </span>
        <span className="inline-flex items-center gap-1.5">
          <MapPinIcon className="size-4 text-slate-500" />
          <strong className="font-semibold text-[#0F2C27]">Venue:</strong>{" "}
          {venue}
        </span>
      </div>
    </div>
  );
}

export default function CB2Register() {
  const queryClient = useQueryClient();
  const [searchParams] = useSearchParams();
  const eventIdParam = searchParams.get("event_id");
  const parsedEventId =
    eventIdParam && /^\d+$/.test(eventIdParam) ? Number(eventIdParam) : null;

  const [hasToken, setHasToken] = useState<boolean>(() =>
    Boolean(getPassportToken()),
  );

  // Step 1: Passport verification state
  const [phone, setPhone] = useState("");
  const [nricLast4, setNricLast4] = useState("");
  const [unlockBusy, setUnlockBusy] = useState(false);
  const [unlockError, setUnlockError] = useState<string | null>(null);

  // Step 2: Session selection & submission state
  const [selectedEventId, setSelectedEventId] = useState<number | null>(null);
  const [submitBusy, setSubmitBusy] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [confirmed, setConfirmed] = useState<{
    enrollment: CB2EnrollmentSummary;
    message: string;
    preferredName: string;
  } | null>(null);

  const previewEventQuery = useQuery({
    queryKey: ["public-event", parsedEventId],
    queryFn: () =>
      passportGet<PublicEventInfo>(`/api/passport/events/${parsedEventId}`),
    enabled: parsedEventId !== null,
    retry: false,
  });

  const statusQuery = useQuery({
    queryKey: ["passport-cb2-status"],
    queryFn: async () => {
      try {
        return await passportGet<CB2Eligibility>("/api/passport/cb2/status");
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

  const previewEvent =
    parsedEventId !== null &&
    previewEventQuery.data?.module_code?.toUpperCase() === "CB2"
      ? previewEventQuery.data
      : null;

  const eligibility = hasToken ? (statusQuery.data ?? null) : null;
  const loadingStatus = hasToken && statusQuery.isLoading;
  const refreshingStatus =
    hasToken && statusQuery.isFetching && !statusQuery.isLoading;

  const sessions = eligibility?.sessions ?? [];
  const openSessions = sessions.filter((s) => !s.is_full);
  const hasOpenSessions = openSessions.length > 0;
  const linkedSession =
    parsedEventId !== null
      ? (sessions.find((s) => s.id === parsedEventId) ?? null)
      : null;
  const linkedSessionMatched = linkedSession !== null;
  const linkedSessionFull = Boolean(linkedSession?.is_full);

  // Only allow selecting open (non-full) sessions
  const effectiveSelectedId: number | null = (() => {
    if (
      selectedEventId !== null &&
      openSessions.some((s) => s.id === selectedEventId)
    ) {
      return selectedEventId;
    }
    if (linkedSession && !linkedSession.is_full) {
      return linkedSession.id;
    }
    if (openSessions.length > 0) {
      return openSessions[0].id;
    }
    return null;
  })();

  const selectedSession: CB2SessionOption | null =
    openSessions.find((s) => s.id === effectiveSelectedId) ?? null;

  function handleSwitchPerson() {
    setPassportToken(null);
    queryClient.removeQueries({ queryKey: ["passport-me"] });
    queryClient.removeQueries({ queryKey: ["passport-cb2-status"] });
    setHasToken(false);
    setPhone("");
    setNricLast4("");
    setUnlockError(null);
    setSelectedEventId(null);
    setSubmitError(null);
    setConfirmed(null);
  }

  async function handleUnlock(event: React.FormEvent) {
    event.preventDefault();
    setUnlockError(null);

    if (!phone.trim()) {
      setUnlockError("Please enter your registered Singapore mobile number.");
      return;
    }
    const cleanedNric = nricLast4.trim().toUpperCase().replace(/\s+/g, "");
    if (!/^\d{3}[A-Z]$/.test(cleanedNric)) {
      setUnlockError(
        "Please enter the last 4 characters (3 digits and letter) of your NRIC/FIN (e.g. 123A).",
      );
      return;
    }

    setUnlockBusy(true);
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
      setUnlockError((err as Error).message);
    } finally {
      setUnlockBusy(false);
    }
  }

  async function handleRegister(event?: React.FormEvent) {
    event?.preventDefault();
    setSubmitError(null);

    if (!effectiveSelectedId) {
      setSubmitError("Please select a CB2 session before confirming.");
      window.scrollTo({ top: 0, behavior: "smooth" });
      return;
    }

    setSubmitBusy(true);
    try {
      const res = await passportPost<CB2RegisterResponse>(
        "/api/passport/cb2/register",
        {
          event_id: effectiveSelectedId,
        },
      );
      queryClient.setQueryData(["passport-me"], res.passport);
      await queryClient
        .invalidateQueries({ queryKey: ["passport-cb2-status"] })
        .catch(() => undefined);
      setConfirmed({
        enrollment: res.enrollment,
        message: res.message,
        preferredName: res.passport.preferred_name,
      });
      window.scrollTo({ top: 0, behavior: "smooth" });
    } catch (err) {
      setSubmitError(
        (err as Error).message ||
          "We couldn't complete your CB2 registration just now. Please try again.",
      );
      if (
        err instanceof ApiError &&
        (err.status === 409 || err.status === 403)
      ) {
        void statusQuery.refetch();
      }
      window.scrollTo({ top: 0, behavior: "smooth" });
    } finally {
      setSubmitBusy(false);
    }
  }

  if (loadingStatus) {
    return (
      <div className="min-h-screen bg-[#E7EFEF]">
        <CB2TopBar cb1Verified={false} />
        <main className="mx-auto max-w-4xl px-4 py-12">
          <Spinner label="Checking your CB2 eligibility" />
        </main>
      </div>
    );
  }

  // -------------------------------------------------------------------------
  // CONFIRMATION SCREEN (after successful booking / waitlist)
  // -------------------------------------------------------------------------
  if (confirmed) {
    const firstName = getFirstName(confirmed.preferredName);
    const isWaitlisted = confirmed.enrollment.waitlisted;

    return (
      <div className="flex min-h-screen flex-col bg-[#E7EFEF]">
        <CB2TopBar cb1Verified={true} />
        <main className="mx-auto w-full max-w-3xl flex-1 px-4 py-8 sm:px-6 sm:py-10">
          <section className="overflow-hidden rounded-2xl border border-[#D8E2E0] bg-white shadow-[0_8px_30px_rgba(5,53,49,0.08)]">
            <div
              aria-hidden="true"
              className={`h-2 w-full ${isWaitlisted ? "bg-amber-400" : "bg-[#1E856F]"}`}
            />
            <div className="space-y-6 p-6 sm:p-9">
              <div>
                <span
                  className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-bold uppercase tracking-[0.06em] ${
                    isWaitlisted
                      ? "border-cu-amber/35 bg-cu-amber-tint text-cu-amber"
                      : "border-[#BFE3D6] bg-[#E8F6F1] text-[#156955]"
                  }`}
                >
                  {isWaitlisted ? (
                    <CalendarIcon className="size-3.5" />
                  ) : (
                    <CheckCircleIcon className="size-3.5" />
                  )}
                  {isWaitlisted ? "Added to CB2 Waitlist" : "CB2 Seat Confirmed"}
                </span>
                <h1 className="mt-3 text-[1.75rem] font-extrabold leading-tight tracking-[-0.02em] text-[#0B3B31] sm:text-[2rem]">
                  {isWaitlisted
                    ? `You're on the waitlist, ${firstName}!`
                    : `See you at CB2, ${firstName}!`}
                </h1>
                <p className="mt-1.5 text-base leading-relaxed text-slate-600">
                  {confirmed.message}
                </p>
              </div>

              <SessionSummaryBox
                title={confirmed.enrollment.title}
                startsAt={confirmed.enrollment.starts_at}
                endsAt={confirmed.enrollment.ends_at}
                venue={confirmed.enrollment.venue}
                statusLabel={isWaitlisted ? "Waitlisted" : "Seat Booked"}
                tone={isWaitlisted ? "amber" : "green"}
              />

              <div className="rounded-xl border border-[#CBE4DD] bg-[#EFF8F5] p-4 text-sm leading-relaxed text-[#0F2C27]">
                <p className="font-bold text-[#156955]">What happens next</p>
                <p className="mt-1 text-slate-600">
                  {isWaitlisted
                    ? "If a seat opens up for this CB2 workshop, our Kopinity coordinator will contact you via WhatsApp or phone."
                    : "Your CB2 booking now appears in your Kopinity Passport. We'll also send you a reminder ahead of the session."}
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-3 pt-1">
                <Link
                  to="/passport"
                  className="tap-target inline-flex items-center justify-center gap-2 rounded-xl bg-[#0B3B31] px-6 py-3.5 text-[15px] font-bold text-white shadow-sm transition hover:bg-[#082C24]"
                >
                  Open My Kopinity Passport
                  <ArrowRightIcon className="size-4" />
                </Link>
                <button
                  type="button"
                  onClick={handleSwitchPerson}
                  className="tap-target inline-flex items-center justify-center rounded-xl border border-[#CBD8D5] bg-white px-5 py-3 text-sm font-bold text-[#0F2C27] transition hover:bg-[#F3F8F7]"
                >
                  Register another person
                </button>
              </div>
            </div>
          </section>
        </main>
      </div>
    );
  }

  // -------------------------------------------------------------------------
  // STEP 1: PASSPORT VERIFICATION GATE (with clear unregistered handling)
  // -------------------------------------------------------------------------
  if (!hasToken || !eligibility) {
    if (hasToken && statusQuery.error) {
      return (
        <div className="flex min-h-screen flex-col bg-[#E7EFEF]">
          <CB2TopBar cb1Verified={false} />
          <main className="mx-auto w-full max-w-lg flex-1 px-4 py-10">
            <section className="space-y-4 rounded-2xl border border-[#D8E2E0] bg-white p-6 shadow-[0_8px_30px_rgba(5,53,49,0.08)]">
              <Banner tone="red">
                {(statusQuery.error as Error).message ||
                  "We couldn't check your CB2 eligibility right now."}
              </Banner>
              <div className="flex flex-wrap gap-2.5">
                <Button onClick={() => void statusQuery.refetch()}>
                  Try again
                </Button>
                <Button variant="ghost" onClick={handleSwitchPerson}>
                  Switch person
                </Button>
              </div>
            </section>
          </main>
        </div>
      );
    }

    return (
      <div className="flex min-h-screen flex-col bg-[#E7EFEF]">
        <CB2TopBar cb1Verified={false} />
        <main className="mx-auto w-full max-w-[500px] flex-1 px-4 py-8 sm:px-6 sm:py-12">
          <section className="overflow-hidden rounded-2xl border border-[#D8E2E0] bg-white shadow-[0_12px_36px_rgba(5,53,49,0.09)]">
            <div className="relative overflow-hidden border-b border-[#E9E4D8] bg-[#FAF7F0] px-6 py-5 sm:px-8">
              <div className="relative z-10 max-w-[70%]">
                <p className="text-[11px] font-extrabold uppercase tracking-[0.1em] text-[#8A5300]">
                  CB2 · Crema Commander
                </p>
                <h1 className="mt-1 text-[1.625rem] font-extrabold leading-tight tracking-[-0.02em] text-[#0B3B31]">
                  Register for CB2
                </h1>
                <p className="mt-1.5 text-sm leading-relaxed text-slate-600">
                  Exclusively for registered Kopinity members who have completed{" "}
                  <strong className="text-[#0F2C27]">CB1</strong>.
                </p>
              </div>
              <div className="pointer-events-none absolute -right-4 top-0 bottom-0 w-36 opacity-90 sm:w-44">
                <LatteArtIllustration />
              </div>
            </div>

            <div className="p-6 sm:p-8">
              {previewEvent && (
                <div className="mb-5 rounded-xl border border-[#CBE4DD] bg-[#EFF8F5] px-4 py-3 text-xs text-[#0F2C27]">
                  <p className="font-bold uppercase tracking-[0.05em] text-[#156955]">
                    Invited CB2 Session
                  </p>
                  <p className="mt-1 text-sm font-bold text-[#0F2C27]">
                    {previewEvent.title}
                  </p>
                  <p className="mt-0.5 text-slate-600">
                    {formatLongDate(previewEvent.starts_at)} ·{" "}
                    {formatTimeRange(previewEvent.starts_at, previewEvent.ends_at)}
                  </p>
                  <p className="text-slate-600">{previewEvent.venue}</p>
                </div>
              )}

              <form onSubmit={handleUnlock} noValidate className="space-y-4">
                {unlockError && <Banner tone="red">{unlockError}</Banner>}

                <Field label="Registered mobile number" required>
                  <input
                    className={formInputClass}
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                    required
                    inputMode="tel"
                    autoComplete="tel"
                    placeholder="e.g. 9123 4567"
                  />
                </Field>

                <Field
                  label="Last 4 characters of NRIC (3 digits & letter)"
                  required
                  hint="Do not enter your full NRIC."
                >
                  <input
                    className={`${formInputClass} uppercase`}
                    value={nricLast4}
                    onChange={(e) => setNricLast4(e.target.value.toUpperCase())}
                    required
                    maxLength={4}
                    placeholder="e.g. 123A"
                  />
                </Field>

                <button
                  type="submit"
                  disabled={unlockBusy}
                  className="tap-target mt-2 inline-flex w-full items-center justify-center gap-2 rounded-xl bg-[#0B3B31] px-6 py-3.5 text-base font-bold text-white shadow-sm transition hover:bg-[#082C24] disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {unlockBusy ? "Checking eligibility…" : "Verify & Continue"}
                  <ArrowRightIcon className="size-4" />
                </button>
              </form>

              <p className="mt-6 border-t border-cu-line pt-4 text-xs leading-relaxed text-slate-600">
                Not registered in Kopinity yet?{" "}
                <Link
                  to="/register"
                  className="font-bold text-[#156955] underline underline-offset-4 hover:text-[#0B3B31]"
                >
                  Complete Event Registration first →
                </Link>
              </p>
            </div>
          </section>
        </main>
      </div>
    );
  }

  // -------------------------------------------------------------------------
  // STEP 2: VERIFIED MEMBER — ELIGIBILITY RESULT & CB2 SESSION PICKER
  // -------------------------------------------------------------------------
  const firstName = getFirstName(eligibility.preferred_name);
  const selectedSlot = selectedSession
    ? getSessionSlotMeta(selectedSession.starts_at)
    : null;
  const showStickyFooter =
    eligibility.eligibility_state === "eligible" && hasOpenSessions;

  return (
    <div className="flex min-h-screen flex-col bg-[#E7EFEF]">
      <CB2TopBar
        cb1Verified={eligibility.cb1_completed}
        cb1Pending={eligibility.cb1_pending}
        showRefresh={eligibility.eligibility_state === "eligible"}
        refreshing={refreshingStatus}
        onRefresh={() => void statusQuery.refetch()}
      />

      <main
        id="public-main"
        className={`mx-auto w-full max-w-[920px] flex-1 px-3 pt-4 sm:px-6 sm:pt-8 ${
          showStickyFooter ? "pb-8 sm:pb-10" : "pb-14 sm:pb-16"
        }`}
      >
        {/* STATE A: CB1 NOT COMPLETED */}
        {eligibility.eligibility_state === "cb1_incomplete" && (
          <section className="rounded-2xl border border-[#D8E2E0] bg-white p-6 shadow-[0_8px_30px_rgba(5,53,49,0.08)] sm:p-9">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E8EEEC] pb-4 text-xs text-slate-600">
              <span>
                Signed in as{" "}
                <strong className="text-[#0F2C27]">
                  {eligibility.preferred_name}
                </strong>{" "}
                ({eligibility.member_code} · {eligibility.phone_masked})
              </span>
              <button
                type="button"
                onClick={handleSwitchPerson}
                className="font-bold text-[#156955] hover:underline"
              >
                Switch person
              </button>
            </div>

            <div className="mt-6 flex items-start gap-4">
              <div className="flex size-12 shrink-0 items-center justify-center rounded-2xl bg-cu-amber-tint text-cu-amber">
                {eligibility.cb1_pending ? (
                  <StampIcon className="size-6" />
                ) : (
                  <AlertTriangleIcon className="size-6" />
                )}
              </div>
              <div>
                <p className="text-xs font-bold uppercase tracking-[0.06em] text-cu-amber">
                  {eligibility.cb1_pending
                    ? "CB1 Approval Pending"
                    : "CB1 Prerequisite Required"}
                </p>
                <h1 className="mt-1 text-[1.625rem] font-extrabold leading-tight text-[#0B3B31]">
                  {eligibility.cb1_pending
                    ? `Almost ready for CB2, ${firstName}!`
                    : "Complete CB1 before applying for CB2"}
                </h1>
                <p className="mt-2 text-base leading-relaxed text-slate-600">
                  {eligibility.message}
                </p>
              </div>
            </div>

            <div className="mt-6 grid grid-cols-1 gap-3.5 sm:grid-cols-2">
              <div className="rounded-2xl border border-amber-300 bg-[#FFFBF0] p-4">
                <p className="text-xs font-bold uppercase tracking-[0.05em] text-[#8A5300]">
                  Step 1 · Required
                </p>
                <p className="mt-1 text-base font-bold text-[#0F2C27]">
                  CB1 — Brew Techniques
                </p>
                <p className="mt-0.5 text-xs font-semibold text-cu-amber">
                  {eligibility.cb1_pending
                    ? "Attended · Awaiting trainer sign-off"
                    : "Not stamped yet"}
                </p>
              </div>
              <div className="rounded-2xl border border-dashed border-[#CBD8D5] bg-[#F8FAFA] p-4">
                <p className="text-xs font-bold uppercase tracking-[0.05em] text-slate-500">
                  Step 2 · Unlocks Next
                </p>
                <p className="mt-1 text-base font-bold text-[#0F2C27]">
                  CB2 — Espresso Techniques
                </p>
                <p className="mt-0.5 text-xs text-slate-500">
                  Opens automatically once CB1 is approved
                </p>
              </div>
            </div>

            <div className="mt-5 rounded-xl border border-[#E8E2D4] bg-[#FAF7F0] p-4 text-sm leading-relaxed text-slate-700">
              <strong className="text-[#0F2C27]">Already attended CB1?</strong>{" "}
              {eligibility.cb1_pending
                ? "No further action is needed — once your trainer signs off your CB1 stamp (or after you complete the CB1 venue check-in QR), come back to this link to pick your CB2 date."
                : "Scan the CB1 end-of-class check-in QR code from your workshop, or message our Kopinity coordinator on WhatsApp so we can verify your CB1 completion."}
            </div>

            <div className="mt-6 flex flex-wrap gap-3">
              <Link
                to="/passport"
                className="tap-target inline-flex items-center justify-center gap-2 rounded-xl bg-[#0B3B31] px-6 py-3.5 text-[15px] font-bold text-white shadow-sm transition hover:bg-[#082C24]"
              >
                Open My Kopinity Passport
                <ArrowRightIcon className="size-4" />
              </Link>
              <button
                type="button"
                onClick={handleSwitchPerson}
                className="tap-target inline-flex items-center justify-center rounded-xl border border-[#CBD8D5] bg-white px-5 py-3 text-sm font-bold text-[#0F2C27] transition hover:bg-[#F3F8F7]"
              >
                Not {firstName}? Switch person
              </button>
            </div>
          </section>
        )}

        {/* STATE B: ALREADY COMPLETED CB2 */}
        {eligibility.eligibility_state === "already_completed" && (
          <section className="rounded-2xl border border-[#D8E2E0] bg-white p-6 shadow-[0_8px_30px_rgba(5,53,49,0.08)] sm:p-9">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E8EEEC] pb-4 text-xs text-slate-600">
              <span>
                Signed in as{" "}
                <strong className="text-[#0F2C27]">
                  {eligibility.preferred_name}
                </strong>{" "}
                ({eligibility.member_code})
              </span>
              <button
                type="button"
                onClick={handleSwitchPerson}
                className="font-bold text-[#156955] hover:underline"
              >
                Switch person
              </button>
            </div>

            <div className="mt-6 flex items-start gap-4">
              <div className="flex size-12 shrink-0 items-center justify-center rounded-2xl bg-[#E8F6F1] text-[#156955]">
                <CheckCircleIcon className="size-6" />
              </div>
              <div>
                <p className="text-xs font-bold uppercase tracking-[0.06em] text-[#156955]">
                  {eligibility.cb2_completed
                    ? "CB2 Stamp Earned"
                    : "CB2 Sign-Off Pending"}
                </p>
                <h1 className="mt-1 text-[1.625rem] font-extrabold leading-tight text-[#0B3B31]">
                  You&apos;ve already completed CB2, {firstName}!
                </h1>
                <p className="mt-2 text-base leading-relaxed text-slate-600">
                  {eligibility.message}
                </p>
              </div>
            </div>

            <div className="mt-6 flex flex-wrap gap-3">
              <Link
                to="/passport"
                className="tap-target inline-flex items-center justify-center gap-2 rounded-xl bg-[#0B3B31] px-6 py-3.5 text-[15px] font-bold text-white shadow-sm transition hover:bg-[#082C24]"
              >
                Open My Kopinity Passport
                <ArrowRightIcon className="size-4" />
              </Link>
              <button
                type="button"
                onClick={handleSwitchPerson}
                className="tap-target inline-flex items-center justify-center rounded-xl border border-[#CBD8D5] bg-white px-5 py-3 text-sm font-bold text-[#0F2C27] transition hover:bg-[#F3F8F7]"
              >
                Switch person
              </button>
            </div>
          </section>
        )}

        {/* STATE C: ALREADY ENROLLED / WAITLISTED */}
        {eligibility.eligibility_state === "already_enrolled" &&
          eligibility.active_enrollment && (
            <section className="space-y-6 rounded-2xl border border-[#D8E2E0] bg-white p-6 shadow-[0_8px_30px_rgba(5,53,49,0.08)] sm:p-9">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E8EEEC] pb-4 text-xs text-slate-600">
                <span>
                  Signed in as{" "}
                  <strong className="text-[#0F2C27]">
                    {eligibility.preferred_name}
                  </strong>{" "}
                  ({eligibility.member_code})
                </span>
                <button
                  type="button"
                  onClick={handleSwitchPerson}
                  className="font-bold text-[#156955] hover:underline"
                >
                  Switch person
                </button>
              </div>

              <div className="flex items-start gap-4">
                <div
                  className={`flex size-12 shrink-0 items-center justify-center rounded-2xl ${
                    eligibility.active_enrollment.waitlisted
                      ? "bg-cu-amber-tint text-cu-amber"
                      : "bg-[#E8F6F1] text-[#156955]"
                  }`}
                >
                  {eligibility.active_enrollment.waitlisted ? (
                    <CalendarIcon className="size-6" />
                  ) : (
                    <CheckCircleIcon className="size-6" />
                  )}
                </div>
                <div>
                  <p
                    className={`text-xs font-bold uppercase tracking-[0.06em] ${
                      eligibility.active_enrollment.waitlisted
                        ? "text-cu-amber"
                        : "text-[#156955]"
                    }`}
                  >
                    {eligibility.active_enrollment.waitlisted
                      ? "On CB2 Waitlist"
                      : "CB2 Seat Booked"}
                  </p>
                  <h1 className="mt-1 text-[1.625rem] font-extrabold leading-tight text-[#0B3B31]">
                    {eligibility.active_enrollment.waitlisted
                      ? `You're on the CB2 waitlist, ${firstName}`
                      : `You're already registered for CB2, ${firstName}!`}
                  </h1>
                  <p className="mt-1.5 text-base text-slate-600">
                    {eligibility.message}
                  </p>
                </div>
              </div>

              <SessionSummaryBox
                title={eligibility.active_enrollment.title}
                startsAt={eligibility.active_enrollment.starts_at}
                endsAt={eligibility.active_enrollment.ends_at}
                venue={eligibility.active_enrollment.venue}
                statusLabel={
                  eligibility.active_enrollment.waitlisted
                    ? "Waitlisted"
                    : "Seat Booked"
                }
                tone={
                  eligibility.active_enrollment.waitlisted ? "amber" : "green"
                }
              />

              <p className="text-sm leading-relaxed text-slate-600">
                Need to change your session date? Please reach out to our
                Kopinity coordinator on WhatsApp and we&apos;ll be happy to
                help.
              </p>

              <div className="flex flex-wrap gap-3">
                <Link
                  to="/passport"
                  className="tap-target inline-flex items-center justify-center gap-2 rounded-xl bg-[#0B3B31] px-6 py-3.5 text-[15px] font-bold text-white shadow-sm transition hover:bg-[#082C24]"
                >
                  Open My Kopinity Passport
                  <ArrowRightIcon className="size-4" />
                </Link>
                <button
                  type="button"
                  onClick={handleSwitchPerson}
                  className="tap-target inline-flex items-center justify-center rounded-xl border border-[#CBD8D5] bg-white px-5 py-3 text-sm font-bold text-[#0F2C27] transition hover:bg-[#F3F8F7]"
                >
                  Switch person
                </button>
              </div>
            </section>
          )}

        {/* STATE D: ELIGIBLE — PHONE-FIRST CB2 SESSION PICKER */}
        {eligibility.eligibility_state === "eligible" && (
          <section className="rounded-2xl border-[1.5px] border-[#BACBC8] bg-white p-4 shadow-[0_8px_30px_rgba(5,53,49,0.08)] sm:p-9">
            {/* Header */}
            <div>
              <h1 className="text-[1.5rem] font-extrabold leading-tight tracking-[-0.02em] text-[#0B3B31] sm:text-[2rem]">
                Choose Your CB2 Session
              </h1>
              <p className="mt-1 text-sm leading-snug text-slate-600 sm:text-[15px]">
                Hands-on espresso extraction, milk texturing, and café
                consistency.
              </p>
            </div>

            {/* Unified Warm Crema Commander Container (banner + session picker) */}
            <div className="mt-4 overflow-hidden rounded-2xl border-[1.5px] border-[#C9BEA8] bg-[#FAF7F0] shadow-[0_2px_8px_rgba(26,38,36,0.05)] sm:mt-6">
              {/* Top illustrated header inside Crema Commander container */}
              <div className="relative overflow-hidden">
                <div className="relative z-10 py-4 pl-4 pr-28 sm:max-w-[74%] sm:px-6 sm:py-5">
                  <h2 className="text-base font-extrabold uppercase tracking-[-0.01em] text-[#1A2624] sm:text-xl">
                    CREMA COMMANDER
                  </h2>
                  <p className="mt-1 text-sm leading-snug text-slate-600 sm:text-[15px]">
                    Take Command of the Espresso Machine and the Café Bar.
                  </p>
                </div>

                {/* Right-side warm latte art illustration */}
                <div className="pointer-events-none absolute inset-y-0 right-0 w-28 sm:w-[210px]">
                  <LatteArtIllustration />
                </div>
              </div>

              {/* Session selection nested inside the Crema Commander container */}
              <div className="border-t border-[#D6CCB8] p-4 sm:p-6">
                {sessions.length === 0 ? (
                  <div className="space-y-4">
                    <div className="rounded-2xl border border-dashed border-[#D8CFBE] bg-white/80 p-5 text-center sm:p-6">
                      <div className="mx-auto flex size-12 items-center justify-center rounded-2xl bg-[#E8F6F1] text-[#156955]">
                        <CalendarIcon className="size-6" />
                      </div>
                      <h3 className="mt-3 text-lg font-bold text-[#0F2C27]">
                        No upcoming CB2 dates are open yet
                      </h3>
                      <p className="mx-auto mt-1.5 max-w-md text-sm leading-relaxed text-slate-600">
                        Great news — your CB1 completion is verified and
                        you&apos;re eligible for CB2! Our team is scheduling the
                        next CB2 sessions and will notify you on WhatsApp as
                        soon as dates open.
                      </p>
                    </div>
                    <div className="flex flex-col gap-2.5 sm:flex-row">
                      <Link
                        to="/passport"
                        className="tap-target inline-flex items-center justify-center gap-2 rounded-xl bg-[#0B3B31] px-6 py-3.5 text-[15px] font-bold text-white shadow-sm transition hover:bg-[#082C24]"
                      >
                        Open My Kopinity Passport
                        <ArrowRightIcon className="size-4" />
                      </Link>
                      <button
                        type="button"
                        onClick={() => void statusQuery.refetch()}
                        disabled={refreshingStatus}
                        className="tap-target inline-flex items-center justify-center rounded-xl border border-[#CBD8D5] bg-white px-5 py-3 text-sm font-bold text-[#0F2C27] transition hover:bg-[#F3F8F7] disabled:opacity-50"
                      >
                        Check again
                      </button>
                    </div>
                  </div>
                ) : (
                  <form
                    id="cb2-session-form"
                    onSubmit={handleRegister}
                    noValidate
                    className="space-y-4"
                  >
                    {submitError && <Banner tone="red">{submitError}</Banner>}

                    {parsedEventId !== null && !linkedSessionMatched && (
                      <Banner tone="amber">
                        The linked CB2 session is no longer open for booking.
                        {hasOpenSessions
                          ? " Please pick one of the available CB2 sessions below."
                          : " All upcoming CB2 sessions are currently full."}
                      </Banner>
                    )}

                    {parsedEventId !== null &&
                      linkedSessionFull &&
                      hasOpenSessions && (
                        <Banner tone="amber">
                          The linked CB2 session is now full. Please select
                          another available session below.
                        </Banner>
                      )}

                    {!hasOpenSessions && (
                      <Banner tone="amber">
                        All upcoming CB2 sessions are currently full. We&apos;ll
                        notify you on WhatsApp as soon as new slots open.
                      </Banner>
                    )}

                    <fieldset>
                      <legend className="text-base font-bold text-[#0F2C27] sm:text-[17px]">
                        Select Your Session Time
                      </legend>
                      <p className="mt-0.5 text-xs leading-relaxed text-slate-600 sm:text-sm">
                        {hasOpenSessions
                          ? "Tap an available session below to book your slot."
                          : "These sessions are currently full and unavailable for booking."}
                      </p>

                      <div className="mt-3.5 grid grid-cols-1 gap-3 sm:mt-4 sm:grid-cols-2 sm:gap-4">
                        {sessions.map((session) => {
                          const isFull = session.is_full;
                          const isSelected =
                            !isFull && effectiveSelectedId === session.id;
                          const isLinked = parsedEventId === session.id;
                          const isLowSlots =
                            !isFull && session.seats_available <= 2;
                          const slot = getSessionSlotMeta(session.starts_at);

                          return (
                            <label
                              key={session.id}
                              aria-disabled={isFull}
                              className={`tap-target group flex items-start gap-3 rounded-2xl p-4 transition-all duration-150 sm:gap-3.5 sm:p-5 ${
                                isFull
                                  ? "cursor-not-allowed border-[1.5px] border-[#D6CEC0] bg-[#F2EFE8]/85 opacity-75"
                                  : isSelected
                                    ? "cursor-pointer border-2 border-[#1B7A68] bg-[#EEF8F5] shadow-[0_4px_16px_rgba(27,122,104,0.12)] active:scale-[0.99] focus-within:ring-4 focus-within:ring-[#1E856F]/25"
                                    : "cursor-pointer border-[1.5px] border-[#CBBFA9] bg-white shadow-[0_1px_3px_rgba(26,38,36,0.05)] hover:border-[#1B7A68]/70 hover:bg-[#F8FCFB] active:scale-[0.99] focus-within:ring-4 focus-within:ring-[#1E856F]/25"
                              }`}
                            >
                              <input
                                type="radio"
                                name="cb2_session"
                                value={session.id}
                                checked={isSelected}
                                disabled={isFull}
                                onChange={() => {
                                  if (isFull) return;
                                  setSelectedEventId(session.id);
                                  setSubmitError(null);
                                }}
                                className="sr-only"
                              />

                              {/* Custom radio indicator */}
                              <span
                                aria-hidden="true"
                                className={`mt-0.5 flex size-6 shrink-0 items-center justify-center rounded-full transition ${
                                  isFull
                                    ? "border-[1.75px] border-slate-300 bg-slate-200/70 text-slate-400"
                                    : isSelected
                                      ? "bg-[#0B3B31] text-white"
                                      : "border-[1.75px] border-slate-400 bg-white group-hover:border-[#1B7A68]"
                                }`}
                              >
                                {isSelected && (
                                  <SmallCheckIcon className="size-3.5" />
                                )}
                              </span>

                              <div className="min-w-0 flex-1">
                                {/* Slot + Selected / Unavailable badge row */}
                                <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
                                  <span
                                    className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-extrabold uppercase tracking-[0.04em] ${
                                      isFull
                                        ? "bg-slate-200/80 text-slate-500"
                                        : "bg-[#FEF3C7] text-[#8A5300]"
                                    }`}
                                  >
                                    <SunSlotIcon
                                      period={slot.period}
                                      className={`size-3.5 ${
                                        isFull
                                          ? "text-slate-400"
                                          : "text-[#D97706]"
                                      }`}
                                    />
                                    {slot.badge}
                                  </span>

                                  {isFull ? (
                                    <span className="inline-flex items-center gap-1 rounded-full border border-cu-red/30 bg-cu-red-tint px-2.5 py-0.5 text-[11px] font-extrabold uppercase tracking-[0.04em] text-cu-red">
                                      Unavailable
                                    </span>
                                  ) : isSelected ? (
                                    <span className="inline-flex items-center gap-1 rounded-full bg-[#1E856F] px-2.5 py-0.5 text-[11px] font-extrabold uppercase tracking-[0.04em] text-white">
                                      <SmallCheckIcon className="size-3" />
                                      SELECTED
                                    </span>
                                  ) : isLinked ? (
                                    <span className="rounded-full border border-[#1E856F]/35 bg-white px-2.5 py-0.5 text-[11px] font-bold text-[#156955]">
                                      Invited
                                    </span>
                                  ) : null}
                                </div>

                                {/* Bold Time Range */}
                                <p
                                  className={`mt-2 text-[1.125rem] font-extrabold tracking-[-0.015em] sm:mt-2.5 sm:text-[1.25rem] ${
                                    isFull
                                      ? "text-slate-500 line-through decoration-slate-400/70"
                                      : "text-[#0F2C27]"
                                  }`}
                                >
                                  {formatTimeRange(
                                    session.starts_at,
                                    session.ends_at,
                                  )}
                                </p>

                                {/* Remaining slots pill */}
                                <div className="mt-2">
                                  {isFull ? (
                                    <span className="inline-flex items-center gap-1.5 rounded-full border border-slate-300 bg-slate-200/70 px-2.5 py-0.5 text-xs font-semibold text-slate-600">
                                      <span
                                        aria-hidden="true"
                                        className="size-2 rounded-full bg-slate-400"
                                      />
                                      Full · 0 slots left
                                    </span>
                                  ) : (
                                    <span
                                      className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-semibold tabular-nums ${
                                        isLowSlots
                                          ? "border-cu-amber/35 bg-cu-amber-tint text-cu-amber"
                                          : "border-[#BFE3D6] bg-[#E8F6F1] text-[#156955]"
                                      }`}
                                    >
                                      <span
                                        aria-hidden="true"
                                        className={`size-2 rounded-full ${
                                          isLowSlots
                                            ? "bg-cu-amber"
                                            : "bg-[#1E856F]"
                                        }`}
                                      />
                                      {session.seats_available}{" "}
                                      {session.seats_available === 1
                                        ? "slot"
                                        : "slots"}{" "}
                                      left
                                    </span>
                                  )}
                                </div>

                                {/* Date & Venue inside selection box */}
                                <div className="mt-3 space-y-1.5 border-t border-[#D2DFDC] pt-2.5 text-sm text-slate-700">
                                  <div
                                    className={`flex items-center gap-2 font-semibold ${
                                      isFull
                                        ? "text-slate-500"
                                        : "text-[#0F2C27]"
                                    }`}
                                  >
                                    <CalendarIcon
                                      className={`size-4 ${
                                        isFull
                                          ? "text-slate-400"
                                          : "text-[#156955]"
                                      }`}
                                    />
                                    <span>
                                      {formatLongDate(session.starts_at)}
                                    </span>
                                  </div>
                                  <div
                                    className={`flex items-center gap-2 text-xs font-medium sm:text-[13px] ${
                                      isFull
                                        ? "text-slate-500"
                                        : "text-slate-600"
                                    }`}
                                  >
                                    <MapPinIcon className="size-4 text-slate-400" />
                                    <span>{session.venue}</span>
                                  </div>
                                </div>
                              </div>
                            </label>
                          );
                        })}
                      </div>
                    </fieldset>

                    {!hasOpenSessions && (
                      <div className="flex flex-col gap-2.5 pt-2 sm:flex-row">
                        <Link
                          to="/passport"
                          className="tap-target inline-flex items-center justify-center gap-2 rounded-xl bg-[#0B3B31] px-6 py-3.5 text-[15px] font-bold text-white shadow-sm transition hover:bg-[#082C24]"
                        >
                          Open My Kopinity Passport
                          <ArrowRightIcon className="size-4" />
                        </Link>
                        <button
                          type="button"
                          onClick={() => void statusQuery.refetch()}
                          disabled={refreshingStatus}
                          className="tap-target inline-flex items-center justify-center rounded-xl border border-[#CBD8D5] bg-white px-5 py-3 text-sm font-bold text-[#0F2C27] transition hover:bg-[#F3F8F7] disabled:opacity-50"
                        >
                          Check again
                        </button>
                      </div>
                    )}
                  </form>
                )}
              </div>
            </div>
          </section>
        )}
      </main>

      {/* Phone-first Sticky Bottom Confirmation Bar */}
      {showStickyFooter && (
        <footer className="sticky bottom-0 z-20 border-t border-[#D8E2E0] bg-white/95 shadow-[0_-4px_20px_rgba(5,53,49,0.08)] backdrop-blur-xs">
          <div className="mx-auto flex max-w-[920px] flex-col-reverse gap-2.5 px-4 pt-3 pb-[max(0.875rem,env(safe-area-inset-bottom))] sm:flex-row sm:items-center sm:gap-6 sm:px-6 sm:py-4">
            <button
              type="submit"
              form="cb2-session-form"
              disabled={submitBusy || !effectiveSelectedId}
              className="tap-target inline-flex min-h-[48px] w-full shrink-0 items-center justify-center gap-2 rounded-xl bg-[#0B3B31] px-6 py-3 text-[15px] font-bold text-white shadow-sm transition hover:bg-[#082C24] disabled:cursor-not-allowed disabled:opacity-50 sm:w-auto sm:py-3.5"
            >
              {submitBusy
                ? "Confirming…"
                : "Confirm Registration & Book Session"}
              <ArrowRightIcon className="size-4" />
            </button>

            <div className="min-w-0 text-sm">
              <p className="text-[11px] font-medium uppercase tracking-[0.04em] text-slate-500 sm:text-xs sm:normal-case sm:tracking-normal">
                Your Selection
              </p>
              {selectedSession && selectedSlot ? (
                <p className="mt-0.5 text-[13px] font-bold leading-snug text-[#0F2C27] sm:truncate sm:text-sm">
                  {selectedSlot.label} (
                  {formatTimeRange(
                    selectedSession.starts_at,
                    selectedSession.ends_at,
                  )}
                  ) on {formatLongDate(selectedSession.starts_at)}
                </p>
              ) : (
                <p className="mt-0.5 text-[13px] font-semibold text-slate-500 sm:text-sm">
                  Select a session time above to continue
                </p>
              )}
            </div>
          </div>
        </footer>
      )}
    </div>
  );
}
