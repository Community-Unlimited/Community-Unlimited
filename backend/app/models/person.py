"""People - the master community record.

Privacy rule from the handoff (11.2): CU focuses on *robust* seniors, but that
is not a reason to infer or store any health or frailty label. When health,
mobility (PMD), or safety screening fields are collected for Kopi Brewing and
Workout events, they are captured with minimal scope and explicit PDPA consent.
"""

from __future__ import annotations

from datetime import datetime, time

from sqlalchemy import (
    JSON,
    Boolean,
    ForeignKey,
    Index,
    Integer,
    String,
    Text,
    UniqueConstraint,
    false,
)
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.models.base import Base, TimestampMixin, UtcDateTime

# Status strings are deliberately generous in width. A previous build sized a
# status column String(10) and it silently truncated "requested".
STATUS_LEN = 32

# KOPINITY Recognition Cup badge colours (default: white).
# Operational progression: white -> green -> gold -> platinum -> black.
# Royal Purple ("purple") is honorary VVIP recognition outside the operational hierarchy.
MEMBER_BADGES = ("white", "green", "gold", "platinum", "black", "purple")
DEFAULT_MEMBER_BADGE = "white"
# Backwards-compatible aliases
MEMBER_RANKS = MEMBER_BADGES
DEFAULT_MEMBER_RANK = DEFAULT_MEMBER_BADGE


class Person(Base, TimestampMixin):
    __tablename__ = "people"

    id: Mapped[int] = mapped_column(primary_key=True)

    preferred_name: Mapped[str] = mapped_column(String(120), nullable=False)
    full_name: Mapped[str | None] = mapped_column(String(200))
    # Last 3 digits + optional checksum letter of NRIC/FIN (e.g. "123A" or "123").
    nric_last4: Mapped[str | None] = mapped_column(String(8))
    # The WhatsApp number is the identity key, so it is unique and always E.164.
    phone_e164: Mapped[str] = mapped_column(String(20), nullable=False, unique=True)
    email: Mapped[str | None] = mapped_column(String(255))

    age_band: Mapped[str | None] = mapped_column(String(STATUS_LEN))
    preferred_language: Mapped[str] = mapped_column(
        String(STATUS_LEN), default="en", nullable=False
    )

    written_languages: Mapped[list[str] | None] = mapped_column(JSON)
    spoken_languages: Mapped[list[str] | None] = mapped_column(JSON)

    home_zone: Mapped[str | None] = mapped_column(String(120))
    home_precinct: Mapped[str | None] = mapped_column(String(120))
    travel_willingness: Mapped[str | None] = mapped_column(String(STATUS_LEN))

    # Mobility & PMD (Personal Mobility Device) requirements for venue layout & safety
    requires_pmd: Mapped[bool] = mapped_column(
        Boolean, default=False, nullable=False
    )
    # none | pmd | wheelchair | walking_aid
    mobility_aid: Mapped[str | None] = mapped_column(String(STATUS_LEN))

    # Health & Safety declaration for Kopi Brewing & Workout events
    has_health_conditions: Mapped[bool] = mapped_column(
        Boolean, default=False, nullable=False
    )
    health_conditions: Mapped[list[str] | None] = mapped_column(JSON)
    health_notes: Mapped[str | None] = mapped_column(Text)

    # Emergency contact (Next-of-Kin) for activity safety & indemnity
    emergency_contact_name: Mapped[str | None] = mapped_column(String(120))
    emergency_contact_phone: Mapped[str | None] = mapped_column(String(32))
    emergency_contact_relationship: Mapped[str | None] = mapped_column(String(64))

    # Grassroots / Community Volunteering affiliation
    is_grassroots_volunteer: Mapped[bool] = mapped_column(
        Boolean, default=False, nullable=False
    )
    grassroots_organisation: Mapped[str | None] = mapped_column(String(200))

    # registered | active | paused | withdrawn
    status: Mapped[str] = mapped_column(
        String(STATUS_LEN), default="registered", nullable=False
    )
    # self | assisted | admin | whatsapp | import
    registration_source: Mapped[str] = mapped_column(
        String(STATUS_LEN), default="self", nullable=False
    )
    # 18: assisted registration is a first-class path, not an afterthought.
    assisted_registration: Mapped[bool] = mapped_column(
        Boolean, default=False, nullable=False
    )
    assisted_by: Mapped[str | None] = mapped_column(String(200))

    # 4.2 Disciple concept - explicitly NOT a formal CB level.
    disciple_status: Mapped[str | None] = mapped_column(String(STATUS_LEN))
    target_next_level: Mapped[str | None] = mapped_column(String(16))
    mentor_id: Mapped[int | None] = mapped_column(
        ForeignKey("people.id", ondelete="SET NULL")
    )

    # Campaign attribution (Section 06): keep self-reported first awareness,
    # self-reported decision source, and observed QR/UTM tags strictly separate.
    first_awareness_source: Mapped[str | None] = mapped_column(String(STATUS_LEN))
    first_awareness_other: Mapped[str | None] = mapped_column(Text)
    decision_source: Mapped[str | None] = mapped_column(String(STATUS_LEN))
    decision_source_other: Mapped[str | None] = mapped_column(Text)
    utm_source: Mapped[str | None] = mapped_column(String(120))
    utm_medium: Mapped[str | None] = mapped_column(String(120))
    utm_campaign: Mapped[str | None] = mapped_column(String(120))
    utm_content: Mapped[str | None] = mapped_column(String(120))

    # Explicit QA/test classification (excluded from production KPIs & outreach by default).
    is_test: Mapped[bool] = mapped_column(
        Boolean, default=False, server_default=false(), nullable=False
    )

    # Admin-assigned KOPINITY Recognition Cup badge:
    # white (default) -> green -> gold -> platinum -> black, plus purple (VVIP honorary).
    rank: Mapped[str] = mapped_column(
        String(STATUS_LEN),
        default=DEFAULT_MEMBER_BADGE,
        server_default=DEFAULT_MEMBER_BADGE,
        nullable=False,
    )
    rank_updated_at: Mapped[datetime | None] = mapped_column(UtcDateTime)
    rank_updated_by_id: Mapped[int | None] = mapped_column(
        ForeignKey("staff_users.id", ondelete="SET NULL")
    )

    notes: Mapped[str | None] = mapped_column(Text)

    interests: Mapped[list[PersonInterest]] = relationship(
        back_populates="person", cascade="all, delete-orphan"
    )
    availability: Mapped[list[Availability]] = relationship(
        back_populates="person", cascade="all, delete-orphan"
    )
    consents: Mapped[list[Consent]] = relationship(
        back_populates="person", cascade="all, delete-orphan"
    )
    qualifications: Mapped[list["Qualification"]] = relationship(
        back_populates="person", cascade="all, delete-orphan"
    )
    enrollments: Mapped[list["Enrollment"]] = relationship(
        back_populates="person", cascade="all, delete-orphan"
    )
    feedback_entries: Mapped[list["SessionFeedback"]] = relationship(
        back_populates="person", cascade="all, delete-orphan"
    )

    def __repr__(self) -> str:
        return f"<Person {self.id} {self.preferred_name!r} {self.phone_e164}>"


