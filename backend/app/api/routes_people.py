"""People, Member 360°, contact logs, and qualification tiers."""

from __future__ import annotations

from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, Query, Response, status
from sqlalchemy import delete, desc, or_, select, update
from sqlalchemy.orm import selectinload

from app.api.routes_public import create_person
from app.api.routes_tasks import lock_task, serialize_task
from app.deps import CurrentStaff, DbSession, PII_READ_ROLES, require_roles
from app.models import (
    ACTIVE_TASK_STATUSES,
    MEMBER_RANKS,
    ActionTask,
    AuditEvent,
    ContactLog,
    DeploymentAssignment,
    Enrollment,
    EventAcknowledgment,
    InboundMessage,
    Module,
    OutboundMessage,
    Pathway,
    Person,
    Qualification,
    ScheduledEvent,
    SessionFeedback,
    StaffUser,
    utcnow,
)
from app.schemas import (
    AuditEventOut,
    BulkRankUpdateItemResult,
    BulkRankUpdateRequest,
    BulkRankUpdateResult,
    ContactLogCreate,
    ContactLogOut,
    Member360Out,
    MemberEnrollmentDetailOut,
    MemberOutboundMessageOut,
    MemberQualificationDetailOut,
    MemberRank,
    PersonDetailOut,
    PersonUpdateRequest,
    RankUpdateRequest,
    RegistrationRequest,
    SessionFeedbackOut,
    TierOut,
)
from app.services import audit
from app.services.feedback import (
    build_feedback_summary,
    format_member_code,
    person_priority_sort_key,
)
from app.services.launch_control import deployable_person_ids
from app.services.qualification import COMMUNITY_BARISTA, evaluate_tier

router = APIRouter(prefix="/api/people", tags=["people"])

_PII_READ_ROLES = PII_READ_ROLES

_EDIT_ROLES = set(PII_READ_ROLES)

_SENSITIVE_UPDATE_FIELDS = {
    "nric_last4",
    "health_notes",
    "health_conditions",
    "emergency_contact_name",
    "emergency_contact_phone",
}

_RANK_ADMIN_ROLES = {"ops_admin"}
_DELETE_ROLES = {"ops_admin", "data_custodian"}

_RANK_LABELS: dict[str, str] = {
    "white": "White — Community Cup",
    "green": "Emerald Green",
    "gold": "Gold",
    "platinum": "Platinum",
    "black": "Black",
    "purple": "Royal Purple",
}


def _require_rank_admin(user: StaffUser) -> None:
    if user.role not in _RANK_ADMIN_ROLES:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Only administrators can assign or update member badges.",
        )


def _rank_updater_names(db: DbSession, people: list[Person]) -> dict[int, str]:
    ids = {p.rank_updated_by_id for p in people if p.rank_updated_by_id is not None}
    if not ids:
        return {}
    return {
        s.id: s.full_name
        for s in db.scalars(select(StaffUser).where(StaffUser.id.in_(ids)))
    }


def _serialize_person_detail(
    db: DbSession,
    person: Person,
    *,
    rank_updaters: dict[int, str] | None = None,
) -> PersonDetailOut:
    detail = PersonDetailOut.model_validate(person)
    detail.tier = TierOut(**evaluate_tier(db, person).as_dict)  # type: ignore[arg-type]
    detail.feedback_summary = build_feedback_summary(person.feedback_entries)
    if person.rank_updated_by_id is not None:
        if rank_updaters is not None:
            detail.rank_updated_by_name = rank_updaters.get(person.rank_updated_by_id)
        else:
            updater = db.get(StaffUser, person.rank_updated_by_id)
            detail.rank_updated_by_name = updater.full_name if updater else None
    return detail


def _has_whatsapp_consent(person: Person) -> bool:
    return any(
        c.consent_type == "whatsapp_messaging" and c.granted for c in person.consents
    )


