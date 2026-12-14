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
from app.models import Person, ScheduledEvent, SessionFeedback, utcnow
from app.schemas import (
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
from app.services.qualification import evaluate_tier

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
    """Submit or update a 2-minute post-session feedback & Kopinity interest check-in."""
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
                    "Please enter your registered mobile number and last 3 digits & "
                    "letter of your NRIC so we can link your feedback to your passport."
                ),
            )
        person = _verify_person_credentials(db, payload.phone, payload.nric_last4)

    module_code = payload.module_code.upper()
    event_id = payload.event_id
    if event_id is not None:
        event = db.get(ScheduledEvent, event_id)
        if event is None:
            raise HTTPException(status_code=404, detail="session not found")
        if event.module is not None:
            module_code = event.module.code.upper()

    tier = evaluate_tier(db, person)
    next_code = resolve_next_module(module_code, tier.next_module)
    clean_comments = (payload.comments or "").strip() or None
    now = utcnow()

    existing = db.scalar(
        select(SessionFeedback).where(
            SessionFeedback.person_id == person.id,
            SessionFeedback.module_code == module_code,
        )
    )
    if existing is not None:
        existing.event_id = event_id if event_id is not None else existing.event_id
        existing.next_module_code = next_code
        existing.session_enjoyment = payload.session_enjoyment
        existing.wants_more_kopi = payload.wants_more_kopi
        existing.wants_to_volunteer = payload.wants_to_volunteer
        existing.keen_to_be_contacted = payload.keen_to_be_contacted
        existing.comments = clean_comments
        existing.submitted_at = now
        record = existing
    else:
        record = SessionFeedback(
            person_id=person.id,
            event_id=event_id,
            module_code=module_code,
            next_module_code=next_code,
            session_enjoyment=payload.session_enjoyment,
            wants_more_kopi=payload.wants_more_kopi,
            wants_to_volunteer=payload.wants_to_volunteer,
            keen_to_be_contacted=payload.keen_to_be_contacted,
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
            f"({'KEEN' if record.keen_to_be_contacted else 'not keen'})"
        ),
        detail={
            "person_id": person.id,
            "module_code": module_code,
            "next_module_code": next_code,
            "keen_to_be_contacted": record.keen_to_be_contacted,
            "wants_more_kopi": record.wants_more_kopi,
            "wants_to_volunteer": record.wants_to_volunteer,
        },
    )
    db.commit()
    db.refresh(record)

    target_label = next_step_label(next_code)
    if record.keen_to_be_contacted:
        banner = (
            f"You're on the priority contact list for {target_label}! "
            "Our Kopinity team will reach out to you first when the next slots open."
        )
    else:
        banner = (
            "Thank you for sharing your thoughts! Your Kopinity Passport is saved — "
            "you can update your interest anytime if you'd like to join future sessions."
        )

    return SessionFeedbackResponse(
        feedback=SessionFeedbackOut.model_validate(record),
        passport_token=create_passport_token(person.id),
        priority_banner=banner,
    )
