"""Post-session feedback & Kopinity volunteer interest check-ins.

Captures a fast 2-minute post-session check-in (e.g. after CB1, CB2, CB3, CB4)
without unnecessary demographic questions. Critically, ``keen_to_be_contacted``
drives priority ordering so participants who tap "I'm keen — contact me!" are
placed at the top of the contact list for the next module (such as CB2), while
those who opt out are pushed below the keen list.
"""

from __future__ import annotations

from datetime import datetime
from typing import Any

from sqlalchemy import (
    JSON,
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
BREWING_CONFIDENCE_CHOICES = ("confident", "getting_there", "needs_guidance")
IMPROVEMENT_PRIORITY_CHOICES = (
    "more_hands_on",
    "more_tasting",
    "more_tips",
    "slower_pace",
    "more_questions",
    "just_right",
    "something_else",
)
DECISION_SOURCE_CHOICES = (
    "friend_family",
    "whatsapp",
    "facebook_instagram",
    "poster_flyer",
    "aac_rn_cc",
    "onepa",
    "kopinity_event",
    "kopinity_website",
    "something_else",
    "unknown",
)
INTEREST_CHOICES = ("yes", "maybe", "no")

CB2_SKILLS_CHOICES = (
    "grinder_dialling",
    "dosing_tamping",
    "pulling_espresso",
    "tasting_troubleshooting",
    "milk_based_coffee",
    "equipment_care",
    "next_challenge",
)
CB2_COUNTER_READINESS_CHOICES = (
    "excited_cant_wait",
    "confident_with_team",
    "more_practice_ready",
)
CB2_CB3_READINESS_CHOICES = (
    "can_already",
    "need_practice",
)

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
    # Populated from authenticated session record where available (Section 05)
    trainer_id: Mapped[int | None] = mapped_column(
        ForeignKey("staff_users.id", ondelete="SET NULL"), nullable=True
    )
    session_date: Mapped[datetime | None] = mapped_column(UtcDateTime, nullable=True)

    # CB1..CB7 or COMMUNITY
    module_code: Mapped[str] = mapped_column(String(16), nullable=False)
    # Derived next contact step: CB2, CB3, CB4, VOLUNTEER, etc.
    next_module_code: Mapped[str | None] = mapped_column(String(16))

    # Q1: loved | good | okay (session_satisfaction)
    session_enjoyment: Mapped[str] = mapped_column(
        String(STATUS_LEN), default="loved", nullable=False
    )
    # Q2: confident | getting_there | needs_guidance (self-report, not competency)
    brewing_confidence: Mapped[str | None] = mapped_column(String(STATUS_LEN))
    # Q3: one coded improvement choice + optional conditional detail
    improvement_priority: Mapped[str | None] = mapped_column(String(STATUS_LEN))
    improvement_other: Mapped[str | None] = mapped_column(Text)

    # Q4: yes | maybe | no — cb2_interest ("Shall we take this kopi thing a little further?")
    wants_more_kopi: Mapped[str] = mapped_column(
        String(16), default="yes", nullable=False
    )
    # Q5: yes | maybe | no — community_interest ("Fancy brewing for more than just yourself?")
    wants_to_volunteer: Mapped[str] = mapped_column(
        String(16), default="maybe", nullable=False
    )
    # Separate explicit contact opt-ins captured at acknowledgement (Section 03 & 05)
    contact_opt_in_cb2: Mapped[bool | None] = mapped_column(Boolean, nullable=True)
    contact_opt_in_community: Mapped[bool | None] = mapped_column(Boolean, nullable=True)

    # Derived / overall priority contact flag:
    # True = opted in to be contacted (priority top of list)
    # False = not opted in / maybe later (pushed below keen list)
    keen_to_be_contacted: Mapped[bool] = mapped_column(
        Boolean, default=False, nullable=False
    )

    # Q6: campaign attribution decision source ("unknown" distinct from NULL/skipped)
    decision_source: Mapped[str | None] = mapped_column(String(STATUS_LEN))
    decision_source_other: Mapped[str | None] = mapped_column(Text)

    # Optional reflection ("One last drop..." / CB2 "Spill the beans!")
    comments: Mapped[str | None] = mapped_column(Text)
    # Module-specific structured answers (e.g. CB2 skills to improve, counter
    # readiness, CB3 Vibe Catalyst readiness).
    extra_responses: Mapped[dict[str, Any] | None] = mapped_column(JSON, nullable=True)
    submitted_at: Mapped[datetime] = mapped_column(
        UtcDateTime, default=utcnow, nullable=False
    )

    person: Mapped[Person] = relationship(back_populates="feedback_entries")

    def __repr__(self) -> str:
        return (
            f"<SessionFeedback {self.id} person={self.person_id} "
            f"module={self.module_code} keen={self.keen_to_be_contacted}>"
        )
