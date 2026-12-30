"""Shared Action Queue endpoints.

Combines actionable follow-ups from feedback opt-ins, pending qualification
approvals, unreconciled past-session attendance, and Launch Control blockers
into a single auditable work inbox with optimistic concurrency and active
task deduplication.
"""

from __future__ import annotations

from datetime import timedelta

from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy import desc, or_, select, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session, selectinload

from app.deps import CurrentStaff, DbSession, PII_READ_ROLES, require_roles
from app.models import (
    ACTIVE_TASK_STATUSES,
    ActionTask,
    ContactLog,
    Enrollment,
    Person,
    Qualification,
    ScheduledEvent,
    SessionFeedback,
    StaffUser,
    utcnow,
)
from app.schemas import (
    ActionTaskBulkItemResult,
    ActionTaskBulkRequest,
    ActionTaskBulkResult,
    ActionTaskCreate,
    ActionTaskOut,
    ActionTaskUpdate,
)
from app.services import audit
from app.services.feedback import format_member_code

router = APIRouter(prefix="/api/tasks", tags=["tasks"])

_PRIORITY_RANK = {"critical": 0, "high": 1, "normal": 2, "low": 3}
_TASK_READ_ROLES = (
    "ops_admin",
    "data_custodian",
    "zone_coordinator",
    "precinct_coordinator",
    "asset_coordinator",
    "trainer",
)
_WRITE_ROLES = {
    "ops_admin",
    "data_custodian",
    "zone_coordinator",
    "precinct_coordinator",
    "asset_coordinator",
    "trainer",
}
_PII_READ_SET = set(PII_READ_ROLES)


def _require_task_write(user: StaffUser) -> None:
    if user.role not in _WRITE_ROLES:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Your role has read-only access to the Action Queue.",
        )


def _require_member_task_access(user: StaffUser, person_id: int | None) -> None:
    if person_id is not None and user.role not in _PII_READ_SET:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Your role does not have access to member-linked tasks.",
        )


def lock_task(db: Session, task_id: int) -> ActionTask | None:
    if db.get_bind().dialect.name == "sqlite":
        db.execute(
            update(ActionTask)
            .where(ActionTask.id == task_id)
            .values(id=ActionTask.id, updated_at=ActionTask.updated_at)
        )
    return db.get(ActionTask, task_id, with_for_update=True)


def _dedupe_key(
    workspace: str,
    task_type: str,
    source_type: str | None,
    source_id: str | None,
) -> str | None:
    if not source_type or not source_id:
        return None
    return f"{workspace}:{task_type}:{source_type}:{source_id}"[:160]


def _has_whatsapp_consent(person: Person | None) -> bool | None:
    if person is None:
        return None
    return any(
        c.consent_type == "whatsapp_messaging" and c.granted for c in person.consents
    )


def serialize_task(
    db: Session,
    task: ActionTask,
    *,
    already_existed: bool = False,
) -> ActionTaskOut:
    person = task.person
    if person is None and task.person_id is not None:
        person = db.scalar(
            select(Person)
            .options(selectinload(Person.consents))
            .where(Person.id == task.person_id)
        )
    owner = task.owner
    if owner is None and task.owner_id is not None:
        owner = db.get(StaffUser, task.owner_id)
    last_actor = task.last_action_by
    if last_actor is None and task.last_action_by_id is not None:
        last_actor = db.get(StaffUser, task.last_action_by_id)
    event = db.get(ScheduledEvent, task.event_id) if task.event_id is not None else None

    latest_contact = None
    if task.person_id is not None:
        latest_contact = db.scalar(
            select(ContactLog)
            .where(
                or_(
                    ContactLog.task_id == task.id,
                    ContactLog.person_id == task.person_id,
                )
            )
            .order_by(desc(ContactLog.contacted_at), desc(ContactLog.id))
            .limit(1)
        )

    out = ActionTaskOut.model_validate(task)
    out.owner_name = owner.full_name if owner else None
    out.person_name = person.preferred_name if person else None
    out.member_code = format_member_code(person.id) if person else None
    out.whatsapp_consent = _has_whatsapp_consent(person)
    out.event_title = event.title if event else None
    out.last_action_by_name = last_actor.full_name if last_actor else None
    out.latest_contact_outcome = latest_contact.outcome if latest_contact else None
    out.latest_contact_at = latest_contact.contacted_at if latest_contact else None
    out.already_existed = already_existed
    return out


