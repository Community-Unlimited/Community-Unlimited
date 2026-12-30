"""Business rules for post-session feedback, contact priority queues, and passports.

Priority rule:
  Participants who tap "I'm keen — contact me!" (``keen_to_be_contacted=True``)
  are always ranked ABOVE those who did not opt in. Within each priority band,
  stronger volunteering/kopi interest and earlier submissions come first so the
  queue stays fair and actionable for CB2 / Kopinity outreach.
"""

from __future__ import annotations

from datetime import datetime
from typing import Iterable

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models import (
    Enrollment,
    Module,
    NEXT_STEP_BY_MODULE,
    Pathway,
    Person,
    Qualification,
    ScheduledEvent,
    SessionFeedback,
    utcnow,
)
from app.schemas import (
    CB1AnalyticsOut,
    ChannelMetricRowOut,
    PassportCoreProgressOut,
    PassportEnrollmentOut,
    PassportOut,
    PassportPriorityOut,
    PassportStampOut,
    PassportUpcomingEventOut,
    PersonFeedbackSummaryOut,
    RankedImprovementOut,
    SessionFeedbackOut,
    TierOut,
)
from app.services.launch_control import deployable_person_ids
from app.services.qualification import COMMUNITY_BARISTA, evaluate_tier

DEFAULT_MODULES: list[tuple[str, str, int, str, bool]] = [
    ("CB1", "Brew Techniques", 1, "core", True),
    ("CB2", "Espresso Techniques", 2, "core", True),
    ("CB3", "Food Safety and Ops", 3, "core", True),
    ("CB4", "Deployment and Advanced Skills", 4, "core", True),
    ("CB5", "Team Leader Training", 5, "leadership", False),
    ("CB6", "Precinct Leader Training", 6, "leadership", False),
    ("CB7", "Zone Leader Training", 7, "leadership", False),
]

MODULE_DISPLAY_NAMES: dict[str, str] = {
    code: name for code, name, _, _, _ in DEFAULT_MODULES
}
MODULE_DISPLAY_NAMES["COMMUNITY"] = "Community Kopi Session"
MODULE_DISPLAY_NAMES["VOLUNTEER"] = "Kopinity Community Volunteering"

IMPROVEMENT_LABELS: dict[str, str] = {
    "more_hands_on": "More hands-on brewing",
    "more_tasting": "More kopi tasting",
    "more_tips": "More tips and explanations",
    "slower_pace": "A slower pace",
    "more_questions": "More time for questions",
    "just_right": "Just right for me",
    "something_else": "Something else",
}

DECISION_SOURCE_LABELS: dict[str, str] = {
    "friend_family": "Friend, neighbour or family",
    "whatsapp": "WhatsApp message or group",
    "facebook_instagram": "Facebook or Instagram",
    "poster_flyer": "Poster, banner or flyer",
    "aac_rn_cc": "AAC, RN or community club",
    "onepa": "onePA website or app",
    "kopinity_event": "KOPINITY event or coffee demonstration",
    "kopinity_website": "KOPINITY website",
    "something_else": "Something else",
    "unknown": "Can't quite remember!",
}

_INTEREST_RANK = {"yes": 0, "maybe": 1, "no": 2}


def resolve_next_module(module_code: str, tier_next_module: str | None = None) -> str:
    code = module_code.upper()
    if code == "COMMUNITY":
        return tier_next_module or "CB1"
    return NEXT_STEP_BY_MODULE.get(code, tier_next_module or "VOLUNTEER")


def next_step_label(next_code: str | None) -> str:
    if not next_code:
        return "the next Kopinity session"
    if next_code == "VOLUNTEER":
        return "Kopinity community volunteering"
    name = MODULE_DISPLAY_NAMES.get(next_code)
    return f"{next_code} ({name})" if name else next_code


def feedback_priority_sort_key(entry: SessionFeedback) -> tuple[int, int, int, datetime, int]:
    """Sort key that guarantees keen respondents always rank above non-keen."""
    return (
        0 if entry.keen_to_be_contacted else 1,
        _INTEREST_RANK.get(entry.wants_to_volunteer, 2),
        _INTEREST_RANK.get(entry.wants_more_kopi, 2),
        entry.submitted_at,
        entry.id,
    )


def build_feedback_summary(
    entries: Iterable[SessionFeedback],
) -> PersonFeedbackSummaryOut:
    ordered = sorted(entries, key=lambda e: (e.submitted_at, e.id), reverse=True)
    if not ordered:
        return PersonFeedbackSummaryOut(
            feedback_count=0,
            keen_for_next=False,
            keen_target_module=None,
            wants_to_volunteer=None,
            wants_more_kopi=None,
            priority_tier="standard",
            latest_feedback=None,
            feedback_entries=[],
        )

    latest = ordered[0]
    keen = bool(latest.keen_to_be_contacted)
    return PersonFeedbackSummaryOut(
        feedback_count=len(ordered),
        keen_for_next=keen,
        keen_target_module=latest.next_module_code if keen else None,
        wants_to_volunteer=latest.wants_to_volunteer,
        wants_more_kopi=latest.wants_more_kopi,
        priority_tier="keen" if keen else "declined",
        latest_feedback=SessionFeedbackOut.model_validate(latest),
        feedback_entries=[SessionFeedbackOut.model_validate(e) for e in ordered],
    )


