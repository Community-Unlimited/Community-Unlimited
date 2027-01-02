"""Request and response models."""

from __future__ import annotations

import re
from datetime import date, datetime, time
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator

from app.utils.phone import InvalidPhoneNumber, normalize_sg_phone


class ORMModel(BaseModel):
    model_config = ConfigDict(from_attributes=True)


# --------------------------------------------------------------------------
# auth
# --------------------------------------------------------------------------


class LoginRequest(BaseModel):
    email: str
    password: str


class TokenResponse(BaseModel):
    access_token: str
    token_type: str = "bearer"
    role: str
    full_name: str


# --------------------------------------------------------------------------
# registration / people
# --------------------------------------------------------------------------

AGE_BANDS = (
    "<30",
    "30-40",
    "40-50",
    "50-59",
    "60-69",
    "70-79",
    "80+",
)

LANGUAGE_OPTIONS = (
    "en",
    "zh",
    "ms",
    "ta",
    "other",
)

INTERESTS = (
    "coffee",
    "exercise_hosting",
    "digital_support",
    "soundtech",
    "facilitation",
    "other",
)

MOBILITY_AIDS = (
    "none",
    "pmd",
    "wheelchair",
    "walking_aid",
)

HEALTH_CONDITIONS = (
    "heart_blood_pressure",
    "epilepsy_seizures",
    "joint_balance_mobility",
    "asthma_respiratory",
    "heat_grip_sensitivity",
    "allergies",
    "other",
)

BREWING_CONFIDENCE_VALUES = ("confident", "getting_there", "needs_guidance")

IMPROVEMENT_PRIORITY_VALUES = (
    "more_hands_on",
    "more_tasting",
    "more_tips",
    "slower_pace",
    "more_questions",
    "just_right",
    "something_else",
)

DECISION_SOURCE_VALUES = (
    "friend_family",
    "whatsapp",
    "facebook_instagram",
    "poster_flyer",
    "aac_rn_cc",
    "onepa",
    "kopinity_event",
    "kopinity_website",
    "something_else",
    "unknown",
)

_NRIC_PARTIAL_RE = re.compile(r"^\d{3}[A-Z]$")
_NRIC_LOOKUP_RE = re.compile(r"^\d{3}[A-Z]$")


class AvailabilityIn(BaseModel):
    weekday: int = Field(ge=0, le=6)
    start_time: str = Field(examples=["09:00"])
    end_time: str = Field(examples=["12:00"])


