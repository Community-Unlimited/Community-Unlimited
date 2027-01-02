/**
 * QR-triggered 2-minute post-session feedback flow inside a member's Passport.
 *
 * Triggered ONLY when a participant scans an end-of-session QR code such as
 * /feedback-CB1 or /feedback-CB2 (optionally with ?event_id=...).
 *
 * CB1 implements the "KOPINITY CB1 feedback & campaign intelligence" brief:
 *  - Exact participant-facing copy ("So, how was your first pour, [first name]?")
 *  - Q1–Q6 with zero preselected defaults and single-column mobile tap targets
 *  - Inline separate CB2 and Community contact opt-ins under Q4 / Q5 when
 *    interested, submitted together in a single tap
 *  - Conditional Q6 skip when already captured at registration, with "unknown"
 *    distinct from blank/skipped
 *  - Optional reflection ("One last drop..." / "Spill the beans...")
 *  - Single "Submit Feedback" button that awards the stamp and redirects
 *    straight into the member's Kopinity Passport with a confirmation banner.
 */

import { useEffect, useState } from "react";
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

// CB2: Crema Commander questionnaire options (Q1–Q7)
const CB2_Q1_OPTIONS = [
  { value: "loved" as const, label: "❤️ Absolutely loved it!" },
  { value: "good" as const, label: "😊 That was a good brew!" },
  { value: "okay" as const, label: "😐 A little room for improvement." },
] as const;

const CB2_Q2_OPTIONS = [
  { value: "confident" as const, label: "Bring it on!" },
  { value: "getting_there" as const, label: "A few more shots and I'll get there." },
  { value: "needs_guidance" as const, label: "Keep my Brew Kaki close by, please!" },
] as const;

const CB2_Q3_OPTIONS = [
  { value: "grinder_dialling", label: "Mastering the grinder and dialling in" },
  { value: "dosing_tamping", label: "Dosing, distributing and tamping" },
  { value: "pulling_espresso", label: "Pulling that beautiful espresso shot" },
  { value: "tasting_troubleshooting", label: "Tasting and troubleshooting" },
  { value: "milk_based_coffee", label: "Making milk-based coffee (if covered)" },
  { value: "equipment_care", label: "Caring for our coffee equipment" },
  { value: "next_challenge", label: "Bring on the next challenge!" },
] as const;

const CB2_Q4_OPTIONS = [
  { value: "more_hands_on" as const, label: "More hands-on practice" },
  { value: "more_tips" as const, label: "More tips and explanations" },
  { value: "more_questions" as const, label: "More time for questions" },
  { value: "more_tasting" as const, label: "More coffee tasting" },
  { value: "just_right" as const, label: "Just right for me!" },
] as const;

const CB2_Q5_OPTIONS = [
  { value: "excited_cant_wait", label: "I'm excited. Can't wait to start!" },
  {
    value: "confident_with_team",
    label: "I'm confident. With help from my fellow volunteers, I can do this!",
  },
  {
    value: "more_practice_ready",
    label: "A little more practice and I'll be ready!",
  },
] as const;

const CB2_Q6_OPTIONS = [
  { value: "can_already", label: "I can already !" },
  {
    value: "need_practice",
    label: "Need practice. No practice, no pain. No pain, no perfection. I get it. 😂",
  },
] as const;

