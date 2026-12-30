"""Event scheduling, enrollment, attendance and qualification approval."""

from __future__ import annotations

from datetime import datetime

from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy import delete, func, select, update

from app.config import get_settings
from app.deps import CurrentStaff, DbSession, require_roles
from app.models import (
    Enrollment,
    EventAcknowledgment,
    Module,
    OutboundMessage,
    Pathway,
    Person,
    Qualification,
    ScheduledEvent,
    StaffUser,
    utcnow,
)
from app.models.academy import SEAT_HOLDING_STATUSES
from app.schemas import (
    ApproveQualificationRequest,
    AttendanceMark,
    BulkEnrollItemResult,
    BulkEnrollRequest,
    BulkEnrollResult,
    EnrollmentOut,
    EnrollmentStatusUpdate,
    EnrollRequest,
    EventCreate,
    EventDeleteOut,
    EventOut,
    EventUpdate,
    InvitePreviewOut,
    InvitePreviewRecipient,
    InviteRequest,
)
from app.services import audit, qualification as qual_service
from app.services.calendar import SG_PUBLIC_HOLIDAYS, SGT
from app.services.feedback import format_member_code, mask_phone
from app.whatsapp import outbox
from app.whatsapp.oracle_client import OracleWhatsAppClient

router = APIRouter(prefix="/api", tags=["academy"])

_SENT_MESSAGE_STATUSES = ("sent", "delivered", "read")
_INVITE_EXCLUDED_STATUSES = ("cancelled", "no_show", "waitlisted")
_ACADEMY_OPS_ROLES = (
    "ops_admin",
    "data_custodian",
    "zone_coordinator",
    "precinct_coordinator",
    "trainer",
)
_ACADEMY_ADMIN_ROLES = (
    "ops_admin",
    "data_custodian",
    "zone_coordinator",
    "precinct_coordinator",
)


def _lock_event(db: DbSession, event_id: int) -> ScheduledEvent:
    """Serialize changes that can affect seats, invites or session status."""
    if db.get_bind().dialect.name == "sqlite":
        # SQLite has no row-level SELECT FOR UPDATE. Acquire its write lock
        # before reading the roster so concurrent requests see committed seats.
        db.execute(
            update(ScheduledEvent)
            .where(ScheduledEvent.id == event_id)
            .values(id=ScheduledEvent.id, updated_at=ScheduledEvent.updated_at)
        )
    event = db.get(ScheduledEvent, event_id, with_for_update=True)
    if event is None:
        raise HTTPException(status_code=404, detail="event not found")
    return event


def _require_active_event(event: ScheduledEvent) -> None:
    if event.status == "cancelled":
        raise HTTPException(status_code=409, detail="event is cancelled")


def _has_whatsapp_consent(person: Person) -> bool:
    return any(
        c.consent_type == "whatsapp_messaging" and c.granted for c in person.consents
    )


def _previously_invited_people(db: DbSession, event_id: int) -> list[Person]:
    person_ids = list(
        db.scalars(
            select(func.distinct(OutboundMessage.person_id)).where(
                OutboundMessage.event_id == event_id,
                OutboundMessage.kind == "event_invite",
                OutboundMessage.status.in_(_SENT_MESSAGE_STATUSES),
            )
        )
    )
    if not person_ids:
        return []
    return list(
        db.scalars(select(Person).where(Person.id.in_(person_ids)).order_by(Person.id))
    )


