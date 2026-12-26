"""Operational workflow tables for the shared Action Queue and Contact Logs.

Strictly additive tables that reference authoritative Person, ScheduledEvent,
and StaffUser records rather than duplicating member or session data.
"""

from __future__ import annotations

from datetime import datetime

from sqlalchemy import (
    ForeignKey,
    Index,
    Integer,
    String,
    Text,
    UniqueConstraint,
)
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.models.base import Base, TimestampMixin, UtcDateTime, utcnow
from app.models.person import STATUS_LEN, Person
from app.models.staff import StaffUser

TASK_TYPES = (
    "feedback_followup",
    "qualification_approval",
    "attendance_reconciliation",
    "session_rsvp",
    "readiness_blocker",
    "channel_health",
    "general",
)

TASK_PRIORITIES = ("critical", "high", "normal", "low")

TASK_STATUSES = (
    "open",
    "assigned",
    "in_progress",
    "waiting",
    "resolved",
    "cancelled",
)

ACTIVE_TASK_STATUSES = ("open", "assigned", "in_progress", "waiting")

CONTACT_CHANNELS = ("whatsapp", "phone", "in_person", "email", "other")

CONTACT_PURPOSES = (
    "cb2_followup",
    "session_invite",
    "rsvp_check",
    "qualification",
    "community_outreach",
    "general",
)

CONTACT_OUTCOMES = (
    "reached",
    "confirmed",
    "no_answer",
    "voicemail",
    "declined",
    "opted_out",
    "callback_requested",
    "message_sent",
)


class ActionTask(Base, TimestampMixin):
    """Shared coordinator work item across feedback, approvals, sessions & readiness."""

    __tablename__ = "action_tasks"
    __table_args__ = (
        UniqueConstraint("active_dedupe_key"),
        Index("ix_action_tasks_workspace_status", "workspace", "status"),
        Index("ix_action_tasks_source_key", "source_key"),
        Index("ix_action_tasks_owner_id", "owner_id"),
        Index("ix_action_tasks_person_id", "person_id"),
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    workspace: Mapped[str] = mapped_column(
        String(STATUS_LEN), default="kopinity", nullable=False
    )
    task_type: Mapped[str] = mapped_column(
        String(64), default="general", nullable=False
    )

    # Authoritative source linkage (member, feedback, qualification, event, asset, finding, channel)
    source_type: Mapped[str | None] = mapped_column(String(64))
    source_id: Mapped[str | None] = mapped_column(String(64))
    # Stable identity key for auto-sync idempotency (e.g. "kopinity:feedback_followup:feedback:12")
    source_key: Mapped[str | None] = mapped_column(String(160))
    # Enforces at most one ACTIVE task per (workspace, task_type, source_type, source_id).
    # Cleared to NULL when resolved/cancelled so a fresh task can later be raised if needed.
    active_dedupe_key: Mapped[str | None] = mapped_column(String(160))

    title: Mapped[str] = mapped_column(String(240), nullable=False)
    description: Mapped[str | None] = mapped_column(Text)

    priority: Mapped[str] = mapped_column(
        String(STATUS_LEN), default="normal", nullable=False
    )
    status: Mapped[str] = mapped_column(
        String(STATUS_LEN), default="open", nullable=False
    )

    owner_id: Mapped[int | None] = mapped_column(
        ForeignKey("staff_users.id", ondelete="SET NULL")
    )
    person_id: Mapped[int | None] = mapped_column(
        ForeignKey("people.id", ondelete="SET NULL")
    )
    event_id: Mapped[int | None] = mapped_column(
        ForeignKey("scheduled_events.id", ondelete="SET NULL")
    )

    due_at: Mapped[datetime | None] = mapped_column(UtcDateTime)
    resolution_note: Mapped[str | None] = mapped_column(Text)

    last_action_by_id: Mapped[int | None] = mapped_column(
        ForeignKey("staff_users.id", ondelete="SET NULL")
    )
    last_action_at: Mapped[datetime | None] = mapped_column(UtcDateTime)

    # Optimistic concurrency version bumped on every write.
    version: Mapped[int] = mapped_column(Integer, default=1, nullable=False)

    owner: Mapped[StaffUser | None] = relationship(foreign_keys=[owner_id])
    last_action_by: Mapped[StaffUser | None] = relationship(
        foreign_keys=[last_action_by_id]
    )
    person: Mapped[Person | None] = relationship()

    def __repr__(self) -> str:
        return f"<ActionTask {self.id} {self.task_type} {self.status}>"


class ContactLog(Base, TimestampMixin):
    """Manual or coordinator-recorded contact attempt against an authoritative Person."""

    __tablename__ = "contact_logs"
    __table_args__ = (
        Index("ix_contact_logs_person_contacted", "person_id", "contacted_at"),
        Index("ix_contact_logs_task_id", "task_id"),
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    person_id: Mapped[int] = mapped_column(
        ForeignKey("people.id", ondelete="CASCADE"), nullable=False
    )
    task_id: Mapped[int | None] = mapped_column(
        ForeignKey("action_tasks.id", ondelete="SET NULL")
    )
    event_id: Mapped[int | None] = mapped_column(
        ForeignKey("scheduled_events.id", ondelete="SET NULL")
    )
    staff_user_id: Mapped[int | None] = mapped_column(
        ForeignKey("staff_users.id", ondelete="SET NULL")
    )

    channel: Mapped[str] = mapped_column(
        String(STATUS_LEN), default="whatsapp", nullable=False
    )
    purpose: Mapped[str] = mapped_column(
        String(64), default="general", nullable=False
    )
    outcome: Mapped[str] = mapped_column(
        String(64), default="reached", nullable=False
    )
    notes: Mapped[str | None] = mapped_column(Text)
    contacted_at: Mapped[datetime] = mapped_column(
        UtcDateTime, default=utcnow, nullable=False
    )

    person: Mapped[Person] = relationship()
    staff_user: Mapped[StaffUser | None] = relationship()

    def __repr__(self) -> str:
        return (
            f"<ContactLog {self.id} person={self.person_id} "
            f"{self.channel}:{self.outcome}>"
        )
