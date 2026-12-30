"""Outbound queue.

Everything goes through a queued row before it is sent, so a send is always
idempotent, always auditable, and never lost when the provider is unreachable.
"""

from __future__ import annotations

import logging
import uuid
from datetime import datetime

from sqlalchemy import select, update
from sqlalchemy.orm import Session

from app.models import OutboundMessage, Person, ScheduledEvent, utcnow
from app.services import audit
from app.services.calendar import SGT
from app.utils.phone import to_wa_id
from app.whatsapp import templates
from app.whatsapp.provider import get_provider

logger = logging.getLogger(__name__)

_ZH_WEEKDAYS = ("星期一", "星期二", "星期三", "星期四", "星期五", "星期六", "星期日")


def invite_dedupe_key(
    event_id: int, person_id: int, suffix: str | None = None
) -> str:
    base = f"event_invite:{event_id}:person:{person_id}"
    return f"{base}:{suffix}" if suffix else base


def format_when(event: ScheduledEvent) -> str:
    """Human date/time in Singapore local time, which is what the reader expects."""
    local = event.starts_at.astimezone(SGT)
    local_end = event.ends_at.astimezone(SGT)
    return f"{local:%a %d %b %Y}, {local:%I:%M%p}-{local_end:%I:%M%p}".replace(
        "AM", "am"
    ).replace("PM", "pm")


def format_date_and_time(starts_at: datetime, ends_at: datetime) -> str:
    """DD/MM/YYYY (HH:MMam-HH:MMpm) in Singapore local time."""
    local = starts_at.astimezone(SGT)
    local_end = ends_at.astimezone(SGT)
    if local.date() == local_end.date():
        raw = f"{local:%d/%m/%Y} ({local:%I:%M%p}-{local_end:%I:%M%p})"
    else:
        raw = f"{local:%d/%m/%Y %I:%M%p} - {local_end:%d/%m/%Y %I:%M%p}"
    return raw.replace("AM", "am").replace("PM", "pm")


def build_event_change_text(
    *,
    preferred_name: str,
    old_title: str,
    old_starts_at: datetime,
    old_ends_at: datetime,
    old_venue: str,
    new_event: ScheduledEvent,
) -> str:
    """Clear WhatsApp notice explaining what changed before sending a new poll."""
    old_when = format_date_and_time(old_starts_at, old_ends_at)
    new_when = format_date_and_time(new_event.starts_at, new_event.ends_at)
    schedule_changed = (
        old_starts_at != new_event.starts_at or old_ends_at != new_event.ends_at
    )
    venue_changed = old_venue != new_event.venue
    title_changed = old_title != new_event.title

    if schedule_changed and title_changed:
        summary = (
            f"*{old_title}* on {old_when} has been updated to "
            f"*{new_event.title}* on *{new_when}* at {new_event.venue}"
        )
    elif schedule_changed:
        summary = (
            f"*{new_event.title}* on {old_when} has been moved to "
            f"*{new_when}* at {new_event.venue}"
        )
        if venue_changed:
            summary += f" (new venue, previously {old_venue})"
    elif venue_changed:
        title_part = (
            f"*{old_title}* (now *{new_event.title}*)"
            if title_changed
            else f"*{new_event.title}*"
        )
        summary = (
            f"{title_part} on {new_when} has changed venue from "
            f"{old_venue} to *{new_event.venue}*"
        )
    elif title_changed:
        summary = (
            f"*{old_title}* on {new_when} at {new_event.venue} "
            f"has been renamed to *{new_event.title}*"
        )
    else:
        summary = (
            f"details for *{new_event.title}* on {new_when} at "
            f"{new_event.venue} have been updated"
        )

    return (
        f"Hi {preferred_name}, {summary}. "
        "Please respond to the new availability poll below."
    )


def build_event_cancelled_text(
    *,
    preferred_name: str,
    event: ScheduledEvent,
) -> str:
    """Clear WhatsApp notice when an event is deleted after invites were sent."""
    when_str = format_date_and_time(event.starts_at, event.ends_at)
    return (
        f"Hi {preferred_name}, *{event.title}* on {when_str} at {event.venue} "
        "has been cancelled. Apologies for any inconvenience."
    )


def _format_12h(dt: datetime) -> str:
    hour12 = dt.hour % 12 or 12
    meridiem = "AM" if dt.hour < 12 else "PM"
    return f"{hour12}:{dt:%M} {meridiem}"