def _event_out(db: DbSession, event: ScheduledEvent) -> EventOut:
    acks = dict(
        db.execute(
            select(EventAcknowledgment.response, func.count(EventAcknowledgment.id))
            .where(EventAcknowledgment.event_id == event.id)
            .group_by(EventAcknowledgment.response)
        ).all()
    )
    invited_people = select(OutboundMessage.person_id).where(
        OutboundMessage.event_id == event.id,
        OutboundMessage.kind == "event_invite",
        OutboundMessage.status.in_(_SENT_MESSAGE_STATUSES),
    )
    replies = select(EventAcknowledgment.person_id).where(
        EventAcknowledgment.event_id == event.id
    )
    invites_sent = (
        db.scalar(
            select(func.count(func.distinct(OutboundMessage.person_id))).where(
                OutboundMessage.event_id == event.id,
                OutboundMessage.kind == "event_invite",
                OutboundMessage.status.in_(_SENT_MESSAGE_STATUSES),
            )
        )
        or 0
    )
    awaiting_reply = db.scalar(
        select(func.count()).select_from(
            invited_people.where(OutboundMessage.person_id.not_in(replies)).distinct().subquery()
        )
    ) or 0

    out = EventOut.model_validate(event)
    out.module_code = event.module.code if event.module else None
    out.seats_taken = event.seats_taken
    out.seats_available = 0 if event.status == "cancelled" else event.seats_available
    out.acknowledged_yes = acks.get("yes", 0)
    out.acknowledged_no = acks.get("no", 0)
    out.acknowledged_maybe = acks.get("maybe", 0)
    out.awaiting_reply = awaiting_reply
    out.invites_sent_count = invites_sent
    return out


# --------------------------------------------------------------------------
# modules
# --------------------------------------------------------------------------


@router.get("/modules")
def list_modules(db: DbSession, _user: CurrentStaff) -> list[dict[str, object]]:
    modules = db.scalars(
        select(Module).join(Pathway).order_by(Module.sequence)
    )
    return [
        {
            "id": m.id,
            "code": m.code,
            "name": m.name,
            "sequence": m.sequence,
            "kind": m.kind,
            "required_for_deployment": m.required_for_deployment,
            "display_title": m.display_title,
            "default_capacity": m.default_capacity,
        }
        for m in modules
    ]


# --------------------------------------------------------------------------
# events
# --------------------------------------------------------------------------


@router.get("/events", response_model=list[EventOut])
def list_events(
    db: DbSession,
    _user: CurrentStaff,
    kind: str | None = None,
    status_filter: str | None = Query(default=None, alias="status"),
    upcoming_only: bool = False,
    limit: int = Query(default=200, le=1000),
) -> list[EventOut]:
    stmt = select(ScheduledEvent).order_by(ScheduledEvent.starts_at)
    if kind:
        stmt = stmt.where(ScheduledEvent.kind == kind)
    if status_filter:
        stmt = stmt.where(ScheduledEvent.status == status_filter)
    if upcoming_only:
        stmt = stmt.where(ScheduledEvent.starts_at >= utcnow())
    return [_event_out(db, e) for e in db.scalars(stmt.limit(limit))]


@router.get("/events/{event_id}", response_model=EventOut)
def get_event(event_id: int, db: DbSession, _user: CurrentStaff) -> EventOut:
    event = db.get(ScheduledEvent, event_id)
    if event is None:
        raise HTTPException(status_code=404, detail="event not found")
    return _event_out(db, event)


@router.post("/events", response_model=EventOut, status_code=status.HTTP_201_CREATED)
def create_event(
    payload: EventCreate,
    db: DbSession,
    user: StaffUser = Depends(require_roles(*_ACADEMY_OPS_ROLES)),
) -> EventOut:
    if payload.ends_at <= payload.starts_at:
        raise HTTPException(status_code=422, detail="ends_at must be after starts_at")

    module = None
    if payload.module_code:
        module = db.scalar(
            select(Module).where(Module.code == payload.module_code.upper())
        )
        if module is None:
            raise HTTPException(
                status_code=422, detail=f"unknown module {payload.module_code}"
            )

    # 5.1 LOCKED: no training on public holidays. Refuse rather than warn later.
    local_date = payload.starts_at.astimezone(SGT).date()
    if payload.kind == "training" and local_date in SG_PUBLIC_HOLIDAYS:
        raise HTTPException(
            status_code=422,
            detail=f"{local_date:%d %b %Y} is a public holiday - no training is scheduled",
        )

    event = ScheduledEvent(
        kind=payload.kind,
        module_id=module.id if module else None,
        title=payload.title,
        venue=payload.venue,
        starts_at=payload.starts_at,
        ends_at=payload.ends_at,
        capacity=payload.capacity,
        status="open",
        assessment_required=payload.assessment_required
        or (module.assessment_required if module else False),
        notes=payload.notes,
        trainer_id=user.id,
    )
    db.add(event)
    audit.record(
        db,
        action="event.created",
        entity_type="scheduled_event",
        actor=user,
        summary=f"created {payload.kind} event {payload.title!r}",
    )
    db.commit()
    db.refresh(event)
    return _event_out(db, event)


