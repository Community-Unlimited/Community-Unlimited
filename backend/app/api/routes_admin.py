"""Workspace global search and administration (staff, audit logs, programme config)."""

from __future__ import annotations

from typing import Any

from fastapi import APIRouter, Depends, Query
from sqlalchemy import desc, or_, select

from app.config import get_settings
from app.deps import CurrentStaff, DbSession, require_roles
from app.models import (
    STAFF_ROLES,
    ActionTask,
    Asset,
    AuditEvent,
    Person,
    ScheduledEvent,
    StaffUser,
)
from app.schemas import (
    AuditEventOut,
    GlobalSearchHit,
    GlobalSearchOut,
    ProgrammeConfigOut,
    StaffUserOut,
)
from app.services.calendar import (
    CNY_2027,
    FULL_ROLLOUT_TARGET,
    MAX_CLASS_SIZE,
    MODULES_REQUIRED_FOR_DEPLOYMENT,
    SG_PUBLIC_HOLIDAYS,
    TARGET_ASSET_COUNT,
    TARGET_DEPLOYABLE_PEOPLE,
    TRAINING_VENUE,
    TRAINING_WINDOW_END,
    TRAINING_WINDOW_START,
)
from app.services.feedback import format_member_code

router = APIRouter(prefix="/api", tags=["admin"])

_SENSITIVE_DETAIL_KEYS = {
    "password",
    "password_hash",
    "token",
    "access_token",
    "secret",
    "api_key",
    "nric_last4",
    "health_notes",
    "health_conditions",
}


def _redact_detail(detail: dict[str, Any] | None) -> dict[str, Any] | None:
    if detail is None:
        return None
    sanitized: dict[str, Any] = {}
    for k, v in detail.items():
        if k.lower() in _SENSITIVE_DETAIL_KEYS or any(
            secret in k.lower() for secret in ("secret", "token", "password")
        ):
            sanitized[k] = "[REDACTED]"
        elif isinstance(v, dict):
            sanitized[k] = _redact_detail(v)
        else:
            sanitized[k] = v
    return sanitized


@router.get("/search", response_model=GlobalSearchOut)
def global_search(
    db: DbSession,
    _user: CurrentStaff,
    q: str = Query(default="", max_length=120),
    workspace: str = Query(default="kopinity"),
    include_test: bool = Query(default=False),
    limit: int = Query(default=20, ge=1, le=50),
) -> GlobalSearchOut:
    cleaned = q.strip()
    if not cleaned or workspace != "kopinity":
        return GlobalSearchOut(query=cleaned, hits=[])

    pattern = f"%{cleaned}%"
    hits: list[GlobalSearchHit] = []

    # 1. Members (name, ID CU-XXXX, phone, email)
    person_stmt = select(Person)
    if not include_test:
        person_stmt = person_stmt.where(Person.is_test.is_(False))

    # Support searching by "CU-0001" or numeric ID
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
        Person.email.ilike(pattern),
        Person.home_zone.ilike(pattern),
        Person.home_precinct.ilike(pattern),
    ]
    if numeric_id is not None:
        conds.append(Person.id == numeric_id)

    for p in db.scalars(person_stmt.where(or_(*conds)).limit(8)):
        hits.append(
            GlobalSearchHit(
                kind="member",
                id=p.id,
                title=p.preferred_name,
                subtitle=f"{format_member_code(p.id)} · {p.home_precinct or p.home_zone or p.status}",
                badge="Test" if p.is_test else "Member",
                path=f"/kopinity/members/{p.id}",
            )
        )

    # 2. Action Tasks
    for t in db.scalars(
        select(ActionTask)
        .where(
            ActionTask.workspace == workspace,
            or_(
                ActionTask.title.ilike(pattern),
                ActionTask.description.ilike(pattern),
                ActionTask.task_type.ilike(pattern),
            ),
        )
        .order_by(desc(ActionTask.updated_at))
        .limit(6)
    ):
        hits.append(
            GlobalSearchHit(
                kind="task",
                id=t.id,
                title=t.title,
                subtitle=f"{t.priority.title()} · {t.status.replace('_', ' ')}",
                badge="Task",
                path=f"/kopinity/tasks?task={t.id}",
            )
        )

    # 3. Scheduled Events / Sessions
    for ev in db.scalars(
        select(ScheduledEvent)
        .where(
            or_(
                ScheduledEvent.title.ilike(pattern),
                ScheduledEvent.venue.ilike(pattern),
                ScheduledEvent.kind.ilike(pattern),
            )
        )
        .order_by(ScheduledEvent.starts_at)
        .limit(6)
    ):
        hits.append(
            GlobalSearchHit(
                kind="event",
                id=ev.id,
                title=ev.title,
                subtitle=f"{ev.venue} · {ev.seats_taken}/{ev.capacity} enrolled",
                badge=ev.module.code if ev.module else ev.kind.title(),
                path=f"/kopinity/events?session={ev.id}",
            )
        )

    # 4. Deployment Assets
    for a in db.scalars(
        select(Asset)
        .where(
            or_(
                Asset.code.ilike(pattern),
                Asset.name.ilike(pattern),
                Asset.zone.ilike(pattern),
                Asset.block_address.ilike(pattern),
            )
        )
        .order_by(Asset.code)
        .limit(5)
    ):
        hits.append(
            GlobalSearchHit(
                kind="asset",
                id=a.id,
                title=f"{a.code} · {a.name}",
                subtitle=f"{a.gates_met}/12 readiness gates · {a.status.replace('_', ' ')}",
                badge="Asset",
                path=f"/kopinity/deployment?asset={a.code}",
            )
        )

    return GlobalSearchOut(query=cleaned, hits=hits[:limit])


