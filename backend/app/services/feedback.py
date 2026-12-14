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
    PassportCoreProgressOut,
    PassportEnrollmentOut,
    PassportOut,
    PassportPriorityOut,
    PassportStampOut,
    PassportUpcomingEventOut,
    PersonFeedbackSummaryOut,
    SessionFeedbackOut,
    TierOut,
)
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