@router.get("", response_model=list[PersonDetailOut])
def list_people(
    db: DbSession,
    _user: StaffUser = Depends(require_roles(*_PII_READ_ROLES)),
    search: str | None = None,
    deployable: bool | None = None,
    rank: MemberRank | None = Query(
        default=None,
        description="Filter by assigned badge (white, green, gold, platinum, black, purple).",
    ),
    badge: MemberRank | None = Query(
        default=None,
        description="Alias for rank filter (white, green, gold, platinum, black, purple).",
    ),
    missing_module: str | None = Query(
        default=None,
        description="Return only people missing this module code, e.g. CB4. "
        "Answers 27.2: 'who is missing only one CB module?'",
    ),
    include_test: bool = Query(
        default=False,
        description="Include explicitly classified QA/test records.",
    ),
    sort: Literal["name", "newest", "oldest", "priority"] = Query(default="name"),
    limit: int = Query(default=200, le=5000),
) -> list[PersonDetailOut]:
    stmt = select(Person).options(
        selectinload(Person.interests),
        selectinload(Person.availability),
        selectinload(Person.consents),
        selectinload(Person.feedback_entries),
    )
    if not include_test:
        stmt = stmt.where(Person.is_test.is_(False))
    effective_badge = badge or rank
    if effective_badge is not None:
        stmt = stmt.where(Person.rank == effective_badge)

    if sort == "newest":
        stmt = stmt.order_by(Person.created_at.desc(), Person.id.desc())
    elif sort == "oldest":
        stmt = stmt.order_by(Person.created_at.asc(), Person.id.asc())
    else:
        stmt = stmt.order_by(Person.preferred_name)

    if search:
        cleaned = search.strip()
        pattern = f"%{cleaned}%"
        numeric_id: int | None = None
        upper = cleaned.upper()
        if upper.startswith("CU-") and upper[3:].isdigit():
            numeric_id = int(upper[3:])
        elif cleaned.isdigit():
            numeric_id = int(cleaned)
        conds = [
            Person.preferred_name.ilike(pattern),
            Person.full_name.ilike(pattern),
            Person.phone_e164.ilike(pattern),
            Person.nric_last4.ilike(pattern),
            Person.email.ilike(pattern),
        ]
        if numeric_id is not None:
            conds.append(Person.id == numeric_id)
        stmt = stmt.where(or_(*conds))

    people = list(db.scalars(stmt.limit(limit)))
    deployable_ids = deployable_person_ids(db) if deployable is not None else set()
    rank_updaters = _rank_updater_names(db, people)

    out: list[PersonDetailOut] = []
    for person in people:
        if deployable is not None and (person.id in deployable_ids) != deployable:
            continue
        tier = evaluate_tier(db, person)
        if missing_module and missing_module.upper() not in tier.core_missing:
            continue
        detail = PersonDetailOut.model_validate(person)
        detail.tier = TierOut(**tier.as_dict)  # type: ignore[arg-type]
        detail.feedback_summary = build_feedback_summary(person.feedback_entries)
        if person.rank_updated_by_id is not None:
            detail.rank_updated_by_name = rank_updaters.get(person.rank_updated_by_id)
        out.append(detail)
    if sort == "priority":
        out.sort(
            key=lambda d: person_priority_sort_key(
                d.feedback_summary or build_feedback_summary([]),
                d.created_at,
                d.preferred_name,
            )
        )
    return out


@router.get("/{person_id}", response_model=PersonDetailOut)
def get_person(
    person_id: int,
    db: DbSession,
    _user: StaffUser = Depends(require_roles(*_PII_READ_ROLES)),
) -> PersonDetailOut:
    person = db.get(Person, person_id)
    if person is None:
        raise HTTPException(status_code=404, detail="person not found")
    return _serialize_person_detail(db, person)