@router.patch("/events/{event_id}", response_model=EventOut)
def update_event(
    event_id: int,
    payload: EventUpdate,
    db: DbSession,
    user: StaffUser = Depends(require_roles(*_ACADEMY_OPS_ROLES)),
) -> EventOut:
    event = _lock_event(db, event_id)

    old_title = event.title
    old_venue = event.venue
    old_starts_at = event.starts_at
    old_ends_at = event.ends_at
    old_status = event.status

    updates = payload.model_dump(exclude_unset=True)
    notify_users = bool(updates.pop("notify_users", True)) and (
        user.role in _ACADEMY_ADMIN_ROLES
    )

    if "module_code" in updates:
        raw_code = updates.pop("module_code")
        if raw_code:
            module = db.scalar(select(Module).where(Module.code == raw_code.upper()))
            if module is None:
                raise HTTPException(status_code=422, detail=f"unknown module {raw_code}")
            event.module_id = module.id
            event.assessment_required = module.assessment_required
        else:
            event.module_id = None

    for field, value in updates.items():
        if isinstance(value, datetime) and value.tzinfo is None:
            raise HTTPException(
                status_code=422, detail=f"{field} needs a timezone offset"
            )
        setattr(event, field, value)

    if event.kind != "training":
        event.module_id = None

    if event.ends_at <= event.starts_at:
        raise HTTPException(status_code=422, detail="ends_at must be after starts_at")

    local_date = event.starts_at.astimezone(SGT).date()
    if event.kind == "training" and local_date in SG_PUBLIC_HOLIDAYS:
        raise HTTPException(
            status_code=422,
            detail=f"{local_date:%d %b %Y} is a public holiday - no training is scheduled",
        )

    if event.status in ("open", "full"):
        event.status = "full" if event.seats_taken >= event.capacity else "open"

    details_changed = (
        event.title != old_title
        or event.venue != old_venue
        or event.starts_at != old_starts_at
        or event.ends_at != old_ends_at
    )

    renotified_people = 0
    if event.status == "cancelled" and old_status != "cancelled":
        renotified_people = _queue_cancellation_notices(
            db, event, notify=notify_users, keep_event=True
        )
    elif details_changed and event.status != "cancelled":
        # Refresh any unsent queued invites silently so they carry the latest info.
        queued_invites = list(
            db.scalars(
                select(OutboundMessage).where(
                    OutboundMessage.event_id == event.id,
                    OutboundMessage.kind == "event_invite",
                    OutboundMessage.status == "queued",
                )
            )
        )
        for queued in queued_invites:
            person = queued.person
            queued.cancel()
            db.flush()
            if not person.is_test and _has_whatsapp_consent(person):
                outbox.queue_event_invite(db, event, person)

        if notify_users:
            invited_people = _previously_invited_people(db, event.id)
            if invited_people:
                # Reset old RSVPs so participants re-confirm for the updated schedule/details.
                db.execute(
                    delete(EventAcknowledgment).where(
                        EventAcknowledgment.event_id == event.id
                    )
                )
                batch = utcnow().strftime("%Y%m%d%H%M%S%f")
                for person in invited_people:
                    if person.is_test or not _has_whatsapp_consent(person):
                        continue
                    change_text = outbox.build_event_change_text(
                        preferred_name=person.preferred_name,
                        old_title=old_title,
                        old_starts_at=old_starts_at,
                        old_ends_at=old_ends_at,
                        old_venue=old_venue,
                        new_event=event,
                    )
                    notice_msg = outbox.queue_event_update(
                        db,
                        event,
                        person,
                        change_text=change_text,
                        dedupe_suffix=batch,
                    )
                    if notice_msg is not None:
                        db.flush()
                    poll_msg = outbox.queue_event_invite(
                        db, event, person, dedupe_suffix=f"edit-{batch}"
                    )
                    if poll_msg is not None:
                        db.flush()
                    if notice_msg is not None or poll_msg is not None:
                        renotified_people += 1

    audit.record(
        db,
        action="event.updated",
        entity_type="scheduled_event",
        entity_id=event.id,
        actor=user,
        summary=f"updated {event.title!r}"
        + (f"; renotified {renotified_people} participant(s)" if renotified_people else ""),
        detail={
            **payload.model_dump(exclude_unset=True, mode="json"),
            "renotified_people": renotified_people,
        },
    )
    db.commit()

    failed_count = 0
    if renotified_people > 0:
        flush_result = outbox.flush(db)
        failed_count = flush_result["failed"]

    db.refresh(event)
    out = _event_out(db, event)
    out.renotified_count = renotified_people
    out.notification_failed_count = failed_count
    return out


