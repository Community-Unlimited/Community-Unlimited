"""Public user-facing Kopinity Passport & 2-minute post-session feedback routes.

Passwordless by design (CU-OS Section 18): residents verify using their
registered mobile number + last 3 digits & letter of NRIC, or continue straight
from event registration via a scoped member passport token.
"""

from __future__ import annotations

import hmac
from datetime import datetime
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Request, status
from fastapi.security import HTTPAuthorizationCredentials
from sqlalchemy import select, update

from app.deps import CurrentPassportPerson, DbSession, bearer
from app.models import Enrollment, Module, Person, ScheduledEvent, SessionFeedback, utcnow
from app.models.feedback import (
    CB2_CB3_READINESS_CHOICES,
    CB2_COUNTER_READINESS_CHOICES,
    CB2_SKILLS_CHOICES,
)
from app.rate_limit import (
    check_passport_attempt,
    record_passport_failure,
    record_passport_success,
)
from app.schemas import (
    CB2EligibilityOut,
    CB2EnrollmentSummaryOut,
    CB2RegisterRequest,
    CB2RegisterResponse,
    CB2SessionOptionOut,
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
    format_member_code,
    mask_phone,
    next_step_label,
    resolve_next_module,
)
from app.services.qualification import award_from_feedback, evaluate_tier
from app.whatsapp import outbox

router = APIRouter(prefix="/api/passport", tags=["passport"])

_CB2_BOOKABLE_EVENT_STATUSES = ("open", "full", "waitlist")
_CB2_ACTIVE_ENROLLMENT_STATUSES = ("registered", "confirmed", "waitlisted", "invited")

_VERIFICATION_FAILED_DETAIL = (
    "We couldn't verify those details. Please check your mobile number and "
    "the last 4 characters of your NRIC (3 digits and letter, e.g. 123A), "
    "or register first if you're new to Kopinity."
)


def _verify_person_credentials(
    request: Request, db: DbSession, phone_e164: str, nric_last4: str
) -> Person:
    phone_fail_key, ip_fail_key = check_passport_attempt(request, phone_e164)
    person = db.scalar(select(Person).where(Person.phone_e164 == phone_e164))
    supplied = nric_last4.strip().upper()

    # Always execute a constant-time comparison and return the exact same 401
    # error regardless of whether the mobile number is registered or the NRIC
    # did not match — preventing phone-number enumeration.
    stored = (person.nric_last4 or "").strip().upper() if person is not None else ""
    valid_stored = len(stored) == 4
    candidate = stored if valid_stored else "000A"
    matched = hmac.compare_digest(candidate, supplied) and valid_stored and person is not None

    if not matched:
        record_passport_failure(phone_fail_key, ip_fail_key)
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail=_VERIFICATION_FAILED_DETAIL,
        )

    record_passport_success(phone_fail_key)
    return person


@router.post("/lookup", response_model=PassportLookupResponse)
def lookup_passport(
    payload: PassportLookupRequest, request: Request, db: DbSession
) -> PassportLookupResponse:
    """Unlock a member's Kopinity Passport using mobile number + full NRIC last 4."""
    person = _verify_person_credentials(request, db, payload.phone, payload.nric_last4)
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
    if (
        event is None
        or event.kind not in ("training", "community")
        or event.status in ("draft", "cancelled")
    ):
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
    request: Request,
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
                    "Please enter your registered mobile number and last 4 characters "
                    "of your NRIC (3 digits and letter, e.g. 123A) so we can link your feedback to your passport."
                ),
            )
        person = _verify_person_credentials(request, db, payload.phone, payload.nric_last4)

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

    clean_extra: dict[str, object] | None = None
    if module_code == "CB2" and payload.extra_responses is not None:
        raw_extra = payload.extra_responses
        skills = raw_extra.get("cb2_skills_to_improve")
        if (
            not isinstance(skills, list)
            or not (1 <= len(skills) <= 2)
            or any(s not in CB2_SKILLS_CHOICES for s in skills)
            or len(set(skills)) != len(skills)
        ):
            raise HTTPException(
                status_code=422,
                detail="Please pick 1 or 2 skills you would like to get better at (Q3).",
            )
        counter = raw_extra.get("cb2_counter_readiness")
        if counter not in CB2_COUNTER_READINESS_CHOICES:
            raise HTTPException(
                status_code=422,
                detail="Please share how you feel about brewing behind a Kopi Corner counter (Q5).",
            )
        cb3_ready = raw_extra.get("cb2_cb3_readiness")
        if (
            not isinstance(cb3_ready, list)
            or not (1 <= len(cb3_ready) <= 2)
            or any(c not in CB2_CB3_READINESS_CHOICES for c in cb3_ready)
            or len(set(cb3_ready)) != len(cb3_ready)
        ):
            raise HTTPException(
                status_code=422,
                detail="Please choose 1 or both options for CB3: Vibe Catalyst (Q6).",
            )
        clean_extra = {
            "cb2_skills_to_improve": list(skills),
            "cb2_counter_readiness": counter,
            "cb2_cb3_readiness": list(cb3_ready),
        }
    elif payload.extra_responses is not None:
        clean_extra = dict(payload.extra_responses)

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
        extra_responses=clean_extra,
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
            "extra_responses": record.extra_responses,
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