def sync_operational_tasks(db: Session, workspace: str = "kopinity") -> int:
    """Idempotently seed open tasks from live feedback opt-ins, pending approvals,
    and unreconciled past sessions. Never duplicates or resurrects resolved
    one-off items (keyed by ``source_key``)."""
    if workspace != "kopinity":
        return 0

    existing_source_keys = set(
        db.scalars(
            select(ActionTask.source_key).where(
                ActionTask.workspace == workspace,
                ActionTask.source_key.is_not(None),
            )
        )
    )
    existing_active_keys = set(
        db.scalars(
            select(ActionTask.active_dedupe_key).where(
                ActionTask.workspace == workspace,
                ActionTask.active_dedupe_key.is_not(None),
            )
        )
    )
    created = 0
    now = utcnow()

    # 1. Explicit feedback contact opt-ins (exclude confirmed QA/test members)
    keen_rows = list(
        db.scalars(
            select(SessionFeedback)
            .join(Person, SessionFeedback.person_id == Person.id)
            .options(selectinload(SessionFeedback.person))
            .where(
                Person.is_test.is_(False),
                SessionFeedback.keen_to_be_contacted.is_(True),
            )
        )
    )
    for fb in keen_rows:
        skey = _dedupe_key(workspace, "feedback_followup", "feedback", str(fb.id))
        if skey in existing_source_keys or skey in existing_active_keys:
            continue
        target = fb.next_module_code or "next session"
        opt_notes: list[str] = []
        if fb.contact_opt_in_cb2:
            opt_notes.append("CB2 contact opt-in")
        if fb.contact_opt_in_community:
            opt_notes.append("Community volunteering opt-in")
        if not opt_notes:
            opt_notes.append("Priority follow-up opted in")
        db.add(
            ActionTask(
                workspace=workspace,
                task_type="feedback_followup",
                source_type="feedback",
                source_id=str(fb.id),
                source_key=skey,
                active_dedupe_key=skey,
                title=f"Follow up with {fb.person.preferred_name} after {fb.module_code}",
                description=f"{', '.join(opt_notes)} · Target: {target}",
                priority="high",
                status="open",
                person_id=fb.person_id,
                event_id=fb.event_id,
                due_at=fb.submitted_at + timedelta(days=3),
            )
        )
        existing_source_keys.add(skey)
        existing_active_keys.add(skey)
        created += 1

    # 2. Qualifications awaiting authorized human approval
    pending_quals = list(
        db.scalars(
            select(Qualification)
            .join(Person, Qualification.person_id == Person.id)
            .options(
                selectinload(Qualification.person),
                selectinload(Qualification.module),
            )
            .where(
                Person.is_test.is_(False),
                Qualification.status == "pending_approval",
            )
        )
    )
    for qual in pending_quals:
        skey = _dedupe_key(
            workspace, "qualification_approval", "qualification", str(qual.id)
        )
        if skey in existing_source_keys or skey in existing_active_keys:
            continue
        db.add(
            ActionTask(
                workspace=workspace,
                task_type="qualification_approval",
                source_type="qualification",
                source_id=str(qual.id),
                source_key=skey,
                active_dedupe_key=skey,
                title=f"Verify {qual.module.code} for {qual.person.preferred_name}",
                description=(
                    f"{qual.module.code} ({qual.module.name}) completion recorded and "
                    "awaiting authorized sign-off."
                ),
                priority="high",
                status="open",
                person_id=qual.person_id,
                due_at=(qual.achieved_at or now) + timedelta(days=2),
            )
        )
        existing_source_keys.add(skey)
        existing_active_keys.add(skey)
        created += 1

    # 3. Past non-cancelled sessions with unreconciled enrolments
    past_events = list(
        db.scalars(
            select(ScheduledEvent)
            .options(selectinload(ScheduledEvent.enrollments).selectinload(Enrollment.person))
            .where(
                ScheduledEvent.ends_at < now,
                ScheduledEvent.status.notin_(("cancelled", "completed")),
            )
        )
    )
    for ev in past_events:
        unreconciled = [
            e
            for e in ev.enrollments
            if not e.person.is_test and e.status in ("registered", "confirmed")
        ]
        if not unreconciled:
            continue
        skey = _dedupe_key(
            workspace, "attendance_reconciliation", "event", str(ev.id)
        )
        if skey in existing_source_keys or skey in existing_active_keys:
            continue
        db.add(
            ActionTask(
                workspace=workspace,
                task_type="attendance_reconciliation",
                source_type="event",
                source_id=str(ev.id),
                source_key=skey,
                active_dedupe_key=skey,
                title=f"Reconcile attendance for {ev.title}",
                description=(
                    f"{len(unreconciled)} enrolled participant(s) still need attendance "
                    "marked after session completion."
                ),
                priority="normal",
                status="open",
                event_id=ev.id,
                due_at=ev.ends_at + timedelta(days=2),
            )
        )
        existing_source_keys.add(skey)
        existing_active_keys.add(skey)
        created += 1

    if created:
        try:
            db.commit()
        except IntegrityError:
            # A concurrent sync can insert the same task after our read.
            db.rollback()
            return 0
    return created