def _queue_cancellation_notices(
    db: DbSession, event: ScheduledEvent, *, notify: bool, keep_event: bool
) -> int:
    queued_messages = db.scalars(
        select(OutboundMessage).where(
            OutboundMessage.event_id == event.id,
            OutboundMessage.status == "queued",
        )
    )
    for queued in queued_messages:
        queued.cancel()

    notified_people = 0
    if notify:
        batch = utcnow().strftime("%Y%m%d%H%M%S%f")
        for person in _previously_invited_people(db, event.id):
            if person.is_test or not _has_whatsapp_consent(person):
                continue
            cancel_text = outbox.build_event_cancelled_text(
                preferred_name=person.preferred_name,
                event=event,
            )
            if (
                outbox.queue_event_cancelled(
                    db,
                    event.id,
                    person,
                    cancel_text=cancel_text,
                    dedupe_suffix=batch,
                    keep_event=keep_event,
                )
                is not None
            ):
                notified_people += 1
    return notified_people


@router.delete("/events/{event_id}", response_model=EventDeleteOut)
def delete_event(
    event_id: int,
    db: DbSession,
    user: StaffUser = Depends(require_roles(*_ACADEMY_ADMIN_ROLES)),
) -> EventDeleteOut:
    event = _lock_event(db, event_id)
    notified_people = _queue_cancellation_notices(
        db, event, notify=event.status != "cancelled", keep_event=False
    )
    audit.record(
        db,
        action="event.deleted",
        entity_type="scheduled_event",
        entity_id=event.id,
        actor=user,
        summary=f"deleted {event.kind} event {event.title!r}"
        + (f"; notified {notified_people} participant(s)" if notified_people else ""),
        detail={
            "title": event.title,
            "venue": event.venue,
            "starts_at": event.starts_at.isoformat(),
            "ends_at": event.ends_at.isoformat(),
            "notified_people": notified_people,
        },
    )
    db.delete(event)
    db.commit()

    failed_count = 0
    if notified_people > 0:
        flush_result = outbox.flush(db)
        failed_count = flush_result["failed"]

    return EventDeleteOut(
        deleted=True,
        event_id=event_id,
        notified_count=notified_people,
        failed_count=failed_count,
    )


