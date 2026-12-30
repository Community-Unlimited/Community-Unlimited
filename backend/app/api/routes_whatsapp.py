"""WhatsApp webhooks, admin session management, chat inbox, and Business labels.

Transports:
- Persistent WhatsApp Business Web bridge (Google Cloud / Baileys)
- Open WhatsApp (WAHA)
- Meta WhatsApp Cloud API
- Twilio WhatsApp channel
"""

from __future__ import annotations

import hmac
import json
import uuid
from datetime import datetime, timezone
from typing import Any, Literal

from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response, status
from pydantic import BaseModel, Field
from sqlalchemy import asc, desc, func, select
from sqlalchemy.orm import selectinload

from app.config import get_settings
from app.deps import DbSession, require_roles
from app.models import (
    ContactLog,
    EventAcknowledgment,
    InboundMessage,
    OutboundMessage,
    Person,
    ScheduledEvent,
    StaffUser,
    utcnow,
)
from app.models.messaging import ACK_MAYBE, ACK_NO, ACK_PAYLOADS, ACK_YES
from app.services import audit
from app.services.feedback import format_member_code, mask_phone
from app.utils.phone import to_wa_id
from app.whatsapp import openwa_webhook, templates, twilio_webhook, waha_webhook, webhook_handler
from app.whatsapp.openwa_provider import OpenWhatsAppProvider
from app.whatsapp.oracle_client import OracleWhatsAppClient
from app.whatsapp.provider import content_variables, get_provider, invite_poll_question, waha_from_settings

router = APIRouter(prefix="/api/whatsapp", tags=["whatsapp"])

# Twilio logs a warning for any non-TwiML 200 on a messaging webhook. An empty
# Response element is the documented way to say "received, reply nothing".
EMPTY_TWIML = '<?xml version="1.0" encoding="UTF-8"?><Response></Response>'

_PROVIDER_LABELS: dict[str, str] = {
    "oracle": "WhatsApp Business Bridge (Google Cloud)",
    "cloud": "Meta WhatsApp Cloud API",
    "twilio": "Twilio WhatsApp",
    "waha": "Self-Hosted WAHA Bridge",
    "openwa": "Self-Hosted OpenWA Bridge",
    "fake": "Local Simulator",
}


class DirectMessageRequest(BaseModel):
    text: str = Field(min_length=1, max_length=4000)


class CreateLabelRequest(BaseModel):
    name: str = Field(min_length=1, max_length=60)
    color: int = Field(default=0, ge=0, le=19)


class ChatLabelRequest(BaseModel):
    label_id: str = Field(min_length=1, max_length=64)
    action: Literal["add", "remove"] = "add"


def _twiml() -> Response:
    return Response(content=EMPTY_TWIML, media_type="application/xml")


def _has_whatsapp_consent(person: Person) -> bool:
    return any(
        c.consent_type == "whatsapp_messaging" and c.granted
        for c in (person.consents or [])
    )


def _render_outbound_display(payload: dict[str, Any] | None) -> tuple[str, list[str] | None]:
    """Turn a stored canonical Meta-shaped payload into human text + optional poll options."""
    if not isinstance(payload, dict):
        return ("", None)
    kind = payload.get("type")
    if kind == "template":
        template = payload.get("template") or {}
        if template.get("name") == templates.EVENT_INVITE_TEMPLATE:
            params = content_variables(template)
            if len(params) == 4:
                question = invite_poll_question(
                    params["1"], params["2"], params["3"], params["4"]
                )
                options = [
                    templates.ACK_BUTTON_LABELS[k] for k in (ACK_YES, ACK_NO, ACK_MAYBE)
                ]
                return (question, options)
    try:
        return (OpenWhatsAppProvider.render_body(payload), None)
    except ValueError:
        return (str(payload.get("type") or "Message"), None)


def _render_inbound_display(msg: InboundMessage) -> tuple[str, str | None]:
    """Return human text and canonical RSVP ('yes'|'no'|'maybe') if applicable."""
    rsvp = ACK_PAYLOADS.get(msg.button_payload or "")
    if msg.text_body and msg.text_body.strip():
        return (msg.text_body.strip(), rsvp)
    if msg.button_payload:
        label = templates.ACK_BUTTON_LABELS.get(msg.button_payload)
        if label:
            return (label, rsvp)
        return (msg.button_payload, rsvp)
    return (f"[{msg.kind}]", rsvp)


# ---------------------------------------------------------------------------
# WhatsApp Admin Management (Bridge Session Connect, QR & Status)
# ---------------------------------------------------------------------------


_WHATSAPP_INBOX_ROLES = (
    "ops_admin",
    "data_custodian",
    "zone_coordinator",
    "precinct_coordinator",
)
_WHATSAPP_DEVICE_ADMIN_ROLES = ("ops_admin", "data_custodian")