@router.get("/admin/staff", response_model=list[StaffUserOut])
def list_staff_users(
    db: DbSession,
    _user: StaffUser = Depends(
        require_roles(
            "ops_admin",
            "data_custodian",
            "zone_coordinator",
            "precinct_coordinator",
            "asset_coordinator",
            "trainer",
        )
    ),
) -> list[StaffUserOut]:
    users = db.scalars(select(StaffUser).order_by(StaffUser.full_name))
    return [StaffUserOut.model_validate(u) for u in users]


@router.get("/admin/audit-logs", response_model=list[AuditEventOut])
def list_audit_logs(
    db: DbSession,
    _user: StaffUser = Depends(
        require_roles(
            "ops_admin",
            "data_custodian",
            "zone_coordinator",
            "precinct_coordinator",
        )
    ),
    entity_type: str | None = Query(default=None),
    action: str | None = Query(default=None),
    actor: str | None = Query(default=None),
    limit: int = Query(default=100, ge=1, le=500),
    offset: int = Query(default=0, ge=0),
) -> list[AuditEventOut]:
    stmt = select(AuditEvent).order_by(desc(AuditEvent.created_at), desc(AuditEvent.id))
    if entity_type:
        stmt = stmt.where(AuditEvent.entity_type == entity_type)
    if action:
        stmt = stmt.where(AuditEvent.action.ilike(f"%{action.strip()}%"))
    if actor:
        stmt = stmt.where(AuditEvent.actor_label.ilike(f"%{actor.strip()}%"))

    rows = db.scalars(stmt.offset(offset).limit(limit))
    out: list[AuditEventOut] = []
    for row in rows:
        item = AuditEventOut.model_validate(row)
        item.detail = _redact_detail(item.detail)
        out.append(item)
    return out


@router.get("/admin/config", response_model=ProgrammeConfigOut)
def get_programme_config(user: CurrentStaff) -> ProgrammeConfigOut:
    settings = get_settings()
    return ProgrammeConfigOut(
        workspace="kopinity",
        training_window_start=TRAINING_WINDOW_START,
        training_window_end=TRAINING_WINDOW_END,
        training_venue=TRAINING_VENUE,
        max_class_size=MAX_CLASS_SIZE,
        modules_required_for_deployment=MODULES_REQUIRED_FOR_DEPLOYMENT,
        target_deployable_people=TARGET_DEPLOYABLE_PEOPLE,
        target_asset_count=TARGET_ASSET_COUNT,
        cny_target_date=CNY_2027,
        full_rollout_target=FULL_ROLLOUT_TARGET,
        public_holidays=sorted(SG_PUBLIC_HOLIDAYS),
        whatsapp_provider=settings.whatsapp_provider,
        staff_roles=list(STAFF_ROLES),
        current_user_role=user.role,
        current_user_email=user.email,
        current_user_name=user.full_name,
    )