@router.get("/events/{event_id}/enrollments", response_model=list[EnrollmentOut])
def list_enrollments(
    event_id: int,
    db: DbSession,
    _user: StaffUser = Depends(require_roles(*_ACADEMY_OPS_ROLES)),
) -> list[EnrollmentOut]:
    event = db.get(ScheduledEvent, event_id)
    if event is None:
        raise HTTPException(status_code=404, detail="event not found")
    acks = {
        a.person_id: a.response
        for a in db.scalars(
            select(EventAcknowledgment).where(EventAcknowledgment.event_id == event_id)
        )
    }
    out: list[EnrollmentOut] = []
    for enrollment in event.enrollments:
        person = enrollment.person
        item = EnrollmentOut.model_validate(enrollment)
        item.preferred_name = person.preferred_name
        item.member_code = format_member_code(person.id)
        item.phone_e164 = person.phone_e164
        item.rsvp_response = acks.get(person.id)
        item.whatsapp_consent = _has_whatsapp_consent(person)
        item.has_health_conditions = person.has_health_conditions
        item.requires_pmd = person.requires_pmd
        out.append(item)
    return out


@router.post("/events/{event_id}/enroll-bulk", response_model=BulkEnrollResult)
def enroll_bulk(
    event_id: int,
    payload: BulkEnrollRequest,
    db: DbSession,
    user: StaffUser = Depends(require_roles(*_ACADEMY_OPS_ROLES)),
) -> BulkEnrollResult:
    """Permitted bulk enrolment with explicit per-member outcomes."""
    event = _lock_event(db, event_id)
    _require_active_event(event)

    results: list[BulkEnrollItemResult] = []
    enrolled = waitlisted = already = failed = 0
    current_seats = event.seats_taken

    for pid in dict.fromkeys(payload.person_ids):
        person = db.get(Person, pid)
        if person is None:
            failed += 1
            results.append(
                BulkEnrollItemResult(
                    person_id=pid, status="error", detail="Member not found"
                )
            )
            continue

        existing = db.scalar(
            select(Enrollment).where(
                Enrollment.event_id == event_id, Enrollment.person_id == person.id
            )
        )
        if existing is not None:
            already += 1
            results.append(
                BulkEnrollItemResult(
                    person_id=pid,
                    status="already_enrolled",
                    detail=f"Already {existing.status}",
                    enrollment_id=existing.id,
                )
            )
            continue

        is_waitlisted = current_seats >= event.capacity
        enr = Enrollment(
            event_id=event_id,
            person_id=person.id,
            status="waitlisted" if is_waitlisted else "registered",
            source=payload.source,
        )
        db.add(enr)
        db.flush()
        if is_waitlisted:
            waitlisted += 1
            results.append(
                BulkEnrollItemResult(
                    person_id=pid,
                    status="waitlisted",
                    detail="Session full — placed on waitlist",
                    enrollment_id=enr.id,
                )
            )
        else:
            current_seats += 1
            enrolled += 1
            results.append(
                BulkEnrollItemResult(
                    person_id=pid,
                    status="enrolled",
                    detail="Enrolled",
                    enrollment_id=enr.id,
                )
            )

    if event.status in ("open", "full"):
        event.status = "full" if current_seats >= event.capacity else "open"

    audit.record(
        db,
        action="enrollment.bulk",
        entity_type="scheduled_event",
        entity_id=event.id,
        actor=user,
        summary=f"bulk enrolled {enrolled}, waitlisted {waitlisted} for {event.title!r}",
    )
    db.commit()
    return BulkEnrollResult(
        event_id=event_id,
        enrolled=enrolled,
        waitlisted=waitlisted,
        already_enrolled=already,
        failed=failed,
        results=results,
    )