# --------------------------------------------------------------------------
# CB2 self-registration (eligible registered members with approved CB1 only)
# --------------------------------------------------------------------------


def _lock_event(db: DbSession, event_id: int) -> ScheduledEvent:
    """Serialize self-registration seat checks against concurrent requests."""
    if db.get_bind().dialect.name == "sqlite":
        db.execute(
            update(ScheduledEvent)
            .where(ScheduledEvent.id == event_id)
            .values(id=ScheduledEvent.id, updated_at=ScheduledEvent.updated_at)
        )
    event = db.get(ScheduledEvent, event_id, with_for_update=True)
    if event is None:
        raise HTTPException(status_code=404, detail="session not found")
    return event


def _find_active_cb2_enrollment(
    db: DbSession, person_id: int, now: datetime
) -> Enrollment | None:
    return db.scalar(
        select(Enrollment)
        .join(ScheduledEvent)
        .join(Module, ScheduledEvent.module_id == Module.id)
        .where(
            Enrollment.person_id == person_id,
            Enrollment.status.in_(_CB2_ACTIVE_ENROLLMENT_STATUSES),
            ScheduledEvent.kind == "training",
            Module.code == "CB2",
            ScheduledEvent.ends_at >= now,
            ScheduledEvent.status.not_in(("cancelled", "completed")),
        )
        .order_by(ScheduledEvent.starts_at.asc(), Enrollment.id.asc())
    )


def _list_open_cb2_sessions(
    db: DbSession, now: datetime
) -> list[CB2SessionOptionOut]:
    events = list(
        db.scalars(
            select(ScheduledEvent)
            .join(Module, ScheduledEvent.module_id == Module.id)
            .where(
                ScheduledEvent.kind == "training",
                Module.code == "CB2",
                ScheduledEvent.status.in_(_CB2_BOOKABLE_EVENT_STATUSES),
                ScheduledEvent.starts_at >= now,
            )
            .order_by(ScheduledEvent.starts_at.asc(), ScheduledEvent.id.asc())
        )
    )
    return [
        CB2SessionOptionOut(
            id=ev.id,
            title=ev.title,
            venue=ev.venue,
            starts_at=ev.starts_at,
            ends_at=ev.ends_at,
            capacity=ev.capacity,
            seats_taken=ev.seats_taken,
            seats_available=ev.seats_available,
            is_full=ev.status == "waitlist" or ev.seats_available <= 0,
            status=ev.status,
            # Never expose internal staff notes to members on public CB2 listing.
            notes=None,
        )
        for ev in events
    ]


def _cb2_enrollment_summary(enrollment: Enrollment) -> CB2EnrollmentSummaryOut:
    ev = enrollment.event
    return CB2EnrollmentSummaryOut(
        enrollment_id=enrollment.id,
        event_id=ev.id,
        title=ev.title,
        venue=ev.venue,
        starts_at=ev.starts_at,
        ends_at=ev.ends_at,
        status=enrollment.status,
        waitlisted=enrollment.status == "waitlisted",
    )


@router.get("/cb2/status", response_model=CB2EligibilityOut)
def get_cb2_registration_status(
    person: CurrentPassportPerson, db: DbSession
) -> CB2EligibilityOut:
    """Check whether the verified member is eligible to register for CB2 and list open dates.

    Eligibility strictly requires an approved CB1 qualification (earned via CB1
    post-session QR feedback or staff approval).
    """
    now = utcnow()
    tier = evaluate_tier(db, person)
    cb1_completed = "CB1" in tier.core_completed
    cb1_pending = "CB1" in tier.pending_approval
    cb2_completed = "CB2" in tier.core_completed
    cb2_pending = "CB2" in tier.pending_approval
    active_enr = _find_active_cb2_enrollment(db, person.id, now)

    sessions: list[CB2SessionOptionOut] = []
    if cb2_completed:
        state = "already_completed"
        eligible = False
        message = (
            "You have already completed CB2 (Espresso Techniques) "
            "and earned your CB2 stamp!"
        )
    elif cb2_pending:
        state = "already_completed"
        eligible = False
        message = (
            "You have already attended CB2 (Espresso Techniques), "
            "and your stamp is awaiting trainer sign-off."
        )
    elif not cb1_completed:
        state = "cb1_incomplete"
        eligible = False
        if cb1_pending:
            message = (
                "We see you attended CB1 (Brew Techniques), and your CB1 stamp "
                "is awaiting trainer approval. Once approved, you can register for CB2."
            )
        else:
            message = (
                "Only registered members who have completed CB1 (Brew Techniques) "
                "can apply for CB2."
            )
    elif active_enr is not None:
        state = "already_enrolled"
        eligible = False
        message = (
            "You're already on the waitlist for an upcoming CB2 session."
            if active_enr.status == "waitlisted"
            else "You're already registered for an upcoming CB2 session."
        )
    else:
        state = "eligible"
        eligible = True
        sessions = _list_open_cb2_sessions(db, now)
        has_open_sessions = any(not s.is_full for s in sessions)
        if has_open_sessions:
            message = "Choose an available CB2 session below to book your slot."
        elif sessions:
            message = (
                "All upcoming CB2 sessions are currently full — "
                "we'll let you know as soon as new dates open."
            )
        else:
            message = (
                "You're eligible for CB2! No upcoming CB2 dates are open for "
                "booking right now — we'll let you know as soon as new dates open."
            )

    return CB2EligibilityOut(
        person_id=person.id,
        member_code=format_member_code(person.id),
        preferred_name=person.preferred_name,
        phone_masked=mask_phone(person.phone_e164),
        cb1_completed=cb1_completed,
        cb1_pending=cb1_pending,
        cb2_completed=cb2_completed,
        cb2_pending=cb2_pending,
        eligible=eligible,
        eligibility_state=state,  # type: ignore[arg-type]
        message=message,
        active_enrollment=(
            _cb2_enrollment_summary(active_enr) if active_enr is not None else None
        ),
        sessions=sessions,
    )