class PersonInterest(Base):
    """coffee | exercise_hosting | digital_support | soundtech | facilitation | other"""

    __tablename__ = "person_interests"
    __table_args__ = (UniqueConstraint("person_id", "interest"),)

    id: Mapped[int] = mapped_column(primary_key=True)
    person_id: Mapped[int] = mapped_column(
        ForeignKey("people.id", ondelete="CASCADE"), nullable=False
    )
    interest: Mapped[str] = mapped_column(String(64), nullable=False)

    person: Mapped[Person] = relationship(back_populates="interests")


class Availability(Base, TimestampMixin):
    """Recurring weekly availability. 0 = Monday .. 6 = Sunday."""

    __tablename__ = "availability"
    __table_args__ = (
        UniqueConstraint("person_id", "weekday", "start_time", "end_time"),
        Index("ix_availability_weekday", "weekday"),
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    person_id: Mapped[int] = mapped_column(
        ForeignKey("people.id", ondelete="CASCADE"), nullable=False
    )
    weekday: Mapped[int] = mapped_column(Integer, nullable=False)
    start_time: Mapped[time] = mapped_column(nullable=False)
    end_time: Mapped[time] = mapped_column(nullable=False)

    person: Mapped[Person] = relationship(back_populates="availability")


class Consent(Base, TimestampMixin):
    """19: explicit, versioned, revocable consent per purpose."""

    __tablename__ = "consents"
    __table_args__ = (UniqueConstraint("person_id", "consent_type"),)

    id: Mapped[int] = mapped_column(primary_key=True)
    person_id: Mapped[int] = mapped_column(
        ForeignKey("people.id", ondelete="CASCADE"), nullable=False
    )
    # participation | whatsapp_messaging | health_safety_declaration | photo_media
    consent_type: Mapped[str] = mapped_column(String(64), nullable=False)
    granted: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    version: Mapped[str] = mapped_column(String(32), default="v1", nullable=False)
    granted_at: Mapped[datetime | None] = mapped_column(UtcDateTime)
    revoked_at: Mapped[datetime | None] = mapped_column(UtcDateTime)
    # verbal_assisted | web_form | whatsapp | paper
    method: Mapped[str | None] = mapped_column(String(STATUS_LEN))

    person: Mapped[Person] = relationship(back_populates="consents")