class RegistrationRequest(BaseModel):
    """18: public & assisted registration with safety, PMD, grassroots & PDPA."""

    preferred_name: str = Field(min_length=1, max_length=120)
    phone: str
    full_name: str | None = None
    nric_last4: str | None = None
    email: str | None = None
    age_band: str | None = None
    preferred_language: str = "en"
    written_languages: list[str] = Field(default_factory=list)
    spoken_languages: list[str] = Field(default_factory=list)
    home_zone: str | None = None
    home_precinct: str | None = None
    interests: list[str] = Field(default_factory=list)
    availability: list[AvailabilityIn] = Field(default_factory=list)

    # Mobility & PMD (Personal Mobility Device)
    requires_pmd: bool = False
    mobility_aid: str | None = None

    # Health & Safety screening for Kopi Brewing & Workout sessions
    has_health_conditions: bool = False
    health_conditions: list[str] = Field(default_factory=list)
    health_notes: str | None = None

    # Emergency contact (Next-of-Kin)
    emergency_contact_name: str | None = None
    emergency_contact_phone: str | None = None
    emergency_contact_relationship: str | None = None

    # Grassroots / Community Volunteering
    is_grassroots_volunteer: bool = False
    grassroots_organisation: str | None = None

    # 19: PDPA & Safety Consents
    consent_participation: bool
    consent_health_safety: bool = True
    consent_whatsapp: bool = False
    consent_photo_media: bool = False

    # 18: assisted registration by a volunteer or staff member.
    assisted_registration: bool = False
    assisted_by: str | None = None

    # Campaign attribution (Section 06): self-reported vs observed link/QR tags
    first_awareness_source: str | None = None
    first_awareness_other: str | None = Field(default=None, max_length=300)
    decision_source: str | None = None
    decision_source_other: str | None = Field(default=None, max_length=300)
    utm_source: str | None = Field(default=None, max_length=120)
    utm_medium: str | None = Field(default=None, max_length=120)
    utm_campaign: str | None = Field(default=None, max_length=120)
    utm_content: str | None = Field(default=None, max_length=120)

    @field_validator("phone")
    @classmethod
    def _valid_phone(cls, v: str) -> str:
        try:
            return normalize_sg_phone(v)
        except InvalidPhoneNumber as exc:
            raise ValueError(str(exc)) from exc

    @field_validator("nric_last4")
    @classmethod
    def _valid_nric_last4(cls, v: str | None) -> str | None:
        if v is None:
            return None
        cleaned = v.strip().upper().replace(" ", "")
        if not cleaned:
            return None
        # Strip leading masking characters if user typed e.g. "XXXX123A" or "Sxxxx123A"
        if len(cleaned) > 4:
            cleaned = cleaned[-4:]
        if not _NRIC_PARTIAL_RE.match(cleaned):
            raise ValueError(
                "Please enter the last 3 digits and letter of your NRIC/FIN (e.g. 123A)"
            )
        return cleaned

    @field_validator("emergency_contact_phone")
    @classmethod
    def _valid_emergency_phone(cls, v: str | None) -> str | None:
        if v is None or not v.strip():
            return None
        try:
            return normalize_sg_phone(v)
        except InvalidPhoneNumber as exc:
            raise ValueError(f"Emergency contact number: {exc}") from exc

    @field_validator("mobility_aid")
    @classmethod
    def _valid_mobility_aid(cls, v: str | None) -> str | None:
        if v is None or not v.strip():
            return None
        cleaned = v.strip().lower()
        if cleaned not in MOBILITY_AIDS:
            raise ValueError(f"unknown mobility aid: {cleaned}")
        return cleaned

    @field_validator("health_conditions")
    @classmethod
    def _valid_health_conditions(cls, v: list[str]) -> list[str]:
        unknown = [c for c in v if c not in HEALTH_CONDITIONS]
        if unknown:
            raise ValueError(f"unknown health conditions: {', '.join(unknown)}")
        return list(dict.fromkeys(v))

    @field_validator("consent_participation")
    @classmethod
    def _must_consent(cls, v: bool) -> bool:
        if not v:
            raise ValueError("participation consent is required to register")
        return v

    @field_validator("consent_health_safety")
    @classmethod
    def _must_consent_safety(cls, v: bool) -> bool:
        if not v:
            raise ValueError("health and safety acknowledgement is required to register")
        return v

    @field_validator("age_band")
    @classmethod
    def _valid_age_band(cls, v: str | None) -> str | None:
        if v is None:
            return None
        cleaned = v.strip()
        if not cleaned:
            return None
        if cleaned not in AGE_BANDS:
            raise ValueError(f"unknown age band: {cleaned}")
        return cleaned

    @field_validator("written_languages", "spoken_languages")
    @classmethod
    def _valid_languages(cls, v: list[str]) -> list[str]:
        cleaned = [lang.strip().lower() for lang in v if lang and lang.strip()]
        unknown = [lang for lang in cleaned if lang not in LANGUAGE_OPTIONS]
        if unknown:
            raise ValueError(f"unknown languages: {', '.join(unknown)}")
        return list(dict.fromkeys(cleaned))

    @field_validator("interests")
    @classmethod
    def _known_interests(cls, v: list[str]) -> list[str]:
        unknown = [i for i in v if i not in INTERESTS]
        if unknown:
            raise ValueError(f"unknown interests: {', '.join(unknown)}")
        return v

    @field_validator("first_awareness_source", "decision_source")
    @classmethod
    def _valid_attribution_source(cls, v: str | None) -> str | None:
        if v is None:
            return None
        cleaned = v.strip().lower()
        if not cleaned:
            return None
        if cleaned not in DECISION_SOURCE_VALUES:
            raise ValueError(f"unknown attribution source: {cleaned}")
        return cleaned


class TierOut(BaseModel):
    person_id: int
    core_completed: list[str]
    core_missing: list[str]
    leadership_held: list[str]
    pending_approval: list[str]
    highest_qualification: str | None
    deployable: bool
    can_lead: bool
    tier_label: str
    disciple_status: str | None
    next_module: str | None


class AvailabilityOut(ORMModel):
    weekday: int
    start_time: time
    end_time: time


class ConsentOut(ORMModel):
    consent_type: str
    granted: bool
    granted_at: datetime | None = None
    method: str | None = None


MemberRank = Literal["white", "green", "gold", "platinum", "black", "purple"]
MemberBadge = MemberRank


