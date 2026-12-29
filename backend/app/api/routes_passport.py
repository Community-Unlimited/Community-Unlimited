"""Public user-facing Kopinity Passport & 2-minute post-session feedback routes.

Passwordless by design (CU-OS Section 18): residents verify using their
registered mobile number + last 3 digits & letter of NRIC, or continue straight
from event registration via a scoped member passport token.
"""

from __future__ import annotations

import hmac
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, status
from fastapi.security import HTTPAuthorizationCredentials
from sqlalchemy import select

from app.deps import CurrentPassportPerson, DbSession, bearer
from app.models import Enrollment, Module, Person, ScheduledEvent, SessionFeedback, utcnow
from app.schemas import (
    FeedbackOptInRequest,
    FeedbackOptInResponse,
    PassportLookupRequest,
    PassportLookupResponse,
    PassportOut,
    PublicEventInfoOut,
    SessionFeedbackOut,
    SessionFeedbackRequest,
    SessionFeedbackResponse,
)
from app.security import create_passport_token, decode_passport_token
from app.services import audit
from app.services.feedback import (
    MODULE_DISPLAY_NAMES,
    build_passport,
    next_step_label,
    resolve_next_module,
)
from app.services.qualification import award_from_feedback, evaluate_tier

router = APIRouter(prefix="/api/passport", tags=["passport"])

_NOT_REGISTERED_DETAIL = (
    "We didn't find this mobile number in Kopinity yet. "
    "Please complete the quick event registration first."
)

_NRIC_MISMATCH_DETAIL = (
    "The NRIC characters didn't match our record for this mobile number. "
    "Please double-check and try again."
)


def _verify_person_credentials(
    db: DbSession, phone_e164: str, nric_last4: str
) -> Person:
    person = db.scalar(select(Person).where(Person.phone_e164 == phone_e164))
    if person is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=_NOT_REGISTERED_DETAIL,
        )
    if not person.nric_last4:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail=_NRIC_MISMATCH_DETAIL,
        )
    stored = person.nric_last4.strip().upper()
    supplied = nric_last4.strip().upper()
    exact_match = hmac.compare_digest(stored, supplied)
    suffix_match = (
        len(supplied) == 3
        and len(stored) == 4
        and hmac.compare_digest(stored[-3:], supplied)
    )
    if not (exact_match or suffix_match):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail=_NRIC_MISMATCH_DETAIL,
        )
    return person


@router.post("/lookup", response_model=PassportLookupResponse)
def lookup_passport(
    payload: PassportLookupRequest, db: DbSession
) -> PassportLookupResponse:
    """Unlock a member's Kopinity Passport using mobile number + NRIC last 4."""
    person = _verify_person_credentials(db, payload.phone, payload.nric_last4)
    token = create_passport_token(person.id)
    return PassportLookupResponse(
        passport_token=token,
        passport=build_passport(db, person),
    )


@router.get("/me", response_model=PassportOut)
def get_my_passport(
    person: CurrentPassportPerson, db: DbSession
) -> PassportOut:
    """Return the signed-in member's Kopinity Passport and Progress Board."""
    return build_passport(db, person)


@router.get("/events/{event_id}", response_model=PublicEventInfoOut)
def get_public_event_info(event_id: int, db: DbSession) -> PublicEventInfoOut:
    """Non-PII session metadata for QR post-session feedback links."""
    event = db.get(ScheduledEvent, event_id)
    if event is None:
        raise HTTPException(status_code=404, detail="session not found")

    mod_code = event.module.code if event.module else "COMMUNITY"
    mod_name = (
        event.module.name
        if event.module
        else MODULE_DISPLAY_NAMES.get(mod_code, "Community Session")
    )
    next_code = resolve_next_module(mod_code)
    next_name = MODULE_DISPLAY_NAMES.get(next_code)

    return PublicEventInfoOut(
        id=event.id,
        title=event.title,
        kind=event.kind,
        module_code=mod_code,
        module_name=mod_name,
        venue=event.venue,
        starts_at=event.starts_at,
        ends_at=event.ends_at,
        next_module_code=next_code,
        next_module_name=next_name,
    )


