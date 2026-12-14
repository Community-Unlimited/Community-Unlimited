"""Post-session feedback & Kopinity volunteer interest check-ins.

Captures a fast 2-minute post-session check-in (e.g. after CB1, CB2, CB3, CB4)
without unnecessary demographic questions. Critically, ``keen_to_be_contacted``
drives priority ordering so participants who tap "I'm keen — contact me!" are
placed at the top of the contact list for the next module (such as CB2), while
those who opt out are pushed below the keen list.
"""

from __future__ import annotations

from datetime import datetime

from sqlalchemy import (
    Boolean,
    ForeignKey,
    Index,
    String,
    Text,
    UniqueConstraint,
)
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.models.base import Base, TimestampMixin, UtcDateTime, utcnow
from app.models.person import STATUS_LEN, Person

SESSION_ENJOYMENT_CHOICES = ("loved", "good", "okay")
INTEREST_CHOICES = ("yes", "maybe", "no")

FEEDBACK_MODULE_CODES = (
    "CB1",
    "CB2",
    "CB3",
    "CB4",
    "CB5",
    "CB6",
    "CB7",
    "COMMUNITY",
)

NEXT_STEP_BY_MODULE: dict[str, str] = {
    "CB1": "CB2",
    "CB2": "CB3",
    "CB3": "CB4",
    "CB4": "VOLUNTEER",
    "CB5": "CB6",
    "CB6": "CB7",
    "CB7": "VOLUNTEER",
    "COMMUNITY": "CB1",
}


class SessionFeedback(Base, TimestampMixin):
    __tablename__ = "session_feedback"
    __table_args__ = (
        UniqueConstraint("person_id", "module_code"),
        Index(
            "ix_session_feedback_module_keen",
            "module_code",
            "keen_to_be_contacted",
            "submitted_at",
        ),
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    person_id: Mapped[int] = mapped_column(
        ForeignKey("people.id", ondelete="CASCADE"), nullable=False, index=True
    )
    event_id: Mapped[int | None] = mapped_column(
        ForeignKey("scheduled_events.id", ondelete="SET NULL"), nullable=True
    )

    # CB1..CB7 or COMMUNITY
    module_code: Mapped[str] = mapped_column(String(16), nullable=False)
    # Derived next contact step: CB2, CB3, CB4, VOLUNTEER, etc.
    next_module_code: Mapped[str | None] = mapped_column(String(16))

    # loved | good | okay
    session_enjoyment: Mapped[str] = mapped_column(
        String(STATUS_LEN), default="loved", nullable=False
    )
    # yes | maybe | no — "Would you like to do more of this kopi thing?"
    wants_more_kopi: Mapped[str] = mapped_column(
        String(16), default="yes", nullable=False
    )
    # yes | maybe | no — "Would you like to use these skills to serve the community?"
    wants_to_volunteer: Mapped[str] = mapped_column(
        String(16), default="maybe", nullable=False
    )
    # True = "I'm keen — contact me!" (priority top of list)
    # False = Not right now / Maybe later (pushed below keen list)
    keen_to_be_contacted: Mapped[bool] = mapped_column(
        Boolean, default=False, nullable=False
    )

    comments: Mapped[str | None] = mapped_column(Text)
    submitted_at: Mapped[datetime] = mapped_column(
        UtcDateTime, default=utcnow, nullable=False
    )

    person: Mapped[Person] = relationship(back_populates="feedback_entries")

    def __repr__(self) -> str:
        return (
            f"<SessionFeedback {self.id} person={self.person_id} "
            f"module={self.module_code} keen={self.keen_to_be_contacted}>"
        )
