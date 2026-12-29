"""All ORM models.

Importing this package registers every table on ``Base.metadata``. Alembic's
``env.py`` and the test fixtures both rely on that, so any new model file must
be imported here or it will be silently missing from migrations.
"""

from app.models.academy import (
    ENROLLMENT_STATUSES,
    EVENT_STATUSES,
    SEAT_HOLDING_STATUSES,
    Enrollment,
    ScheduledEvent,
)
from app.models.asset import ASSET_STATUSES, READINESS_GATES, Asset
from app.models.audit import AuditEvent
from app.models.base import Base, TimestampMixin, UtcDateTime, utcnow
from app.models.feedback import (
    BREWING_CONFIDENCE_CHOICES,
    DECISION_SOURCE_CHOICES,
    FEEDBACK_MODULE_CODES,
    IMPROVEMENT_PRIORITY_CHOICES,
    INTEREST_CHOICES,
    NEXT_STEP_BY_MODULE,
    SESSION_ENJOYMENT_CHOICES,
    SessionFeedback,
)
from app.models.messaging import (
    ACK_PAYLOADS,
    OUTBOUND_STATUSES,
    EventAcknowledgment,
    InboundMessage,
    OutboundMessage,
)
from app.models.operations import (
    ACTIVE_TASK_STATUSES,
    CONTACT_CHANNELS,
    CONTACT_OUTCOMES,
    CONTACT_PURPOSES,
    TASK_PRIORITIES,
    TASK_STATUSES,
    TASK_TYPES,
    ActionTask,
    ContactLog,
)
from app.models.pathway import Module, Pathway, Qualification
from app.models.person import (
    DEFAULT_MEMBER_BADGE,
    DEFAULT_MEMBER_RANK,
    MEMBER_BADGES,
    MEMBER_RANKS,
    Availability,
    Consent,
    Person,
    PersonInterest,
)
from app.models.roster import (
    ASSIGNMENT_STATUSES,
    CAFE_CLOSE,
    CAFE_OPEN,
    SHIFT_ROLES,
    DeploymentAssignment,
    Shift,
)
from app.models.staff import STAFF_ROLES, StaffUser

__all__ = [
    "ACK_PAYLOADS",
    "ACTIVE_TASK_STATUSES",
    "ASSET_STATUSES",
    "ASSIGNMENT_STATUSES",
    "BREWING_CONFIDENCE_CHOICES",
    "CAFE_CLOSE",
    "CAFE_OPEN",
    "CONTACT_CHANNELS",
    "CONTACT_OUTCOMES",
    "CONTACT_PURPOSES",
    "DECISION_SOURCE_CHOICES",
    "DEFAULT_MEMBER_BADGE",
    "DEFAULT_MEMBER_RANK",
    "ENROLLMENT_STATUSES",
    "EVENT_STATUSES",
    "FEEDBACK_MODULE_CODES",
    "IMPROVEMENT_PRIORITY_CHOICES",
    "INTEREST_CHOICES",
    "MEMBER_BADGES",
    "MEMBER_RANKS",
    "NEXT_STEP_BY_MODULE",
    "OUTBOUND_STATUSES",
    "READINESS_GATES",
    "SEAT_HOLDING_STATUSES",
    "SESSION_ENJOYMENT_CHOICES",
    "SHIFT_ROLES",
    "STAFF_ROLES",
    "TASK_PRIORITIES",
    "TASK_STATUSES",
    "TASK_TYPES",
    "ActionTask",
    "Asset",
    "AuditEvent",
    "Availability",
    "Base",
    "Consent",
    "ContactLog",
    "DeploymentAssignment",
    "Enrollment",
    "EventAcknowledgment",
    "InboundMessage",
    "Module",
    "OutboundMessage",
    "Pathway",
    "Person",
    "PersonInterest",
    "Qualification",
    "ScheduledEvent",
    "SessionFeedback",
    "Shift",
    "StaffUser",
    "TimestampMixin",
    "UtcDateTime",
    "utcnow",
]
