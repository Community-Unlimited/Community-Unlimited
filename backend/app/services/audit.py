"""Audit recording.

Written in the same transaction as the decision it describes, so a committed
approval always has committed evidence.
"""

from __future__ import annotations

from typing import Any

from sqlalchemy.orm import Session

from app.models import AuditEvent, StaffUser

SENSITIVE_DETAIL_KEYS = {
    "password",
    "password_hash",
    "token",
    "access_token",
    "secret",
    "api_key",
    "nric_last4",
    "health_notes",
    "health_conditions",
    "emergency_contact_name",
    "emergency_contact_phone",
}


def _redact_value(value: Any) -> Any:
    if isinstance(value, dict):
        return redact_detail(value)
    if isinstance(value, list):
        return [_redact_value(item) for item in value]
    return value


def redact_detail(detail: dict[str, Any] | None) -> dict[str, Any] | None:
    """Recursively scrub secrets and sensitive personal fields from audit payloads."""
    if detail is None:
        return None
    sanitized: dict[str, Any] = {}
    for k, v in detail.items():
        lower = k.lower()
        if lower in SENSITIVE_DETAIL_KEYS or any(
            secret in lower for secret in ("secret", "token", "password")
        ):
            sanitized[k] = "[REDACTED]"
        else:
            sanitized[k] = _redact_value(v)
    return sanitized


def record(
    db: Session,
    *,
    action: str,
    entity_type: str,
    entity_id: int | None = None,
    actor: StaffUser | None = None,
    actor_type: str = "staff",
    summary: str | None = None,
    detail: dict[str, Any] | None = None,
) -> AuditEvent:
    event = AuditEvent(
        actor_type="system" if actor is None and actor_type == "staff" else actor_type,
        actor_id=actor.id if actor else None,
        actor_label=actor.email if actor else None,
        action=action,
        entity_type=entity_type,
        entity_id=entity_id,
        summary=summary,
        detail=detail,
    )
    db.add(event)
    return event