@router.get("/admin/status")
def get_whatsapp_admin_status(
    user: StaffUser = Depends(require_roles(*_WHATSAPP_INBOX_ROLES)),
) -> dict[str, Any]:
    """Fetch live status of the WhatsApp session from the active bridge."""
    provider = get_settings().whatsapp_provider
    if provider != "oracle":
        return {
            "ok": True,
            "provider": provider,
            "providerLabel": _PROVIDER_LABELS.get(provider, provider),
            "connected": provider == "fake",
            "state": "connected" if provider == "fake" else "unconfigured",
            "isBusiness": False,
            "labelCount": 0,
            "pollSupport": provider in ("fake", "waha"),
        }
    client = OracleWhatsAppClient()
    result = client.get_status()
    if user.role not in _WHATSAPP_DEVICE_ADMIN_ROLES:
        result.pop("qrDataUrl", None)
    return result


@router.post("/admin/connect")
def connect_whatsapp_admin(
    user: StaffUser = Depends(require_roles(*_WHATSAPP_DEVICE_ADMIN_ROLES)),
) -> dict[str, Any]:
    """Start the WhatsApp session or request a fresh pairing QR code."""
    if get_settings().whatsapp_provider != "oracle":
        raise HTTPException(
            status_code=409, detail="The active provider does not use QR device pairing"
        )
    client = OracleWhatsAppClient()
    return client.connect()


@router.post("/admin/disconnect")
def disconnect_whatsapp_admin(
    user: StaffUser = Depends(require_roles(*_WHATSAPP_DEVICE_ADMIN_ROLES)),
) -> dict[str, Any]:
    """Disconnect session and remove profile to link a new WhatsApp account."""
    if get_settings().whatsapp_provider != "oracle":
        raise HTTPException(
            status_code=409, detail="The active provider does not use QR device pairing"
        )
    client = OracleWhatsAppClient()
    return client.disconnect()


# ---------------------------------------------------------------------------
# WhatsApp Business Labels & Chat Inbox
# ---------------------------------------------------------------------------


@router.get("/admin/labels")
def get_whatsapp_business_labels(
    _user: StaffUser = Depends(require_roles(*_WHATSAPP_INBOX_ROLES)),
) -> dict[str, Any]:
    """List synced WhatsApp Business labels and chat-to-label mappings."""
    if get_settings().whatsapp_provider != "oracle":
        return {
            "ok": True,
            "isBusiness": False,
            "labels": [],
            "chatLabels": {},
        }
    return OracleWhatsAppClient().get_labels()


@router.post("/admin/labels")
def create_whatsapp_business_label(
    body: CreateLabelRequest,
    db: DbSession,
    user: StaffUser = Depends(require_roles(*_WHATSAPP_INBOX_ROLES)),
) -> dict[str, Any]:
    """Create a new WhatsApp Business label on the connected account."""
    if get_settings().whatsapp_provider != "oracle":
        raise HTTPException(
            status_code=409, detail="WhatsApp Business labels require the bridge provider"
        )
    result = OracleWhatsAppClient().create_label(name=body.name.strip(), color=body.color)
    if not result.get("ok"):
        raise HTTPException(
            status_code=502, detail=result.get("error") or "Could not create WhatsApp Business label"
        )
    audit.record(
        db,
        action="whatsapp.label_created",
        entity_type="whatsapp_label",
        actor=user,
        summary=f"Created WhatsApp Business label '{body.name.strip()}'",
    )
    db.commit()
    return result


@router.post("/admin/conversations/{person_id}/labels")
def update_conversation_label(
    person_id: int,
    body: ChatLabelRequest,
    db: DbSession,
    user: StaffUser = Depends(require_roles(*_WHATSAPP_INBOX_ROLES)),
) -> dict[str, Any]:
    """Add or remove a WhatsApp Business label on a member's WhatsApp chat."""
    if get_settings().whatsapp_provider != "oracle":
        raise HTTPException(
            status_code=409, detail="WhatsApp Business labels require the bridge provider"
        )
    person = db.get(Person, person_id)
    if person is None:
        raise HTTPException(status_code=404, detail="member not found")
    wa_id = to_wa_id(person.phone_e164)
    result = OracleWhatsAppClient().set_chat_label(
        chat_id=wa_id, label_id=body.label_id, action=body.action
    )
    if not result.get("ok"):
        raise HTTPException(
            status_code=502, detail=result.get("error") or "Could not update chat label"
        )
    audit.record(
        db,
        action=f"whatsapp.label_{body.action}",
        entity_type="person",
        entity_id=person.id,
        actor=user,
        summary=f"{'Applied' if body.action == 'add' else 'Removed'} WhatsApp Business label {body.label_id} on {person.preferred_name}",
    )
    db.commit()
    return result