// Non-CB1/CB2 (CB3–CB7) quick check-in options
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
  const [justRegisteredNotice, setJustRegisteredNotice] = useState<boolean>(
    () =>
      Boolean(
        (location.state as { justRegistered?: boolean } | null)?.justRegistered,
      ),
  );

  useEffect(() => {
    const incoming = (location.state as { justRegistered?: boolean } | null)
      ?.justRegistered;
    if (incoming) {
      window.scrollTo({ top: 0, behavior: "auto" });
      navigate(`${location.pathname}${location.search}`, {
        replace: true,
        state: null,
      });
    }
  }, [location.pathname, location.search, location.state, navigate]);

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
  const [contactOptInCb2, setContactOptInCb2] = useState<boolean | null>(null);
  const [wantsToVolunteer, setWantsToVolunteer] = useState<
    "yes" | "maybe" | "no" | null
  >(null);
  const [contactOptInCommunity, setContactOptInCommunity] = useState<
    boolean | null
  >(null);
  const [decisionSource, setDecisionSource] = useState<string | null>(null);
  const [decisionSourceOther, setDecisionSourceOther] = useState("");
  const [comments, setComments] = useState("");
  const [generalKeen, setGeneralKeen] = useState<boolean | null>(null);

  // CB2 Crema Commander specific state (no preselected answers)
  const [cb2Skills, setCb2Skills] = useState<string[]>([]);
  const [cb2CounterReadiness, setCb2CounterReadiness] = useState<string | null>(null);
  const [cb2Cb3Readiness, setCb2Cb3Readiness] = useState<string[]>([]);
  const [cb2Submitted, setCb2Submitted] = useState(false);

  const [submitBusy, setSubmitBusy] = useState(false);
  const [redirecting, setRedirecting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [submitFailedRemotely, setSubmitFailedRemotely] = useState(false);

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
  const isCB2 = moduleCode === "CB2";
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

  function scrollToTop() {
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function handleSwitchPerson() {
    setPassportToken(null);
    queryClient.removeQueries({ queryKey: ["passport-me"] });
    queryClient.removeQueries({ queryKey: ["passport-cb2-status"] });
    setHasToken(false);
    setJustRegisteredNotice(false);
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
    setContactOptInCb2(null);
    setWantsToVolunteer(null);
    setContactOptInCommunity(null);
    setDecisionSource(null);
    setDecisionSourceOther("");
    setComments("");
    setGeneralKeen(null);
    setCb2Skills([]);
    setCb2CounterReadiness(null);
    setCb2Cb3Readiness([]);
    setCb2Submitted(false);
  }

  function toggleCb2Skill(value: string) {
    setCb2Skills((prev) => {
      if (prev.includes(value)) {
        return prev.filter((item) => item !== value);
      }
      if (prev.length >= 2) {
        return prev;
      }
      return [...prev, value];
    });
  }

  function toggleCb2Cb3(value: string) {
    setCb2Cb3Readiness((prev) =>
      prev.includes(value)
        ? prev.filter((item) => item !== value)
        : [...prev, value],
    );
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

  async function submitFeedback() {
    setSubmitError(null);
    setSubmitFailedRemotely(false);

    if (!enjoyment) {
      setSubmitError(
        isCB1
          ? "Please answer Q1: How was your kopi adventure today?"
          : isCB2
            ? "Please answer Q1: How was your Crema Commander adventure?"
            : `Please let us know how you enjoyed today's ${moduleCode} session.`,
      );
      scrollToTop();
      return;
    }

    if (isCB2) {
      if (!brewingConfidence) {
        setSubmitError(
          "Please answer Q2: Put an espresso machine in front of you tomorrow. How would you feel?",
        );
        scrollToTop();
        return;
      }
      if (cb2Skills.length < 1 || cb2Skills.length > 2) {
        setSubmitError(
          "Please answer Q3: Pick 1 or 2 things you would like to get better at.",
        );
        scrollToTop();
        return;
      }
      if (!improvementPriority) {
        setSubmitError("Please answer Q4: Help us make the next CB2 even better.");
        scrollToTop();
        return;
      }
      if (!cb2CounterReadiness) {
        setSubmitError(
          "Please answer Q5: Imagine yourself behind the counter at a KOPINITY Kopi Corner.",
        );
        scrollToTop();
        return;
      }
      if (cb2Cb3Readiness.length < 1) {
        setSubmitError("Please answer Q6: Choose 1 or both options for CB3: Vibe Catalyst.");
        scrollToTop();
        return;
      }

      const mappedVolunteer: "yes" | "maybe" =
        cb2CounterReadiness === "more_practice_ready" ? "maybe" : "yes";

      setSubmitBusy(true);
      try {
        const res = await passportPost<SessionFeedbackResponse>(
          "/api/passport/feedback",
          {
            module_code: "CB2",
            event_id: parsedEventId,
            session_enjoyment: enjoyment,
            brewing_confidence: brewingConfidence,
            improvement_priority: improvementPriority,
            improvement_other: null,
            wants_more_kopi: "yes",
            wants_to_volunteer: mappedVolunteer,
            contact_opt_in_cb2: null,
            contact_opt_in_community: mappedVolunteer === "yes",
            keen_to_be_contacted: true,
            decision_source: null,
            decision_source_other: null,
            comments: comments.trim() || null,
            extra_responses: {
              cb2_skills_to_improve: cb2Skills,
              cb2_counter_readiness: cb2CounterReadiness,
              cb2_cb3_readiness: cb2Cb3Readiness,
            },
          },
        );
        setPassportToken(res.passport_token);
        setCb2Submitted(true);
        await Promise.all([
          queryClient.invalidateQueries({ queryKey: ["passport-me"] }),
          queryClient.invalidateQueries({ queryKey: ["passport-cb2-status"] }),
        ]).catch(() => undefined);
        window.scrollTo({ top: 0, behavior: "smooth" });
        return;
      } catch (err) {
        if (err instanceof ApiError && err.status === 409) {
          setCb2Submitted(true);
          await queryClient
            .invalidateQueries({ queryKey: ["passport-me"] })
            .catch(() => undefined);
          window.scrollTo({ top: 0, behavior: "smooth" });
          return;
        }
        setSubmitError(
          (err as Error).message ||
            "We couldn't save your feedback just now. Please try again.",
        );
        setSubmitFailedRemotely(true);
        scrollToTop();
        return;
      } finally {
        setSubmitBusy(false);
      }
    }

    if (isCB1 && !brewingConfidence) {
      setSubmitError("Please answer Q2: Ready to brew your own cup of kopi?");
      scrollToTop();
      return;
    }
    if (isCB1 && !improvementPriority) {
      setSubmitError(
        "Please answer Q3: What would make the next session even better?",
      );
      scrollToTop();
      return;
    }
    if (!wantsMoreKopi) {
      setSubmitError(
        isCB1
          ? "Please answer Q4: Shall we take this kopi thing a little further?"
          : "Please let us know if you'd like to continue with Kopinity.",
      );
      scrollToTop();
      return;
    }
    const cb2Interested =
      wantsMoreKopi === "yes" || wantsMoreKopi === "maybe";
    if (isCB1 && cb2Interested && contactOptInCb2 === null) {
      setSubmitError(
        "Please choose under Q4 whether you'd like us to send you CB2 details.",
      );
      scrollToTop();
      return;
    }
    if (!wantsToVolunteer) {
      setSubmitError(
        isCB1
          ? "Please answer Q5: Fancy brewing for more than just yourself?"
          : "Please let us know whether you'd like to volunteer with Kopinity.",
      );
      scrollToTop();
      return;
    }
    const commInterested =
      wantsToVolunteer === "yes" || wantsToVolunteer === "maybe";
    if (isCB1 && commInterested && contactOptInCommunity === null) {
      setSubmitError(
        "Please choose under Q5 whether you'd like us to share ways you can help your community.",
      );
      scrollToTop();
      return;
    }
    if (!isCB1 && generalKeen === null) {
      setSubmitError(
        "Please let us know whether you'd like us to contact you for the next step.",
      );
      scrollToTop();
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
          contact_opt_in_cb2: isCB1 && cb2Interested ? contactOptInCb2 : null,
          contact_opt_in_community:
            isCB1 && commInterested ? contactOptInCommunity : null,
          keen_to_be_contacted: isCB1
            ? Boolean(
                (cb2Interested && contactOptInCb2) ||
                  (commInterested && contactOptInCommunity),
              )
            : Boolean(generalKeen),
          decision_source: isCB1 && !skipQ6 ? decisionSource : null,
          decision_source_other:
            isCB1 && !skipQ6 && decisionSource === "something_else"
              ? decisionSourceOther.trim() || null
              : null,
          comments: comments.trim() || null,
        },
      );
      setPassportToken(res.passport_token);
      setRedirecting(true);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["passport-me"] }),
        queryClient.invalidateQueries({ queryKey: ["passport-cb2-status"] }),
      ]).catch(() => undefined);
      window.scrollTo({ top: 0, behavior: "auto" });
      navigate("/passport", {
        replace: true,
        state: {
          feedbackSubmitted: {
            moduleCode: res.feedback.module_code,
            priorityBanner: res.priority_banner,
            stampAwarded: res.feedback.module_code !== "COMMUNITY",
          },
        },
      });
    } catch (err) {
      if (err instanceof ApiError && err.status === 409) {
        // Already submitted — refresh Passport and take the member straight there
        setRedirecting(true);
        await queryClient
          .invalidateQueries({ queryKey: ["passport-me"] })
          .catch(() => undefined);
        window.scrollTo({ top: 0, behavior: "auto" });
        navigate("/passport", {
          replace: true,
          state: {
            feedbackSubmitted: {
              moduleCode,
              alreadySubmitted: true,
              stampAwarded: moduleCode !== "COMMUNITY",
            },
          },
        });
        return;
      }
      setSubmitError(
        (err as Error).message ||
          "We couldn't save your feedback just now. Please try again.",
      );
      setSubmitFailedRemotely(true);
      scrollToTop();
    } finally {
      setSubmitBusy(false);
    }
  }

  function handleFormSubmit(event: React.FormEvent) {
    event.preventDefault();
    void submitFeedback();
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
              {isCB2 ? "KOPINITY CB2 — CREMA COMMANDER" : `${moduleCode} 2-Min Feedback`}
            </h1>
            <p className="mt-2 text-cu-body leading-relaxed text-cu-body-text">
              Enter your mobile number and NRIC to open your check-in for{" "}
              <strong className="text-cu-ink">
                {isCB2 ? "CB2 — Crema Commander" : `${moduleCode} — ${sessionMeta.name}`}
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
              Not registered in Kopinity yet?{" "}
              <Link
                to={`/register?${new URLSearchParams({
                  return_to: `${location.pathname}${location.search}`,
                  module: moduleCode,
                }).toString()}`}
                state={{
                  prefillPhone: phone.trim() || undefined,
                  prefillNric: nricLast4.trim().toUpperCase() || undefined,
                  returnTo: `${location.pathname}${location.search}`,
                  returnModule: moduleCode,
                }}
                className="font-bold text-cu-teal-ink underline underline-offset-4 hover:text-cu-emerald"
              >
                Complete Event Registration first →
              </Link>
            </p>
          </div>
        </section>
      </div>
    );
  }

  const firstName = getFirstName(passportMember.preferred_name);

  // -------------------------------------------------------------------------
  // CB2 COMPLETION CELEBRATION SCREEN ("YOU'RE ONE STEP CLOSER!")
  // -------------------------------------------------------------------------
  if (isCB2 && cb2Submitted) {
    return (
      <div className="mx-auto max-w-[560px] pt-2 sm:pt-8">
        <section className="overflow-hidden rounded-2xl border border-cu-border bg-cu-surface shadow-[0_14px_40px_rgba(5,53,49,0.14)]">
          <div aria-hidden="true" className="h-2 w-full bg-cu-teal" />
          <div className="bg-cu-emerald px-6 py-7 text-white sm:px-8">
            <span className="inline-flex items-center gap-2 rounded-full border border-emerald-400/40 bg-emerald-500/20 px-3 py-1 text-xs font-bold uppercase tracking-[0.07em] text-emerald-200">
              <CheckCircleIcon className="size-4" />
              CB2 Feedback Submitted · CB2 Stamp Earned
            </span>
            <h1 className="mt-4 text-[1.75rem] font-extrabold leading-tight tracking-[-0.015em] text-white sm:text-[2.125rem]">
              YOU&apos;RE ONE STEP CLOSER!
            </h1>
          </div>

          <div className="space-y-5 p-6 sm:p-8">
            <p className="text-[1.0625rem] leading-relaxed text-cu-ink">
              Somewhere in our neighbourhood, someone needs more than a cup of
              coffee. Perhaps a listening ear, a familiar face or simply someone
              who remembers their name.
            </p>
            <p className="text-[1.0625rem] font-semibold leading-relaxed text-cu-emerald">
              That someone could be you.
            </p>

            <div className="rounded-2xl border border-cu-teal-edge bg-cu-teal-tint/60 px-5 py-4 text-center">
              <p className="text-[1.0625rem] font-bold text-cu-emerald">
                Coffee is our medium. People are our purpose.
              </p>
              <p className="mt-1.5 text-xs font-extrabold uppercase tracking-[0.08em] text-cu-teal-ink">
                KOPINITY — IT STARTS WITH A CUP. ONE CUP, ENDLESS CONNECTIONS.
              </p>
            </div>

            <div className="space-y-3 pt-2">
              <Link
                to="/passport"
                className="tap-target inline-flex w-full items-center justify-center gap-2 rounded-xl bg-cu-orange px-5 py-3.5 text-[1.0625rem] font-bold text-cu-emerald-ink shadow-[0_6px_18px_rgba(234,92,42,0.22)] transition hover:brightness-110"
              >
                Open My Kopinity Passport
                <ArrowRightIcon className="size-4" />
              </Link>
              <button
                type="button"
                onClick={handleSwitchPerson}
                className="tap-target inline-flex w-full items-center justify-center rounded-xl border border-cu-border-strong bg-cu-mist px-4 py-3 text-sm font-bold text-cu-teal-ink transition hover:bg-cu-teal-tint"
              >
                Not {firstName}? Submit for another person
              </button>
            </div>
          </div>
        </section>
      </div>
    );
  }

  // -------------------------------------------------------------------------
  // RETURNING DUPLICATE GUARD (re-scanning the QR code after already submitting)
  // Keeps "Switch person" accessible for shared devices at the venue.
  // -------------------------------------------------------------------------
  if (existingEntry && !redirecting) {
    return (
      <div className="mx-auto max-w-[480px] pt-2 sm:pt-8">
        <section className="overflow-hidden rounded-2xl border border-cu-border bg-cu-surface shadow-[0_12px_36px_rgba(5,53,49,0.12)]">
          <div aria-hidden="true" className="h-2 w-full bg-cu-teal" />
          <div className="bg-cu-emerald px-6 py-5 text-white">
            <span className="inline-flex items-center gap-2 rounded-full border border-emerald-400/40 bg-emerald-500/20 px-3 py-1 text-xs font-bold uppercase tracking-[0.06em] text-emerald-200">
              <CheckCircleIcon className="size-4" />
              {existingEntry.module_code} Feedback Already Submitted
            </span>
            <h1 className="mt-3 text-[1.625rem] font-bold leading-tight text-white">
              You&apos;re all set, {firstName}!
            </h1>
            <p className="mt-1 text-sm text-cu-teal-edge/90">
              We already have your {existingEntry.module_code} feedback
              {existingEntry.module_code !== "COMMUNITY" ? " and stamp" : ""}{" "}
              saved in your Kopinity Passport.
            </p>
          </div>

          <div className="space-y-3 p-6">
            <Link
              to="/passport"
              className="tap-target inline-flex w-full items-center justify-center gap-2 rounded-xl bg-cu-orange px-5 py-3.5 text-[1.0625rem] font-bold text-cu-emerald-ink shadow-[0_6px_18px_rgba(234,92,42,0.22)] transition hover:brightness-110"
            >
              Open My Kopinity Passport
              <ArrowRightIcon className="size-4" />
            </Link>
            <button
              type="button"
              onClick={handleSwitchPerson}
              className="tap-target inline-flex w-full items-center justify-center rounded-xl border border-cu-border-strong bg-cu-mist px-4 py-3 text-sm font-bold text-cu-teal-ink transition hover:bg-cu-teal-tint"
            >
              Not {firstName}? Submit for another person
            </button>
          </div>
        </section>
      </div>
    );
  }

  // -------------------------------------------------------------------------
  // STEP 2: PERSONAL PASSPORT FEEDBACK FORM
  // -------------------------------------------------------------------------
  const skipQ6 = Boolean(passportMember.registration_decision_source);
  const cb2Interested = wantsMoreKopi === "yes" || wantsMoreKopi === "maybe";
  const commInterested =
    wantsToVolunteer === "yes" || wantsToVolunteer === "maybe";

  return (
    <div className="mx-auto max-w-2xl space-y-5">
      {justRegisteredNotice && (
        <div
          role="status"
          aria-live="polite"
          className="flex items-start gap-3 rounded-2xl border border-cu-green/40 bg-cu-green-tint px-4 py-3.5 text-sm text-cu-ink shadow-[0_2px_10px_rgba(23,128,79,0.08)]"
        >
          <CheckCircleIcon className="mt-0.5 size-5 shrink-0 text-cu-green" />
          <p className="leading-relaxed">
            <strong className="text-cu-emerald">You&apos;re registered!</strong>{" "}
            Complete this quick {moduleCode} feedback below to{" "}
            {moduleCode === "COMMUNITY"
              ? "save your check-in to your Kopinity Passport."
              : `collect your ${moduleCode} stamp in your Kopinity Passport.`}
          </p>
        </div>
      )}

      {/* Personal Passport + KOPINITY Header */}
      <header className="overflow-hidden rounded-2xl border border-cu-emerald bg-cu-emerald text-white shadow-[0_8px_24px_rgba(5,53,49,0.14)]">
        <div aria-hidden="true" className="h-2 w-full bg-cu-teal" />
        <div className="p-5 sm:p-7">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="inline-flex items-center rounded-full border border-cu-teal-edge/40 bg-white/10 px-3 py-1 text-xs font-bold uppercase tracking-[0.07em] text-cu-teal-edge">
              Kopinity Passport · {passportMember.member_code}
            </span>
            <button
              type="button"
              onClick={handleSwitchPerson}
              className="rounded-full border border-white/20 bg-[#032623] px-3 py-1 text-xs font-semibold text-white transition hover:bg-white/15"
            >
              Not {firstName}? Switch
            </button>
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
          ) : isCB2 ? (
            <>
              <p className="mt-3.5 text-xs font-extrabold uppercase tracking-[0.1em] text-cu-teal-edge">
                KOPINITY CB2 — CREMA COMMANDER
              </p>
              <h1 className="mt-1.5 text-[1.625rem] font-extrabold leading-tight tracking-[-0.015em] text-white sm:text-[2rem]">
                THE CREMA IS JUST THE BEGINNING.
              </h1>
              <p className="mt-2.5 text-cu-body leading-relaxed text-cu-teal-edge/95">
                You&apos;ve brewed. You&apos;ve pulled shots. You&apos;ve
                probably made a few beautiful mistakes along the way!
              </p>
              <p className="mt-2 text-cu-body leading-relaxed text-cu-teal-edge/95">
                But the best part of this adventure is still ahead — someone out
                there is waiting to enjoy the cup you will brew.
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
                        onChange={() => {
                          setWantsMoreKopi(opt.value);
                          if (opt.value === "no") setContactOptInCb2(null);
                        }}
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

              {cb2Interested && (
                <div className="mt-4 rounded-2xl border border-cu-teal-edge bg-cu-teal-tint/45 p-4">
                  <p className="text-xs font-bold uppercase tracking-[0.07em] text-cu-teal-ink">
                    Next Workshop · CB2 Espresso Techniques{" "}
                    <span className="text-cu-red" aria-label="required">
                      *
                    </span>
                  </p>
                  <p className="mt-1 text-sm leading-relaxed text-cu-ink">
                    <strong>Something&apos;s brewing...</strong> Would you like
                    us to contact you with CB2 details when slots open?
                  </p>
                  <div className="mt-3 space-y-2">
                    <label
                      className={choiceCardClass(
                        contactOptInCb2 === true,
                        "green",
                      )}
                    >
                      <input
                        type="radio"
                        name="contact_opt_in_cb2"
                        checked={contactOptInCb2 === true}
                        onChange={() => setContactOptInCb2(true)}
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
                      className={choiceCardClass(
                        contactOptInCb2 === false,
                        "teal",
                      )}
                    >
                      <input
                        type="radio"
                        name="contact_opt_in_cb2"
                        checked={contactOptInCb2 === false}
                        onChange={() => setContactOptInCb2(false)}
                        className="mt-1 h-5 w-5 shrink-0 accent-cu-teal-ink"
                      />
                      <span className="block text-cu-body font-semibold text-cu-ink">
                        Not right now
                      </span>
                    </label>
                  </div>
                </div>
              )}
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
                        onChange={() => {
                          setWantsToVolunteer(opt.value);
                          if (opt.value === "no")
                            setContactOptInCommunity(null);
                        }}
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

              {commInterested && (
                <div className="mt-4 rounded-2xl border border-cu-green/35 bg-cu-green-tint/50 p-4">
                  <p className="text-xs font-bold uppercase tracking-[0.07em] text-cu-green">
                    Community Service · Kopinity Volunteering{" "}
                    <span className="text-cu-red" aria-label="required">
                      *
                    </span>
                  </p>
                  <p className="mt-1 text-sm leading-relaxed text-cu-ink">
                    <strong>One cup. Endless possibilities.</strong> Would you
                    like us to share ways you can help your community?
                  </p>
                  <div className="mt-3 space-y-2">
                    <label
                      className={choiceCardClass(
                        contactOptInCommunity === true,
                        "green",
                      )}
                    >
                      <input
                        type="radio"
                        name="contact_opt_in_community"
                        checked={contactOptInCommunity === true}
                        onChange={() => setContactOptInCommunity(true)}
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
                        contactOptInCommunity === false,
                        "teal",
                      )}
                    >
                      <input
                        type="radio"
                        name="contact_opt_in_community"
                        checked={contactOptInCommunity === false}
                        onChange={() => setContactOptInCommunity(false)}
                        className="mt-1 h-5 w-5 shrink-0 accent-cu-teal-ink"
                      />
                      <span className="block text-cu-body font-semibold text-cu-ink">
                        Not right now
                      </span>
                    </label>
                  </div>
                </div>
              )}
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

            {/* Q6 (or Q7 when attribution is shown): Open-ended feedback */}
            <div className="border-t border-cu-line pt-6">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <label
                  htmlFor="cb1-other-feedback"
                  className="text-cu-h3 font-bold text-cu-emerald"
                >
                  {skipQ6 ? "Q6" : "Q7"}. Any other feedback?
                </label>
                <span className="rounded-full border border-cu-border bg-cu-panel px-2.5 py-0.5 text-xs font-semibold text-cu-body-text">
                  Optional
                </span>
              </div>
              <p className="mt-1 text-sm text-cu-body-text">
                What surprised you today? Something you loved? Something we
                could do better?
              </p>
              <textarea
                id="cb1-other-feedback"
                rows={4}
                className={`${formInputClass} mt-3`}
                value={comments}
                onChange={(e) => setComments(e.target.value)}
                maxLength={1000}
                placeholder="Share any thoughts, suggestions, or comments…"
              />
            </div>

            <div className="border-t border-cu-line pt-5">
              <Button
                type="submit"
                disabled={submitBusy}
                className="w-full py-3.5 text-[1.0625rem] shadow-[0_6px_18px_rgba(234,92,42,0.22)]"
              >
                {submitBusy ? "Submitting…" : "Submit Feedback"}
                <ArrowRightIcon className="size-4" />
              </Button>
            </div>
          </section>
        ) : isCB2 ? (
          /* =================================================================
             CB2: CREMA COMMANDER QUESTIONNAIRE (Q1–Q7, no preselected answers)
             ================================================================= */
          <section className="space-y-7 rounded-2xl border border-cu-border bg-cu-surface p-5 shadow-[0_1px_3px_rgba(31,42,46,0.06)] sm:p-7">
            {/* 1. How was your Crema Commander adventure? */}
            <fieldset>
              <legend className="text-cu-h3 font-bold text-cu-emerald">
                1. How was your Crema Commander adventure?{" "}
                <span className="text-cu-red" aria-label="required">
                  *
                </span>
              </legend>
              <div className="mt-3 space-y-2.5">
                {CB2_Q1_OPTIONS.map((opt) => {
                  const selected = enjoyment === opt.value;
                  return (
                    <label
                      key={opt.value}
                      className={choiceCardClass(selected, "teal")}
                    >
                      <input
                        type="radio"
                        name="cb2_q1"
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

            {/* 2. Put an espresso machine in front of you tomorrow. How would you feel? */}
            <fieldset className="border-t border-cu-line pt-6">
              <legend className="text-cu-h3 font-bold text-cu-emerald">
                2. Put an espresso machine in front of you tomorrow. How would
                you feel?{" "}
                <span className="text-cu-red" aria-label="required">
                  *
                </span>
              </legend>
              <div className="mt-3 space-y-2.5">
                {CB2_Q2_OPTIONS.map((opt) => {
                  const selected = brewingConfidence === opt.value;
                  return (
                    <label
                      key={opt.value}
                      className={choiceCardClass(selected, "teal")}
                    >
                      <input
                        type="radio"
                        name="cb2_q2"
                        value={opt.value}
                        checked={selected}
                        onChange={() => setBrewingConfidence(opt.value)}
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

            {/* 3. What would you like to get better at? (Pick up to two) */}
            <fieldset className="border-t border-cu-line pt-6">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <legend className="text-cu-h3 font-bold text-cu-emerald">
                  3. What would you like to get better at?{" "}
                  <span className="text-cu-red" aria-label="required">
                    *
                  </span>
                </legend>
                <span className="rounded-full border border-cu-teal-edge bg-cu-teal-tint/60 px-2.5 py-0.5 text-xs font-bold text-cu-teal-ink">
                  {cb2Skills.length} / 2 selected
                </span>
              </div>
              <p className="mt-1 text-sm text-cu-body-text">Pick up to two.</p>
              <div className="mt-3 space-y-2.5">
                {CB2_Q3_OPTIONS.map((opt) => {
                  const selected = cb2Skills.includes(opt.value);
                  const disabled = !selected && cb2Skills.length >= 2;
                  return (
                    <label
                      key={opt.value}
                      className={`${choiceCardClass(selected, "teal")} ${
                        disabled ? "cursor-not-allowed opacity-55" : ""
                      }`}
                    >
                      <input
                        type="checkbox"
                        name="cb2_q3"
                        value={opt.value}
                        checked={selected}
                        disabled={disabled}
                        onChange={() => toggleCb2Skill(opt.value)}
                        className="mt-1 h-5 w-5 shrink-0 rounded accent-cu-teal-ink"
                      />
                      <span className="text-cu-body font-semibold text-cu-ink">
                        {opt.label}
                      </span>
                    </label>
                  );
                })}
              </div>
            </fieldset>

            {/* 4. Help us make the next CB2 even better. */}
            <fieldset className="border-t border-cu-line pt-6">
              <legend className="text-cu-h3 font-bold text-cu-emerald">
                4. Help us make the next CB2 even better.{" "}
                <span className="text-cu-red" aria-label="required">
                  *
                </span>
              </legend>
              <div className="mt-3 space-y-2.5">
                {CB2_Q4_OPTIONS.map((opt) => {
                  const selected = improvementPriority === opt.value;
                  return (
                    <label
                      key={opt.value}
                      className={choiceCardClass(selected, "teal")}
                    >
                      <input
                        type="radio"
                        name="cb2_q4"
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
            </fieldset>

            {/* 5. Imagine yourself behind the counter at a KOPINITY Kopi Corner */}
            <fieldset className="border-t border-cu-line pt-6">
              <legend className="text-cu-h3 font-bold text-cu-emerald">
                5. Imagine yourself behind the counter at a KOPINITY Kopi
                Corner, brewing for our community. How do you feel?{" "}
                <span className="text-cu-red" aria-label="required">
                  *
                </span>
              </legend>
              <div className="mt-3 space-y-2.5">
                {CB2_Q5_OPTIONS.map((opt) => {
                  const selected = cb2CounterReadiness === opt.value;
                  return (
                    <label
                      key={opt.value}
                      className={choiceCardClass(selected, "green")}
                    >
                      <input
                        type="radio"
                        name="cb2_q5"
                        value={opt.value}
                        checked={selected}
                        onChange={() => setCb2CounterReadiness(opt.value)}
                        className="mt-1 h-5 w-5 shrink-0 accent-cu-green"
                      />
                      <span className="text-cu-body font-semibold text-cu-ink">
                        {opt.label}
                      </span>
                    </label>
                  );
                })}
              </div>
            </fieldset>

            {/* 6. NEXT STOP — CB3: VIBE CATALYST (Choose 1 or both !) */}
            <fieldset className="border-t border-cu-line pt-6">
              <legend className="text-cu-h3 font-bold text-cu-emerald">
                6. NEXT STOP — CB3: VIBE CATALYST{" "}
                <span className="text-cu-red" aria-label="required">
                  *
                </span>
              </legend>
              <div className="mt-2 rounded-xl border border-cu-teal-edge bg-cu-teal-tint/55 px-4 py-3 text-sm leading-relaxed text-cu-ink">
                <p>
                  Making great coffee is one thing. Making someone feel welcome,
                  valued and connected is another.
                </p>
                <p className="mt-1 font-semibold text-cu-emerald">
                  Let&apos;s bring the two together. Choose 1 or both !
                </p>
              </div>
              <div className="mt-3.5 space-y-2.5">
                {CB2_Q6_OPTIONS.map((opt) => {
                  const selected = cb2Cb3Readiness.includes(opt.value);
                  return (
                    <label
                      key={opt.value}
                      className={choiceCardClass(selected, "teal")}
                    >
                      <input
                        type="checkbox"
                        name="cb2_q6"
                        value={opt.value}
                        checked={selected}
                        onChange={() => toggleCb2Cb3(opt.value)}
                        className="mt-1 h-5 w-5 shrink-0 rounded accent-cu-teal-ink"
                      />
                      <span className="text-cu-body font-semibold text-cu-ink">
                        {opt.label}
                      </span>
                    </label>
                  );
                })}
              </div>
            </fieldset>

            {/* 7. SPILL THE BEANS! (Optional) */}
            <div className="border-t border-cu-line pt-6">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <label
                  htmlFor="cb2-spill-the-beans"
                  className="text-cu-h3 font-bold text-cu-emerald"
                >
                  7. SPILL THE BEANS!
                </label>
                <span className="rounded-full border border-cu-border bg-cu-panel px-2.5 py-0.5 text-xs font-semibold text-cu-body-text">
                  Optional
                </span>
              </div>
              <p className="mt-1 text-sm text-cu-body-text">
                A little feedback, a funny moment, a new discovery or some words
                of encouragement for your fellow Brew Kaki?
              </p>
              <textarea
                id="cb2-spill-the-beans"
                rows={4}
                className={`${formInputClass} mt-3`}
                value={comments}
                onChange={(e) => setComments(e.target.value)}
                maxLength={1000}
                placeholder="Spill the beans here…"
              />
            </div>

            <div className="border-t border-cu-line pt-5">
              <Button
                type="submit"
                disabled={submitBusy}
                className="w-full py-3.5 text-[1.0625rem] shadow-[0_6px_18px_rgba(234,92,42,0.22)]"
              >
                {submitBusy ? "Submitting…" : "Submit Feedback"}
                <ArrowRightIcon className="size-4" />
              </Button>
            </div>
          </section>
        ) : (
          /* =================================================================
             CB3–CB7 / COMMUNITY 2-MINUTE CHECK-IN (no preselected answers)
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
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <label
                  htmlFor="gen-other-feedback"
                  className="text-cu-h3 font-bold text-cu-emerald"
                >
                  5. Any other feedback?
                </label>
                <span className="rounded-full border border-cu-border bg-cu-panel px-2.5 py-0.5 text-xs font-semibold text-cu-body-text">
                  Optional
                </span>
              </div>
              <p className="mt-1 text-sm text-cu-body-text">
                What surprised you today? Something you loved? Something we
                could do better?
              </p>
              <textarea
                id="gen-other-feedback"
                rows={4}
                className={`${formInputClass} mt-3`}
                value={comments}
                onChange={(e) => setComments(e.target.value)}
                maxLength={1000}
                placeholder="Share any thoughts, suggestions, or comments…"
              />
            </div>

            <div className="border-t border-cu-line pt-5">
              <Button
                type="submit"
                disabled={submitBusy}
                className="w-full py-3.5 text-[1.0625rem] shadow-[0_6px_18px_rgba(234,92,42,0.22)]"
              >
                {submitBusy ? "Submitting…" : "Submit Feedback"}
                <ArrowRightIcon className="size-4" />
              </Button>
            </div>
          </section>
        )}
      </form>
    </div>
  );
}
