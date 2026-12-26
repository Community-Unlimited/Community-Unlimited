/**
 * QR-triggered 2-minute post-session feedback flow inside a member's Passport.
 *
 * Triggered ONLY when a participant scans an end-of-session QR code such as
 * /feedback-CB1 or /feedback-CB2 (optionally with ?event_id=...).
 *
 * CB1 implements the full "KOPINITY CB1 feedback & campaign intelligence" brief:
 *  - Exact participant-facing copy ("So, how was your first pour, [first name]?")
 *  - Q1–Q6 with zero preselected defaults and single-column mobile tap targets
 *  - Conditional Q6 skip when already captured at registration, with "unknown"
 *    distinct from blank/skipped
 *  - Optional reflection ("One last drop..." / "Spill the beans...") and
 *    "That's a wrap!" submit with retry on failure and duplicate prevention
 *  - 4-branch Acknowledgement with separate CB2 and Community contact opt-ins
 *    and universal closing line ("Every great community starts somewhere. Ours
 *    starts with a cup.").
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
import { ATTRIBUTION_SOURCE_OPTIONS } from "../api/attribution";
import {
  ApiError,
  getPassportToken,
  passportGet,
  passportPatch,
  passportPost,
  setPassportToken,
} from "../api/client";
import type {
  FeedbackOptInResponse,
  PassportData,
  PassportLookupResponse,
  PublicEventInfo,
  SessionFeedbackEntry,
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

// ---------------------------------------------------------------------------
// CB1 Brief Exact Option Lists (Section 02)
// ---------------------------------------------------------------------------

const CB1_Q1_OPTIONS = [
  { value: "loved", label: "Loved it!" },
  { value: "good", label: "Pretty good!" },
  { value: "okay", label: "Not quite my cup of kopi" },
] as const;

const CB1_Q2_OPTIONS = [
  {
    value: "confident",
    label: "Bring on the beans!",
    hint: "I can try it myself",
  },
  {
    value: "getting_there",
    label: "Getting there!",
    hint: "A little more practice would help",
  },
  {
    value: "needs_guidance",
    label: "I could use a kopi lifeline!",
    hint: "I need more guidance",
  },
] as const;

const CB1_Q3_OPTIONS = [
  { value: "more_hands_on", label: "More hands-on brewing" },
  { value: "more_tasting", label: "More kopi tasting" },
  { value: "more_tips", label: "More tips and explanations" },
  { value: "slower_pace", label: "A slower pace" },
  { value: "more_questions", label: "More time for questions" },
  { value: "just_right", label: "Just right for me" },
  { value: "something_else", label: "Something else" },
] as const;

const CB1_Q4_OPTIONS = [
  {
    value: "yes",
    label: "Count me in!",
    hint: "I'd love to explore espresso and café-style coffee",
  },
  {
    value: "maybe",
    label: "Tempt me a little more",
    hint: "Tell me what's brewing next",
  },
  {
    value: "no",
    label: "I'm happy where I am",
    hint: "Just enjoying my kopi for now",
  },
] as const;

const CB1_Q5_OPTIONS = [
  {
    value: "yes",
    label: "Why not? Count me in!",
    hint: null,
  },
  {
    value: "maybe",
    label: "Sounds interesting!",
    hint: "Let me see how it works first",
  },
  {
    value: "no",
    label: "Perhaps another time",
    hint: null,
  },
] as const;

// Q6 options imported from ../api/attribution so Fast Refresh stays clean.

// Non-CB1 (CB2–CB7) quick check-in options
const GENERAL_ENJOYMENT_OPTIONS = [
  { value: "loved", label: "Loved it!" },
  { value: "good", label: "Pretty good!" },
  { value: "okay", label: "Could be better" },
] as const;

const GENERAL_MORE_KOPI_OPTIONS = [
  {
    value: "yes",
    label: "Yes! I'd love to keep going with Kopinity",
    hint: "Keep me posted on the next workshop.",
  },
  {
    value: "maybe",
    label: "Maybe — tell me a bit more",
    hint: "Curious to hear what the next session covers.",
  },
  {
    value: "no",
    label: "Not right now",
    hint: "Just enjoying today's session for now.",
  },
] as const;

const GENERAL_VOLUNTEER_OPTIONS = [
  {
    value: "yes",
    label: "Why not? Count me in!",
    hint: "I'd love to serve the community with Kopinity.",
  },
  {
    value: "maybe",
    label: "Sounds interesting! — Let me see how it works first",
    hint: "Open to volunteering once I learn more.",
  },
  {
    value: "no",
    label: "Perhaps another time",
    hint: "Just enjoying the workshops for now.",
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

function getFirstName(preferredName: string): string {
  const cleaned = preferredName.trim();
  if (!cleaned) return "friend";
  return cleaned.split(/\s+/)[0] || cleaned;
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

  // Step 2: Questionnaire state — STRICTLY NO PRESELECTED ANSWERS (Section 04)
  const [enjoyment, setEnjoyment] = useState<"loved" | "good" | "okay" | null>(
    null,
  );
  const [brewingConfidence, setBrewingConfidence] = useState<
    "confident" | "getting_there" | "needs_guidance" | null
  >(null);
  const [improvementPriority, setImprovementPriority] = useState<
    | "more_hands_on"
    | "more_tasting"
    | "more_tips"
    | "slower_pace"
    | "more_questions"
    | "just_right"
    | "something_else"
    | null
  >(null);
  const [improvementOther, setImprovementOther] = useState("");
  const [wantsMoreKopi, setWantsMoreKopi] = useState<
    "yes" | "maybe" | "no" | null
  >(null);
  const [wantsToVolunteer, setWantsToVolunteer] = useState<
    "yes" | "maybe" | "no" | null
  >(null);
  const [decisionSource, setDecisionSource] = useState<string | null>(null);
  const [decisionSourceOther, setDecisionSourceOther] = useState("");
  const [comments, setComments] = useState("");
  const [generalKeen, setGeneralKeen] = useState<boolean | null>(null);

  const [submitBusy, setSubmitBusy] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [submitFailedRemotely, setSubmitFailedRemotely] = useState(false);
  const [submittedRecord, setSubmittedRecord] =
    useState<SessionFeedbackEntry | null>(null);

  // Step 3: Acknowledgement separate contact opt-in state (no preselection!)
  const [optInCb2Draft, setOptInCb2Draft] = useState<boolean | null>(null);
  const [optInCommDraft, setOptInCommDraft] = useState<boolean | null>(null);
  const [optInBusy, setOptInBusy] = useState(false);
  const [optInError, setOptInError] = useState<string | null>(null);
  const [optInBanner, setOptInBanner] = useState<string | null>(null);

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
  const isCB1 = moduleCode === "CB1";
  const sessionMeta = SESSION_META[moduleCode] ?? SESSION_META.CB1;

  const nextStepText =
    eventInfo?.next_module_code && eventInfo.next_module_name
      ? eventInfo.next_module_code === "VOLUNTEER"
        ? eventInfo.next_module_name
        : `${eventInfo.next_module_code} (${eventInfo.next_module_name})`
      : sessionMeta.nextLabel;

  // Duplicate guard: check if this member already submitted feedback for this session
  const existingEntry =
    passportMember?.feedback_entries.find(
      (f) => f.module_code.toUpperCase() === moduleCode.toUpperCase(),
    ) ?? null;

  const activeRecord = submittedRecord ?? existingEntry;
  const isReturningDuplicate = submittedRecord === null && existingEntry !== null;

  function handleSwitchPerson() {
    setPassportToken(null);
    queryClient.removeQueries({ queryKey: ["passport-me"] });
    setHasToken(false);
    setPhone("");
    setNricLast4("");
    setUnlockError(null);
    setSubmitError(null);
    setSubmitFailedRemotely(false);
    setEnjoyment(null);
    setBrewingConfidence(null);
    setImprovementPriority(null);
    setImprovementOther("");
    setWantsMoreKopi(null);
    setWantsToVolunteer(null);
    setDecisionSource(null);
    setDecisionSourceOther("");
    setComments("");
    setGeneralKeen(null);
    setSubmittedRecord(null);
    setOptInCb2Draft(null);
    setOptInCommDraft(null);
    setOptInError(null);
    setOptInBanner(null);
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

  async function submitFeedback() {
    setSubmitError(null);
    setSubmitFailedRemotely(false);

    if (!enjoyment) {
      setSubmitError(
        isCB1
          ? "Please answer Q1: How was your kopi adventure today?"
          : `Please let us know how you enjoyed today's ${moduleCode} session.`,
      );
      return;
    }
    if (isCB1 && !brewingConfidence) {
      setSubmitError("Please answer Q2: Ready to brew your own cup of kopi?");
      return;
    }
    if (isCB1 && !improvementPriority) {
      setSubmitError(
        "Please answer Q3: What would make the next session even better?",
      );
      return;
    }
    if (!wantsMoreKopi) {
      setSubmitError(
        isCB1
          ? "Please answer Q4: Shall we take this kopi thing a little further?"
          : "Please let us know if you'd like to continue with Kopinity.",
      );
      return;
    }
    if (!wantsToVolunteer) {
      setSubmitError(
        isCB1
          ? "Please answer Q5: Fancy brewing for more than just yourself?"
          : "Please let us know whether you'd like to volunteer with Kopinity.",
      );
      return;
    }
    if (!isCB1 && generalKeen === null) {
      setSubmitError(
        "Please let us know whether you'd like us to contact you for the next step.",
      );
      return;
    }

    setSubmitBusy(true);
    try {
      const skipQ6 = Boolean(passportMember?.registration_decision_source);
      const res = await passportPost<SessionFeedbackResponse>(
        "/api/passport/feedback",
        {
          module_code: moduleCode,
          event_id: parsedEventId,
          session_enjoyment: enjoyment,
          brewing_confidence: isCB1 ? brewingConfidence : null,
          improvement_priority: isCB1 ? improvementPriority : null,
          improvement_other:
            isCB1 && improvementPriority === "something_else"
              ? improvementOther.trim() || null
              : null,
          wants_more_kopi: wantsMoreKopi,
          wants_to_volunteer: wantsToVolunteer,
          keen_to_be_contacted: isCB1 ? false : Boolean(generalKeen),
          decision_source: isCB1 && !skipQ6 ? decisionSource : null,
          decision_source_other:
            isCB1 && !skipQ6 && decisionSource === "something_else"
              ? decisionSourceOther.trim() || null
              : null,
          comments: comments.trim() || null,
        },
      );
      setPassportToken(res.passport_token);
      setSubmittedRecord(res.feedback);
      queryClient.invalidateQueries({ queryKey: ["passport-me"] });
    } catch (err) {
      if (err instanceof ApiError && err.status === 409) {
        // Duplicate prevented server-side — reload Passport so confirmation screen displays
        await queryClient.invalidateQueries({ queryKey: ["passport-me"] });
        return;
      }
      setSubmitError(
        (err as Error).message ||
          "We couldn't save your feedback just now. Please try again.",
      );
      setSubmitFailedRemotely(true);
    } finally {
      setSubmitBusy(false);
    }
  }

  function handleFormSubmit(event: React.FormEvent) {
    event.preventDefault();
    void submitFeedback();
  }

  async function saveContactOptIns(record: SessionFeedbackEntry) {
    const cb2Interested =
      record.wants_more_kopi === "yes" || record.wants_more_kopi === "maybe";
    const commInterested =
      record.wants_to_volunteer === "yes" ||
      record.wants_to_volunteer === "maybe";

    const chosenCb2 =
      optInCb2Draft !== null ? optInCb2Draft : (record.contact_opt_in_cb2 ?? null);
    const chosenComm =
      optInCommDraft !== null
        ? optInCommDraft
        : (record.contact_opt_in_community ?? null);

    if (cb2Interested && chosenCb2 === null) {
      setOptInError("Please choose whether you'd like us to send you CB2 details.");
      return;
    }
    if (commInterested && chosenComm === null) {
      setOptInError(
        "Please choose whether you'd like us to share ways you can help your community.",
      );
      return;
    }

    setOptInError(null);
    setOptInBanner(null);
    setOptInBusy(true);
    try {
      const payload: {
        contact_opt_in_cb2?: boolean;
        contact_opt_in_community?: boolean;
      } = {};
      if (cb2Interested && chosenCb2 !== null) {
        payload.contact_opt_in_cb2 = chosenCb2;
      }
      if (commInterested && chosenComm !== null) {
        payload.contact_opt_in_community = chosenComm;
      }

      const res = await passportPatch<FeedbackOptInResponse>(
        `/api/passport/feedback/${record.id}/opt-ins`,
        payload,
      );
      setSubmittedRecord(res.feedback);
      setOptInBanner(res.priority_banner);
      queryClient.invalidateQueries({ queryKey: ["passport-me"] });
    } catch (err) {
      setOptInError(
        (err as Error).message ||
          "We couldn't save your contact preferences just now. Please try again.",
      );
    } finally {
      setOptInBusy(false);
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

  const firstName = getFirstName(passportMember.preferred_name);

  // -------------------------------------------------------------------------
  // STEP 3: ACKNOWLEDGEMENT & SEPARATE CONTACT OPT-INS (Section 03)
  // Also displayed when revisiting after submission (duplicate prevention)
  // -------------------------------------------------------------------------
  if (activeRecord) {
    const cb2Interested =
      activeRecord.wants_more_kopi === "yes" ||
      activeRecord.wants_more_kopi === "maybe";
    const commInterested =
      activeRecord.wants_to_volunteer === "yes" ||
      activeRecord.wants_to_volunteer === "maybe";
    const neitherInterested = !cb2Interested && !commInterested;

    const currentCb2OptIn =
      optInCb2Draft !== null
        ? optInCb2Draft
        : (activeRecord.contact_opt_in_cb2 ?? null);
    const currentCommOptIn =
      optInCommDraft !== null
        ? optInCommDraft
        : (activeRecord.contact_opt_in_community ?? null);

    const hasSavedOptIns =
      (!cb2Interested || activeRecord.contact_opt_in_cb2 !== null) &&
      (!commInterested || activeRecord.contact_opt_in_community !== null);

    const optInChanged =
      (cb2Interested &&
        optInCb2Draft !== null &&
        optInCb2Draft !== activeRecord.contact_opt_in_cb2) ||
      (commInterested &&
        optInCommDraft !== null &&
        optInCommDraft !== activeRecord.contact_opt_in_community);

    return (
      <div className="mx-auto max-w-2xl space-y-5">
        <section className="overflow-hidden rounded-2xl border border-cu-border bg-cu-surface shadow-[0_10px_32px_rgba(5,53,49,0.12)]">
          <div aria-hidden="true" className="h-2 w-full bg-cu-teal" />
          <div className="bg-cu-emerald px-6 py-5 text-white sm:px-7">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="inline-flex items-center gap-2 rounded-full border border-emerald-400/40 bg-emerald-500/20 px-3 py-1 text-xs font-bold uppercase tracking-[0.06em] text-emerald-200">
                <CheckCircleIcon className="size-4" />
                {isReturningDuplicate
                  ? `${activeRecord.module_code} Feedback Already Submitted`
                  : `${activeRecord.module_code} Check-In Saved`}
              </span>
              <button
                type="button"
                onClick={handleSwitchPerson}
                className="rounded-full border border-white/20 bg-[#032623] px-3 py-1 text-xs font-semibold text-white transition hover:bg-white/15"
              >
                Switch person
              </button>
            </div>

            <h1 className="mt-3 text-[1.625rem] font-bold leading-tight text-white sm:text-[1.875rem]">
              Thank you, {firstName}!
            </h1>
            {isReturningDuplicate ? (
              <p className="mt-1 text-sm text-cu-teal-edge/90">
                We already have your {activeRecord.module_code} feedback
                {activeRecord.module_code !== "COMMUNITY"
                  ? " and stamp"
                  : ""}{" "}
                safely in your Passport (one submission per session).
              </p>
            ) : activeRecord.module_code !== "COMMUNITY" ? (
              <p className="mt-1 text-sm text-cu-teal-edge/90">
                Your{" "}
                <strong className="text-white">
                  {activeRecord.module_code}
                </strong>{" "}
                stamp has been added to your Kopinity Passport!
              </p>
            ) : null}
          </div>

          <div className="space-y-5 p-6 sm:p-8">
            {optInError && (
              <div className="space-y-2.5">
                <Banner tone="red">{optInError}</Banner>
                <Button
                  type="button"
                  variant="secondary"
                  disabled={optInBusy}
                  onClick={() => void saveContactOptIns(activeRecord)}
                >
                  Retry saving preferences
                </Button>
              </div>
            )}

            {optInBanner && <Banner tone="green">{optInBanner}</Banner>}

            {/* Branch: Neither interest */}
            {neitherInterested && (
              <div className="rounded-2xl border border-cu-teal-edge bg-cu-teal-tint p-5 text-cu-body leading-relaxed text-cu-ink">
                <p className="font-bold text-cu-emerald">
                  Once a kopi kaki, always a kopi kaki.
                </p>
                <p className="mt-1 text-cu-body-text">
                  No pressure. No obligations. There&apos;s always a place for
                  you at our table.
                </p>
              </div>
            )}

            {/* Branch: CB2 Yes or Maybe — Separate CB2 Contact Opt-In */}
            {cb2Interested && (
              <fieldset className="rounded-2xl border border-cu-teal-edge bg-cu-teal-tint/45 p-5">
                <legend className="text-xs font-bold uppercase tracking-[0.07em] text-cu-teal-ink">
                  Next Workshop · CB2 Espresso Techniques
                </legend>
                <p className="mt-1.5 text-cu-body leading-relaxed text-cu-ink">
                  <strong>Something&apos;s brewing...</strong> Espresso. Crema.
                  A whole new kopi adventure. Choose whether you&apos;d like us
                  to send you the details.
                </p>

                <div className="mt-4 space-y-2.5">
                  <label
                    className={choiceCardClass(currentCb2OptIn === true, "green")}
                  >
                    <input
                      type="radio"
                      name="contact_opt_in_cb2"
                      checked={currentCb2OptIn === true}
                      onChange={() => {
                        setOptInCb2Draft(true);
                        setOptInError(null);
                      }}
                      className="mt-1 h-5 w-5 shrink-0 accent-cu-green"
                    />
                    <span>
                      <span className="block text-cu-body font-bold text-cu-emerald">
                        Yes, send me CB2 details!
                      </span>
                      <span className="mt-0.5 block text-sm text-cu-body-text">
                        Put me on the priority contact list when CB2 opens.
                      </span>
                    </span>
                  </label>

                  <label
                    className={choiceCardClass(currentCb2OptIn === false, "teal")}
                  >
                    <input
                      type="radio"
                      name="contact_opt_in_cb2"
                      checked={currentCb2OptIn === false}
                      onChange={() => {
                        setOptInCb2Draft(false);
                        setOptInError(null);
                      }}
                      className="mt-1 h-5 w-5 shrink-0 accent-cu-teal-ink"
                    />
                    <span className="block text-cu-body font-semibold text-cu-ink">
                      Not right now
                    </span>
                  </label>
                </div>
              </fieldset>
            )}

            {/* Branch: Community Yes or Maybe — Separate Community Contact Opt-In */}
            {commInterested && (
              <fieldset className="rounded-2xl border border-cu-green/35 bg-cu-green-tint/50 p-5">
                <legend className="text-xs font-bold uppercase tracking-[0.07em] text-cu-green">
                  Community Service · Kopinity Volunteering
                </legend>
                <p className="mt-1.5 text-cu-body leading-relaxed text-cu-ink">
                  <strong>One cup. Endless possibilities.</strong> Choose
                  whether you&apos;d like us to share ways you can help your
                  community.
                </p>

                <div className="mt-4 space-y-2.5">
                  <label
                    className={choiceCardClass(
                      currentCommOptIn === true,
                      "green",
                    )}
                  >
                    <input
                      type="radio"
                      name="contact_opt_in_community"
                      checked={currentCommOptIn === true}
                      onChange={() => {
                        setOptInCommDraft(true);
                        setOptInError(null);
                      }}
                      className="mt-1 h-5 w-5 shrink-0 accent-cu-green"
                    />
                    <span>
                      <span className="block text-cu-body font-bold text-cu-emerald">
                        Yes, share ways I can help my community!
                      </span>
                      <span className="mt-0.5 block text-sm text-cu-body-text">
                        Reach out to me about volunteering with Kopinity.
                      </span>
                    </span>
                  </label>

                  <label
                    className={choiceCardClass(
                      currentCommOptIn === false,
                      "teal",
                    )}
                  >
                    <input
                      type="radio"
                      name="contact_opt_in_community"
                      checked={currentCommOptIn === false}
                      onChange={() => {
                        setOptInCommDraft(false);
                        setOptInError(null);
                      }}
                      className="mt-1 h-5 w-5 shrink-0 accent-cu-teal-ink"
                    />
                    <span className="block text-cu-body font-semibold text-cu-ink">
                      Not right now
                    </span>
                  </label>
                </div>
              </fieldset>
            )}

            {/* Save Contact Opt-Ins button (only when CB2 or Community opt-in is shown) */}
            {(cb2Interested || commInterested) &&
              (!hasSavedOptIns || optInChanged) && (
                <Button
                  type="button"
                  disabled={optInBusy}
                  onClick={() => void saveContactOptIns(activeRecord)}
                  className="w-full py-3.5 text-[1.0625rem] shadow-[0_6px_18px_rgba(234,92,42,0.22)]"
                >
                  {optInBusy
                    ? "Saving preferences…"
                    : "Save my contact preferences"}
                </Button>
              )}

            {/* Universal closing line from brief (Section 03) */}
            <p className="rounded-xl border border-cu-line bg-cu-page px-4 py-3.5 text-center text-cu-body font-semibold italic text-cu-emerald">
              Every great community starts somewhere. Ours starts with a cup.
            </p>

            <div className="flex flex-col gap-3 pt-1 sm:flex-row">
              <Link
                to="/passport"
                className={`tap-target inline-flex flex-1 items-center justify-center gap-2 rounded-xl px-5 py-3.5 text-[1.0625rem] font-bold transition ${
                  neitherInterested || (hasSavedOptIns && !optInChanged)
                    ? "bg-cu-orange text-cu-emerald-ink shadow-[0_6px_18px_rgba(234,92,42,0.22)] hover:brightness-110"
                    : "border border-cu-border-strong bg-cu-mist text-cu-teal-ink hover:bg-cu-teal-tint"
                }`}
              >
                View My Kopinity Passport
                <ArrowRightIcon className="size-4" />
              </Link>
            </div>
          </div>
        </section>
      </div>
    );
  }

  // -------------------------------------------------------------------------
  // STEP 2: PERSONAL PASSPORT FEEDBACK FORM
  // -------------------------------------------------------------------------
  const skipQ6 = Boolean(passportMember.registration_decision_source);

  return (
    <div className="mx-auto max-w-2xl space-y-5">
      {/* Personal Passport + KOPINITY Header */}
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
                Not {firstName}? Switch
              </button>
            </div>
          </div>

          {isCB1 ? (
            <>
              <h1 className="mt-3.5 text-[1.625rem] font-bold leading-tight tracking-[-0.015em] text-white sm:text-[2rem]">
                So, how was your first pour, {firstName}?
              </h1>
              <p className="mt-2 text-cu-body leading-relaxed text-cu-teal-edge/90">
                A little kopi. A little discovery. Perhaps the start of
                something bigger. A few quick taps. About 2 minutes. No exam,
                promise!
              </p>
            </>
          ) : (
            <>
              <h1 className="mt-3.5 text-[1.625rem] font-bold leading-tight tracking-[-0.015em] text-white sm:text-[2rem]">
                Hi {firstName} — {moduleCode} 2-Min Check-In
              </h1>
              <p className="mt-1.5 text-cu-body leading-relaxed text-cu-teal-edge/90">
                Quick feedback for{" "}
                <strong className="text-white">
                  {moduleCode} — {sessionMeta.name}
                </strong>
                . About 2 minutes. No exam, promise!
              </p>
            </>
          )}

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

      <form onSubmit={handleFormSubmit} noValidate className="space-y-5">
        {submitError && (
          <div className="space-y-2.5">
            <Banner tone="red">{submitError}</Banner>
            {submitFailedRemotely && (
              <Button
                type="button"
                variant="secondary"
                disabled={submitBusy}
                onClick={() => void submitFeedback()}
              >
                {submitBusy ? "Retrying…" : "Retry saving"}
              </Button>
            )}
          </div>
        )}

        {isCB1 ? (
          /* =================================================================
             CB1 IMPLEMENTATION BRIEF QUESTIONNAIRE (Q1–Q6 + One last drop...)
             ================================================================= */
          <section className="space-y-7 rounded-2xl border border-cu-border bg-cu-surface p-5 shadow-[0_1px_3px_rgba(31,42,46,0.06)] sm:p-7">
            {/* Q1. How was your kopi adventure today? */}
            <fieldset>
              <legend className="text-cu-h3 font-bold text-cu-emerald">
                Q1. How was your kopi adventure today?{" "}
                <span className="text-cu-red" aria-label="required">
                  *
                </span>
              </legend>
              <div className="mt-3 space-y-2.5">
                {CB1_Q1_OPTIONS.map((opt) => {
                  const selected = enjoyment === opt.value;
                  return (
                    <label
                      key={opt.value}
                      className={choiceCardClass(selected, "teal")}
                    >
                      <input
                        type="radio"
                        name="cb1_q1"
                        value={opt.value}
                        checked={selected}
                        onChange={() => setEnjoyment(opt.value)}
                        className="mt-1 h-5 w-5 shrink-0 accent-cu-teal-ink"
                      />
                      <span className="text-cu-body font-semibold text-cu-ink">
                        {opt.label}
                      </span>
                    </label>
                  );
                })}
              </div>
            </fieldset>

            {/* Q2. Ready to brew your own cup of kopi? */}
            <fieldset className="border-t border-cu-line pt-6">
              <legend className="text-cu-h3 font-bold text-cu-emerald">
                Q2. Ready to brew your own cup of kopi?{" "}
                <span className="text-cu-red" aria-label="required">
                  *
                </span>
              </legend>
              <div className="mt-3 space-y-2.5">
                {CB1_Q2_OPTIONS.map((opt) => {
                  const selected = brewingConfidence === opt.value;
                  return (
                    <label
                      key={opt.value}
                      className={choiceCardClass(selected, "teal")}
                    >
                      <input
                        type="radio"
                        name="cb1_q2"
                        value={opt.value}
                        checked={selected}
                        onChange={() => setBrewingConfidence(opt.value)}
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

            {/* Q3. What would make the next session even better? */}
            <fieldset className="border-t border-cu-line pt-6">
              <legend className="text-cu-h3 font-bold text-cu-emerald">
                Q3. What would make the next session even better?{" "}
                <span className="text-cu-red" aria-label="required">
                  *
                </span>
              </legend>
              <p className="mt-1 text-sm text-cu-body-text">
                Choose the one improvement that would help you most.
              </p>
              <div className="mt-3 space-y-2.5">
                {CB1_Q3_OPTIONS.map((opt) => {
                  const selected = improvementPriority === opt.value;
                  return (
                    <label
                      key={opt.value}
                      className={choiceCardClass(selected, "teal")}
                    >
                      <input
                        type="radio"
                        name="cb1_q3"
                        value={opt.value}
                        checked={selected}
                        onChange={() => setImprovementPriority(opt.value)}
                        className="mt-1 h-5 w-5 shrink-0 accent-cu-teal-ink"
                      />
                      <span className="text-cu-body font-semibold text-cu-ink">
                        {opt.label}
                      </span>
                    </label>
                  );
                })}
              </div>

              {improvementPriority === "something_else" && (
                <div className="mt-3.5">
                  <Field
                    label="Tell us what would help (optional)"
                    hint="A quick note is plenty."
                  >
                    <input
                      className={formInputClass}
                      value={improvementOther}
                      onChange={(e) => setImprovementOther(e.target.value)}
                      maxLength={500}
                      placeholder="Share your idea…"
                    />
                  </Field>
                </div>
              )}
            </fieldset>

            {/* Q4. Shall we take this kopi thing a little further? */}
            <fieldset className="border-t border-cu-line pt-6">
              <legend className="text-cu-h3 font-bold text-cu-emerald">
                Q4. Shall we take this kopi thing a little further?{" "}
                <span className="text-cu-red" aria-label="required">
                  *
                </span>
              </legend>
              <div className="mt-3 space-y-2.5">
                {CB1_Q4_OPTIONS.map((opt) => {
                  const selected = wantsMoreKopi === opt.value;
                  return (
                    <label
                      key={opt.value}
                      className={choiceCardClass(selected, "teal")}
                    >
                      <input
                        type="radio"
                        name="cb1_q4"
                        value={opt.value}
                        checked={selected}
                        onChange={() => setWantsMoreKopi(opt.value)}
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

            {/* Q5. Fancy brewing for more than just yourself? */}
            <fieldset className="border-t border-cu-line pt-6">
              <legend className="text-cu-h3 font-bold text-cu-emerald">
                Q5. Fancy brewing for more than just yourself?{" "}
                <span className="text-cu-red" aria-label="required">
                  *
                </span>
              </legend>
              <p className="mt-1.5 rounded-xl border border-cu-teal-edge bg-cu-teal-tint/55 px-4 py-3 text-sm leading-relaxed text-cu-ink">
                Imagine bringing neighbours together over a cup of kopi. Choose
                when you can help; once you accept a shift, your team counts on
                you.
              </p>
              <div className="mt-3.5 space-y-2.5">
                {CB1_Q5_OPTIONS.map((opt) => {
                  const selected = wantsToVolunteer === opt.value;
                  return (
                    <label
                      key={opt.value}
                      className={choiceCardClass(selected, "teal")}
                    >
                      <input
                        type="radio"
                        name="cb1_q5"
                        value={opt.value}
                        checked={selected}
                        onChange={() => setWantsToVolunteer(opt.value)}
                        className="mt-1 h-5 w-5 shrink-0 accent-cu-teal-ink"
                      />
                      <span>
                        <span className="block text-cu-body font-semibold text-cu-ink">
                          {opt.label}
                        </span>
                        {opt.hint && (
                          <span className="mt-0.5 block text-sm text-cu-body-text">
                            {opt.hint}
                          </span>
                        )}
                      </span>
                    </label>
                  );
                })}
              </div>
            </fieldset>

            {/* Q6. Campaign Attribution — skipped automatically if captured at registration */}
            {!skipQ6 && (
              <fieldset className="border-t border-cu-line pt-6">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <legend className="text-cu-h3 font-bold text-cu-emerald">
                    Q6. So, who or what got you into this kopi adventure?
                  </legend>
                  <span className="rounded-full border border-cu-border bg-cu-panel px-2.5 py-0.5 text-xs font-semibold text-cu-body-text">
                    Optional
                  </span>
                </div>
                <p className="mt-1 text-sm text-cu-body-text">
                  What most influenced your decision to sign up? Choose one.
                </p>
                <div className="mt-3 space-y-2.5">
                  {ATTRIBUTION_SOURCE_OPTIONS.map((opt) => {
                    const selected = decisionSource === opt.value;
                    return (
                      <label
                        key={opt.value}
                        className={choiceCardClass(selected, "teal")}
                      >
                        <input
                          type="radio"
                          name="cb1_q6"
                          value={opt.value}
                          checked={selected}
                          onChange={() => setDecisionSource(opt.value)}
                          className="mt-1 h-5 w-5 shrink-0 accent-cu-teal-ink"
                        />
                        <span className="text-cu-body font-semibold text-cu-ink">
                          {opt.label}
                        </span>
                      </label>
                    );
                  })}
                </div>

                {decisionSource !== null && (
                  <button
                    type="button"
                    onClick={() => {
                      setDecisionSource(null);
                      setDecisionSourceOther("");
                    }}
                    className="mt-2.5 text-xs font-bold text-cu-teal-ink underline underline-offset-4 hover:text-cu-emerald"
                  >
                    Clear choice (skip this question)
                  </button>
                )}

                {decisionSource === "something_else" && (
                  <div className="mt-3.5">
                    <Field
                      label="Tell us where you heard about us (optional)"
                      hint="E.g. a specific community group or partner."
                    >
                      <input
                        className={formInputClass}
                        value={decisionSourceOther}
                        onChange={(e) => setDecisionSourceOther(e.target.value)}
                        maxLength={300}
                        placeholder="Optional detail…"
                      />
                    </Field>
                  </div>
                )}
              </fieldset>
            )}

            {/* One last drop... (optional) */}
            <div className="border-t border-cu-line pt-6">
              <Field
                label="One last drop... (optional)"
                hint="What surprised you today? Something you loved? Something we could do better?"
              >
                <textarea
                  rows={3}
                  className={formInputClass}
                  value={comments}
                  onChange={(e) => setComments(e.target.value)}
                  maxLength={1000}
                  placeholder="Spill the beans..."
                />
              </Field>
            </div>

            <div className="border-t border-cu-line pt-5">
              <Button
                type="submit"
                disabled={submitBusy}
                className="w-full py-3.5 text-[1.0625rem] shadow-[0_6px_18px_rgba(234,92,42,0.22)]"
              >
                {submitBusy ? "Saving…" : "That's a wrap!"}
                <ArrowRightIcon className="size-4" />
              </Button>
            </div>
          </section>
        ) : (
          /* =================================================================
             CB2–CB7 / COMMUNITY 2-MINUTE CHECK-IN (no preselected answers)
             ================================================================= */
          <section className="space-y-7 rounded-2xl border border-cu-border bg-cu-surface p-5 shadow-[0_1px_3px_rgba(31,42,46,0.06)] sm:p-7">
            <fieldset>
              <legend className="text-cu-h3 font-bold text-cu-emerald">
                1. How did you enjoy today&apos;s {moduleCode} session?{" "}
                <span className="text-cu-red" aria-label="required">
                  *
                </span>
              </legend>
              <div className="mt-3 space-y-2.5">
                {GENERAL_ENJOYMENT_OPTIONS.map((opt) => {
                  const selected = enjoyment === opt.value;
                  return (
                    <label
                      key={opt.value}
                      className={choiceCardClass(selected, "teal")}
                    >
                      <input
                        type="radio"
                        name="gen_enjoyment"
                        value={opt.value}
                        checked={selected}
                        onChange={() => setEnjoyment(opt.value)}
                        className="mt-1 h-5 w-5 shrink-0 accent-cu-teal-ink"
                      />
                      <span className="text-cu-body font-semibold text-cu-ink">
                        {opt.label}
                      </span>
                    </label>
                  );
                })}
              </div>
            </fieldset>

            <fieldset className="border-t border-cu-line pt-6">
              <legend className="text-cu-h3 font-bold text-cu-emerald">
                2. Shall we take this kopi thing a little further?{" "}
                <span className="text-cu-red" aria-label="required">
                  *
                </span>
              </legend>
              <div className="mt-3 space-y-2.5">
                {GENERAL_MORE_KOPI_OPTIONS.map((opt) => {
                  const selected = wantsMoreKopi === opt.value;
                  return (
                    <label
                      key={opt.value}
                      className={choiceCardClass(selected, "teal")}
                    >
                      <input
                        type="radio"
                        name="gen_more_kopi"
                        value={opt.value}
                        checked={selected}
                        onChange={() => setWantsMoreKopi(opt.value)}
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

            <fieldset className="border-t border-cu-line pt-6">
              <legend className="text-cu-h3 font-bold text-cu-emerald">
                3. Fancy brewing for more than just yourself?{" "}
                <span className="text-cu-red" aria-label="required">
                  *
                </span>
              </legend>
              <p className="mt-1.5 rounded-xl border border-cu-teal-edge bg-cu-teal-tint/55 px-4 py-3 text-sm leading-relaxed text-cu-ink">
                Imagine bringing neighbours together over a cup of kopi. Choose
                when you can help; once you accept a shift, your team counts on
                you.
              </p>
              <div className="mt-3.5 space-y-2.5">
                {GENERAL_VOLUNTEER_OPTIONS.map((opt) => {
                  const selected = wantsToVolunteer === opt.value;
                  return (
                    <label
                      key={opt.value}
                      className={choiceCardClass(selected, "teal")}
                    >
                      <input
                        type="radio"
                        name="gen_volunteer"
                        value={opt.value}
                        checked={selected}
                        onChange={() => setWantsToVolunteer(opt.value)}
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

            <fieldset className="border-t border-cu-line pt-6">
              <legend className="text-cu-h3 font-bold text-cu-emerald">
                4. Would you like us to contact you for {nextStepText}?{" "}
                <span className="text-cu-red" aria-label="required">
                  *
                </span>
              </legend>
              <div className="mt-3 space-y-2.5">
                <label
                  className={choiceCardClass(generalKeen === true, "green")}
                >
                  <input
                    type="radio"
                    name="gen_keen"
                    checked={generalKeen === true}
                    onChange={() => setGeneralKeen(true)}
                    className="mt-1 h-5 w-5 shrink-0 accent-cu-green"
                  />
                  <span>
                    <span className="block text-cu-body font-bold text-cu-emerald">
                      I&apos;m keen — contact me!
                    </span>
                    <span className="mt-0.5 block text-sm text-cu-body-text">
                      Put me on the priority contact list for {nextStepText}.
                    </span>
                  </span>
                </label>
                <label
                  className={choiceCardClass(generalKeen === false, "teal")}
                >
                  <input
                    type="radio"
                    name="gen_keen"
                    checked={generalKeen === false}
                    onChange={() => setGeneralKeen(false)}
                    className="mt-1 h-5 w-5 shrink-0 accent-cu-teal-ink"
                  />
                  <span className="block text-cu-body font-semibold text-cu-ink">
                    Not right now / Maybe later
                  </span>
                </label>
              </div>
            </fieldset>

            <div className="border-t border-cu-line pt-6">
              <Field
                label="One last drop... (optional)"
                hint="What surprised you today? Something you loved? Something we could do better?"
              >
                <textarea
                  rows={3}
                  className={formInputClass}
                  value={comments}
                  onChange={(e) => setComments(e.target.value)}
                  maxLength={1000}
                  placeholder="Spill the beans..."
                />
              </Field>
            </div>

            <div className="border-t border-cu-line pt-5">
              <Button
                type="submit"
                disabled={submitBusy}
                className="w-full py-3.5 text-[1.0625rem] shadow-[0_6px_18px_rgba(234,92,42,0.22)]"
              >
                {submitBusy ? "Saving…" : "That's a wrap!"}
                <ArrowRightIcon className="size-4" />
              </Button>
            </div>
          </section>
        )}
      </form>
    </div>
  );
}