def build_enrollment_confirmed_text(
    *,
    preferred_name: str,
    event: ScheduledEvent,
    language: str = "en",
) -> str:
    """Clear WhatsApp confirmation sent immediately after a member books a seat."""
    name = (preferred_name or "").strip() or "there"
    local_start = event.starts_at.astimezone(SGT)
    local_end = event.ends_at.astimezone(SGT)
    time_range = f"{_format_12h(local_start)} - {_format_12h(local_end)}"

    if (language or "en").strip().lower() == "zh":
        weekday_zh = _ZH_WEEKDAYS[local_start.weekday()]
        date_zh = f"{local_start.year}年{local_start.month}月{local_start.day}日（{weekday_zh}）"
        return (
            f"{name} 您好！☕✨\n\n"
            f"您报名的 *{event.title}* 名额已确认！\n\n"
            f"📅 *日期：* {date_zh}\n"
            f"⏰ *时间：* {time_range}\n"
            f"📍 *地点：* {event.venue}\n\n"
            "期待与您相见！\n\n"
            "祝好，\n"
            "*Kopinity · Community Unlimited*"
        )

    date_en = f"{local_start:%A}, {local_start.day} {local_start:%B %Y}"
    return (
        f"Hi {name}! ☕✨\n\n"
        f"Your seat for *{event.title}* on *{date_en}* ({time_range}) has been confirmed!\n\n"
        f"📅 *Date:* {date_en}\n"
        f"⏰ *Time:* {time_range}\n"
        f"📍 *Venue:* {event.venue}\n\n"
        "We look forward to seeing you there!\n\n"
        "Warmly,\n"
        "*Kopinity by Community Unlimited*"
    )


def send_enrollment_confirmation(
    db: Session,
    event: ScheduledEvent,
    person: Person,
) -> OutboundMessage | None:
    """Send an immediate WhatsApp booking confirmation for a confirmed seat.

    Transactional booking confirmations are triggered directly by the member's
    own registration, so they do not gate on the legacy registration checkbox
    (QA/test accounts are still skipped). Provider failures are recorded on the
    outbound row and never bubble up to break the member's booking.
    """
    if person.is_test:
        return None

    wa_id = to_wa_id(person.phone_e164)
    text = build_enrollment_confirmed_text(
        preferred_name=person.preferred_name,
        event=event,
        language=person.preferred_language or "en",
    )
    payload = templates.free_text(wa_id, text)
    message = OutboundMessage(
        person_id=person.id,
        event_id=event.id,
        kind="enrollment_confirmed",
        dedupe_key=f"enrollment_confirmed:{event.id}:person:{person.id}:{uuid.uuid4().hex}",
        status="sending",
        to_wa_id=wa_id,
        payload=payload,
        attempts=1,
    )
    db.add(message)
    db.commit()
    db.refresh(message)

    try:
        result = get_provider().send(payload)
    except Exception as exc:  # pragma: no cover - defensive guard
        logger.warning(
            "Enrollment confirmation WhatsApp send raised for person %s event %s: %s",
            person.id,
            event.id,
            exc,
        )
        message.status = "failed"
        message.error = str(exc)[:500]
        audit.record(
            db,
            action="whatsapp.enrollment_confirmed_failed",
            entity_type="person",
            entity_id=person.id,
            actor_type="system",
            summary=f"Seat confirmation WhatsApp failed for {person.preferred_name}",
            detail={"person_id": person.id, "event_id": event.id, "error": message.error},
        )
        db.commit()
        db.refresh(message)
        return message

    if result.ok:
        message.status = "sent"
        message.sent_at = utcnow()
        message.provider_message_id = result.provider_message_id
        message.error = None
    else:
        message.status = "failed"
        message.error = result.error

    audit.record(
        db,
        action=(
            "whatsapp.enrollment_confirmed_sent"
            if result.ok
            else "whatsapp.enrollment_confirmed_failed"
        ),
        entity_type="person",
        entity_id=person.id,
        actor_type="system",
        summary=(
            f"Seat confirmation WhatsApp to {person.preferred_name} "
            f"for {event.title!r}: {message.status}"
        ),
        detail={
            "person_id": person.id,
            "event_id": event.id,
            "outbound_message_id": message.id,
            "status": message.status,
            "error": message.error,
        },
    )
    db.commit()
    db.refresh(message)
    return message