class PersonOut(ORMModel):
    id: int
    preferred_name: str
    full_name: str | None
    nric_last4: str | None = None
    phone_e164: str
    email: str | None
    age_band: str | None
    preferred_language: str
    written_languages: list[str] | None = None
    spoken_languages: list[str] | None = None
    home_zone: str | None
    home_precinct: str | None
    requires_pmd: bool = False
    mobility_aid: str | None = None
    has_health_conditions: bool = False
    health_conditions: list[str] | None = None
    health_notes: str | None = None
    emergency_contact_name: str | None = None
    emergency_contact_phone: str | None = None
    emergency_contact_relationship: str | None = None
    is_grassroots_volunteer: bool = False
    grassroots_organisation: str | None = None
    status: str
    registration_source: str
    assisted_registration: bool
    assisted_by: str | None = None
    disciple_status: str | None
    first_awareness_source: str | None = None
    first_awareness_other: str | None = None
    decision_source: str | None = None
    decision_source_other: str | None = None
    utm_source: str | None = None
    utm_medium: str | None = None
    utm_campaign: str | None = None
    utm_content: str | None = None
    is_test: bool = False
    rank: MemberRank = "white"
    rank_updated_at: datetime | None = None
    rank_updated_by_name: str | None = None
    notes: str | None = None
    created_at: datetime


class PersonDetailOut(PersonOut):
    interests: list[str] = Field(default_factory=list)
    availability: list[AvailabilityOut] = Field(default_factory=list)
    consents: list[ConsentOut] = Field(default_factory=list)
    tier: TierOut | None = None
    feedback_summary: PersonFeedbackSummaryOut | None = None

    @field_validator("interests", mode="before")
    @classmethod
    def _flatten_interests(cls, v: object) -> list[str]:
        # from_attributes picks up the PersonInterest relationship, so flatten
        # the ORM rows to their interest strings before validation.
        if not v:
            return []
        return [i if isinstance(i, str) else i.interest for i in v]  # type: ignore[union-attr]


class RegistrationResponse(BaseModel):
    """``person`` is omitted when the number was already registered.

    Public self-registration must not confirm back to an anonymous caller who
    else is on the system, so a repeat submission gets a neutral acknowledgement
    rather than the existing record.
    """

    already_registered: bool = False
    person: PersonOut | None = None
    tier: TierOut | None = None
    passport_token: str | None = None
    message: str


# --------------------------------------------------------------------------
# user-facing passport & post-session feedback
# --------------------------------------------------------------------------


class SessionFeedbackOut(ORMModel):
    id: int
    person_id: int
    event_id: int | None = None
    trainer_id: int | None = None
    session_date: datetime | None = None
    module_code: str
    next_module_code: str | None = None
    session_enjoyment: str
    brewing_confidence: str | None = None
    improvement_priority: str | None = None
    improvement_other: str | None = None
    wants_more_kopi: str
    wants_to_volunteer: str
    contact_opt_in_cb2: bool | None = None
    contact_opt_in_community: bool | None = None
    keen_to_be_contacted: bool
    decision_source: str | None = None
    decision_source_other: str | None = None
    comments: str | None = None
    extra_responses: dict[str, Any] | None = None
    submitted_at: datetime


class PersonFeedbackSummaryOut(BaseModel):
    feedback_count: int = 0
    keen_for_next: bool = False
    keen_target_module: str | None = None
    wants_to_volunteer: str | None = None
    wants_more_kopi: str | None = None
    priority_tier: Literal["keen", "standard", "declined"] = "standard"
    latest_feedback: SessionFeedbackOut | None = None
    feedback_entries: list[SessionFeedbackOut] = Field(default_factory=list)


class PassportLookupRequest(BaseModel):
    phone: str
    nric_last4: str

    @field_validator("phone")
    @classmethod
    def _valid_phone(cls, v: str) -> str:
        try:
            return normalize_sg_phone(v)
        except InvalidPhoneNumber as exc:
            raise ValueError(str(exc)) from exc

    @field_validator("nric_last4")
    @classmethod
    def _valid_nric_last4(cls, v: str) -> str:
        cleaned = v.strip().upper().replace(" ", "")
        if len(cleaned) > 4:
            cleaned = cleaned[-4:]
        if not _NRIC_LOOKUP_RE.match(cleaned):
            raise ValueError(
                "Please enter the last 4 characters (3 digits and letter) of your NRIC/FIN (e.g. 123A)"
            )
        return cleaned


