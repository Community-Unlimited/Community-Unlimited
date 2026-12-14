/**
 * QR-triggered 2-minute post-session feedback flow inside a member's Passport.
 *
 * Triggered ONLY when a participant scans an end-of-session QR code such as
 * /feedback-CB1 or /feedback-CB2 (optionally with ?event_id=...).
 *
 * Two-step Passport-gated experience:
 *  1. If not yet unlocked: prompts for Mobile Number + last 3 characters (or
 *     last 3 digits & letter) of NRIC — feedback questions stay completely
 *     hidden until verified into their personal Kopinity Passport.
 *  2. Once unlocked: displays their personal Passport header and ONLY the
 *     2-minute feedback questionnaire for the specific session QR scanned
 *     (no picker showing other sessions).
 */

import { useState } from "react";
import {
  Link,
  useLocation,
  useNavigate,
  useParams,
  useSearchParams,
} from "react-router-dom";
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
  PublicEventInfo,
  SessionFeedbackResponse,
} from "../api/types";
import { ArrowRightIcon, CheckCircleIcon } from "../components/icons";
import { Banner, Button, Field, Spinner } from "../components/ui";

const formInputClass =
  "tap-target w-full rounded-xl border-[1.5px] border-cu-border-strong bg-cu-surface px-4 py-3 text-cu-body text-cu-ink shadow-[0_1px_2px_rgba(5,53,49,0.04)] transition-all duration-150 placeholder:text-cu-muted hover:border-cu-teal-mid focus:border-cu-teal-ink focus:outline-2 focus:outline-transparent focus:ring-4 focus:ring-cu-teal/25";

function choiceCardClass(
  selected: boolean,
  tone: "teal" | "green" | "orange" = "teal",
) {
  if (!selected) {
    return "tap-target flex cursor-pointer items-start gap-3.5 rounded-2xl border-[1.5px] border-cu-border bg-cu-page px-4 py-3.5 transition-all duration-150 hover:border-cu-teal-mid/80 hover:bg-cu-teal-tint/45 focus-within:border-cu-teal-ink focus-within:ring-4 focus-within:ring-cu-teal/25";
  }
  const styles = {
    teal: "border-cu-teal-ink bg-cu-teal-tint shadow-[0_2px_6px_rgba(14,110,104,0.12)]",
    green: "border-cu-green bg-cu-green-tint shadow-[0_3px_10px_rgba(23,128,79,0.14)]",
    orange:
      "border-cu-orange bg-cu-orange-tint shadow-[0_3px_10px_rgba(234,92,42,0.14)]",
  }[tone];
  return `tap-target flex cursor-pointer items-start gap-3.5 rounded-2xl border-2 px-4 py-3.5 transition-all duration-150 focus-within:ring-4 focus-within:ring-cu-teal/25 ${styles}`;
}

const SESSION_META: Record<
  string,
  { code: string; name: string; nextLabel: string }
> = {
  CB1: {
    code: "CB1",
    name: "Brew Techniques",
    nextLabel: "CB2 (Espresso Techniques)",
  },
  CB2: {
    code: "CB2",
    name: "Espresso Techniques",
    nextLabel: "CB3 (Food Safety & Ops) & Kopinity volunteering",
  },
  CB3: {
    code: "CB3",
    name: "Food Safety and Ops",
    nextLabel: "CB4 (Deployment & Advanced Skills)",
  },
  CB4: {
    code: "CB4",
    name: "Deployment and Advanced Skills",
    nextLabel: "Kopinity community café volunteering",
  },
  CB5: {
    code: "CB5",
    name: "Team Leader Training",
    nextLabel: "CB6 & Kopinity leadership",
  },
  CB6: {
    code: "CB6",
    name: "Precinct Leader Training",
    nextLabel: "CB7 & Kopinity leadership",
  },
  CB7: {
    code: "CB7",
    name: "Zone Leader Training",
    nextLabel: "Kopinity community leadership",
  },
  COMMUNITY: {
    code: "COMMUNITY",
    name: "Community Kopi Session",
    nextLabel: "upcoming Kopinity workshops",
  },
};