@router.post("/feedback", response_model=SessionFeedbackResponse)
def submit_session_feedback(
    payload: SessionFeedbackRequest,
    db: DbSession,
    credentials: Annotated[HTTPAuthorizationCredentials | None, Depends(bearer)] = None,
) -> SessionFeedbackResponse:
    """Submit a 2-minute post-session feedback & Kopinity check-in.

    Enforces one submission per participant per session (409 on duplicate) and
    populates session metadata (event_id, trainer_id, session_date) from
    authenticated Passport/enrollment records.
    """
    person: Person | None = None
    if credentials is not None:
        person_id = decode_passport_token(credentials.credentials)
        if person_id is not None:
            person = db.get(Person, person_id)

    if person is None:
        if not payload.phone or not payload.nric_last4:
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail=(
                    "Please enter your registered mobile number and last 3 characters "
                    "of your NRIC so we can link your feedback to your passport."
                ),
            )
        person = _verify_person_credentials(db, payload.phone, payload.nric_last4)

    module_code = payload.module_code.upper()
    event: ScheduledEvent | None = None
    if payload.event_id is not None:
        event = db.get(ScheduledEvent, payload.event_id)
        if event is None:
            raise HTTPException(status_code=404, detail="session not found")
        if event.module is not None:
            module_code = event.module.code.upper()
    else:
        # Auto-link to the participant's most recent enrollment for this module if any
        latest_enr = db.scalar(
            select(Enrollment)
            .join(ScheduledEvent)
            .outerjoin(Module, ScheduledEvent.module_id == Module.id)
            .where(
                Enrollment.person_id == person.id,
                Module.code == module_code,
            )
            .order_by(ScheduledEvent.starts_at.desc())
        )
        if latest_enr is not None:
            event = latest_enr.event

    if module_code == "CB1":
        if payload.brewing_confidence is None:
            raise HTTPException(
                status_code=422,
                detail="Please let us know how ready you feel to brew your own cup of kopi (Q2).",
            )
        if payload.improvement_priority is None:
            raise HTTPException(
                status_code=422,
                detail="Please pick the one improvement that would help you most (Q3).",
            )

    existing = db.scalar(
        select(SessionFeedback).where(
            SessionFeedback.person_id == person.id,
            SessionFeedback.module_code == module_code,
        )
    )
    if existing is not None:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=f"You've already submitted your {module_code} feedback.",
        )

    now = utcnow()
    # End-of-class physical QR feedback certifies class completion and grants
    # the corresponding module stamp (CB1–CB7) immediately.
    award_from_feedback(db, person, module_code, awarded_at=now)

    tier = evaluate_tier(db, person)
    next_code = resolve_next_module(module_code, tier.next_module)
    clean_comments = (payload.comments or "").strip() or None
    clean_improvement_other = (
        (payload.improvement_other or "").strip() or None
        if payload.improvement_priority == "something_else"
        else None
    )

    # Attribution (Section 05): reuse registration decision_source if Q6 skipped;
    # keep explicit "unknown" strictly distinct from NULL/blank.
    if payload.decision_source is not None:
        decision_source = payload.decision_source
        decision_source_other = (
            (payload.decision_source_other or "").strip() or None
            if decision_source == "something_else"
            else None
        )
    elif person.decision_source is not None:
        decision_source = person.decision_source
        decision_source_other = person.decision_source_other
    else:
        decision_source = None
        decision_source_other = None

    opt_in_cb2 = payload.contact_opt_in_cb2
    opt_in_comm = payload.contact_opt_in_community
    if opt_in_cb2 is not None or opt_in_comm is not None:
        keen = bool(opt_in_cb2 or opt_in_comm)
    elif payload.keen_to_be_contacted is not None:
        keen = payload.keen_to_be_contacted
    else:
        keen = False

    record = SessionFeedback(
        person_id=person.id,
        event_id=event.id if event is not None else None,
        trainer_id=event.trainer_id if event is not None else None,
        session_date=event.starts_at if event is not None else None,
        module_code=module_code,
        next_module_code=next_code,
        session_enjoyment=payload.session_enjoyment,
        brewing_confidence=payload.brewing_confidence,
        improvement_priority=payload.improvement_priority,
        improvement_other=clean_improvement_other,
        wants_more_kopi=payload.wants_more_kopi,
        wants_to_volunteer=payload.wants_to_volunteer,
        contact_opt_in_cb2=opt_in_cb2,
        contact_opt_in_community=opt_in_comm,
        keen_to_be_contacted=keen,
        decision_source=decision_source,
        decision_source_other=decision_source_other,
        comments=clean_comments,
        submitted_at=now,
    )
    db.add(record)
    db.flush()

    audit.record(
        db,
        action="feedback.submitted",
        entity_type="session_feedback",
        entity_id=record.id,
        actor_type="system",
        summary=(
            f"{person.preferred_name} submitted {module_code} feedback "
            f"({'KEEN' if record.keen_to_be_contacted else 'standard'})"
        ),
        detail={
            "person_id": person.id,
            "module_code": module_code,
            "next_module_code": next_code,
            "keen_to_be_contacted": record.keen_to_be_contacted,
            "contact_opt_in_cb2": record.contact_opt_in_cb2,
            "contact_opt_in_community": record.contact_opt_in_community,
            "wants_more_kopi": record.wants_more_kopi,
            "wants_to_volunteer": record.wants_to_volunteer,
            "brewing_confidence": record.brewing_confidence,
            "improvement_priority": record.improvement_priority,
            "decision_source": record.decision_source,
        },
    )
    db.commit()
    db.refresh(record)

    target_label = next_step_label(next_code)
    if record.contact_opt_in_cb2 and record.contact_opt_in_community:
        banner = (
            "You're on our priority contact list for both CB2 details "
            "and Kopinity community volunteering."
        )
    elif record.contact_opt_in_cb2:
        banner = (
            "You're on our priority list to receive CB2 (Espresso Techniques) details."
        )
    elif record.contact_opt_in_community:
        banner = (
            "We'll share flexible ways you can help your community with Kopinity."
        )
    elif record.keen_to_be_contacted:
        banner = (
            f"You're on the priority contact list for {target_label}! "
            "Our Kopinity team will reach out to you first when the next slots open."
        )
    else:
        banner = (
            "Every great community starts somewhere. Ours starts with a cup."
        )

    return SessionFeedbackResponse(
        feedback=SessionFeedbackOut.model_validate(record),
        passport_token=create_passport_token(person.id),
        priority_banner=banner,
    )


