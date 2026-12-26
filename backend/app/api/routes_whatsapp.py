"""WhatsApp webhooks and admin session management.

Transports:
- Oracle Cloud persistent WhatsApp Web bridge
- Open WhatsApp (WAHA)
- Meta WhatsApp Cloud API
- Twilio WhatsApp channel
"""

from __future__ import annotations

import json
from typing import Any

from fastapi import APIRouter, HTTPException, Query, Request, Response, status
from sqlalchemy import desc, func, select
from sqlalchemy.orm import selectinload

from app.config import get_settings
from app.deps import CurrentStaff, DbSession
from app.models import (
    ContactLog,
    EventAcknowledgment,
    InboundMessage,
    OutboundMessage,
    Person,
    ScheduledEvent,
    utcnow,
)
from app.services.feedback import format_member_code, mask_phone
from app.whatsapp import openwa_webhook, twilio_webhook, waha_webhook, webhook_handler
from app.whatsapp.oracle_client import OracleWhatsAppClient
from app.whatsapp.provider import waha_from_settings

router = APIRouter(prefix="/api/whatsapp", tags=["whatsapp"])

# Twilio logs a warning for any non-TwiML 200 on a messaging webhook. An empty
# Response element is the documented way to say "received, reply nothing".
EMPTY_TWIML = '<?xml version="1.0" encoding="UTF-8"?><Response></Response>'


def _twiml() -> Response:
    return Response(content=EMPTY_TWIML, media_type="application/xml")


# ---------------------------------------------------------------------------
# WhatsApp Admin Management (Oracle VM Session Connect, QR & Status)
# ---------------------------------------------------------------------------


@router.get("/admin/status")
def get_whatsapp_admin_status(user: CurrentStaff) -> dict[str, Any]:
    """Fetch live status of the WhatsApp session from the Oracle Cloud bridge."""
    provider = get_settings().whatsapp_provider
    if provider != "oracle":
        return {
            "ok": True,
            "provider": provider,
            "connected": provider == "fake",
            "state": "connected" if provider == "fake" else "unconfigured",
        }
    client = OracleWhatsAppClient()
    return client.get_status()


@router.post("/admin/connect")
def connect_whatsapp_admin(user: CurrentStaff) -> dict[str, Any]:
    """Start the WhatsApp session or request a fresh pairing QR code."""
    if get_settings().whatsapp_provider != "oracle":
        raise HTTPException(status_code=409, detail="The active provider does not use Oracle pairing")
    client = OracleWhatsAppClient()
    return client.connect()


@router.post("/admin/disconnect")
def disconnect_whatsapp_admin(user: CurrentStaff) -> dict[str, Any]:
    """Disconnect session and remove profile to link a new WhatsApp account."""
    if get_settings().whatsapp_provider != "oracle":
        raise HTTPException(status_code=409, detail="The active provider does not use Oracle pairing")
    client = OracleWhatsAppClient()
    return client.disconnect()


@router.get("/admin/messages")
def get_communications_activity(
    db: DbSession,
    _user: CurrentStaff,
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
    params = request.query_params
    if (
        params.get("hub.mode") == "subscribe"
        and params.get("hub.verify_token") == settings.whatsapp_verify_token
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
        )
        if provided != settings.openwa_webhook_secret:
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED, detail="bad webhook secret"
            )

    try:
        payload = await request.json()
    except Exception as exc:
        raise HTTPException(status_code=400, detail="malformed JSON") from exc

    envelope = openwa_webhook.to_meta_envelope(payload)
    return webhook_handler.handle_payload(db, envelope)