@router.get("/admin/conversations")
def list_whatsapp_conversations(
    db: DbSession,
    _user: StaffUser = Depends(require_roles(*_WHATSAPP_INBOX_ROLES)),
    q: str = Query(default="", max_length=120),
    include_labels: bool = Query(default=True),
) -> dict[str, Any]:
    """WhatsApp-style conversation list grouped by member/contact."""
    outbound_rows = list(
        db.scalars(
            select(OutboundMessage)
            .options(selectinload(OutboundMessage.person).selectinload(Person.consents))
            .order_by(desc(OutboundMessage.created_at), desc(OutboundMessage.id))
            .limit(1000)
        )
    )
    inbound_rows = list(
        db.scalars(
            select(InboundMessage)
            .options(selectinload(InboundMessage.person).selectinload(Person.consents))
            .order_by(desc(InboundMessage.provider_timestamp), desc(InboundMessage.id))
            .limit(1000)
        )
    )

    ack_rows = list(
        db.scalars(
            select(EventAcknowledgment).order_by(desc(EventAcknowledgment.responded_at))
        )
    )
    ack_event_ids = {a.event_id for a in ack_rows}
    event_titles = (
        {
            ev.id: ev.title
            for ev in db.scalars(
                select(ScheduledEvent).where(ScheduledEvent.id.in_(ack_event_ids))
            )
        }
        if ack_event_ids
        else {}
    )
    latest_ack_by_person: dict[int, dict[str, Any]] = {}
    for ack in ack_rows:
        if ack.person_id not in latest_ack_by_person:
            latest_ack_by_person[ack.person_id] = {
                "event_id": ack.event_id,
                "event_title": event_titles.get(ack.event_id),
                "response": ack.response,
                "responded_at": ack.responded_at.isoformat(),
            }

    labels_data: dict[str, Any] = {
        "ok": False,
        "isBusiness": False,
        "labels": [],
        "chatLabels": {},
    }
    if include_labels and get_settings().whatsapp_provider == "oracle":
        labels_data = OracleWhatsAppClient().get_labels(timeout=4.0)
    chat_labels_map: dict[str, list[str]] = labels_data.get("chatLabels") or {}

    conv_map: dict[str, dict[str, Any]] = {}

    def _ensure_person_conv(person: Person) -> dict[str, Any]:
        key = f"person:{person.id}"
        if key not in conv_map:
            wa_id = to_wa_id(person.phone_e164)
            conv_map[key] = {
                "key": key,
                "person_id": person.id,
                "member_code": format_member_code(person.id),
                "name": person.preferred_name,
                "phone_e164": person.phone_e164,
                "phone_masked": mask_phone(person.phone_e164),
                "wa_id": wa_id,
                "whatsapp_consent": _has_whatsapp_consent(person),
                "is_test": bool(person.is_test),
                "last_message_text": "",
                "last_message_direction": None,
                "last_message_status": None,
                "last_message_at": None,
                "_last_ts": None,
                "outbound_count": 0,
                "inbound_count": 0,
                "failed_count": 0,
                "latest_rsvp": latest_ack_by_person.get(person.id),
                "label_ids": list(chat_labels_map.get(wa_id, [])),
            }
        return conv_map[key]

    def _ensure_wa_conv(wa_id: str) -> dict[str, Any]:
        clean = openwa_webhook.normalize_wa_id(wa_id) or wa_id
        key = f"wa:{clean}"
        if key not in conv_map:
            phone = f"+{clean}" if clean and not clean.startswith("+") else clean
            conv_map[key] = {
                "key": key,
                "person_id": None,
                "member_code": None,
                "name": phone or "Unknown contact",
                "phone_e164": phone,
                "phone_masked": mask_phone(phone) if phone else "",
                "wa_id": clean,
                "whatsapp_consent": False,
                "is_test": False,
                "last_message_text": "",
                "last_message_direction": None,
                "last_message_status": None,
                "last_message_at": None,
                "_last_ts": None,
                "outbound_count": 0,
                "inbound_count": 0,
                "failed_count": 0,
                "latest_rsvp": None,
                "label_ids": list(chat_labels_map.get(clean, [])),
            }
        return conv_map[key]

    for m in outbound_rows:
        entry = (
            _ensure_person_conv(m.person)
            if m.person is not None
            else _ensure_wa_conv(m.to_wa_id)
        )
        entry["outbound_count"] += 1
        if m.status == "failed":
            entry["failed_count"] += 1
        ts = m.sent_at or m.created_at
        if entry["_last_ts"] is None or ts > entry["_last_ts"]:
            text, _ = _render_outbound_display(m.payload)
            entry["_last_ts"] = ts
            entry["last_message_at"] = ts.isoformat()
            entry["last_message_text"] = text
            entry["last_message_direction"] = "outbound"
            entry["last_message_status"] = m.status

    for m in inbound_rows:
        entry = (
            _ensure_person_conv(m.person)
            if m.person is not None
            else _ensure_wa_conv(m.from_wa_id)
        )
        entry["inbound_count"] += 1
        ts = m.provider_timestamp or m.created_at
        if entry["_last_ts"] is None or ts > entry["_last_ts"]:
            text, _ = _render_inbound_display(m)
            entry["_last_ts"] = ts
            entry["last_message_at"] = ts.isoformat()
            entry["last_message_text"] = text
            entry["last_message_direction"] = "inbound"
            entry["last_message_status"] = None

    conversations = sorted(
        conv_map.values(),
        key=lambda c: c["_last_ts"] or datetime.min.replace(tzinfo=timezone.utc),
        reverse=True,
    )
    for c in conversations:
        c.pop("_last_ts", None)

    search = q.strip().lower()
    if search:
        conversations = [
            c
            for c in conversations
            if search in (c["name"] or "").lower()
            or search in (c["member_code"] or "").lower()
            or search in (c["wa_id"] or "").lower()
            or search in (c["last_message_text"] or "").lower()
        ]

    # Provide consented non-test contacts for starting a fresh 1-to-1 chat
    all_people = list(
        db.scalars(
            select(Person)
            .options(selectinload(Person.consents))
            .where(Person.is_test.is_(False))
            .order_by(asc(Person.preferred_name))
            .limit(300)
        )
    )
    contacts = [
        {
            "person_id": p.id,
            "member_code": format_member_code(p.id),
            "name": p.preferred_name,
            "phone_masked": mask_phone(p.phone_e164),
            "wa_id": to_wa_id(p.phone_e164),
            "whatsapp_consent": _has_whatsapp_consent(p),
        }
        for p in all_people
        if _has_whatsapp_consent(p)
    ]

    return {
        "conversations": conversations,
        "contacts": contacts,
        "labels": labels_data.get("labels") or [],
        "labels_available": bool(labels_data.get("ok")),
        "is_business_account": bool(labels_data.get("isBusiness")),
    }