@router.patch(
    "/events/{event_id}/enrollments/{enrollment_id}", response_model=EnrollmentOut
)
def update_enrollment_status(
    event_id: int,
    enrollment_id: int,
    payload: EnrollmentStatusUpdate,
    db: DbSession,
    user: StaffUser = Depends(require_roles(*_ACADEMY_OPS_ROLES)),
) -> EnrollmentOut:
    """Cancel an enrolment or manually promote a waitlisted member after review."""
    event = _lock_event(db, event_id)
    _require_active_event(event)
    enrollment = db.scalar(
        select(Enrollment).where(
            Enrollment.id == enrollment_id, Enrollment.event_id == event_id
        )
    )
    if enrollment is None:
        raise HTTPException(status_code=404, detail="enrollment not found")

    previous = enrollment.status
    if payload.status == "registered" and previous not in SEAT_HOLDING_STATUSES:
        if event.seats_taken >= event.capacity:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="No seats available to promote this waitlisted participant.",
            )

    enrollment.status = payload.status
    if payload.notes is not None:
        enrollment.notes = payload.notes.strip() or None

    db.flush()
    if event.status in ("open", "full"):
        event.status = "full" if event.seats_taken >= event.capacity else "open"

    audit.record(
        db,
        action="enrollment.status_updated",
        entity_type="enrollment",
        entity_id=enrollment.id,
        actor=user,
        summary=f"{enrollment.person.preferred_name}: {previous} -> {payload.status}",
    )
    db.commit()
    db.refresh(enrollment)

    person = enrollment.person
    item = EnrollmentOut.model_validate(enrollment)
    item.preferred_name = person.preferred_name
    item.member_code = format_member_code(person.id)
    item.phone_e164 = person.phone_e164
    item.whatsapp_consent = _has_whatsapp_consent(person)
    return item


@router.post("/events/{event_id}/enroll", response_model=EnrollmentOut)
def enroll(
    event_id: int,
    payload: EnrollRequest,
    db: DbSession,
    user: StaffUser = Depends(require_roles(*_ACADEMY_OPS_ROLES)),
) -> EnrollmentOut:
    event = _lock_event(db, event_id)
    _require_active_event(event)
    person = db.get(Person, payload.person_id)
    if person is None:
        raise HTTPException(status_code=404, detail="person not found")

    existing = db.scalar(
        select(Enrollment).where(
            Enrollment.event_id == event_id, Enrollment.person_id == person.id
        )
    )
    if existing is not None:
        item = EnrollmentOut.model_validate(existing)
        item.preferred_name = person.preferred_name
        return item

    # 5.2 LOCKED capacity. Over-capacity requests go to the waitlist rather
    # than being silently accepted.
    waitlisted = event.seats_taken >= event.capacity
    enrollment = Enrollment(
        event_id=event_id,
        person_id=person.id,
        status="waitlisted" if waitlisted else "registered",
        source=payload.source,
    )
    db.add(enrollment)
    if not waitlisted and event.seats_taken + 1 >= event.capacity:
        event.status = "full"
    db.commit()
    db.refresh(enrollment)

    item = EnrollmentOut.model_validate(enrollment)
    item.preferred_name = person.preferred_name
    return item


@router.post("/events/{event_id}/attendance", response_model=EnrollmentOut)
def mark_attendance(
    event_id: int,
    payload: AttendanceMark,
    db: DbSession,
    user: StaffUser = Depends(require_roles(*_ACADEMY_OPS_ROLES)),
) -> EnrollmentOut:
    """Mark attendance and, for a passed training module, record completion.

    Completion starts as ``pending_approval`` - 11.3 requires a human to
    approve before it counts toward deployability.
    """
    event = _lock_event(db, event_id)
    _require_active_event(event)
    enrollment = db.scalar(
        select(Enrollment).where(
            Enrollment.event_id == event_id, Enrollment.person_id == payload.person_id
        )
    )
    if enrollment is None:
        raise HTTPException(status_code=404, detail="enrollment not found")

    if enrollment.status in ("cancelled", "waitlisted"):
        raise HTTPException(status_code=409, detail="enrollment is not active")
    enrollment.marked_by_id = user.id

    if not payload.attended:
        enrollment.status = "no_show"
        enrollment.attended_at = None
    else:
        enrollment.attended_at = utcnow()
        outcome = payload.assessment_outcome or (
            "not_required" if not event.assessment_required else None
        )
        enrollment.assessment_outcome = outcome

        if event.assessment_required and outcome not in ("pass", "fail"):
            raise HTTPException(
                status_code=422,
                detail="this session requires an assessment outcome (pass/fail)",
            )

        if outcome == "fail":
            enrollment.status = "requires_reassessment"
        else:
            enrollment.status = "completed"
            if event.module is not None:
                qual_service.record_completion(
                    db, enrollment.person, event.module, assessed_by=user
                )

    audit.record(
        db,
        action="attendance.marked",
        entity_type="enrollment",
        entity_id=enrollment.id,
        actor=user,
        summary=f"{enrollment.person.preferred_name}: {enrollment.status}",
    )
    db.commit()
    db.refresh(enrollment)

    item = EnrollmentOut.model_validate(enrollment)
    item.preferred_name = enrollment.person.preferred_name
    return item


