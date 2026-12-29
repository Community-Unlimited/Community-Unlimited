"""Client for the persistent WhatsApp Web Bridge (Google Cloud / Baileys).

Provides status checks, QR pairing generation, disconnects, text & native poll
sends, and WhatsApp Business label management over HTTPS.
"""

from __future__ import annotations

import hashlib
import time
from typing import Any
from urllib.parse import urlparse

import httpx

from app.config import get_settings


def _clean_chat_id(chat_id: str) -> str:
    clean = chat_id.replace("+", "").replace("whatsapp:", "").strip()
    if "@" not in clean:
        clean = f"{clean}@c.us"
    return clean


class OracleWhatsAppClient:
    def __init__(
        self,
        base_url: str | None = None,
        token: str | None = None,
        user_id: str | None = None,
        timeout: float = 20.0,
    ) -> None:
        settings = get_settings()
        self._url = (base_url or settings.oracle_whatsapp_url).rstrip("/")
        self._token = token or settings.oracle_whatsapp_token
        self._user_id = user_id or settings.oracle_whatsapp_user_id
        self._timeout = timeout
        self._host = urlparse(self._url).hostname or self._url

    @property
    def headers(self) -> dict[str, str]:
        headers = {"Content-Type": "application/json"}
        if self._token:
            headers["Authorization"] = f"Bearer {self._token}"
        return headers

    def _meta(self) -> dict[str, Any]:
        return {
            "provider": "oracle",
            "providerLabel": "WhatsApp Business Bridge (Google Cloud)",
            "bridgeHost": self._host,
        }

    def get_status(self) -> dict[str, Any]:
        """Fetch current session status, phone number, and QR code if pairing."""
        if not self._user_id:
            return {
                **self._meta(),
                "ok": False,
                "connected": False,
                "state": "unconfigured",
                "error": "WhatsApp bridge user ID is not configured",
            }

        endpoint = f"{self._url}/v1/users/{self._user_id}/status"
        try:
            res = httpx.get(endpoint, headers=self.headers, timeout=self._timeout)
        except httpx.HTTPError as exc:
            return {
                **self._meta(),
                "ok": False,
                "connected": False,
                "state": "error",
                "error": f"Failed to connect to WhatsApp bridge: {exc}",
            }

        if res.status_code >= 400:
            return {
                **self._meta(),
                "ok": False,
                "connected": False,
                "state": "error",
                "error": f"Bridge error ({res.status_code}): {res.text[:300]}",
            }

        data = res.json()
        return {
            **self._meta(),
            "ok": True,
            "connected": bool(data.get("connected")),
            "state": data.get("state", "disconnected"),
            "phone": data.get("phone"),
            "displayName": data.get("displayName"),
            "qrDataUrl": data.get("qrDataUrl"),
            "error": data.get("error"),
            "sessionGeneration": data.get("sessionGeneration"),
            "isBusiness": bool(data.get("isBusiness", False)),
            "labelCount": int(data.get("labelCount", 0) or 0),
            "pollSupport": bool(data.get("pollSupport", False)),
        }

    def connect(self) -> dict[str, Any]:
        """Request session startup / generate QR code if unlinked."""
        endpoint = f"{self._url}/v1/users/{self._user_id}/connect"
        try:
            res = httpx.post(endpoint, headers=self.headers, json={}, timeout=self._timeout)
        except httpx.HTTPError as exc:
            return {
                **self._meta(),
                "ok": False,
                "connected": False,
                "state": "error",
                "error": f"Failed to initiate connect: {exc}",
            }

        if res.status_code >= 400:
            return {
                **self._meta(),
                "ok": False,
                "connected": False,
                "state": "error",
                "error": f"Bridge connect error ({res.status_code}): {res.text[:300]}",
            }

        data = res.json()
        return {
            **self._meta(),
            "ok": True,
            "connected": bool(data.get("connected")),
            "state": data.get("state", "starting"),
            "phone": data.get("phone"),
            "displayName": data.get("displayName"),
            "qrDataUrl": data.get("qrDataUrl"),
            "error": data.get("error"),
            "sessionGeneration": data.get("sessionGeneration"),
            "isBusiness": bool(data.get("isBusiness", False)),
            "labelCount": int(data.get("labelCount", 0) or 0),
            "pollSupport": bool(data.get("pollSupport", False)),
        }

    def disconnect(self) -> dict[str, Any]:
        """Disconnect session and remove profile."""
        endpoint = f"{self._url}/v1/users/{self._user_id}/disconnect"
        try:
            res = httpx.post(endpoint, headers=self.headers, json={}, timeout=self._timeout)
        except httpx.HTTPError as exc:
            return {
                **self._meta(),
                "ok": False,
                "connected": False,
                "state": "error",
                "error": f"Failed to initiate disconnect: {exc}",
            }

        if res.status_code >= 400:
            return {
                **self._meta(),
                "ok": False,
                "connected": False,
                "state": "error",
                "error": f"Bridge disconnect error ({res.status_code}): {res.text[:300]}",
            }

        data = res.json()
        return {
            **self._meta(),
            "ok": True,
            "connected": False,
            "state": data.get("state", "disconnected"),
            "phone": None,
            "displayName": None,
            "qrDataUrl": None,
            "error": None,
        }

    def send(self, chat_id: str, text: str, reply_to: str | None = None) -> dict[str, Any]:
        """Send a text message through the connected WhatsApp account."""
        status = self.get_status()
        if not status.get("connected"):
            return {"ok": False, "error": "WhatsApp account is not connected on bridge"}

        generation = status.get("sessionGeneration")
        op_seed = f"{self._user_id}:{chat_id}:{text}:{time.time()}"
        operation_id = hashlib.sha256(op_seed.encode("utf-8")).hexdigest()

        clean_chat = _clean_chat_id(chat_id)
        endpoint = f"{self._url}/v1/users/{self._user_id}/send"
        payload: dict[str, Any] = {
            "chatId": clean_chat,
            "text": text,
            "operationId": operation_id,
            "sessionGeneration": generation,
        }
        if reply_to:
            payload["replyTo"] = reply_to

        try:
            res = httpx.post(endpoint, headers=self.headers, json=payload, timeout=self._timeout)
        except httpx.HTTPError as exc:
            return {"ok": False, "error": f"Transport send error: {exc}"}

        if res.status_code >= 400:
            return {"ok": False, "error": f"Send error ({res.status_code}): {res.text[:300]}"}

        return res.json()

    def send_poll(
        self,
        chat_id: str,
        question: str,
        options: list[str],
        selectable_count: int = 1,
    ) -> dict[str, Any]:
        """Send a native single-choice WhatsApp Poll through the bridge."""
        status = self.get_status()
        if not status.get("connected"):
            return {"ok": False, "error": "WhatsApp account is not connected on bridge"}

        generation = status.get("sessionGeneration")
        op_seed = f"{self._user_id}:poll:{chat_id}:{question}:{time.time()}"
        operation_id = hashlib.sha256(op_seed.encode("utf-8")).hexdigest()

        clean_chat = _clean_chat_id(chat_id)
        endpoint = f"{self._url}/v1/users/{self._user_id}/send-poll"
        payload = {
            "chatId": clean_chat,
            "question": question,
            "options": options,
            "selectableCount": selectable_count,
            "operationId": operation_id,
            "sessionGeneration": generation,
        }

        try:
            res = httpx.post(endpoint, headers=self.headers, json=payload, timeout=self._timeout)
        except httpx.HTTPError as exc:
            return {"ok": False, "error": f"Transport poll error: {exc}"}

        if res.status_code in (404, 405):
            return {
                "ok": False,
                "unsupported": True,
                "error": f"Bridge does not support polls ({res.status_code})",
            }

        if res.status_code >= 400:
            return {"ok": False, "error": f"Poll send error ({res.status_code}): {res.text[:300]}"}

        return res.json()

    def get_labels(self, timeout: float = 5.0) -> dict[str, Any]:
        """Fetch synced WhatsApp Business labels and chat-to-label associations."""
        if not self._user_id:
            return {"ok": False, "isBusiness": False, "labels": [], "chatLabels": {}}

        endpoint = f"{self._url}/v1/users/{self._user_id}/labels"
        try:
            res = httpx.get(endpoint, headers=self.headers, timeout=timeout)
        except httpx.HTTPError as exc:
            return {
                "ok": False,
                "isBusiness": False,
                "labels": [],
                "chatLabels": {},
                "error": f"Failed to fetch labels: {exc}",
            }

        if res.status_code >= 400:
            return {
                "ok": False,
                "isBusiness": False,
                "labels": [],
                "chatLabels": {},
                "error": f"Labels error ({res.status_code}): {res.text[:200]}",
            }

        data = res.json()
        return {
            "ok": True,
            "isBusiness": bool(data.get("isBusiness", False)),
            "labels": data.get("labels") or [],
            "chatLabels": data.get("chatLabels") or {},
        }

    def create_label(self, name: str, color: int = 0) -> dict[str, Any]:
        """Create a new WhatsApp Business label on the connected account."""
        endpoint = f"{self._url}/v1/users/{self._user_id}/labels"
        try:
            res = httpx.post(
                endpoint,
                headers=self.headers,
                json={"name": name, "color": color},
                timeout=self._timeout,
            )
        except httpx.HTTPError as exc:
            return {"ok": False, "error": f"Transport label create error: {exc}"}

        if res.status_code >= 400:
            return {"ok": False, "error": f"Label create error ({res.status_code}): {res.text[:200]}"}
        return res.json()

    def set_chat_label(
        self, chat_id: str, label_id: str, action: str = "add"
    ) -> dict[str, Any]:
        """Add or remove a WhatsApp Business label on a specific chat."""
        clean_chat = _clean_chat_id(chat_id)
        endpoint = f"{self._url}/v1/users/{self._user_id}/chats/{clean_chat}/labels"
        try:
            res = httpx.post(
                endpoint,
                headers=self.headers,
                json={"labelId": label_id, "action": action},
                timeout=self._timeout,
            )
        except httpx.HTTPError as exc:
            return {"ok": False, "error": f"Transport chat label error: {exc}"}

        if res.status_code >= 400:
            return {"ok": False, "error": f"Chat label error ({res.status_code}): {res.text[:200]}"}
        return res.json()