@router.get("/admin/conversations/{conversation_key}")
def get_whatsapp_conversation_thread(
    conversation_key: str,
    db: DbSession,
    _user: StaffUser = Depends(require_roles(*_WHATSAPP_INBOX_ROLES)),
    limit: int = Query(default=200, ge=1, le=500),
) -> dict[str, Any]:
    """Chronological chat timeline (outbound + inbound bubbles) for one contact."""
    person: Person | None = None
    wa_id: str | None = None

    if conversation_key.startswith("person:"):
        raw_id = conversation_key.split(":", 1)[1]
        if not raw_id.isdigit():
            raise HTTPException(status_code=400, detail="invalid conversation key")
        person = db.scalar(
            select(Person)
            .options(selectinload(Person.consents))
            .where(Person.id == int(raw_id))
        )
        if person is None:
            raise HTTPException(status_code=404, detail="member not found")
        wa_id = to_wa_id(person.phone_e164)
    elif conversation_key.startswith("wa:"):
        wa_id = openwa_webhook.normalize_wa_id(conversation_key.split(":", 1)[1])
        if not wa_id:
            raise HTTPException(status_code=400, detail="invalid conversation key")
        person = db.scalar(
            select(Person)
            .options(selectinload(Person.consents))
            .where(Person.phone_e164 == f"+{wa_id}")
        )
    else:
        raise HTTPException(status_code=400, detail="invalid conversation key")

    if person is not None:
        outbound_rows = list(
            db.scalars(
                select(OutboundMessage)
                .where(OutboundMessage.person_id == person.id)
                .order_by(desc(OutboundMessage.created_at), desc(OutboundMessage.id))
                .limit(limit)
            )
        )
        inbound_rows = list(
            db.scalars(
                select(InboundMessage)
                .where(
                    (InboundMessage.person_id == person.id)
                    | (InboundMessage.from_wa_id == wa_id)
                )
                .order_by(desc(InboundMessage.provider_timestamp), desc(InboundMessage.id))
                .limit(limit)
            )
        )
    else:
        outbound_rows = list(
            db.scalars(
                select(OutboundMessage)
                .where(OutboundMessage.to_wa_id == wa_id)
                .order_by(desc(OutboundMessage.created_at), desc(OutboundMessage.id))
                .limit(limit)
            )
        )
        inbound_rows = list(
            db.scalars(
                select(InboundMessage)
                .where(InboundMessage.from_wa_id == wa_id)
                .order_by(desc(InboundMessage.provider_timestamp), desc(InboundMessage.id))
                .limit(limit)
            )
        )

    event_ids = {m.event_id for m in outbound_rows if m.event_id is not None}
    ack_rows: list[EventAcknowledgment] = []
    if person is not None:
        ack_rows = list(
            db.scalars(
                select(EventAcknowledgment)
                .where(EventAcknowledgment.person_id == person.id)
                .order_by(desc(EventAcknowledgment.responded_at))
            )
        )
        event_ids.update(a.event_id for a in ack_rows)

    event_titles = (
        {
            ev.id: ev.title
            for ev in db.scalars(
                select(ScheduledEvent).where(ScheduledEvent.id.in_(event_ids))
            )
        }
        if event_ids
        else {}
    )

    timeline: list[tuple[datetime, int, dict[str, Any]]] = []
    for m in outbound_rows:
        ts = m.sent_at or m.created_at
        text, poll_options = _render_outbound_display(m.payload)
        timeline.append(
            (
                ts,
                m.id,
                {
                    "id": f"out:{m.id}",
                    "direction": "outbound",
                    "kind": m.kind,
                    "text": text,
                    "poll_options": poll_options,
                    "rsvp_response": None,
                    "event_id": m.event_id,
                    "event_title": event_titles.get(m.event_id) if m.event_id else None,
                    "status": m.status,
                    "error": m.error,
                    "timestamp": ts.isoformat(),
                },
            )
        )

    for m in inbound_rows:
        ts = m.provider_timestamp or m.created_at
        text, rsvp = _render_inbound_display(m)
        timeline.append(
            (
                ts,
                m.id,
                {
                    "id": f"in:{m.id}",
                    "direction": "inbound",
                    "kind": m.kind,
                    "text": text,
                    "poll_options": None,
                    "rsvp_response": rsvp,
                    "event_id": None,
                    "event_title": None,
                    "status": None,
                    "error": None,
                    "timestamp": ts.isoformat(),
                },
            )
        )

    timeline.sort(key=lambda item: (item[0], item[1]))
    messages = [item[2] for item in timeline[-limit:]]

    labels_data: dict[str, Any] = {"ok": False, "labels": [], "chatLabels": {}}
    if get_settings().whatsapp_provider == "oracle":
        labels_data = OracleWhatsAppClient().get_labels(timeout=4.0)
    chat_labels_map = labels_data.get("chatLabels") or {}

    phone_e164 = person.phone_e164 if person else f"+{wa_id}"
    latest_rsvp = (
        {
            "event_id": ack_rows[0].event_id,
            "event_title": event_titles.get(ack_rows[0].event_id),
            "response": ack_rows[0].response,
            "responded_at": ack_rows[0].responded_at.isoformat(),
        }
        if ack_rows
        else None
    )

    return {
        "conversation": {
            "key": f"person:{person.id}" if person else f"wa:{wa_id}",
            "person_id": person.id if person else None,
            "member_code": format_member_code(person.id) if person else None,
            "name": person.preferred_name if person else phone_e164,
            "phone_e164": phone_e164,
            "phone_masked": mask_phone(phone_e164),
            "wa_id": wa_id,
            "whatsapp_consent": _has_whatsapp_consent(person) if person else False,
            "is_test": bool(person.is_test) if person else False,
            "latest_rsvp": latest_rsvp,
            "label_ids": list(chat_labels_map.get(wa_id or "", [])),
        },
        "messages": messages,
    }