class SessionFeedbackRequest(BaseModel):
    """2-minute post-session feedback & Kopinity campaign intelligence check-in."""

    module_code: str = Field(default="CB1", min_length=2, max_length=16)
    event_id: int | None = None
    session_enjoyment: Literal["loved", "good", "okay"]
    brewing_confidence: Literal["confident", "getting_there", "needs_guidance"] | None = None
    improvement_priority: (
        Literal[
            "more_hands_on",
            "more_tasting",
            "more_tips",
            "slower_pace",
            "more_questions",
            "just_right",
            "something_else",
        ]
        | None
    ) = None
    improvement_other: str | None = Field(default=None, max_length=500)
    wants_more_kopi: Literal["yes", "maybe", "no"]
    wants_to_volunteer: Literal["yes", "maybe", "no"]
    contact_opt_in_cb2: bool | None = None
    contact_opt_in_community: bool | None = None
    keen_to_be_contacted: bool | None = None
    decision_source: (
        Literal[
            "friend_family",
            "whatsapp",
            "facebook_instagram",
            "poster_flyer",
            "aac_rn_cc",
            "onepa",
            "kopinity_event",
            "kopinity_website",
            "something_else",
            "unknown",
        ]
        | None
    ) = None
    decision_source_other: str | None = Field(default=None, max_length=300)
    comments: str | None = Field(default=None, max_length=1000)
    extra_responses: dict[str, Any] | None = None

    # Optional inline verification when opening a QR link without a Passport session
    phone: str | None = None
    nric_last4: str | None = None

    @field_validator("module_code")
    @classmethod
    def _valid_module_code(cls, v: str) -> str:
        cleaned = v.strip().upper()
        allowed = {"CB1", "CB2", "CB3", "CB4", "CB5", "CB6", "CB7", "COMMUNITY"}
        if cleaned not in allowed:
            raise ValueError(
                f"unknown session module: {cleaned}. Choose CB1-CB7 or COMMUNITY."
            )
        return cleaned

    @field_validator("phone")
    @classmethod
    def _valid_phone(cls, v: str | None) -> str | None:
        if v is None or not v.strip():
            return None
        try:
            return normalize_sg_phone(v)
        except InvalidPhoneNumber as exc:
            raise ValueError(str(exc)) from exc

    @field_validator("nric_last4")
    @classmethod
    def _valid_nric(cls, v: str | None) -> str | None:
        if v is None or not v.strip():
            return None
        cleaned = v.strip().upper().replace(" ", "")
        if len(cleaned) > 4:
            cleaned = cleaned[-4:]
        if not _NRIC_LOOKUP_RE.match(cleaned):
            raise ValueError(
                "Please enter the last 4 characters (3 digits and letter) of your NRIC/FIN (e.g. 123A)"
            )
        return cleaned


class FeedbackOptInRequest(BaseModel):
    """Separate explicit contact opt-ins captured after feedback acknowledgement."""

    contact_opt_in_cb2: bool | None = None
    contact_opt_in_community: bool | None = None


class FeedbackOptInResponse(BaseModel):
    feedback: SessionFeedbackOut
    priority_banner: str


class PassportUpcomingEventOut(BaseModel):
    id: int
    title: str
    venue: str
    starts_at: datetime
    ends_at: datetime


class PassportStampOut(BaseModel):
    code: str
    name: str
    display_title: str | None = None
    sequence: int
    kind: str
    required_for_deployment: bool
    status: Literal["approved", "pending_approval", "enrolled", "next", "locked"]
    achieved_at: datetime | None = None
    approved_at: datetime | None = None
    upcoming_event: PassportUpcomingEventOut | None = None
    feedback_submitted: bool = False
    feedback_keen: bool | None = None


class PassportEnrollmentOut(BaseModel):
    enrollment_id: int
    event_id: int
    title: str
    kind: str
    module_code: str | None = None
    venue: str
    starts_at: datetime
    ends_at: datetime
    status: str
    attended_at: datetime | None = None
    feedback_submitted: bool = False
    feedback_keen: bool | None = None


class PassportCoreProgressOut(BaseModel):
    completed: int
    total: int
    percent: int


class PassportPriorityOut(BaseModel):
    keen_for_next: bool
    target_module: str | None = None
    wants_to_volunteer: str | None = None
    message: str


class PassportOut(BaseModel):
    person_id: int
    member_code: str
    preferred_name: str
    phone_masked: str
    registered_at: datetime
    registration_decision_source: str | None = None
    interests: list[str] = Field(default_factory=list)
    tier: TierOut
    core_progress: PassportCoreProgressOut
    stamps: list[PassportStampOut] = Field(default_factory=list)
    enrollments: list[PassportEnrollmentOut] = Field(default_factory=list)
    feedback_entries: list[SessionFeedbackOut] = Field(default_factory=list)
    priority_status: PassportPriorityOut


class PassportLookupResponse(BaseModel):
    passport_token: str
    passport: PassportOut


class PublicEventInfoOut(BaseModel):
    id: int
    title: str
    kind: str
    module_code: str
    module_name: str
    venue: str
    starts_at: datetime
    ends_at: datetime
    next_module_code: str | None = None
    next_module_name: str | None = None