def person_priority_sort_key(
    summary: PersonFeedbackSummaryOut, created_at: datetime, preferred_name: str
) -> tuple[int, int, datetime, str]:
    """Order people so Keen is on top, Standard next, and Not Keen pushed below."""
    tier_rank = {"keen": 0, "standard": 1, "declined": 2}[summary.priority_tier]
    vol_rank = _INTEREST_RANK.get(summary.wants_to_volunteer or "", 3)
    ts = summary.latest_feedback.submitted_at if summary.latest_feedback else created_at
    return (tier_rank, vol_rank, ts, preferred_name.lower())


def mask_phone(phone_e164: str) -> str:
    if len(phone_e164) <= 4:
        return phone_e164
    prefix = phone_e164[:3] if phone_e164.startswith("+") else ""
    tail = phone_e164[-4:]
    return f"{prefix} •••• {tail}".strip()


def format_member_code(person_id: int) -> str:
    return f"CU-{person_id:04d}"


def build_passport(db: Session, person: Person) -> PassportOut:
    tier = evaluate_tier(db, person)
    now = utcnow()

    modules = list(
        db.scalars(
            select(Module)
            .join(Pathway)
            .where(Pathway.code == COMMUNITY_BARISTA)
            .order_by(Module.sequence)
        )
    )
    if modules:
        module_specs = [
            (
                m.code,
                m.name,
                m.display_title,
                m.sequence,
                m.kind,
                m.required_for_deployment,
            )
            for m in modules
        ]
    else:
        module_specs = [
            (code, name, None, seq, kind, req)
            for code, name, seq, kind, req in DEFAULT_MODULES
        ]

    quals = list(
        db.scalars(select(Qualification).where(Qualification.person_id == person.id))
    )
    qual_by_code = {q.module.code: q for q in quals if q.module is not None}

    feedback_rows = list(
        db.scalars(
            select(SessionFeedback)
            .where(SessionFeedback.person_id == person.id)
            .order_by(SessionFeedback.submitted_at.desc(), SessionFeedback.id.desc())
        )
    )
    feedback_by_code = {row.module_code.upper(): row for row in feedback_rows}

    enrollments = list(
        db.scalars(
            select(Enrollment)
            .join(ScheduledEvent)
            .where(Enrollment.person_id == person.id)
            .order_by(ScheduledEvent.starts_at.desc())
        )
    )

    upcoming_by_code: dict[str, PassportUpcomingEventOut] = {}
    passport_enrollments: list[PassportEnrollmentOut] = []
    for enr in enrollments:
        ev = enr.event
        mod_code = ev.module.code if ev.module else None
        fb_key = mod_code or "COMMUNITY"
        fb = feedback_by_code.get(fb_key)
        passport_enrollments.append(
            PassportEnrollmentOut(
                enrollment_id=enr.id,
                event_id=ev.id,
                title=ev.title,
                kind=ev.kind,
                module_code=mod_code,
                venue=ev.venue,
                starts_at=ev.starts_at,
                ends_at=ev.ends_at,
                status=enr.status,
                attended_at=enr.attended_at,
                feedback_submitted=fb is not None,
                feedback_keen=fb.keen_to_be_contacted if fb is not None else None,
            )
        )
        if (
            mod_code
            and ev.starts_at >= now
            and ev.status not in ("cancelled", "completed")
            and enr.status not in ("cancelled", "no_show")
            and mod_code not in upcoming_by_code
        ):
            upcoming_by_code[mod_code] = PassportUpcomingEventOut(
                id=ev.id,
                title=ev.title,
                venue=ev.venue,
                starts_at=ev.starts_at,
                ends_at=ev.ends_at,
            )

    stamps: list[PassportStampOut] = []
    for code, name, display_title, seq, kind, req in module_specs:
        q = qual_by_code.get(code)
        fb = feedback_by_code.get(code)
        upcoming = upcoming_by_code.get(code)

        if q is not None and q.is_effective:
            stamp_status = "approved"
        elif q is not None and q.status == "pending_approval":
            stamp_status = "pending_approval"
        elif upcoming is not None:
            stamp_status = "enrolled"
        elif tier.next_module == code:
            stamp_status = "next"
        else:
            stamp_status = "locked"

        stamps.append(
            PassportStampOut(
                code=code,
                name=name,
                display_title=display_title,
                sequence=seq,
                kind=kind,
                required_for_deployment=req,
                status=stamp_status,  # type: ignore[arg-type]
                achieved_at=q.achieved_at if q else None,
                approved_at=q.approved_at if q else None,
                upcoming_event=upcoming,
                feedback_submitted=fb is not None,
                feedback_keen=fb.keen_to_be_contacted if fb is not None else None,
            )
        )

    core_total = sum(1 for s in stamps if s.required_for_deployment) or 4
    core_completed = len(tier.core_completed)
    core_pct = min(100, round((core_completed / core_total) * 100)) if core_total else 0

    summary = build_feedback_summary(feedback_rows)
    if summary.keen_for_next:
        target = next_step_label(summary.keen_target_module)
        priority_msg = (
            f"You're on our priority contact list for {target}! "
            "Our team will reach out when the next session opens."
        )
    elif summary.feedback_count > 0:
        priority_msg = (
            "Thanks for sharing your feedback! You can switch to 'I'm keen — contact me!' "
            "anytime if you'd like priority updates for the next session."
        )
    else:
        priority_msg = (
            "Finished a session? Complete the 2-minute check-in to get priority "
            "contact for your next Kopinity session."
        )

    return PassportOut(
        person_id=person.id,
        member_code=format_member_code(person.id),
        preferred_name=person.preferred_name,
        phone_masked=mask_phone(person.phone_e164),
        registered_at=person.created_at,
        registration_decision_source=person.decision_source,
        interests=[i.interest for i in person.interests],
        tier=TierOut(**tier.as_dict),  # type: ignore[arg-type]
        core_progress=PassportCoreProgressOut(
            completed=core_completed,
            total=core_total,
            percent=core_pct,
        ),
        stamps=stamps,
        enrollments=passport_enrollments,
        feedback_entries=[SessionFeedbackOut.model_validate(f) for f in feedback_rows],
        priority_status=PassportPriorityOut(
            keen_for_next=summary.keen_for_next,
            target_module=summary.keen_target_module,
            wants_to_volunteer=summary.wants_to_volunteer,
            message=priority_msg,
        ),
    )