@router.get("", response_model=list[ActionTaskOut])
def list_tasks(
    db: DbSession,
    user: StaffUser = Depends(require_roles(*_TASK_READ_ROLES)),
    workspace: str = Query(default="kopinity"),
    status_filter: str | None = Query(default=None, alias="status"),
    priority: str | None = Query(default=None),
    task_type: str | None = Query(default=None),
    owner: str | None = Query(
        default=None,
        description="'me', 'unassigned', or a numeric staff_user id",
    ),
    person_id: int | None = Query(default=None),
    event_id: int | None = Query(default=None),
    search: str | None = Query(default=None),
    include_resolved: bool = Query(default=False),
    include_test: bool = Query(default=False),
    sync: bool = Query(default=True),
) -> list[ActionTaskOut]:
    can_view_members = user.role in _PII_READ_SET
    if sync and can_view_members:
        sync_operational_tasks(db, workspace=workspace)

    stmt = (
        select(ActionTask)
        .options(
            selectinload(ActionTask.owner),
            selectinload(ActionTask.last_action_by),
            selectinload(ActionTask.person).selectinload(Person.consents),
        )
        .where(ActionTask.workspace == workspace)
    )
    if not can_view_members:
        # Non-PII operational roles (e.g. asset_coordinator) only see site/system tasks.
        stmt = stmt.where(ActionTask.person_id.is_(None))
    if not include_test:
        stmt = stmt.where(~ActionTask.person.has(Person.is_test.is_(True)))

    if status_filter:
        stmt = stmt.where(ActionTask.status == status_filter)
    elif not include_resolved:
        stmt = stmt.where(ActionTask.status.in_(ACTIVE_TASK_STATUSES))

    if priority:
        stmt = stmt.where(ActionTask.priority == priority)
    if task_type:
        stmt = stmt.where(ActionTask.task_type == task_type)
    if person_id is not None:
        stmt = stmt.where(ActionTask.person_id == person_id)
    if event_id is not None:
        stmt = stmt.where(ActionTask.event_id == event_id)

    if owner == "me":
        stmt = stmt.where(ActionTask.owner_id == user.id)
    elif owner == "unassigned":
        stmt = stmt.where(ActionTask.owner_id.is_(None))
    elif owner and owner.isdigit():
        stmt = stmt.where(ActionTask.owner_id == int(owner))

    rows = list(db.scalars(stmt))

    if search:
        q = search.strip().lower()
        rows = [
            t
            for t in rows
            if q
            in " ".join(
                filter(
                    None,
                    [
                        t.title,
                        t.description,
                        t.task_type,
                        t.source_id,
                        t.person.preferred_name if t.person else None,
                        format_member_code(t.person.id) if t.person else None,
                        t.owner.full_name if t.owner else None,
                    ],
                )
            ).lower()
        ]

    # Auto-resolve pending qualification tasks if qualification is no longer pending
    # Sort: open/active before resolved, then priority, then earliest due date
    rows.sort(
        key=lambda t: (
            0 if t.status in ACTIVE_TASK_STATUSES else 1,
            _PRIORITY_RANK.get(t.priority, 4),
            t.due_at.timestamp() if t.due_at else float("inf"),
            -t.id,
        )
    )
    return [serialize_task(db, t) for t in rows]