class SessionFeedbackResponse(BaseModel):
    feedback: SessionFeedbackOut
    passport_token: str
    priority_banner: str


class CB2SessionOptionOut(BaseModel):
    id: int
    title: str
    venue: str
    starts_at: datetime
    ends_at: datetime
    capacity: int
    seats_taken: int
    seats_available: int
    is_full: bool
    status: str
    notes: str | None = None


class CB2EnrollmentSummaryOut(BaseModel):
    enrollment_id: int
    event_id: int
    title: str
    venue: str
    starts_at: datetime
    ends_at: datetime
    status: str
    waitlisted: bool


class CB2EligibilityOut(BaseModel):
    person_id: int
    member_code: str
    preferred_name: str
    phone_masked: str
    cb1_completed: bool
    cb1_pending: bool
    cb2_completed: bool
    cb2_pending: bool
    eligible: bool
    eligibility_state: Literal[
        "eligible",
        "cb1_incomplete",
        "already_enrolled",
        "already_completed",
    ]
    message: str
    active_enrollment: CB2EnrollmentSummaryOut | None = None
    sessions: list[CB2SessionOptionOut] = Field(default_factory=list)


class CB2RegisterRequest(BaseModel):
    event_id: int = Field(gt=0)
    notes: str | None = Field(default=None, max_length=500)


class CB2RegisterResponse(BaseModel):
    enrollment: CB2EnrollmentSummaryOut
    message: str
    passport: PassportOut


class FeedbackQueueItemOut(BaseModel):
    feedback_id: int
    person_id: int
    member_code: str
    preferred_name: str
    full_name: str | None = None
    phone_e164: str
    preferred_language: str
    whatsapp_consent: bool
    tier: TierOut
    event_id: int | None = None
    event_title: str | None = None
    trainer_id: int | None = None
    session_date: datetime | None = None
    module_code: str
    next_module_code: str | None = None
    session_enjoyment: str
    brewing_confidence: str | None = None
    improvement_priority: str | None = None
    improvement_other: str | None = None
    wants_more_kopi: str
    wants_to_volunteer: str
    contact_opt_in_cb2: bool | None = None
    contact_opt_in_community: bool | None = None
    keen_to_be_contacted: bool
    decision_source: str | None = None
    decision_source_other: str | None = None
    comments: str | None = None
    extra_responses: dict[str, Any] | None = None
    submitted_at: datetime
    is_test: bool = False
    priority_group: Literal["keen", "not_keen"]
    priority_rank: int


class FeedbackModuleCountOut(BaseModel):
    total: int
    keen: int


class FeedbackQueueSummaryOut(BaseModel):
    total_responses: int
    test_responses_excluded: int = 0
    keen_count: int
    not_keen_count: int
    cb2_opt_in_count: int = 0
    community_opt_in_count: int = 0
    volunteer_yes: int
    volunteer_maybe: int
    more_kopi_yes: int
    by_module: dict[str, FeedbackModuleCountOut] = Field(default_factory=dict)


class FeedbackQueueResponse(BaseModel):
    summary: FeedbackQueueSummaryOut
    items: list[FeedbackQueueItemOut] = Field(default_factory=list)


class RankedImprovementOut(BaseModel):
    code: str
    label: str
    count: int
    other_notes: list[str] = Field(default_factory=list)


class ChannelMetricRowOut(BaseModel):
    channel: str
    label: str
    registrations: int
    cb1_attendees: int
    cb1_feedback_count: int
    cb2_enrolments: int
    deployable_volunteers: int
    direct_spend: float | None = None
    staff_hours: float | None = None
    cost_per_attendee: float | None = None
    cost_per_converted: float | None = None


class CB1AnalyticsOut(BaseModel):
    """Section 07 aggregate cohort & channel intelligence (no PII)."""

    cb1_attendees: int
    cb1_feedback_count: int
    feedback_completion_pct: float | None = None
    satisfaction_counts: dict[str, int] = Field(default_factory=dict)
    confidence_counts: dict[str, int] = Field(default_factory=dict)
    ranked_improvements: list[RankedImprovementOut] = Field(default_factory=list)
    cb2_interest_counts: dict[str, int] = Field(default_factory=dict)
    cb2_contact_opt_ins: int
    cb2_actual_enrolments: int
    cb2_actual_attendance: int
    community_interest_counts: dict[str, int] = Field(default_factory=dict)
    community_contact_opt_ins: int
    actual_deployable_volunteers: int
    attribution_known_count: int
    attribution_unknown_count: int
    attribution_blank_count: int
    attribution_coverage_pct: float | None = None
    decision_source_channels: list[ChannelMetricRowOut] = Field(default_factory=list)
    first_awareness_channels: dict[str, int] = Field(default_factory=dict)
    observed_utm_channels: dict[str, int] = Field(default_factory=dict)