@router.post("/admin/conversations/{person_id}/send")
def send_direct_whatsapp_message(
    person_id: int,
    body: DirectMessageRequest,
    db: DbSession,
    user: StaffUser = Depends(require_roles(*_WHATSAPP_INBOX_ROLES)),
) -> dict[str, Any]:
    """Send a 1-to-1 coordinator WhatsApp message from the CU-OS Chat Inbox."""
    text = body.text.strip()
    if not text:
        raise HTTPException(status_code=400, detail="message text cannot be empty")

    person = db.scalar(
        select(Person)
        .options(selectinload(Person.consents))
        .where(Person.id == person_id)
    )
    if person is None:
        raise HTTPException(status_code=404, detail="member not found")
    if person.is_test:
        raise HTTPException(
            status_code=400, detail="Cannot send WhatsApp messages to a QA/test record"
        )
    if not _has_whatsapp_consent(person):
        raise HTTPException(
            status_code=400,
            detail="Member has not granted WhatsApp messaging consent",
        )

    wa_id = to_wa_id(person.phone_e164)
    payload = templates.free_text(wa_id, text)
    message = OutboundMessage(
        person_id=person.id,
        event_id=None,
        kind="direct_message",
        dedupe_key=f"direct:{person.id}:{uuid.uuid4().hex}",
        status="sending",
        to_wa_id=wa_id,
        payload=payload,
        attempts=1,
    )
    db.add(message)
    db.commit()
    db.refresh(message)

    result = get_provider().send(payload)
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
        action="whatsapp.direct_message_sent" if result.ok else "whatsapp.direct_message_failed",
        entity_type="person",
        entity_id=person.id,
        actor=user,
        summary=f"Direct WhatsApp to {person.preferred_name}: {message.status}",
    )
    db.commit()
    db.refresh(message)

    if not result.ok:
        raise HTTPException(
            status_code=502,
            detail=result.error or "Failed to send WhatsApp message",
        )

    ts = message.sent_at or message.created_at
    return {
        "ok": True,
        "message": {
            "id": f"out:{message.id}",
            "direction": "outbound",
            "kind": message.kind,
            "text": text,
            "poll_options": None,
            "rsvp_response": None,
            "event_id": None,
            "event_title": None,
            "status": message.status,
            "error": message.error,
            "timestamp": ts.isoformat(),
        },
    }