@router.patch("/feedback/{feedback_id}/opt-ins", response_model=FeedbackOptInResponse)
def update_feedback_opt_ins(
    feedback_id: int,
    payload: FeedbackOptInRequest,
    person: CurrentPassportPerson,
    db: DbSession,
) -> FeedbackOptInResponse:
    """Capture or update separate CB2 and Community contact opt-ins (Section 03)."""
    record = db.get(SessionFeedback, feedback_id)
    if record is None or record.person_id != person.id:
        raise HTTPException(status_code=404, detail="feedback submission not found")

    updates = payload.model_dump(exclude_unset=True)
    if "contact_opt_in_cb2" in updates:
        record.contact_opt_in_cb2 = payload.contact_opt_in_cb2
    if "contact_opt_in_community" in updates:
        record.contact_opt_in_community = payload.contact_opt_in_community

    record.keen_to_be_contacted = bool(
        record.contact_opt_in_cb2 or record.contact_opt_in_community
    )

    audit.record(
        db,
        action="feedback.opt_ins_updated",
        entity_type="session_feedback",
        entity_id=record.id,
        actor_type="system",
        summary=(
            f"{person.preferred_name} updated {record.module_code} contact opt-ins "
            f"(cb2={record.contact_opt_in_cb2}, community={record.contact_opt_in_community})"
        ),
        detail={
            "person_id": person.id,
            "module_code": record.module_code,
            "contact_opt_in_cb2": record.contact_opt_in_cb2,
            "contact_opt_in_community": record.contact_opt_in_community,
            "keen_to_be_contacted": record.keen_to_be_contacted,
        },
    )
    db.commit()
    db.refresh(record)

    if record.contact_opt_in_cb2 and record.contact_opt_in_community:
        banner = (
            "Saved! We've noted your priority contact opt-in for both CB2 details "
            "and Kopinity community volunteering."
        )
    elif record.contact_opt_in_cb2:
        banner = (
            "Saved! You're on our priority list to receive CB2 (Espresso Techniques) details."
        )
    elif record.contact_opt_in_community:
        banner = (
            "Saved! We'll share flexible ways you can help your community with Kopinity."
        )
    else:
        banner = (
            "Preferences saved — no pressure, no obligations. There's always a place for you at our table."
        )

    return FeedbackOptInResponse(
        feedback=SessionFeedbackOut.model_validate(record),
        priority_banner=banner,
    )