# --------------------------------------------------------------------------
# events / academy
# --------------------------------------------------------------------------


class EventCreate(BaseModel):
    title: str = Field(min_length=1, max_length=200)
    kind: Literal["training", "community", "briefing"] = "training"
    module_code: str | None = None
    venue: str
    starts_at: datetime
    ends_at: datetime
    capacity: int = Field(default=10, ge=1, le=500)
    assessment_required: bool = False
    notes: str | None = None

    @field_validator("starts_at", "ends_at")
    @classmethod
    def _must_be_aware(cls, v: datetime) -> datetime:
        if v.tzinfo is None:
            raise ValueError("send an ISO-8601 datetime with a timezone offset")
        return v


class EventUpdate(BaseModel):
    title: str | None = Field(default=None, min_length=1, max_length=200)
    kind: Literal["training", "community", "briefing"] | None = None
    module_code: str | None = None
    venue: str | None = None
    starts_at: datetime | None = None
    ends_at: datetime | None = None
    capacity: int | None = Field(default=None, ge=1, le=500)
    status: str | None = None
    notes: str | None = None
    notify_users: bool = True


class EventOut(ORMModel):
    id: int
    kind: str
    title: str
    venue: str
    starts_at: datetime
    ends_at: datetime
    capacity: int
    status: str
    assessment_required: bool
    module_code: str | None = None
    seats_taken: int = 0
    seats_available: int = 0
    acknowledged_yes: int = 0
    acknowledged_no: int = 0
    acknowledged_maybe: int = 0
    awaiting_reply: int = 0
    invites_sent_count: int = 0
    renotified_count: int = 0
    notification_failed_count: int = 0


class EventDeleteOut(BaseModel):
    deleted: bool = True
    event_id: int
    notified_count: int = 0
    failed_count: int = 0


class EnrollRequest(BaseModel):
    person_id: int
    source: Literal["self", "assisted", "admin", "whatsapp"] = "admin"


class AttendanceMark(BaseModel):
    person_id: int
    attended: bool
    assessment_outcome: Literal["pass", "fail", "not_required"] | None = None


class EnrollmentOut(ORMModel):
    id: int
    person_id: int
    event_id: int
    status: str
    source: str
    attended_at: datetime | None
    assessment_outcome: str | None
    preferred_name: str | None = None
    member_code: str | None = None
    phone_e164: str | None = None
    rsvp_response: str | None = None
    whatsapp_consent: bool = False
    has_health_conditions: bool = False
    requires_pmd: bool = False


class EnrollmentStatusUpdate(BaseModel):
    status: Literal["registered", "cancelled", "waitlisted"]
    notes: str | None = Field(default=None, max_length=500)


class BulkEnrollRequest(BaseModel):
    person_ids: list[int] = Field(min_length=1, max_length=100)
    source: Literal["self", "assisted", "admin", "whatsapp"] = "admin"


class BulkEnrollItemResult(BaseModel):
    person_id: int
    status: Literal["enrolled", "waitlisted", "already_enrolled", "error"]
    detail: str
    enrollment_id: int | None = None


class BulkEnrollResult(BaseModel):
    event_id: int
    enrolled: int
    waitlisted: int
    already_enrolled: int
    failed: int
    results: list[BulkEnrollItemResult]


class InvitePreviewRecipient(BaseModel):
    person_id: int
    member_code: str
    preferred_name: str
    phone_masked: str
    eligible: bool
    reason: str | None = None
    whatsapp_consent: bool
    is_test: bool = False


class InvitePreviewOut(BaseModel):
    event_id: int
    event_title: str
    starts_at: datetime
    venue: str
    whatsapp_provider: str
    bridge_connected: bool
    bridge_state: str
    eligible_count: int
    excluded_count: int
    message_preview: str
    recipients: list[InvitePreviewRecipient]


class ApproveQualificationRequest(BaseModel):
    person_id: int
    module_code: str
    is_override: bool = False
    reason: str | None = None


# --------------------------------------------------------------------------
# assets
# --------------------------------------------------------------------------


class AssetOut(ORMModel):
    id: int
    code: str
    name: str
    block_address: str | None
    zone: str | None
    precinct: str | None
    venue_owner: str | None = None
    partner_operator: str | None = None
    cu_coordinator: str | None = None
    target_crew_size: int = 17
    status: str
    planned_launch_date: date | None
    actual_launch_date: date | None
    notes: str | None = None
    gates_met: int = 0
    gates: dict[str, bool] = Field(default_factory=dict)
    blockers: list[str] = Field(default_factory=list)
    is_ready_to_launch: bool = False