@router.get("/{person_id}/profile", response_model=Member360Out)
def get_member_360(
    person_id: int,
    db: DbSession,
    _user: StaffUser = Depends(require_roles(*_PII_READ_ROLES)),
) -> Member360Out:
    """Single authoritative Member 360° profile aggregating registration, consent,
    CB1–CB7 qualifications, sessions/RSVPs, feedback, outreach, tasks, and audit."""
    person = db.scalar(
        select(Person)
        .options(
            selectinload(Person.interests),
            selectinload(Person.availability),
            selectinload(Person.consents),
            selectinload(Person.feedback_entries),
        )
        .where(Person.id == person_id)
    )
    if person is None:
        raise HTTPException(status_code=404, detail="person not found")

    detail = _serialize_person_detail(db, person)

    # 1. Qualifications across all pathway modules
    modules = list(
        db.scalars(
            select(Module)
            .join(Pathway)
            .where(Pathway.code == COMMUNITY_BARISTA)
            .order_by(Module.sequence)
        )
    )
    quals = list(
        db.scalars(
            select(Qualification)
            .options(selectinload(Qualification.module))
            .where(Qualification.person_id == person.id)
        )
    )
    qual_by_code = {q.module.code: q for q in quals if q.module is not None}
    approver_ids = {q.approved_by_id for q in quals if q.approved_by_id is not None}
    approvers = (
        {
            s.id: s.full_name
            for s in db.scalars(select(StaffUser).where(StaffUser.id.in_(approver_ids)))
        }
        if approver_ids
        else {}
    )

    qual_details: list[MemberQualificationDetailOut] = []
    for mod in modules:
        q = qual_by_code.get(mod.code)
        qual_details.append(
            MemberQualificationDetailOut(
                module_code=mod.code,
                module_name=mod.name,
                sequence=mod.sequence,
                kind=mod.kind,
                required_for_deployment=mod.required_for_deployment,
                status=(q.status if q is not None else "not_started"),  # type: ignore[arg-type]
                achieved_at=q.achieved_at if q else None,
                approved_at=q.approved_at if q else None,
                approved_by_name=approvers.get(q.approved_by_id)
                if q and q.approved_by_id
                else None,
                is_override=q.is_override if q else False,
                override_reason=q.override_reason if q else None,
                external_evidence_ref=q.external_evidence_ref if q else None,
            )
        )

    # 2. Enrollments + Event Acknowledgments
    enr_rows = list(
        db.scalars(
            select(Enrollment)
            .join(ScheduledEvent)
            .options(selectinload(Enrollment.event).selectinload(ScheduledEvent.module))
            .where(Enrollment.person_id == person.id)
            .order_by(desc(ScheduledEvent.starts_at))
        )
    )
    acks = {
        a.event_id: a.response
        for a in db.scalars(
            select(EventAcknowledgment).where(
                EventAcknowledgment.person_id == person.id
            )
        )
    }
    enrollment_details = [
        MemberEnrollmentDetailOut(
            enrollment_id=enr.id,
            event_id=enr.event.id,
            title=enr.event.title,
            kind=enr.event.kind,
            module_code=enr.event.module.code if enr.event.module else None,
            venue=enr.event.venue,
            starts_at=enr.event.starts_at,
            ends_at=enr.event.ends_at,
            status=enr.status,
            rsvp_response=acks.get(enr.event_id),
            attended_at=enr.attended_at,
            assessment_outcome=enr.assessment_outcome,
        )
        for enr in enr_rows
    ]

    # 3. Feedback entries (ordered newest first)
    fb_rows = list(
        db.scalars(
            select(SessionFeedback)
            .where(SessionFeedback.person_id == person.id)
            .order_by(desc(SessionFeedback.submitted_at), desc(SessionFeedback.id))
        )
    )

    # 4. Manual contact logs
    contact_rows = list(
        db.scalars(
            select(ContactLog)
            .options(selectinload(ContactLog.staff_user))
            .where(ContactLog.person_id == person.id)
            .order_by(desc(ContactLog.contacted_at), desc(ContactLog.id))
            .limit(50)
        )
    )
    contact_logs_out: list[ContactLogOut] = []
    for c in contact_rows:
        co = ContactLogOut.model_validate(c)
        co.staff_name = c.staff_user.full_name if c.staff_user else None
        contact_logs_out.append(co)

    # 5. Automated outbound WhatsApp messages
    msg_rows = list(
        db.scalars(
            select(OutboundMessage)
            .where(OutboundMessage.person_id == person.id)
            .order_by(desc(OutboundMessage.created_at), desc(OutboundMessage.id))
            .limit(50)
        )
    )
    msg_event_ids = {m.event_id for m in msg_rows if m.event_id is not None}
    event_titles = (
        {
            ev.id: ev.title
            for ev in db.scalars(
                select(ScheduledEvent).where(ScheduledEvent.id.in_(msg_event_ids))
            )
        }
        if msg_event_ids
        else {}
    )
    outbound_out = [
        MemberOutboundMessageOut(
            id=m.id,
            kind=m.kind,
            status=m.status,
            event_id=m.event_id,
            event_title=event_titles.get(m.event_id) if m.event_id else None,
            sent_at=m.sent_at,
            created_at=m.created_at,
            error=m.error,
        )
        for m in msg_rows
    ]

    # 6. Action tasks linked to this person
    task_rows = list(
        db.scalars(
            select(ActionTask)
            .options(
                selectinload(ActionTask.owner),
                selectinload(ActionTask.last_action_by),
                selectinload(ActionTask.person).selectinload(Person.consents),
            )
            .where(ActionTask.person_id == person.id)
            .order_by(desc(ActionTask.updated_at), desc(ActionTask.id))
            .limit(50)
        )
    )
    tasks_out = [serialize_task(db, t) for t in task_rows]

    # 7. Audit events for this person (and their qualifications/enrollments)
    qual_ids = [q.id for q in quals]
    enr_ids = [e.id for e in enr_rows]
    audit_conds = [
        (AuditEvent.entity_type == "person") & (AuditEvent.entity_id == person.id)
    ]
    if qual_ids:
        audit_conds.append(
            (AuditEvent.entity_type == "qualification")
            & (AuditEvent.entity_id.in_(qual_ids))
        )
    if enr_ids:
        audit_conds.append(
            (AuditEvent.entity_type == "enrollment") & (AuditEvent.entity_id.in_(enr_ids))
        )
    audit_rows = list(
        db.scalars(
            select(AuditEvent)
            .where(or_(*audit_conds))
            .order_by(desc(AuditEvent.created_at), desc(AuditEvent.id))
            .limit(40)
        )
    )

    audit_out: list[AuditEventOut] = []
    for row in audit_rows:
        item = AuditEventOut.model_validate(row)
        item.detail = audit.redact_detail(item.detail)
        audit_out.append(item)

    return Member360Out(
        person=detail,
        member_code=format_member_code(person.id),
        whatsapp_consent=_has_whatsapp_consent(person),
        qualifications=qual_details,
        enrollments=enrollment_details,
        feedback_entries=[SessionFeedbackOut.model_validate(f) for f in fb_rows],
        contact_logs=contact_logs_out,
        outbound_messages=outbound_out,
        tasks=tasks_out,
        audit_events=audit_out,
    )