def build_cb1_analytics(
    db: Session, *, include_test: bool = False, include_free_text: bool = True
) -> CB1AnalyticsOut:
    """Section 07: aggregate CB1 cohort & channel intelligence.

    Reports interest separately from actual outcomes, keeps self-reported first
    awareness, decision source, and observed UTM tags strictly separate, and
    never divides by zero.
    """
    people_stmt = select(Person)
    if not include_test:
        people_stmt = people_stmt.where(Person.is_test.is_(False))
    people = list(db.scalars(people_stmt))
    included_person_ids = {p.id for p in people}

    cb1_feedback = [
        row
        for row in db.scalars(
            select(SessionFeedback).where(SessionFeedback.module_code == "CB1")
        )
        if row.person_id in included_person_ids
    ]
    enrollments = [
        enr
        for enr in db.scalars(select(Enrollment))
        if enr.person_id in included_person_ids
    ]
    deployable_ids = deployable_person_ids(db) & included_person_ids

    cb1_attendee_ids: set[int] = set()
    cb2_enrolled_ids: set[int] = set()
    cb2_attended_ids: set[int] = set()

    for enr in enrollments:
        ev = enr.event
        mod_code = ev.module.code.upper() if ev and ev.module else None
        is_attended = enr.attended_at is not None or enr.status in (
            "attended",
            "completed",
        )
        if mod_code == "CB1" and is_attended:
            cb1_attendee_ids.add(enr.person_id)
        if mod_code == "CB2":
            if enr.status not in ("cancelled", "no_show"):
                cb2_enrolled_ids.add(enr.person_id)
            if is_attended:
                cb2_attended_ids.add(enr.person_id)

    fb_count = len(cb1_feedback)
    cb1_attendees = len(cb1_attendee_ids)
    completion_pct = (
        round((fb_count / cb1_attendees) * 100, 1) if cb1_attendees > 0 else None
    )

    satisfaction_counts = {"loved": 0, "good": 0, "okay": 0}
    confidence_counts = {"confident": 0, "getting_there": 0, "needs_guidance": 0}
    cb2_interest_counts = {"yes": 0, "maybe": 0, "no": 0}
    community_interest_counts = {"yes": 0, "maybe": 0, "no": 0}

    improvement_counts: dict[str, int] = {}
    improvement_others: list[str] = []

    cb2_opt_ins = 0
    community_opt_ins = 0
    attr_known = 0
    attr_unknown = 0
    attr_blank = 0

    fb_by_person: dict[int, SessionFeedback] = {}
    for row in cb1_feedback:
        fb_by_person[row.person_id] = row
        if row.session_enjoyment in satisfaction_counts:
            satisfaction_counts[row.session_enjoyment] += 1
        if row.brewing_confidence in confidence_counts:
            confidence_counts[row.brewing_confidence] += 1
        if row.wants_more_kopi in cb2_interest_counts:
            cb2_interest_counts[row.wants_more_kopi] += 1
        if row.wants_to_volunteer in community_interest_counts:
            community_interest_counts[row.wants_to_volunteer] += 1
        if row.contact_opt_in_cb2 is True:
            cb2_opt_ins += 1
        if row.contact_opt_in_community is True:
            community_opt_ins += 1
        if row.improvement_priority:
            improvement_counts[row.improvement_priority] = (
                improvement_counts.get(row.improvement_priority, 0) + 1
            )
            if row.improvement_priority == "something_else" and row.improvement_other:
                improvement_others.append(row.improvement_other)

        if row.decision_source is None:
            attr_blank += 1
        elif row.decision_source == "unknown":
            attr_unknown += 1
        else:
            attr_known += 1

    ranked_improvements = [
        RankedImprovementOut(
            code=code,
            label=IMPROVEMENT_LABELS.get(code, code),
            count=count,
            other_notes=(
                improvement_others
                if include_free_text and code == "something_else"
                else []
            ),
        )
        for code, count in sorted(
            improvement_counts.items(), key=lambda kv: (-kv[1], kv[0])
        )
    ]

    attribution_coverage_pct = (
        round((attr_known / fb_count) * 100, 1) if fb_count > 0 else None
    )

    # Channel breakdown by self-reported decision source (registration or CB1 feedback)
    channel_buckets: dict[str, dict[str, set[int]]] = {}
    first_awareness_counts: dict[str, int] = {}
    observed_utm_counts: dict[str, int] = {}

    for p in people:
        if p.first_awareness_source:
            first_awareness_counts[p.first_awareness_source] = (
                first_awareness_counts.get(p.first_awareness_source, 0) + 1
            )
        if p.utm_source:
            observed_utm_counts[p.utm_source] = (
                observed_utm_counts.get(p.utm_source, 0) + 1
            )

        fb = fb_by_person.get(p.id)
        effective_source = (
            fb.decision_source
            if fb is not None and fb.decision_source is not None
            else p.decision_source
        )
        if effective_source is None:
            continue
        bucket = channel_buckets.setdefault(
            effective_source,
            {
                "registrations": set(),
                "cb1_attendees": set(),
                "cb1_feedback": set(),
                "cb2_enrolments": set(),
                "deployable": set(),
            },
        )
        bucket["registrations"].add(p.id)
        if p.id in cb1_attendee_ids:
            bucket["cb1_attendees"].add(p.id)
        if fb is not None:
            bucket["cb1_feedback"].add(p.id)
        if p.id in cb2_enrolled_ids:
            bucket["cb2_enrolments"].add(p.id)
        if p.id in deployable_ids:
            bucket["deployable"].add(p.id)

    decision_source_channels = [
        ChannelMetricRowOut(
            channel=ch,
            label=DECISION_SOURCE_LABELS.get(ch, ch),
            registrations=len(sets["registrations"]),
            cb1_attendees=len(sets["cb1_attendees"]),
            cb1_feedback_count=len(sets["cb1_feedback"]),
            cb2_enrolments=len(sets["cb2_enrolments"]),
            deployable_volunteers=len(sets["deployable"]),
            direct_spend=None,
            staff_hours=None,
            cost_per_attendee=None,
            cost_per_converted=None,
        )
        for ch, sets in sorted(
            channel_buckets.items(),
            key=lambda kv: (-len(kv[1]["cb1_feedback"]), -len(kv[1]["registrations"]), kv[0]),
        )
    ]

    return CB1AnalyticsOut(
        cb1_attendees=cb1_attendees,
        cb1_feedback_count=fb_count,
        feedback_completion_pct=completion_pct,
        satisfaction_counts=satisfaction_counts,
        confidence_counts=confidence_counts,
        ranked_improvements=ranked_improvements,
        cb2_interest_counts=cb2_interest_counts,
        cb2_contact_opt_ins=cb2_opt_ins,
        cb2_actual_enrolments=len(cb2_enrolled_ids),
        cb2_actual_attendance=len(cb2_attended_ids),
        community_interest_counts=community_interest_counts,
        community_contact_opt_ins=community_opt_ins,
        actual_deployable_volunteers=len(deployable_ids),
        attribution_known_count=attr_known,
        attribution_unknown_count=attr_unknown,
        attribution_blank_count=attr_blank,
        attribution_coverage_pct=attribution_coverage_pct,
        decision_source_channels=decision_source_channels,
        first_awareness_channels=first_awareness_counts,
        observed_utm_channels=observed_utm_counts,
    )