class AssetGateUpdate(BaseModel):
    gate: str
    value: bool


# --------------------------------------------------------------------------
# launch control
# --------------------------------------------------------------------------


class FindingOut(BaseModel):
    code: str
    severity: str
    title: str
    detail: str
    metrics: dict[str, Any]


class LaunchControlOut(BaseModel):
    generated_at: str
    worst_severity: str
    headline: dict[str, Any]
    findings: list[FindingOut]


# --------------------------------------------------------------------------
# whatsapp / dev
# --------------------------------------------------------------------------


class SimulateReplyRequest(BaseModel):
    phone: str
    response: Literal["yes", "no", "maybe"]
    event_id: int | None = None
    provider_message_id: str | None = None
    timestamp: int | None = None

    @field_validator("phone")
    @classmethod
    def _valid_phone(cls, v: str) -> str:
        try:
            return normalize_sg_phone(v)
        except InvalidPhoneNumber as exc:
            raise ValueError(str(exc)) from exc


class InviteRequest(BaseModel):
    person_ids: list[int] | None = None
    send_now: bool = True
    roster_only: bool = False


# --------------------------------------------------------------------------
# member 360, contact logs, action queue, search & administration
# --------------------------------------------------------------------------


class PersonUpdateRequest(BaseModel):
    preferred_name: str | None = Field(default=None, min_length=1, max_length=120)
    full_name: str | None = Field(default=None, max_length=200)
    email: str | None = Field(default=None, max_length=255)
    preferred_language: str | None = Field(default=None, max_length=32)
    home_zone: str | None = Field(default=None, max_length=120)
    home_precinct: str | None = Field(default=None, max_length=120)
    status: Literal["registered", "active", "paused", "withdrawn"] | None = None
    notes: str | None = Field(default=None, max_length=4000)
    is_test: bool | None = None


class RankUpdateRequest(BaseModel):
    rank: MemberRank
    note: str | None = Field(default=None, max_length=500)


class BulkRankUpdateRequest(BaseModel):
    person_ids: list[int] = Field(min_length=1, max_length=200)
    rank: MemberRank
    note: str | None = Field(default=None, max_length=500)


class BulkRankUpdateItemResult(BaseModel):
    person_id: int
    ok: bool
    rank: MemberRank | None = None
    detail: str


class BulkRankUpdateResult(BaseModel):
    succeeded: int
    failed: int
    results: list[BulkRankUpdateItemResult]


class ContactLogCreate(BaseModel):
    channel: Literal["whatsapp", "phone", "in_person", "email", "other"] = "whatsapp"
    purpose: Literal[
        "cb2_followup",
        "session_invite",
        "rsvp_check",
        "qualification",
        "community_outreach",
        "general",
    ] = "general"
    outcome: Literal[
        "reached",
        "confirmed",
        "no_answer",
        "voicemail",
        "declined",
        "opted_out",
        "callback_requested",
        "message_sent",
    ] = "reached"
    notes: str | None = Field(default=None, max_length=1500)
    task_id: int | None = None
    event_id: int | None = None


class ContactLogOut(ORMModel):
    id: int
    person_id: int
    task_id: int | None = None
    event_id: int | None = None
    staff_user_id: int | None = None
    staff_name: str | None = None
    channel: str
    purpose: str
    outcome: str
    notes: str | None = None
    contacted_at: datetime


class MemberQualificationDetailOut(BaseModel):
    module_code: str
    module_name: str
    sequence: int
    kind: str
    required_for_deployment: bool
    status: Literal["approved", "pending_approval", "revoked", "not_started"]
    achieved_at: datetime | None = None
    approved_at: datetime | None = None
    approved_by_name: str | None = None
    is_override: bool = False
    override_reason: str | None = None
    external_evidence_ref: str | None = None


class MemberEnrollmentDetailOut(BaseModel):
    enrollment_id: int
    event_id: int
    title: str
    kind: str
    module_code: str | None = None
    venue: str
    starts_at: datetime
    ends_at: datetime
    status: str
    rsvp_response: str | None = None
    attended_at: datetime | None = None
    assessment_outcome: str | None = None


class MemberOutboundMessageOut(BaseModel):
    id: int
    kind: str
    status: str
    event_id: int | None = None
    event_title: str | None = None
    sent_at: datetime | None = None
    created_at: datetime
    error: str | None = None