@router.patch("/{person_id}", response_model=PersonDetailOut)
def update_person(
    person_id: int,
    payload: PersonUpdateRequest,
    db: DbSession,
    user: CurrentStaff,
) -> PersonDetailOut:
    """Update permitted member profile fields or explicit QA/test classification."""
    if user.role not in _EDIT_ROLES:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Your role does not have permission to edit member records.",
        )
    person = db.get(Person, person_id)
    if person is None:
        raise HTTPException(status_code=404, detail="person not found")

    updates = payload.model_dump(exclude_unset=True)
    changes: dict[str, object] = {}
    for field, value in updates.items():
        old_val = getattr(person, field)
        if isinstance(value, str):
            value = value.strip() or None if field != "preferred_name" else value.strip()
        if old_val != value:
            if field in _SENSITIVE_UPDATE_FIELDS:
                changes[field] = "[REDACTED]"
            else:
                changes[field] = {"old": old_val, "new": value}
            setattr(person, field, value)

    if changes:
        action_name = (
            "person.test_flag_updated"
            if set(changes.keys()) == {"is_test"}
            else "person.updated"
        )
        audit.record(
            db,
            action=action_name,
            entity_type="person",
            entity_id=person.id,
            actor=user,
            summary=f"updated {', '.join(sorted(changes.keys()))} for {person.preferred_name}",
            detail={"changes": changes},
        )
        db.commit()
        db.refresh(person)

    return _serialize_person_detail(db, person)