@router.post("", response_model=ActionTaskOut, status_code=status.HTTP_201_CREATED)
def create_task(
    payload: ActionTaskCreate, db: DbSession, user: CurrentStaff
) -> ActionTaskOut:
    _require_task_write(user)
    _require_member_task_access(user, payload.person_id)

    if payload.person_id is not None and db.get(Person, payload.person_id) is None:
        raise HTTPException(status_code=404, detail="related member not found")
    if payload.event_id is not None and db.get(ScheduledEvent, payload.event_id) is None:
        raise HTTPException(status_code=404, detail="related session not found")
    if payload.owner_id is not None and db.get(StaffUser, payload.owner_id) is None:
        raise HTTPException(status_code=404, detail="owner staff account not found")

    dkey = _dedupe_key(
        payload.workspace, payload.task_type, payload.source_type, payload.source_id
    )
    if dkey is not None:
        existing = db.scalar(
            select(ActionTask).where(ActionTask.active_dedupe_key == dkey)
        )
        if existing is not None:
            return serialize_task(db, existing, already_existed=True)

    now = utcnow()
    initial_status = "assigned" if payload.owner_id is not None else "open"
    task = ActionTask(
        workspace=payload.workspace,
        task_type=payload.task_type,
        source_type=payload.source_type,
        source_id=payload.source_id,
        source_key=dkey,
        active_dedupe_key=dkey,
        title=payload.title.strip(),
        description=payload.description.strip() if payload.description else None,
        priority=payload.priority,
        status=initial_status,
        owner_id=payload.owner_id,
        person_id=payload.person_id,
        event_id=payload.event_id,
        due_at=payload.due_at,
        last_action_by_id=user.id,
        last_action_at=now,
        version=1,
    )
    db.add(task)
    try:
        db.flush()
    except IntegrityError:
        db.rollback()
        if dkey is not None:
            existing = db.scalar(
                select(ActionTask).where(ActionTask.active_dedupe_key == dkey)
            )
            if existing is not None:
                return serialize_task(db, existing, already_existed=True)
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="An active task for this source already exists.",
        )

    audit.record(
        db,
        action="task.created",
        entity_type="action_task",
        entity_id=task.id,
        actor=user,
        summary=f"created {task.priority} task: {task.title}",
        detail={
            "workspace": task.workspace,
            "task_type": task.task_type,
            "source_type": task.source_type,
            "source_id": task.source_id,
        },
    )
    db.commit()
    db.refresh(task)
    return serialize_task(db, task)


@router.get("/{task_id}", response_model=ActionTaskOut)
def get_task(
    task_id: int,
    db: DbSession,
    user: StaffUser = Depends(require_roles(*_TASK_READ_ROLES)),
) -> ActionTaskOut:
    task = db.get(ActionTask, task_id)
    if task is None:
        raise HTTPException(status_code=404, detail="task not found")
    _require_member_task_access(user, task.person_id)
    return serialize_task(db, task)


@router.patch("/{task_id}", response_model=ActionTaskOut)
def update_task(
    task_id: int, payload: ActionTaskUpdate, db: DbSession, user: CurrentStaff
) -> ActionTaskOut:
    _require_task_write(user)
    task = lock_task(db, task_id)
    if task is None:
        raise HTTPException(status_code=404, detail="task not found")
    _require_member_task_access(user, task.person_id)

    if payload.expected_version is not None and payload.expected_version != task.version:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=(
                "This task was updated by another administrator. "
                "Refresh to view the latest owner and status."
            ),
        )

    changes: dict[str, object] = {}

    if payload.unassign:
        changes["owner_id"] = {"old": task.owner_id, "new": None}
        task.owner_id = None
        if task.status == "assigned":
            task.status = "open"
    elif payload.owner_id is not None:
        new_owner = db.get(StaffUser, payload.owner_id)
        if new_owner is None or not new_owner.active:
            raise HTTPException(status_code=404, detail="owner staff account not found")
        if task.owner_id != new_owner.id:
            changes["owner_id"] = {"old": task.owner_id, "new": new_owner.id}
            task.owner_id = new_owner.id
            if task.status == "open" and payload.status is None:
                task.status = "assigned"

    if payload.priority is not None and payload.priority != task.priority:
        changes["priority"] = {"old": task.priority, "new": payload.priority}
        task.priority = payload.priority

    if payload.clear_due_at:
        changes["due_at"] = {"old": task.due_at.isoformat() if task.due_at else None, "new": None}
        task.due_at = None
    elif payload.due_at is not None:
        changes["due_at"] = {
            "old": task.due_at.isoformat() if task.due_at else None,
            "new": payload.due_at.isoformat(),
        }
        task.due_at = payload.due_at

    if payload.description is not None:
        task.description = payload.description.strip() or None

    if payload.resolution_note is not None:
        task.resolution_note = payload.resolution_note.strip() or None

    if payload.status is not None and payload.status != task.status:
        if payload.status in ("resolved", "cancelled"):
            task.active_dedupe_key = None
        elif task.status in ("resolved", "cancelled"):
            # Re-opening checks active uniqueness cleanly
            reopen_key = _dedupe_key(
                task.workspace, task.task_type, task.source_type, task.source_id
            )
            if reopen_key:
                conflict = db.scalar(
                    select(ActionTask).where(
                        ActionTask.active_dedupe_key == reopen_key,
                        ActionTask.id != task.id,
                    )
                )
                if conflict is not None:
                    raise HTTPException(
                        status_code=status.HTTP_409_CONFLICT,
                        detail=f"Another active task (#{conflict.id}) already exists for this source.",
                    )
                task.active_dedupe_key = reopen_key
        changes["status"] = {"old": task.status, "new": payload.status}
        task.status = payload.status

    task.last_action_by_id = user.id
    task.last_action_at = utcnow()
    task.version += 1

    audit.record(
        db,
        action="task.updated",
        entity_type="action_task",
        entity_id=task.id,
        actor=user,
        summary=f"updated task #{task.id} ({task.status})",
        detail={
            "changes": changes,
            "resolution_note": task.resolution_note,
            "version": task.version,
        },
    )
    try:
        db.commit()
    except IntegrityError as exc:
        db.rollback()
        raise HTTPException(
            status_code=409, detail="Another active task already exists for this source."
        ) from exc
    db.refresh(task)
    return serialize_task(db, task)