@router.get("/admin/messages")
def get_communications_activity(
    db: DbSession,
    _user: StaffUser = Depends(require_roles(*_WHATSAPP_INBOX_ROLES)),
    limit: int = Query(default=50, ge=1, le=200),
) -> dict[str, Any]:
    """Authoritative delivery status, RSVP responses, and manual contact logs."""
    status_counts = dict(
        db.execute(
            select(OutboundMessage.status, func.count(OutboundMessage.id)).group_by(
                OutboundMessage.status
            )
        ).all()
    )
    outbound_rows = list(
        db.scalars(
            select(OutboundMessage)
            .options(selectinload(OutboundMessage.person))
            .order_by(desc(OutboundMessage.created_at), desc(OutboundMessage.id))
            .limit(limit)
        )
    )
    event_ids = {m.event_id for m in outbound_rows if m.event_id is not None}
    ack_rows = list(
        db.scalars(
            select(EventAcknowledgment)
            .order_by(desc(EventAcknowledgment.responded_at))
            .limit(limit)
        )
    )
    event_ids.update(a.event_id for a in ack_rows)
    event_titles = (
        {
            ev.id: ev.title
            for ev in db.scalars(
                select(ScheduledEvent).where(ScheduledEvent.id.in_(event_ids))
            )
        }
        if event_ids
        else {}
    )

    person_ids = {a.person_id for a in ack_rows}
    people_map = (
        {
            p.id: p
            for p in db.scalars(select(Person).where(Person.id.in_(person_ids)))
        }
        if person_ids
        else {}
    )

    recent_contacts = list(
        db.scalars(
            select(ContactLog)
            .options(
                selectinload(ContactLog.person),
                selectinload(ContactLog.staff_user),
            )
            .order_by(desc(ContactLog.contacted_at), desc(ContactLog.id))
            .limit(limit)
        )
    )

    inbound_count = db.scalar(select(func.count(InboundMessage.id))) or 0

    return {
        "counts": {
            "queued": status_counts.get("queued", 0),
            "sent": status_counts.get("sent", 0),
            "delivered": status_counts.get("delivered", 0),
            "read": status_counts.get("read", 0),
            "failed": status_counts.get("failed", 0),
            "inbound": inbound_count,
        },
        "outbound": [
            {
                "id": m.id,
                "person_id": m.person_id,
                "member_code": format_member_code(m.person_id),
                "person_name": m.person.preferred_name if m.person else "Unknown",
                "phone_masked": mask_phone(m.person.phone_e164) if m.person else "",
                "event_id": m.event_id,
                "event_title": event_titles.get(m.event_id) if m.event_id else None,
                "kind": m.kind,
                "text": _render_outbound_display(m.payload)[0],
                "status": m.status,
                "attempts": m.attempts,
                "error": m.error,
                "sent_at": m.sent_at.isoformat() if m.sent_at else None,
                "created_at": m.created_at.isoformat(),
            }
            for m in outbound_rows
        ],
        "rsvps": [
            {
                "id": a.id,
                "person_id": a.person_id,
                "member_code": format_member_code(a.person_id),
                "person_name": people_map[a.person_id].preferred_name
                if a.person_id in people_map
                else f"Person #{a.person_id}",
                "event_id": a.event_id,
                "event_title": event_titles.get(a.event_id),
                "response": a.response,
                "responded_at": a.responded_at.isoformat(),
            }
            for a in ack_rows
        ],
        "manual_contacts": [
            {
                "id": c.id,
                "person_id": c.person_id,
                "member_code": format_member_code(c.person_id),
                "person_name": c.person.preferred_name if c.person else "Unknown",
                "staff_name": c.staff_user.full_name if c.staff_user else None,
                "channel": c.channel,
                "purpose": c.purpose,
                "outcome": c.outcome,
                "notes": c.notes,
                "contacted_at": c.contacted_at.isoformat(),
            }
            for c in recent_contacts
        ],
    }