def queue_event_invite(
    db: Session,
    event: ScheduledEvent,
    person: Person,
    *,
    dedupe_suffix: str | None = None,
) -> OutboundMessage | None:
    """Queue one invite. Returns ``None`` when one already exists.

    The UNIQUE dedupe key is the real guard - this check just avoids a pointless
    IntegrityError on the common path.
    """
    key = invite_dedupe_key(event.id, person.id, suffix=dedupe_suffix)
    existing = db.scalar(
        select(OutboundMessage).where(OutboundMessage.dedupe_key == key)
    )
    if existing is not None:
        return None

    wa_id = to_wa_id(person.phone_e164)
    payload = templates.event_invite(
        wa_id,
        preferred_name=person.preferred_name,
        event_title=event.title,
        when_text=format_when(event),
        venue=event.venue,
        language=person.preferred_language or "en",
    )
    message = OutboundMessage(
        person_id=person.id,
        event_id=event.id,
        kind="event_invite",
        dedupe_key=key,
        status="queued",
        to_wa_id=wa_id,
        payload=payload,
    )
    db.add(message)
    return message


def queue_event_update(
    db: Session,
    event: ScheduledEvent,
    person: Person,
    *,
    change_text: str,
    dedupe_suffix: str,
) -> OutboundMessage | None:
    """Queue a free-text update notice when a previously-invited event changes."""
    key = f"event_update:{event.id}:person:{person.id}:{dedupe_suffix}"[:255]
    existing = db.scalar(
        select(OutboundMessage).where(OutboundMessage.dedupe_key == key)
    )
    if existing is not None:
        return None

    wa_id = to_wa_id(person.phone_e164)
    message = OutboundMessage(
        person_id=person.id,
        event_id=event.id,
        kind="event_update",
        dedupe_key=key,
        status="queued",
        to_wa_id=wa_id,
        payload=templates.free_text(wa_id, change_text),
    )
    db.add(message)
    return message


def queue_event_cancelled(
    db: Session,
    event_id: int,
    person: Person,
    *,
    cancel_text: str,
    dedupe_suffix: str,
    keep_event: bool = False,
) -> OutboundMessage | None:
    """Queue a cancellation notice for an event being deleted.

    ``event_id`` is stored as ``None`` so the audit record in ``outbound_messages``
    survives the ``ON DELETE CASCADE`` on ``scheduled_events``.
    """
    key = f"event_cancelled:{event_id}:person:{person.id}:{dedupe_suffix}"[:255]
    existing = db.scalar(
        select(OutboundMessage).where(OutboundMessage.dedupe_key == key)
    )
    if existing is not None:
        return None

    wa_id = to_wa_id(person.phone_e164)
    message = OutboundMessage(
        person_id=person.id,
        event_id=event_id if keep_event else None,
        kind="event_cancelled",
        dedupe_key=key,
        status="queued",
        to_wa_id=wa_id,
        payload=templates.free_text(wa_id, cancel_text),
    )
    db.add(message)
    return message


def flush(
    db: Session,
    limit: int = 100,
    *,
    invite_event_id: int | None = None,
    invite_person_ids: list[int] | None = None,
) -> dict[str, int]:
    """Claim queued messages before calling the provider.

    A process failure after the claim leaves the outcome unknown. A retry
    never automatically resends those messages or uses a new dedupe key.
    """
    provider = get_provider()
    query = select(OutboundMessage.id).where(OutboundMessage.status == "queued")
    if invite_event_id is not None:
        query = query.where(
            OutboundMessage.event_id == invite_event_id,
            OutboundMessage.kind == "event_invite",
        )
    if invite_person_ids is not None:
        query = query.where(OutboundMessage.person_id.in_(invite_person_ids))
    queued = list(db.scalars(query.order_by(OutboundMessage.id).limit(limit)))

    sent = failed = skipped = unknown = 0
    for message_id in queued:
        claim = db.execute(
            update(OutboundMessage)
            .where(OutboundMessage.id == message_id, OutboundMessage.status == "queued")
            .values(status="sending", attempts=OutboundMessage.attempts + 1)
            .returning(OutboundMessage.id)
        ).scalar_one_or_none()
        db.commit()
        if claim is None:
            continue
        message = db.get(OutboundMessage, claim, populate_existing=True)
        if message is None:
            continue
        person = message.person
        if person.is_test or not any(
            consent.consent_type == "whatsapp_messaging" and consent.granted
            for consent in person.consents
        ):
            message.cancel()
            db.commit()
            skipped += 1
            continue
        try:
            result = provider.send(message.payload)
        except (TimeoutError, ConnectionError):
            message.error = "Provider outcome unavailable. Review this message before trying again."
            db.commit()
            unknown += 1
            continue
        if result.ok:
            message.status = "sent"
            message.sent_at = utcnow()
            message.provider_message_id = result.provider_message_id
            message.error = None
            sent += 1
        else:
            message.status = "failed"
            message.error = result.error
            failed += 1

        db.commit()
    return {
        "sent": sent,
        "failed": failed,
        "skipped": skipped,
        "unknown": unknown,
        "considered": len(queued),
    }