@router.delete("/{person_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_person(
    person_id: int,
    db: DbSession,
    user: CurrentStaff,
) -> Response:
    """Permanently delete a member record and cascaded history (admin / data custodian only)."""
    if user.role not in _DELETE_ROLES:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Only administrators and data custodians can delete member records.",
        )

    person = db.get(Person, person_id)
    if person is None:
        raise HTTPException(status_code=404, detail="person not found")

    member_code = format_member_code(person.id)
    preferred_name = person.preferred_name
    rank = person.rank
    is_test = person.is_test
    now = utcnow()

    # Cancel still-active Action Queue tasks for this member and detach historical tasks
    # so deleted members never leave orphaned open follow-up items behind.
    db.execute(
        update(ActionTask)
        .where(
            ActionTask.person_id == person.id,
            ActionTask.status.in_(ACTIVE_TASK_STATUSES),
        )
        .values(
            status="cancelled",
            active_dedupe_key=None,
            person_id=None,
            resolution_note=f"Cancelled automatically when member {member_code} was deleted.",
            last_action_by_id=user.id,
            last_action_at=now,
            updated_at=now,
        )
    )
    db.execute(
        update(ActionTask)
        .where(ActionTask.person_id == person.id)
        .values(person_id=None)
    )

    # Detach self-referencing mentor links and inbound webhook logs cleanly
    db.execute(
        update(Person).where(Person.mentor_id == person.id).values(mentor_id=None)
    )
    db.execute(
        update(InboundMessage)
        .where(InboundMessage.person_id == person.id)
        .values(person_id=None)
    )

    # Explicitly remove child tables without ORM back-populates on Person
    db.execute(delete(ContactLog).where(ContactLog.person_id == person.id))
    db.execute(delete(OutboundMessage).where(OutboundMessage.person_id == person.id))
    db.execute(
        delete(EventAcknowledgment).where(EventAcknowledgment.person_id == person.id)
    )
    db.execute(
        delete(DeploymentAssignment).where(
            DeploymentAssignment.person_id == person.id
        )
    )

    db.delete(person)
    audit.record(
        db,
        action="person.deleted",
        entity_type="person",
        entity_id=person_id,
        actor=user,
        summary=f"deleted member {member_code} ({preferred_name})",
        detail={
            "member_code": member_code,
            "preferred_name": preferred_name,
            "rank": rank,
            "is_test": is_test,
        },
    )
    db.commit()
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.patch("/{person_id}/badge", response_model=PersonDetailOut)
@router.patch("/{person_id}/rank", response_model=PersonDetailOut)
def update_person_rank(
    person_id: int,
    payload: RankUpdateRequest,
    db: DbSession,
    user: CurrentStaff,
) -> PersonDetailOut:
    """Admin-only badge assignment (White -> Emerald Green -> Gold -> Platinum -> Black, plus Royal Purple VVIP)."""
    _require_rank_admin(user)
    person = db.get(Person, person_id)
    if person is None:
        raise HTTPException(status_code=404, detail="person not found")

    old_rank = person.rank
    new_rank = payload.rank
    clean_note = (payload.note or "").strip() or None

    if old_rank != new_rank or clean_note is not None:
        person.rank = new_rank
        person.rank_updated_at = utcnow()
        person.rank_updated_by_id = user.id
        old_label = _RANK_LABELS.get(old_rank, old_rank)
        new_label = _RANK_LABELS.get(new_rank, new_rank)
        audit.record(
            db,
            action="person.rank_updated",
            entity_type="person",
            entity_id=person.id,
            actor=user,
            summary=f"changed {person.preferred_name} badge: {old_label} -> {new_label}",
            detail={
                "old_rank": old_rank,
                "new_rank": new_rank,
                "note": clean_note,
            },
        )
        db.commit()
        db.refresh(person)

    return _serialize_person_detail(db, person)