const ENJOYMENT_OPTIONS = [
  {
    value: "loved",
    label: "Loved it!",
    hint: "Had a wonderful time learning and brewing.",
  },
  {
    value: "good",
    label: "It was good",
    hint: "Enjoyable and helpful session.",
  },
  {
    value: "okay",
    label: "Could be better",
    hint: "Share how we can improve below.",
  },
] as const;

const MORE_KOPI_OPTIONS = [
  {
    value: "yes",
    label: "Yes! I'd love to do more of this kopi thing",
    hint: "I'd like to keep practising and join the next kopi workshop.",
  },
  {
    value: "maybe",
    label: "Maybe — tell me a bit more",
    hint: "I'm curious and would like to hear what the next session covers.",
  },
  {
    value: "no",
    label: "Just trying it out for today",
    hint: "Happy with today's experience, no need for more sessions right now.",
  },
] as const;

const VOLUNTEER_OPTIONS = [
  {
    value: "yes",
    label: "Yes! I'd love to volunteer for Kopinity",
    hint: "I'd enjoy brewing kopi and connecting with neighbours when I'm free.",
  },
  {
    value: "maybe",
    label: "Maybe — let me see how it works first",
    hint: "Open to volunteering later once I learn a little more.",
  },
  {
    value: "no",
    label: "Not right now",
    hint: "I'm just here to enjoy the workshops for now.",
  },
] as const;

function formatEventWhen(iso: string): string {
  return new Date(iso).toLocaleString("en-SG", {
    weekday: "short",
    day: "2-digit",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "Asia/Singapore",
  });
}

