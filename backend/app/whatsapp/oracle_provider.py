"""Persistent WhatsApp Web Bridge Transport (Google Cloud / Baileys).

Sends event invites as native tap-to-vote WhatsApp Polls (falling back to
numbered 1/2/3 text if the remote bridge doesn't expose ``/send-poll``) and
sends updates, cancellations, and direct coordinator messages as plain text.
"""

from __future__ import annotations

from typing import Any

from app.models.messaging import ACK_MAYBE, ACK_NO, ACK_YES
from app.whatsapp.openwa_provider import OpenWhatsAppProvider
from app.whatsapp.oracle_client import OracleWhatsAppClient
from app.whatsapp.provider import (
    POLL_QUESTION_MAX,
    SendResult,
    _truncate,
    content_variables,
    invite_poll_question,
)
from app.whatsapp.templates import ACK_BUTTON_LABELS, EVENT_INVITE_TEMPLATE


class OracleWhatsAppProvider:
    name = "oracle"

    def __init__(
        self,
        base_url: str | None = None,
        token: str | None = None,
        user_id: str | None = None,
    ) -> None:
        self.client = OracleWhatsAppClient(base_url=base_url, token=token, user_id=user_id)

    def _try_send_invite_poll(self, recipient: str, payload: dict[str, Any]) -> SendResult | None:
        if payload.get("type") != "template":
            return None
        template = payload.get("template") or {}
        if template.get("name") != EVENT_INVITE_TEMPLATE:
            return None
        params = content_variables(template)
        if len(params) != 4:
            return None

        name, title, when, venue = (params[str(i)] for i in range(1, 5))
        question = invite_poll_question(name, title, when, venue)
        options = [ACK_BUTTON_LABELS[key] for key in (ACK_YES, ACK_NO, ACK_MAYBE)]

        poll_question = question
        if len(question) > POLL_QUESTION_MAX:
            detail_res = self.client.send(chat_id=recipient, text=question)
            if not detail_res.get("ok"):
                return SendResult(ok=False, error=detail_res.get("error", "send failed"))
            poll_question = _truncate(f"Are you coming to {title}?", POLL_QUESTION_MAX)

        poll_res = self.client.send_poll(
            chat_id=recipient,
            question=poll_question,
            options=options,
            selectable_count=1,
        )
        if poll_res.get("unsupported"):
            return None
        if not poll_res.get("ok"):
            return SendResult(ok=False, error=poll_res.get("error", "poll send failed"))

        msg_id = poll_res.get("messageId") or poll_res.get("operationId")
        return SendResult(ok=True, provider_message_id=msg_id)

    def send(self, payload: dict[str, Any]) -> SendResult:
        recipient = payload.get("to")
        if not recipient:
            return SendResult(ok=False, error="payload has no recipient")

        poll_result = self._try_send_invite_poll(recipient, payload)
        if poll_result is not None:
            return poll_result

        try:
            body = OpenWhatsAppProvider.render_body(payload)
        except ValueError as exc:
            return SendResult(ok=False, error=str(exc))

        result = self.client.send(chat_id=recipient, text=body)
        if not result.get("ok"):
            return SendResult(ok=False, error=result.get("error", "send failed"))

        msg_id = result.get("messageId") or result.get("operationId")
        return SendResult(ok=True, provider_message_id=msg_id)