@router.post("/badges/bulk", response_model=BulkRankUpdateResult)
@router.post("/ranks/bulk", response_model=BulkRankUpdateResult)
def bulk_update_ranks(
    payload: BulkRankUpdateRequest,
    db: DbSession,
    user: CurrentStaff,
) -> BulkRankUpdateResult:
    """Admin-only bulk badge assignment across multiple members."""
    _require_rank_admin(user)

    clean_note = (payload.note or "").strip() or None
    new_rank = payload.rank
    new_label = _RANK_LABELS.get(new_rank, new_rank)
    now = utcnow()
    results: list[BulkRankUpdateItemResult] = []
    succeeded = 0
    failed = 0

    for pid in sorted(set(payload.person_ids)):
        person = db.get(Person, pid)
        if person is None:
            failed += 1
            results.append(
                BulkRankUpdateItemResult(
                    person_id=pid, ok=False, detail="Member not found"
                )
            )
            continue

        old_rank = person.rank
        if old_rank == new_rank and clean_note is None:
            succeeded += 1
            results.append(
                BulkRankUpdateItemResult(
                    person_id=pid,
                    ok=True,
                    rank=new_rank,
                    detail=f"Already {new_label}",
                )
            )
            continue

        person.rank = new_rank
        person.rank_updated_at = now
        person.rank_updated_by_id = user.id
        old_label = _RANK_LABELS.get(old_rank, old_rank)
        audit.record(
            db,
            action="person.rank_updated",
            entity_type="person",
            entity_id=person.id,
            actor=user,
            summary=f"bulk badge update for {person.preferred_name}: {old_label} -> {new_label}",
            detail={
                "old_rank": old_rank,
                "new_rank": new_rank,
                "note": clean_note,
                "bulk": True,
            },
        )
        succeeded += 1
        results.append(
            BulkRankUpdateItemResult(
                person_id=pid,
                ok=True,
                rank=new_rank,
                detail=f"{old_label} -> {new_label}",
            )
        )

    db.commit()
    return BulkRankUpdateResult(
        succeeded=succeeded, failed=failed, results=results
    )


@router.get("/{person_id}/contacts", response_model=list[ContactLogOut])
def list_person_contacts(
    person_id: int,
    db: DbSession,
    _user: StaffUser = Depends(require_roles(*_PII_READ_ROLES)),
) -> list[ContactLogOut]:
    if db.get(Person, person_id) is None:
        raise HTTPException(status_code=404, detail="person not found")
    rows = db.scalars(
        select(ContactLog)
        .options(selectinload(ContactLog.staff_user))
        .where(ContactLog.person_id == person_id)
        .order_by(desc(ContactLog.contacted_at), desc(ContactLog.id))
        .limit(100)
    )
    out: list[ContactLogOut] = []
    for c in rows:
        item = ContactLogOut.model_validate(c)
        item.staff_name = c.staff_user.full_name if c.staff_user else None
        out.append(item)
    return out


@router.post(
    "/{person_id}/contacts",
    response_model=ContactLogOut,
    status_code=status.HTTP_201_CREATED,
)
def record_person_contact(
    person_id: int,
    payload: ContactLogCreate,
    db: DbSession,
    user: CurrentStaff,
) -> ContactLogOut:
    """Record a manual WhatsApp, call, or in-person contact outcome."""
    if user.role not in _EDIT_ROLES:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Your role does not have permission to log contact attempts.",
        )
    person = db.get(Person, person_id)
    if person is None:
        raise HTTPException(status_code=404, detail="person not found")

    task = None
    if payload.task_id is not None:
        task = lock_task(db, payload.task_id)
        if task is None:
            raise HTTPException(status_code=404, detail="linked task not found")
        if task.person_id != person.id:
            raise HTTPException(status_code=422, detail="linked task belongs to a different member")

    now = utcnow()
    entry = ContactLog(
        person_id=person.id,
        task_id=payload.task_id,
        event_id=payload.event_id,
        staff_user_id=user.id,
        channel=payload.channel,
        purpose=payload.purpose,
        outcome=payload.outcome,
        notes=payload.notes.strip() if payload.notes else None,
        contacted_at=now,
    )
    db.add(entry)
    db.flush()

    if task is not None:
        task.last_action_by_id = user.id
        task.last_action_at = now
        task.version += 1

    audit.record(
        db,
        action="contact.recorded",
        entity_type="person",
        entity_id=person.id,
        actor=user,
        summary=f"{payload.channel} ({payload.purpose}): {payload.outcome}",
        detail={
            "contact_log_id": entry.id,
            "channel": payload.channel,
            "purpose": payload.purpose,
            "outcome": payload.outcome,
            "task_id": payload.task_id,
        },
    )
    db.commit()
    db.refresh(entry)

    out = ContactLogOut.model_validate(entry)
    out.staff_name = user.full_name
    return out