export default function SessionFeedback({
  fixedModule,
}: {
  fixedModule?: string;
}) {
  const navigate = useNavigate();
  const location = useLocation();
  const queryClient = useQueryClient();
  const { moduleCode: routeModule } = useParams<{ moduleCode?: string }>();
  const [searchParams] = useSearchParams();
  const eventIdParam = searchParams.get("event_id");
  const parsedEventId =
    eventIdParam && /^\d+$/.test(eventIdParam) ? Number(eventIdParam) : null;

  const requestedCode = (
    fixedModule ||
    routeModule ||
    searchParams.get("module") ||
    "CB1"
  )
    .trim()
    .toUpperCase();
  const fallbackModule = SESSION_META[requestedCode] ? requestedCode : "CB1";

  const [hasToken, setHasToken] = useState<boolean>(() =>
    Boolean(getPassportToken()),
  );

  // Step 1: Passport unlock gate state
  const [phone, setPhone] = useState("");
  const [nricLast4, setNricLast4] = useState("");
  const [unlockBusy, setUnlockBusy] = useState(false);
  const [unlockError, setUnlockError] = useState<string | null>(null);

  // Step 2: 2-minute questionnaire state
  const [draftEnjoyment, setDraftEnjoyment] = useState<
    "loved" | "good" | "okay" | null
  >(null);
  const [draftMoreKopi, setDraftMoreKopi] = useState<
    "yes" | "maybe" | "no" | null
  >(null);
  const [draftVolunteer, setDraftVolunteer] = useState<
    "yes" | "maybe" | "no" | null
  >(null);
  const [draftKeen, setDraftKeen] = useState<boolean | null>(null);
  const [draftComments, setDraftComments] = useState<string | null>(null);

  const [submitBusy, setSubmitBusy] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [done, setDone] = useState<SessionFeedbackResponse | null>(null);

  const eventQuery = useQuery({
    queryKey: ["public-event", parsedEventId],
    queryFn: () =>
      passportGet<PublicEventInfo>(`/api/passport/events/${parsedEventId}`),
    enabled: parsedEventId !== null,
    retry: false,
  });

  const memberQuery = useQuery({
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

  const eventInfo = parsedEventId !== null ? (eventQuery.data ?? null) : null;
  const passportMember = hasToken ? (memberQuery.data ?? null) : null;
  const loadingMember = hasToken && memberQuery.isLoading;

  const eventModule =
    eventInfo && SESSION_META[eventInfo.module_code.toUpperCase()]
      ? eventInfo.module_code.toUpperCase()
      : null;
  const moduleCode = eventModule ?? fallbackModule;
  const sessionMeta = SESSION_META[moduleCode] ?? SESSION_META.CB1;

  const nextStepText =
    eventInfo?.next_module_code && eventInfo.next_module_name
      ? eventInfo.next_module_code === "VOLUNTEER"
        ? eventInfo.next_module_name
        : `${eventInfo.next_module_code} (${eventInfo.next_module_name})`
      : sessionMeta.nextLabel;

  const existingEntry = passportMember?.feedback_entries.find(
    (f) => f.module_code.toUpperCase() === moduleCode.toUpperCase(),
  );

  const enjoyment = draftEnjoyment ?? existingEntry?.session_enjoyment ?? "loved";
  const wantsMoreKopi = draftMoreKopi ?? existingEntry?.wants_more_kopi ?? "";
  const wantsToVolunteer =
    draftVolunteer ?? existingEntry?.wants_to_volunteer ?? "";
  const keenToBeContacted =
    draftKeen !== null ? draftKeen : (existingEntry?.keen_to_be_contacted ?? null);
  const comments = draftComments ?? existingEntry?.comments ?? "";

  function handleSwitchPerson() {
    setPassportToken(null);
    queryClient.removeQueries({ queryKey: ["passport-me"] });
    setHasToken(false);
    setPhone("");
    setNricLast4("");
    setUnlockError(null);
    setSubmitError(null);
    setDraftEnjoyment(null);
    setDraftMoreKopi(null);
    setDraftVolunteer(null);
    setDraftKeen(null);
    setDraftComments(null);
    setDone(null);
  }

  async function handleUnlock(event: React.FormEvent) {
    event.preventDefault();
    setUnlockError(null);

    if (!phone.trim()) {
      setUnlockError("Please enter your registered Singapore mobile number.");
      return;
    }
    const cleanedNric = nricLast4.trim().toUpperCase().replace(/\s+/g, "");
    if (cleanedNric.length < 3 || !/^\d{2,3}[A-Z]?$/.test(cleanedNric)) {
      setUnlockError(
        "Please enter the last 3 characters or last 3 digits & letter of your NRIC/FIN (e.g. 123A or 23A).",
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
            returnTo: `${location.pathname}${location.search}`,
            returnModule: moduleCode,
          },
        });
        return;
      }
      setUnlockError((err as Error).message);
    } finally {
      setUnlockBusy(false);
    }
  }

  async function handleSubmit(event: React.FormEvent) {
    event.preventDefault();
    setSubmitError(null);

    if (!wantsMoreKopi) {
      setSubmitError(
        "Please let us know if you'd like to do more of this kopi brewing.",
      );
      return;
    }
    if (!wantsToVolunteer) {
      setSubmitError(
        "Please let us know whether you'd like to volunteer and serve the community with Kopinity.",
      );
      return;
    }
    if (keenToBeContacted === null) {
      setSubmitError(
        "Please tap either \"I'm keen — contact me!\" or \"Not right now / Maybe later\" so we know whether to prioritise contacting you.",
      );
      return;
    }

    setSubmitBusy(true);
    try {
      const res = await passportPost<SessionFeedbackResponse>(
        "/api/passport/feedback",
        {
          module_code: moduleCode,
          event_id: parsedEventId,
          session_enjoyment: enjoyment,
          wants_more_kopi: wantsMoreKopi,
          wants_to_volunteer: wantsToVolunteer,
          keen_to_be_contacted: keenToBeContacted,
          comments: comments.trim() || null,
        },
      );
      setPassportToken(res.passport_token);
      queryClient.invalidateQueries({ queryKey: ["passport-me"] });
      setDone(res);
    } catch (err) {
      setSubmitError((err as Error).message);
    } finally {
      setSubmitBusy(false);
    }
  }

  if (loadingMember) {
    return <Spinner label={`Opening your ${moduleCode} check-in`} />;
  }

  // -------------------------------------------------------------------------
  // STEP 1: CLEAN SINGLE-CARD PASSPORT VERIFICATION GATE
  // -------------------------------------------------------------------------
  if (!passportMember) {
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
              {moduleCode} Check-In
            </span>
          </div>

          <div className="p-6 sm:p-8">
            <h1 className="text-[1.625rem] font-bold leading-tight tracking-[-0.015em] text-cu-ink">
              {moduleCode} 2-Min Feedback
            </h1>
            <p className="mt-2 text-cu-body leading-relaxed text-cu-body-text">
              Enter your mobile number and NRIC to open your check-in for{" "}
              <strong className="text-cu-ink">
                {moduleCode} — {sessionMeta.name}
              </strong>
              .
            </p>

            {eventInfo && (
              <div className="mt-4 rounded-xl border border-cu-teal-edge bg-cu-teal-tint/60 px-3.5 py-2.5 text-xs text-cu-ink">
                <p className="font-bold text-cu-teal-ink">{eventInfo.title}</p>
                <p className="mt-0.5 text-cu-body-text">
                  {formatEventWhen(eventInfo.starts_at)} · {eventInfo.venue}
                </p>
              </div>
            )}

            <form onSubmit={handleUnlock} noValidate className="mt-6 space-y-4">
              {unlockError && <Banner tone="red">{unlockError}</Banner>}

              <Field label="Mobile number" required>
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
                label="Last 3–4 characters of NRIC"
                required
                hint="Do not enter your full NRIC."
              >
                <input
                  className={`${formInputClass} uppercase`}
                  value={nricLast4}
                  onChange={(e) => setNricLast4(e.target.value.toUpperCase())}
                  required
                  maxLength={4}
                  placeholder="e.g. 123A or 23A"
                />
              </Field>

              <Button
                type="submit"
                disabled={unlockBusy}
                className="mt-1 w-full py-3.5 text-[1.0625rem] shadow-[0_6px_18px_rgba(234,92,42,0.22)]"
              >
                {unlockBusy ? "Checking…" : `Continue to ${moduleCode} Feedback`}
                <ArrowRightIcon className="size-4" />
              </Button>
            </form>

            <p className="mt-6 border-t border-cu-line pt-4 text-xs leading-relaxed text-cu-body-text">
              Not registered yet? Entering your details above will take you
              straight to event registration first.
            </p>
          </div>
        </section>
      </div>
    );
  }

  // -------------------------------------------------------------------------
  // STEP 3: THANK-YOU CONFIRMATION (inside personal Passport)
  // -------------------------------------------------------------------------
  if (done) {
    const isKeen = done.feedback.keen_to_be_contacted;
    return (
      <div className="mx-auto max-w-2xl">
        <section className="overflow-hidden rounded-2xl border border-cu-border bg-cu-surface shadow-[0_6px_24px_rgba(5,53,49,0.10)]">
          <div
            className={`px-6 py-5 text-white ${
              isKeen ? "bg-cu-emerald" : "bg-cu-teal-ink"
            }`}
          >
            <span className="inline-flex items-center gap-2 rounded-full border border-white/25 bg-white/15 px-3 py-1 text-xs font-bold uppercase tracking-[0.06em] text-white">
              <CheckCircleIcon className="size-4" />
              {done.feedback.module_code} Check-In Saved to Your Passport
            </span>
            <h1 className="mt-3 text-[1.75rem] font-bold leading-tight text-white">
              {isKeen
                ? `Awesome, ${passportMember.preferred_name} — you're on our Priority List!`
                : `Thank you, ${passportMember.preferred_name}!`}
            </h1>
          </div>

          <div className="space-y-5 p-6 sm:p-8">
            <div
              className={`rounded-2xl border p-5 text-cu-body leading-relaxed ${
                isKeen
                  ? "border-cu-green/35 bg-cu-green-tint text-cu-ink"
                  : "border-cu-teal-edge bg-cu-teal-tint text-cu-ink"
              }`}
            >
              <p className="font-bold text-cu-emerald">
                {isKeen
                  ? "★ Priority Contact Confirmed"
                  : "Saved to Your Kopinity Passport"}
              </p>
              <p className="mt-1">{done.priority_banner}</p>
            </div>

            <div className="flex flex-col gap-3 sm:flex-row">
              <Link
                to="/passport"
                className="tap-target inline-flex flex-1 items-center justify-center gap-2 rounded-xl bg-cu-orange px-5 py-3.5 text-[1.0625rem] font-bold text-cu-emerald-ink shadow-[0_6px_18px_rgba(234,92,42,0.22)] transition hover:brightness-110"
              >
                View My Kopinity Passport &amp; Progress Board
                <ArrowRightIcon className="size-4" />
              </Link>
              <Button
                type="button"
                variant="ghost"
                onClick={handleSwitchPerson}
                className="sm:w-auto"
              >
                Switch person
              </Button>
            </div>
          </div>
        </section>
      </div>
    );
  }

  // -------------------------------------------------------------------------
  // STEP 2: PERSONAL PASSPORT FEEDBACK FORM (locked to scanned QR module)
  // -------------------------------------------------------------------------
  return (
    <div className="mx-auto max-w-2xl space-y-5">
      {/* Personal Passport + Session Header */}
      <header className="overflow-hidden rounded-2xl border border-cu-emerald bg-cu-emerald text-white shadow-[0_8px_24px_rgba(5,53,49,0.14)]">
        <div aria-hidden="true" className="h-2 w-full bg-cu-teal" />
        <div className="p-5 sm:p-7">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="inline-flex items-center rounded-full border border-cu-teal-edge/40 bg-white/10 px-3 py-1 text-xs font-bold uppercase tracking-[0.07em] text-cu-teal-edge">
              Kopinity Passport · {passportMember.member_code}
            </span>
            <div className="flex items-center gap-2">
              <Link
                to="/passport"
                className="rounded-full border border-white/20 bg-white/10 px-3 py-1 text-xs font-semibold text-cu-teal-edge transition hover:bg-white/20 hover:text-white"
              >
                Back to Passport
              </Link>
              <button
                type="button"
                onClick={handleSwitchPerson}
                className="rounded-full border border-white/20 bg-[#032623] px-3 py-1 text-xs font-semibold text-white transition hover:bg-white/15"
              >
                Not {passportMember.preferred_name}? Switch
              </button>
            </div>
          </div>

          <h1 className="mt-3.5 text-[1.625rem] font-bold leading-tight tracking-[-0.015em] text-white sm:text-[2rem]">
            Hi {passportMember.preferred_name} — {moduleCode} 2-Min Check-In
          </h1>
          <p className="mt-1.5 text-cu-body leading-relaxed text-cu-teal-edge/90">
            Quick feedback for{" "}
            <strong className="text-white">
              {moduleCode} — {sessionMeta.name}
            </strong>
            . Just 4 simple taps — no personal filler questions.
          </p>

          {eventInfo && (
            <div className="mt-4 rounded-xl border border-white/15 bg-[#032623]/80 px-4 py-3 text-sm">
              <p className="font-bold text-white">{eventInfo.title}</p>
              <p className="mt-0.5 text-xs text-cu-teal-edge">
                {formatEventWhen(eventInfo.starts_at)} · {eventInfo.venue}
              </p>
            </div>
          )}
        </div>
      </header>

      <form onSubmit={handleSubmit} noValidate className="space-y-5">
        {submitError && <Banner tone="red">{submitError}</Banner>}

        <section className="space-y-7 rounded-2xl border border-cu-border bg-cu-surface p-5 shadow-[0_1px_3px_rgba(31,42,46,0.06)] sm:p-7">
          {/* Q1: Quick Enjoyment */}
          <fieldset>
            <legend className="text-cu-h3 font-bold text-cu-emerald">
              1. How did you enjoy today&apos;s {moduleCode} session?
            </legend>
            <div className="mt-3 grid grid-cols-1 gap-2.5 sm:grid-cols-3">
              {ENJOYMENT_OPTIONS.map((opt) => {
                const selected = enjoyment === opt.value;
                return (
                  <label
                    key={opt.value}
                    className={choiceCardClass(selected, "teal")}
                  >
                    <input
                      type="radio"
                      name="enjoyment"
                      value={opt.value}
                      checked={selected}
                      onChange={() => setDraftEnjoyment(opt.value)}
                      className="mt-1 h-5 w-5 shrink-0 accent-cu-teal-ink"
                    />
                    <span>
                      <span className="block text-cu-body font-bold text-cu-ink">
                        {opt.label}
                      </span>
                      <span className="mt-0.5 block text-xs text-cu-body-text">
                        {opt.hint}
                      </span>
                    </span>
                  </label>
                );
              })}
            </div>
          </fieldset>

          {/* Q2: Do more of this kopi thing */}
          <fieldset className="border-t border-cu-line pt-6">
            <legend className="text-cu-h3 font-bold text-cu-emerald">
              2. Would you like to do more of this kopi brewing?{" "}
              <span className="text-cu-red" aria-label="required">
                *
              </span>
            </legend>
            <div className="mt-3 space-y-2.5">
              {MORE_KOPI_OPTIONS.map((opt) => {
                const selected = wantsMoreKopi === opt.value;
                return (
                  <label
                    key={opt.value}
                    className={choiceCardClass(selected, "teal")}
                  >
                    <input
                      type="radio"
                      name="wants_more_kopi"
                      value={opt.value}
                      checked={selected}
                      onChange={() => setDraftMoreKopi(opt.value)}
                      className="mt-1 h-5 w-5 shrink-0 accent-cu-teal-ink"
                    />
                    <span>
                      <span className="block text-cu-body font-semibold text-cu-ink">
                        {opt.label}
                      </span>
                      <span className="mt-0.5 block text-sm text-cu-body-text">
                        {opt.hint}
                      </span>
                    </span>
                  </label>
                );
              })}
            </div>
          </fieldset>

          {/* Q3: Serve the community with Kopinity (Flexible time reassurance!) */}
          <fieldset className="border-t border-cu-line pt-6">
            <legend className="text-cu-h3 font-bold text-cu-emerald">
              3. Would you like to use these skills to serve the community with
              Kopinity?{" "}
              <span className="text-cu-red" aria-label="required">
                *
              </span>
            </legend>

            <div className="mt-3 rounded-xl border border-cu-green/30 bg-cu-green-tint px-4 py-3 text-sm text-cu-ink">
              <p className="font-bold text-cu-green">
                Don&apos;t worry about time — it&apos;s very flexible!
              </p>
              <p className="mt-0.5 leading-relaxed text-cu-body-text">
                Come only on days and hours that fit your schedule. There&apos;s
                zero fixed commitment — even helping out once in a while warms
                up the whole neighbourhood.
              </p>
            </div>

            <div className="mt-3.5 space-y-2.5">
              {VOLUNTEER_OPTIONS.map((opt) => {
                const selected = wantsToVolunteer === opt.value;
                return (
                  <label
                    key={opt.value}
                    className={choiceCardClass(selected, "teal")}
                  >
                    <input
                      type="radio"
                      name="wants_to_volunteer"
                      value={opt.value}
                      checked={selected}
                      onChange={() => setDraftVolunteer(opt.value)}
                      className="mt-1 h-5 w-5 shrink-0 accent-cu-teal-ink"
                    />
                    <span>
                      <span className="block text-cu-body font-semibold text-cu-ink">
                        {opt.label}
                      </span>
                      <span className="mt-0.5 block text-sm text-cu-body-text">
                        {opt.hint}
                      </span>
                    </span>
                  </label>
                );
              })}
            </div>
          </fieldset>

          {/* Q4: THE PRIORITY CTA — "I'm keen — contact me!" */}
          <fieldset className="border-t border-cu-line pt-6">
            <legend className="text-cu-h3 font-bold text-cu-emerald">
              4. Would you like us to contact you for {nextStepText}?{" "}
              <span className="text-cu-red" aria-label="required">
                *
              </span>
            </legend>
            <p className="mt-1 text-sm text-cu-body-text">
              Spaces for each workshop are small (10 per class). People who tap{" "}
              <strong className="text-cu-ink">
                &ldquo;I&apos;m keen — contact me!&rdquo;
              </strong>{" "}
              will be contacted first!
            </p>

            <div className="mt-3.5 space-y-3">
              <label
                className={choiceCardClass(keenToBeContacted === true, "green")}
              >
                <input
                  type="radio"
                  name="keen_to_be_contacted"
                  checked={keenToBeContacted === true}
                  onChange={() => setDraftKeen(true)}
                  className="mt-1 h-5 w-5 shrink-0 accent-cu-green"
                />
                <span className="min-w-0 flex-1">
                  <span className="flex flex-wrap items-center gap-2">
                    <span className="text-[1.0625rem] font-bold text-cu-emerald">
                      I&apos;m keen — contact me!
                    </span>
                    <span className="rounded-full bg-cu-green px-2.5 py-0.5 text-xs font-bold text-white">
                      Priority Contact
                    </span>
                  </span>
                  <span className="mt-1 block text-sm text-cu-body-text">
                    Put me at the top of the contact list for{" "}
                    <strong className="text-cu-ink">{nextStepText}</strong>.
                  </span>
                </span>
              </label>

              <label
                className={choiceCardClass(keenToBeContacted === false, "teal")}
              >
                <input
                  type="radio"
                  name="keen_to_be_contacted"
                  checked={keenToBeContacted === false}
                  onChange={() => setDraftKeen(false)}
                  className="mt-1 h-5 w-5 shrink-0 accent-cu-teal-ink"
                />
                <span>
                  <span className="block text-[1.0625rem] font-semibold text-cu-ink">
                    Not right now / Maybe later
                  </span>
                  <span className="mt-0.5 block text-sm text-cu-body-text">
                    No pressure at all! We&apos;ll keep your Kopinity Passport
                    ready and only reach out if extra spots open later.
                  </span>
                </span>
              </label>
            </div>
          </fieldset>

          {/* Q5: Optional short comment */}
          <div className="border-t border-cu-line pt-6">
            <Field
              label="Anything else you'd like to share? (Optional)"
              hint="E.g. preferred days, questions about Kopinity, or a shout-out to your trainer."
            >
              <textarea
                rows={3}
                className={formInputClass}
                value={comments}
                onChange={(e) => setDraftComments(e.target.value)}
                placeholder="Optional short note…"
              />
            </Field>
          </div>

          <div className="border-t border-cu-line pt-5">
            <Button
              type="submit"
              disabled={submitBusy}
              className="w-full py-3.5 text-[1.0625rem] shadow-[0_6px_18px_rgba(234,92,42,0.22)]"
            >
              {submitBusy ? "Sending…" : `Submit ${moduleCode} 2-Min Check-In`}
              <ArrowRightIcon className="size-4" />
            </Button>
          </div>
        </section>
      </form>
    </div>
  );
}