@router.post("/bulk", response_model=ActionTaskBulkResult)
def bulk_update_tasks(
    payload: ActionTaskBulkRequest, db: DbSession, user: CurrentStaff
) -> ActionTaskBulkResult:
    """Apply bulk assign/resolve across selected tasks with per-item failure reporting."""
    _require_task_write(user)

    target_owner_id: int | None = None
    if payload.action == "assign_me":
        target_owner_id = user.id
    elif payload.action == "assign":
        if payload.owner_id is None:
            raise HTTPException(
                status_code=422, detail="owner_id is required when action is 'assign'"
            )
        owner = db.get(StaffUser, payload.owner_id)
        if owner is None or not owner.active:
            raise HTTPException(status_code=404, detail="owner staff account not found")
        target_owner_id = owner.id

    results: list[ActionTaskBulkItemResult] = []
    succeeded = 0
    failed = 0
    now = utcnow()

    for tid in sorted(set(payload.task_ids)):
        task = lock_task(db, tid)
        if task is None:
            failed += 1
            results.append(
                ActionTaskBulkItemResult(task_id=tid, ok=False, detail="Task not found")
            )
            continue
        if task.person_id is not None and user.role not in _PII_READ_SET:
            failed += 1
            results.append(
                ActionTaskBulkItemResult(
                    task_id=tid,
                    ok=False,
                    detail="Not permitted to update member-linked tasks",
                )
            )
            continue

        if payload.action == "resolve":
            if task.status in ("resolved", "cancelled"):
                failed += 1
                results.append(
                    ActionTaskBulkItemResult(
                        task_id=tid, ok=False, detail=f"Task is already {task.status}"
                    )
                )
                continue
            note = (payload.resolution_note or "").strip()
            if not note:
                failed += 1
                results.append(
                    ActionTaskBulkItemResult(
                        task_id=tid,
                        ok=False,
                        detail="Resolution note is required for bulk resolution",
                    )
                )
                continue
            task.status = "resolved"
            task.active_dedupe_key = None
            task.resolution_note = note
        elif payload.action == "unassign":
            if task.status in ("resolved", "cancelled"):
                failed += 1
                results.append(
                    ActionTaskBulkItemResult(
                        task_id=tid,
                        ok=False,
                        detail=f"Cannot unassign a {task.status} task",
                    )
                )
                continue
            task.owner_id = None
            if task.status == "assigned":
                task.status = "open"
        else:
            if task.status in ("resolved", "cancelled"):
                failed += 1
                results.append(
                    ActionTaskBulkItemResult(
                        task_id=tid,
                        ok=False,
                        detail=f"Cannot assign a {task.status} task",
                    )
                )
                continue
            task.owner_id = target_owner_id
            if task.status == "open":
                task.status = "assigned"

        task.last_action_by_id = user.id
        task.last_action_at = now
        task.version += 1
        audit.record(
            db,
            action=f"task.bulk_{payload.action}",
            entity_type="action_task",
            entity_id=task.id,
            actor=user,
            summary=f"bulk {payload.action} on task #{task.id}",
        )
        succeeded += 1
        results.append(
            ActionTaskBulkItemResult(task_id=tid, ok=True, detail=f"Updated ({task.status})")
        )

    db.commit()
    return ActionTaskBulkResult(
        succeeded=succeeded, failed=failed, results=results
    )