def _invite_channel_status(provider: str) -> tuple[bool, str]:
    if provider == "fake":
        return True, "simulated"
    if provider == "oracle":
        try:
            bridge = OracleWhatsAppClient().get_status()
            return bool(bridge.get("connected")), str(bridge.get("state") or "disconnected")
        except Exception:
            return False, "error"
    return True, "configured"


@router.get("/events/{event_id}/invite-preview", response_model=InvitePreviewOut)
def preview_invite(
    event_id: int,
    db: DbSession,
    _user: StaffUser = Depends(require_roles(*_ACADEMY_ADMIN_ROLES)),
) -> InvitePreviewOut:
    """Safe pre-send recipient & message review before queuing WhatsApp invites."""
    event = db.get(ScheduledEvent, event_id)
    if event is None:
        raise HTTPException(status_code=404, detail="event not found")
    provider = get_settings().whatsapp_provider
    bridge_connected, bridge_state = _invite_channel_status(provider)

    existing_keys = set(
        db.scalars(
            select(OutboundMessage.dedupe_key).where(
                OutboundMessage.event_id == event.id,
                OutboundMessage.kind == "event_invite",
                OutboundMessage.status != "cancelled",
            )
        )
    )

    recipients: list[InvitePreviewRecipient] = []
    eligible_count = 0
    excluded_count = 0
    for enr in event.enrollments:
        p = enr.person
        consent = _has_whatsapp_consent(p)
        dkey = f"event_invite:{event.id}:person:{p.id}"
        reason: str | None = None
        if event.status == "cancelled":
            reason = "Excluded: session cancelled"
        elif enr.status in _INVITE_EXCLUDED_STATUSES:
            reason = f"Excluded: roster status {enr.status.replace('_', ' ')}"
        elif p.is_test:
            reason = "Excluded: QA / test record"
        elif not consent:
            reason = "Excluded: no WhatsApp messaging consent"
        elif dkey in existing_keys:
            reason = "Already invited (deduplicated)"

        eligible = reason is None
        if eligible:
            eligible_count += 1
        else:
            excluded_count += 1

        recipients.append(
            InvitePreviewRecipient(
                person_id=p.id,
                member_code=format_member_code(p.id),
                preferred_name=p.preferred_name,
                phone_masked=mask_phone(p.phone_e164),
                eligible=eligible,
                reason=reason,
                whatsapp_consent=consent,
                is_test=p.is_test,
            )
        )

    when_sgt = event.starts_at.astimezone(SGT).strftime("%a %d %b %Y, %I:%M %p SGT")
    preview = (
        f"Hi {{Name}}, you're invited to {event.title} on {when_sgt} at {event.venue}. "
        "Please tap Yes, Can't make it, or Maybe to confirm your attendance."
    )
    return InvitePreviewOut(
        event_id=event.id,
        event_title=event.title,
        starts_at=event.starts_at,
        venue=event.venue,
        whatsapp_provider=provider,
        bridge_connected=bridge_connected,
        bridge_state=bridge_state,
        eligible_count=eligible_count,
        excluded_count=excluded_count,
        message_preview=preview,
        recipients=recipients,
    )


