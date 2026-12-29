"""Inbound Open WhatsApp (WAHA / Baileys) webhook translation.

Handles inbound text replies ("1", "yes", etc.), native WhatsApp Poll votes
(``event == "poll.vote"``), delivery/read receipt advancement, and translates
events into the canonical Meta Cloud API envelope expected by
:func:`app.whatsapp.webhook_handler.handle_payload`.
"""

from __future__ import annotations

import re
import time
from typing import Any

from app.models.messaging import ACK_MAYBE, ACK_NO, ACK_YES

# Normalize casual text responses and poll labels into canonical acknowledgment keys
_TEXT_TO_ACK: dict[str, str] = {
    "1": ACK_YES,
    "yes": ACK_YES,
    "y": ACK_YES,
    "confirm": ACK_YES,
    "confirmed": ACK_YES,
    "attending": ACK_YES,
    "coming": ACK_YES,
    "yes, i'll come": ACK_YES,
    "yes i will come": ACK_YES,
    "2": ACK_NO,
    "no": ACK_NO,
    "n": ACK_NO,
    "decline": ACK_NO,
    "declined": ACK_NO,
    "cannot": ACK_NO,
    "can't": ACK_NO,
    "cant make it": ACK_NO,
    "can't make it": ACK_NO,
    "3": ACK_MAYBE,
    "maybe": ACK_MAYBE,
    "tentative": ACK_MAYBE,
    "not sure": ACK_MAYBE,
}

_ACK_RANK: dict[str, int] = {
    "queued": 0,
    "sending": 1,
    "sent": 2,
    "delivered": 3,
    "read": 4,
}


def normalize_wa_id(raw_address: str) -> str:
    """Strip '@c.us', '@s.whatsapp.net', device ':12', and '+' to get bare numeric wa_id."""
    cleaned = raw_address.split("@")[0].split(":")[0].strip()
    return re.sub(r"\D", "", cleaned)


def match_ack_response(text: str | None) -> str | None:
    """Map user reply text or poll option label to canonical ACK key."""
    if not text:
        return None
    normalized = text.strip().lower().replace("\u2019", "'").replace("\u2018", "'")
    if normalized in _TEXT_TO_ACK:
        return _TEXT_TO_ACK[normalized]

    match = re.match(r"^([123])\b", normalized)
    if match:
        digit = match.group(1)
        return _TEXT_TO_ACK.get(digit)

    return None


def advance_ack_status(current: str, incoming: str) -> str | None:
    """Monotonically advance outbound delivery state (sent -> delivered -> read)."""
    target = (incoming or "").strip().lower()
    if target not in ("sent", "delivered", "read"):
        return None
    if current in ("failed", "cancelled"):
        return None
    cur_rank = _ACK_RANK.get(current, -1)
    if _ACK_RANK[target] <= cur_rank:
        return None
    return target


def to_meta_envelope(payload: dict[str, Any]) -> dict[str, Any]:
    """Translate bridge webhook JSON (message or poll.vote) into canonical Meta shape."""
    event_type = (payload.get("event") or "message").strip().lower()
    data = payload.get("payload") if isinstance(payload.get("payload"), dict) else payload

    if event_type == "poll.vote":
        if data.get("fromMe", False):
            return {"object": "whatsapp_business_account", "entry": []}

        raw_from = data.get("from") or ""
        wa_id = normalize_wa_id(raw_from)
        selected_options = data.get("selectedOptions") or []
        if not wa_id or not isinstance(selected_options, list) or not selected_options:
            return {"object": "whatsapp_business_account", "entry": []}

        chosen_label = str(selected_options[0]).strip()
        button_payload = match_ack_response(chosen_label)
        if not button_payload:
            return {"object": "whatsapp_business_account", "entry": []}

        message_id = str(data.get("id") or "")
        if not message_id:
            message_id = f"openwa.poll.{int(time.time() * 1000)}"
        raw_timestamp = data.get("timestamp")
        timestamp_str = str(int(raw_timestamp)) if raw_timestamp else str(int(time.time()))

        msg_obj: dict[str, Any] = {
            "type": "button",
            "button": {
                "payload": button_payload,
                "text": chosen_label,
            },
            "from": wa_id,
            "id": message_id,
            "timestamp": timestamp_str,
            "openwa": data,
        }
        poll_id = data.get("pollMessageId") or (data.get("replyTo") or {}).get("id")
        if poll_id:
            msg_obj["context"] = {"id": str(poll_id)}

        return {
            "object": "whatsapp_business_account",
            "entry": [
                {
                    "id": "OPENWA",
                    "changes": [
                        {
                            "field": "messages",
                            "value": {
                                "messaging_product": "whatsapp",
                                "messages": [msg_obj],
                            },
                        }
                    ],
                }
            ],
        }

    # Standard inbound message
    if data.get("fromMe", False):
        return {"object": "whatsapp_business_account", "entry": []}

    raw_from = data.get("from") or ""
    wa_id = normalize_wa_id(raw_from)
    if not wa_id:
        return {"object": "whatsapp_business_account", "entry": []}

    message_id = str(data.get("id") or "")
    if not message_id:
        message_id = f"openwa.{int(time.time() * 1000)}"

    raw_timestamp = data.get("timestamp")
    timestamp_str = str(int(raw_timestamp)) if raw_timestamp else str(int(time.time()))

    body = (data.get("body") or data.get("text") or "").strip()
    selected_button_id = (
        data.get("selectedButtonId")
        or (data.get("buttonReply") or {}).get("id")
        or (data.get("listReply") or {}).get("id")
    )

    button_payload = selected_button_id or match_ack_response(body)

    if button_payload:
        msg_obj = {
            "type": "button",
            "button": {
                "payload": button_payload,
                "text": body,
            },
        }
    elif body:
        msg_obj = {
            "type": "text",
            "text": {"body": body},
        }
    else:
        msg_obj = {"type": "other"}

    msg_obj.update(
        {
            "from": wa_id,
            "id": message_id,
            "timestamp": timestamp_str,
            "openwa": data,
        }
    )

    reply_to = data.get("replyTo") or {}
    reply_id = reply_to.get("id")
    if reply_id:
        msg_obj["context"] = {"id": str(reply_id)}

    return {
        "object": "whatsapp_business_account",
        "entry": [
            {
                "id": "OPENWA",
                "changes": [
                    {
                        "field": "messages",
                        "value": {
                            "messaging_product": "whatsapp",
                            "messages": [msg_obj],
                        },
                    }
                ],
            }
        ],
    }