@router.post("/cb2/register", response_model=CB2RegisterResponse)
def register_for_cb2(
    payload: CB2RegisterRequest,
    person: CurrentPassportPerson,
    db: DbSession,
) -> CB2RegisterResponse:
    """Self-register an eligible member (approved CB1) into a scheduled CB2 session.

    Enforces locked capacity atomically; full sessions are unavailable and
    refused with 409 Conflict rather than waitlisted or overbooked.
    """
    now = utcnow()
    tier = evaluate_tier(db, person)
    cb1_completed = "CB1" in tier.core_completed
    cb1_pending = "CB1" in tier.pending_approval
    cb2_completed = "CB2" in tier.core_completed
    cb2_pending = "CB2" in tier.pending_approval

    if cb2_completed or cb2_pending:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Our records show you have already completed CB2 (Espresso Techniques).",
        )

    if not cb1_completed:
        detail = (
            "Your CB1 (Brew Techniques) attendance is still awaiting trainer approval. "
            "Once approved, you can register for CB2."
            if cb1_pending
            else "Only registered members who have completed CB1 (Brew Techniques) can register for CB2."
        )
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail=detail)

    event = _lock_event(db, payload.event_id)
    db.refresh(event, attribute_names=["enrollments", "module"])

    if (
        event.kind != "training"
        or event.module is None
        or event.module.code.upper() != "CB2"
    ):
        raise HTTPException(
            status_code=422,
            detail="The selected session is not a CB2 workshop.",
        )

    if event.status not in _CB2_BOOKABLE_EVENT_STATUSES:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="This CB2 session is not open for registration.",
        )

    if event.starts_at < now:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="This CB2 session has already started or ended.",
        )

    if event.status in ("full", "waitlist") or event.seats_taken >= event.capacity:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="This CB2 session is full and no longer available. Please choose another available session.",
        )

    active_enr = _find_active_cb2_enrollment(db, person.id, now)
    if active_enr is not None:
        if active_enr.event_id == event.id:
            detail = (
                "You are already on the waitlist for this CB2 session."
                if active_enr.status == "waitlisted"
                else "You are already registered for this CB2 session."
            )
        else:
            detail = (
                "You are already registered for an upcoming CB2 session. "
                "Please check your Kopinity Passport or contact our team if you need to change dates."
            )
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=detail)

    existing_on_event = db.scalar(
        select(Enrollment).where(
            Enrollment.event_id == event.id,
            Enrollment.person_id == person.id,
        )
    )

    new_status = "registered"
    clean_notes = (payload.notes or "").strip() or None

    if existing_on_event is not None:
        existing_on_event.status = new_status
        existing_on_event.source = "self"
        existing_on_event.notes = clean_notes
        enrollment = existing_on_event
    else:
        enrollment = Enrollment(
            event_id=event.id,
            person_id=person.id,
            status=new_status,
            source="self",
            notes=clean_notes,
        )
        db.add(enrollment)

    db.flush()
    db.refresh(event, attribute_names=["enrollments"])
    if event.status in ("open", "full"):
        event.status = "full" if event.seats_taken >= event.capacity else "open"

    audit.record(
        db,
        action="enrollment.self_registered",
        entity_type="enrollment",
        entity_id=enrollment.id,
        actor_type="system",
        summary=(
            f"{person.preferred_name} self-registered for CB2 "
            f"({event.title!r}, {enrollment.status})"
        ),
        detail={
            "person_id": person.id,
            "event_id": event.id,
            "module_code": "CB2",
            "status": enrollment.status,
            "source": "self",
        },
    )
    db.commit()
    db.refresh(enrollment)

    if enrollment.status in ("registered", "confirmed"):
        outbox.send_enrollment_confirmation(db, event, person)

    message = (
        f"You're booked for CB2! We've saved your seat for {event.title} "
        "and updated your Kopinity Passport."
    )

    return CB2RegisterResponse(
        enrollment=_cb2_enrollment_summary(enrollment),
        message=message,
        passport=build_passport(db, person),
    )