@router.post("", response_model=PersonDetailOut, status_code=status.HTTP_201_CREATED)
def register_on_behalf(
    payload: RegistrationRequest,
    db: DbSession,
    user: StaffUser = Depends(require_roles(*_PII_READ_ROLES)),
) -> PersonDetailOut:
    """18: assisted registration - staff registering someone who is present."""
    existing = db.scalar(select(Person).where(Person.phone_e164 == payload.phone))
    if existing is not None:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=f"{payload.phone} is already registered (person {existing.id})",
        )
    payload.assisted_registration = True
    payload.assisted_by = payload.assisted_by or user.full_name
    person = create_person(db, payload)
    db.commit()
    db.refresh(person)

    detail = PersonDetailOut.model_validate(person)
    detail.tier = TierOut(**evaluate_tier(db, person).as_dict)  # type: ignore[arg-type]
    detail.feedback_summary = build_feedback_summary(person.feedback_entries)
    return detail


@router.patch("/{person_id}/disciple", response_model=PersonDetailOut)
def set_disciple_status(
    person_id: int,
    db: DbSession,
    _user: StaffUser = Depends(require_roles(*_PII_READ_ROLES)),
    disciple_status: str | None = None,
    target_next_level: str | None = None,
) -> PersonDetailOut:
    """4.2: Disciple is a parallel development status, not a CB level."""
    person = db.get(Person, person_id)
    if person is None:
        raise HTTPException(status_code=404, detail="person not found")
    person.disciple_status = disciple_status
    person.target_next_level = target_next_level
    db.commit()
    db.refresh(person)

    detail = PersonDetailOut.model_validate(person)
    detail.tier = TierOut(**evaluate_tier(db, person).as_dict)  # type: ignore[arg-type]
    detail.feedback_summary = build_feedback_summary(person.feedback_entries)
    return detail


@router.get("-summary/pipeline")
def pipeline_summary(
    db: DbSession,
    user: CurrentStaff,
    include_test: bool = Query(default=False),
) -> dict[str, object]:
    """16 View 3: the funnel, plus the non-linear 'missing module' cut."""
    stmt = select(Person)
    if not include_test:
        stmt = stmt.where(Person.is_test.is_(False))
    people = list(db.scalars(stmt))
    included_ids = {p.id for p in people}
    counts: dict[str, int] = {}
    missing_one: list[dict[str, object]] = []
    allow_member_names = user.role in _PII_READ_ROLES

    for person in people:
        tier = evaluate_tier(db, person)
        for code in tier.core_completed:
            counts[code] = counts.get(code, 0) + 1
        for code in tier.leadership_held:
            counts[code] = counts.get(code, 0) + 1
        if len(tier.core_missing) == 1 and allow_member_names:
            missing_one.append(
                {
                    "person_id": person.id,
                    "preferred_name": person.preferred_name,
                    "missing": tier.core_missing[0],
                }
            )

    deployable_ids = deployable_person_ids(db) & included_ids
    rank_counts = {r: 0 for r in MEMBER_RANKS}
    for person in people:
        rank_counts[person.rank] = rank_counts.get(person.rank, 0) + 1

    return {
        "registered": len(people),
        "by_module": counts,
        "by_rank": rank_counts,
        "by_badge": rank_counts,
        "deployable": len(deployable_ids),
        "missing_exactly_one_module": missing_one,
        "disciples": sum(1 for p in people if p.disciple_status),
    }