# ---------------------------------------------------------------------------
# Meta WhatsApp Cloud API
# ---------------------------------------------------------------------------


@router.get("/webhook")
def verify_webhook(request: Request) -> Response:
    """Meta's subscription handshake."""
    settings = get_settings()
    if settings.is_production and (
        not settings.whatsapp_verify_token
        or settings.whatsapp_verify_token == "cu-os-verify"
    ):
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="WhatsApp verify token is not configured",
        )
    params = request.query_params
    if (
        params.get("hub.mode") == "subscribe"
        and hmac.compare_digest(
            params.get("hub.verify_token") or "", settings.whatsapp_verify_token
        )
    ):
        return Response(content=params.get("hub.challenge", ""), media_type="text/plain")
    raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="verification failed")


@router.post("/webhook")
async def receive_webhook(request: Request, db: DbSession) -> dict[str, object]:
    settings = get_settings()
    if settings.is_production and not settings.whatsapp_app_secret:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="WhatsApp webhook secret is not configured",
        )

    raw = await request.body()

    if settings.whatsapp_app_secret:
        signature = request.headers.get("X-Hub-Signature-256")
        if not webhook_handler.verify_signature(
            raw, signature, settings.whatsapp_app_secret
        ):
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED, detail="bad signature"
            )

    try:
        payload = json.loads(raw)
    except json.JSONDecodeError as exc:
        raise HTTPException(status_code=400, detail="malformed JSON") from exc

    return webhook_handler.handle_payload(db, payload)


# ---------------------------------------------------------------------------
# Twilio
# ---------------------------------------------------------------------------


async def _validated_form(request: Request) -> dict[str, str]:
    settings = get_settings()
    if not settings.twilio_auth_token:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="CU_TWILIO_AUTH_TOKEN is not configured; webhook cannot be verified",
        )

    form = await request.form()
    params = {key: str(value) for key, value in form.items()}

    url = twilio_webhook.public_url(
        scheme=request.url.scheme,
        netloc=request.url.netloc,
        path=request.url.path,
        query=request.url.query,
        headers={k.lower(): v for k, v in request.headers.items()},
        configured=settings.twilio_webhook_url,
    )
    if not twilio_webhook.verify_signature(
        url, params, request.headers.get("X-Twilio-Signature"), settings.twilio_auth_token
    ):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED, detail="bad twilio signature"
        )
    return params


@router.post("/twilio/webhook")
async def receive_twilio_webhook(request: Request, db: DbSession) -> Response:
    params = await _validated_form(request)
    envelope = twilio_webhook.to_meta_envelope(params)
    webhook_handler.handle_payload(db, envelope)
    return _twiml()


@router.post("/twilio/status")
async def receive_twilio_status(request: Request, db: DbSession) -> Response:
    params = await _validated_form(request)

    message_sid = params.get("MessageSid") or params.get("SmsSid")
    twilio_status = params.get("MessageStatus") or params.get("SmsStatus") or ""
    if not message_sid or not twilio_status:
        return _twiml()

    message = db.scalar(
        select(OutboundMessage).where(
            OutboundMessage.provider_message_id == message_sid
        )
    )
    if message is None:
        return _twiml()

    new_status = twilio_webhook.advance_status(message.status, twilio_status)
    if new_status is not None:
        message.status = new_status
        if new_status == "failed":
            message.error = (
                f"twilio {params.get('ErrorCode', '')}: "
                f"{params.get('ErrorMessage', twilio_status)}"
            ).strip()
        elif message.sent_at is None:
            message.sent_at = utcnow()
        db.commit()

    return _twiml()


# ---------------------------------------------------------------------------
# WAHA (linked-device bridge)
# ---------------------------------------------------------------------------