@router.post("/events/{event_id}/invite")
def invite(
    event_id: int,
    payload: InviteRequest,
    db: DbSession,
    user: StaffUser = Depends(require_roles(*_ACADEMY_ADMIN_ROLES)),
) -> dict[str, object]:
    """Queue WhatsApp invites for an event.

    Only people who granted WhatsApp messaging consent (and are not flagged
    as QA/test records) are messaged.
    """
    if payload.send_now:
        connected, _ = _invite_channel_status(get_settings().whatsapp_provider)
        if not connected:
            raise HTTPException(status_code=409, detail="WhatsApp is disconnected")
    event = _lock_event(db, event_id)
    _require_active_event(event)

    if payload.roster_only or payload.person_ids is None:
        selected = set(payload.person_ids) if payload.person_ids is not None else None
        people = [
            enrollment.person
            for enrollment in event.enrollments
            if enrollment.status not in _INVITE_EXCLUDED_STATUSES
            and (selected is None or enrollment.person_id in selected)
        ]
    else:
        people = list(
            db.scalars(select(Person).where(Person.id.in_(payload.person_ids)))
        )

    queued = skipped_no_consent = skipped_test = 0
    eligible_ids = []
    for person in people:
        if person.is_test:
            skipped_test += 1
            continue
        if not _has_whatsapp_consent(person):
            skipped_no_consent += 1
            continue
        eligible_ids.append(person.id)
        if outbox.queue_event_invite(db, event, person) is not None:
            queued += 1

    audit.record(
        db,
        action="event.invited",
        entity_type="scheduled_event",
        entity_id=event.id,
        actor=user,
        summary=f"queued {queued} invite(s)",
    )
    db.commit()

    result: dict[str, object] = {
        "queued": queued,
        "skipped_no_consent": skipped_no_consent,
        "skipped_test": skipped_test,
        "considered": len(people),
    }
    if payload.send_now:
        result["flush"] = outbox.flush(
            db, invite_event_id=event_id, invite_person_ids=eligible_ids
        )
    return result


# --------------------------------------------------------------------------
# qualification approval
# --------------------------------------------------------------------------


@router.get("/qualifications/pending")
def pending_qualifications(
    db: DbSession,
    _user: StaffUser = Depends(require_roles(*_ACADEMY_OPS_ROLES)),
) -> list[dict[str, object]]:
    rows = db.scalars(
        select(Qualification).where(Qualification.status == "pending_approval")
    )
    return [
        {
            "qualification_id": q.id,
            "person_id": q.person_id,
            "preferred_name": q.person.preferred_name,
            "module_code": q.module.code,
            "module_name": q.module.name,
            "achieved_at": q.achieved_at.isoformat() if q.achieved_at else None,
        }
        for q in rows
    ]


@router.post("/qualifications/approve")
def approve_qualification(
    payload: ApproveQualificationRequest,
    db: DbSession,
    user: StaffUser = Depends(require_roles(*_ACADEMY_OPS_ROLES)),
) -> dict[str, object]:
    module = db.scalar(select(Module).where(Module.code == payload.module_code.upper()))
    if module is None:
        raise HTTPException(status_code=404, detail="module not found")
    person = db.get(Person, payload.person_id)
    if person is None:
        raise HTTPException(status_code=404, detail="person not found")

    record = db.scalar(
        select(Qualification).where(
            Qualification.person_id == person.id, Qualification.module_id == module.id
        )
    )
    if record is None:
        if not payload.is_override:
            raise HTTPException(
                status_code=404,
                detail="no completion recorded - use is_override with a reason to award anyway",
            )
        record = qual_service.record_completion(db, person, module, assessed_by=user)
        db.flush()

    try:
        qual_service.approve(
            db, record, user, is_override=payload.is_override, reason=payload.reason
        )
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc

    db.commit()
    tier = qual_service.evaluate_tier(db, person)
    return {"approved": True, "tier": tier.as_dict}