class AuditEventOut(ORMModel):
    id: int
    actor_type: str
    actor_id: int | None = None
    actor_label: str | None = None
    action: str
    entity_type: str
    entity_id: int | None = None
    summary: str | None = None
    detail: dict[str, Any] | None = None
    created_at: datetime


class ActionTaskCreate(BaseModel):
    workspace: str = Field(default="kopinity", max_length=32)
    task_type: Literal[
        "feedback_followup",
        "qualification_approval",
        "attendance_reconciliation",
        "session_rsvp",
        "readiness_blocker",
        "channel_health",
        "general",
    ] = "general"
    source_type: str | None = Field(default=None, max_length=64)
    source_id: str | None = Field(default=None, max_length=64)
    title: str = Field(min_length=2, max_length=240)
    description: str | None = Field(default=None, max_length=2000)
    priority: Literal["critical", "high", "normal", "low"] = "normal"
    owner_id: int | None = None
    person_id: int | None = None
    event_id: int | None = None
    due_at: datetime | None = None

    @field_validator("due_at")
    @classmethod
    def _due_aware(cls, v: datetime | None) -> datetime | None:
        if v is not None and v.tzinfo is None:
            raise ValueError("due_at must include a timezone offset")
        return v


class ActionTaskUpdate(BaseModel):
    status: Literal[
        "open", "assigned", "in_progress", "waiting", "resolved", "cancelled"
    ] | None = None
    priority: Literal["critical", "high", "normal", "low"] | None = None
    owner_id: int | None = None
    unassign: bool = False
    due_at: datetime | None = None
    clear_due_at: bool = False
    resolution_note: str | None = Field(default=None, max_length=1500)
    description: str | None = Field(default=None, max_length=2000)
    expected_version: int | None = None

    @field_validator("due_at")
    @classmethod
    def _due_aware(cls, v: datetime | None) -> datetime | None:
        if v is not None and v.tzinfo is None:
            raise ValueError("due_at must include a timezone offset")
        return v


class ActionTaskOut(ORMModel):
    id: int
    workspace: str
    task_type: str
    source_type: str | None = None
    source_id: str | None = None
    title: str
    description: str | None = None
    priority: str
    status: str
    owner_id: int | None = None
    owner_name: str | None = None
    person_id: int | None = None
    person_name: str | None = None
    member_code: str | None = None
    whatsapp_consent: bool | None = None
    event_id: int | None = None
    event_title: str | None = None
    due_at: datetime | None = None
    resolution_note: str | None = None
    last_action_by_name: str | None = None
    last_action_at: datetime | None = None
    latest_contact_outcome: str | None = None
    latest_contact_at: datetime | None = None
    version: int
    created_at: datetime
    updated_at: datetime
    already_existed: bool = False


class ActionTaskBulkRequest(BaseModel):
    task_ids: list[int] = Field(min_length=1, max_length=100)
    action: Literal["assign_me", "unassign", "assign", "resolve"]
    owner_id: int | None = None
    resolution_note: str | None = Field(default=None, max_length=1500)


class ActionTaskBulkItemResult(BaseModel):
    task_id: int
    ok: bool
    detail: str


class ActionTaskBulkResult(BaseModel):
    succeeded: int
    failed: int
    results: list[ActionTaskBulkItemResult]


class Member360Out(BaseModel):
    person: PersonDetailOut
    member_code: str
    whatsapp_consent: bool
    qualifications: list[MemberQualificationDetailOut]
    enrollments: list[MemberEnrollmentDetailOut]
    feedback_entries: list[SessionFeedbackOut]
    contact_logs: list[ContactLogOut]
    outbound_messages: list[MemberOutboundMessageOut]
    tasks: list[ActionTaskOut]
    audit_events: list[AuditEventOut]


class GlobalSearchHit(BaseModel):
    kind: Literal["member", "task", "event", "asset"]
    id: int
    title: str
    subtitle: str
    badge: str | None = None
    path: str


class GlobalSearchOut(BaseModel):
    query: str
    hits: list[GlobalSearchHit]


class StaffUserOut(ORMModel):
    id: int
    email: str
    full_name: str
    role: str
    active: bool
    created_at: datetime


class ProgrammeConfigOut(BaseModel):
    workspace: str
    training_window_start: date
    training_window_end: date
    training_venue: str
    max_class_size: int
    modules_required_for_deployment: int
    target_deployable_people: int
    target_asset_count: int
    cny_target_date: date
    full_rollout_target: date
    public_holidays: list[date]
    whatsapp_provider: str
    staff_roles: list[str]
    current_user_role: str
    current_user_email: str
    current_user_name: str