@router.post("/waha/webhook")
async def receive_waha_webhook(request: Request, db: DbSession) -> dict[str, object]:
    """A poll vote or an inbound message from the WAHA container.

    Like Twilio, an unconfigured HMAC key is a 503, never a pass: this URL is
    public and an unsigned body could otherwise record acknowledgments for
    anyone.
    """
    settings = get_settings()
    if not settings.waha_webhook_hmac_key:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="CU_WAHA_WEBHOOK_HMAC_KEY is not configured; webhook cannot be verified",
        )

    raw = await request.body()
    if not waha_webhook.verify_signature(
        raw,
        request.headers.get("X-Webhook-Hmac"),
        settings.waha_webhook_hmac_key,
        request.headers.get("X-Webhook-Hmac-Algorithm"),
    ):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED, detail="bad waha signature"
        )

    try:
        event = json.loads(raw)
    except json.JSONDecodeError as exc:
        raise HTTPException(status_code=400, detail="malformed JSON") from exc
    if not isinstance(event, dict):
        raise HTTPException(status_code=400, detail="expected a JSON object")

    def resolve_wa_id(sender: str, poll_key: str | None) -> str | None:
        wa_id = waha_webhook.wa_id_from_chat_id(sender)
        if wa_id:
            return wa_id
        if poll_key:
            outbound = db.scalar(
                select(OutboundMessage).where(
                    OutboundMessage.provider_message_id == poll_key
                )
            )
            if outbound is not None:
                return outbound.to_wa_id
        if sender.endswith("@lid") and settings.waha_base_url:
            return waha_from_settings().phone_for_lid(sender)
        return None

    envelope = waha_webhook.to_meta_envelope(event, resolve_wa_id=resolve_wa_id)
    if envelope is None:
        return {"ignored": 1}

    if event.get("event") == "message":
        message = envelope["entry"][0]["changes"][0]["value"]["messages"][0]
        known = db.scalar(
            select(Person.id).where(Person.phone_e164 == f"+{message['from']}")
        )
        if known is None:
            return {"ignored": 1}

    return webhook_handler.handle_payload(db, envelope)


# ---------------------------------------------------------------------------
# Open WhatsApp (WAHA / Baileys alternative)
# ---------------------------------------------------------------------------


@router.post("/open/webhook")
async def receive_open_whatsapp_webhook(
    request: Request, db: DbSession
) -> dict[str, object]:
    settings = get_settings()
    if settings.is_production and not settings.openwa_webhook_secret:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="OpenWA webhook secret is not configured",
        )

    if settings.openwa_webhook_secret:
        provided = (
            request.headers.get("X-Webhook-Secret")
            or request.headers.get("X-Api-Key")
            or request.query_params.get("secret")
            or ""
        )
        if not hmac.compare_digest(provided, settings.openwa_webhook_secret):
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED, detail="bad webhook secret"
            )

    try:
        payload = await request.json()
    except Exception as exc:
        raise HTTPException(status_code=400, detail="malformed JSON") from exc

    if not isinstance(payload, dict):
        raise HTTPException(status_code=400, detail="expected a JSON object")

    event_type = str(payload.get("event") or "message").strip().lower()
    data = payload.get("payload") if isinstance(payload.get("payload"), dict) else payload

    if event_type == "message.ack":
        provider_id = str(data.get("id") or "").strip()
        incoming_status = str(data.get("status") or "").strip().lower()
        if not provider_id or not incoming_status:
            return {"ignored": 1}
        message = db.scalar(
            select(OutboundMessage).where(
                OutboundMessage.provider_message_id == provider_id
            )
        )
        if message is None:
            return {"ignored": 1}
        new_status = openwa_webhook.advance_ack_status(message.status, incoming_status)
        if new_status is not None:
            message.status = new_status
            if message.sent_at is None:
                message.sent_at = utcnow()
            db.commit()
            return {"updated": 1, "status": new_status}
        return {"ignored": 1}

    if event_type == "message.self":
        # Privacy guard: only mirror phone-sent messages addressed to registered CU-OS members.
        raw_to = str(data.get("to") or "").strip()
        wa_id = openwa_webhook.normalize_wa_id(raw_to)
        body = str(data.get("body") or data.get("text") or "").strip()
        provider_id = str(data.get("id") or "").strip()
        if not wa_id or not body or not provider_id:
            return {"ignored": 1}

        person = db.scalar(select(Person).where(Person.phone_e164 == f"+{wa_id}"))
        if person is None:
            return {"ignored": 1}

        existing = db.scalar(
            select(OutboundMessage).where(
                OutboundMessage.provider_message_id == provider_id
            )
        )
        if existing is not None:
            return {"duplicates": 1}

        dedupe_key = f"phone_sync:{provider_id}"[:255]
        existing_key = db.scalar(
            select(OutboundMessage).where(OutboundMessage.dedupe_key == dedupe_key)
        )
        if existing_key is not None:
            return {"duplicates": 1}

        raw_ts = data.get("timestamp")
        sent_at = (
            datetime.fromtimestamp(int(raw_ts), tz=timezone.utc)
            if raw_ts
            else utcnow()
        )
        db.add(
            OutboundMessage(
                person_id=person.id,
                event_id=None,
                kind="phone_sync",
                dedupe_key=dedupe_key,
                status="sent",
                to_wa_id=wa_id,
                payload=templates.free_text(wa_id, body),
                sent_at=sent_at,
                provider_message_id=provider_id,
                attempts=1,
            )
        )
        db.commit()
        return {"stored_self": 1}

    envelope = openwa_webhook.to_meta_envelope(payload)
    return webhook_handler.handle_payload(db, envelope)
