"""Tests for Oracle Cloud WhatsApp Bridge integration and Admin API endpoints."""

from __future__ import annotations

import httpx
from fastapi.testclient import TestClient

from app.whatsapp.oracle_client import OracleWhatsAppClient
from app.whatsapp.oracle_provider import OracleWhatsAppProvider


def test_oracle_client_get_status_connected(monkeypatch):
    def fake_get(url, headers, timeout):
        assert "v1/users/" in url
        return httpx.Response(
            200,
            json={
                "connected": True,
                "state": "connected",
                "phone": "6592700407",
                "displayName": "Rejey Ezekiel",
                "qrDataUrl": None,
                "error": None,
                "sessionGeneration": "gen_123",
            },
            request=httpx.Request("GET", url),
        )

    monkeypatch.setattr(httpx, "get", fake_get)

    client = OracleWhatsAppClient(base_url="https://mock.bridge", user_id="user_123", token="tok_123")
    status = client.get_status()

    assert status["ok"] is True
    assert status["connected"] is True
    assert status["state"] == "connected"
    assert status["phone"] == "6592700407"
    assert status["displayName"] == "Rejey Ezekiel"
    assert status["sessionGeneration"] == "gen_123"


def test_oracle_client_connect_returns_qr(monkeypatch):
    def fake_post(url, headers, json, timeout):
        return httpx.Response(
            200,
            json={
                "connected": False,
                "state": "qr",
                "phone": None,
                "displayName": None,
                "qrDataUrl": "data:image/png;base64,mockqrdata",
                "error": None,
                "sessionGeneration": "gen_new",
            },
            request=httpx.Request("POST", url),
        )

    monkeypatch.setattr(httpx, "post", fake_post)

    client = OracleWhatsAppClient(base_url="https://mock.bridge", user_id="user_123", token="tok_123")
    result = client.connect()

    assert result["ok"] is True
    assert result["connected"] is False
    assert result["state"] == "qr"
    assert result["qrDataUrl"] == "data:image/png;base64,mockqrdata"


def test_oracle_client_send(monkeypatch):
    def fake_get(url, headers, timeout):
        return httpx.Response(
            200,
            json={"connected": True, "sessionGeneration": "gen_123"},
            request=httpx.Request("GET", url),
        )

    def fake_post(url, headers, json, timeout):
        assert json["chatId"] == "6598765432@c.us"
        assert json["sessionGeneration"] == "gen_123"
        return httpx.Response(
            200,
            json={"ok": True, "messageId": "msg_oracle_999"},
            request=httpx.Request("POST", url),
        )

    monkeypatch.setattr(httpx, "get", fake_get)
    monkeypatch.setattr(httpx, "post", fake_post)

    provider = OracleWhatsAppProvider(base_url="https://mock.bridge", user_id="user_123", token="tok_123")
    res = provider.send({"to": "+6598765432", "type": "text", "text": {"body": "Hello!"}})

    assert res.ok is True
    assert res.provider_message_id == "msg_oracle_999"


def test_admin_api_endpoints(client: TestClient, auth: dict, monkeypatch):
    from app.config import get_settings

    settings = get_settings()
    monkeypatch.setattr(settings, "whatsapp_provider", "oracle")
    monkeypatch.setattr(settings, "oracle_whatsapp_user_id", "user_123", raising=False)
    monkeypatch.setattr(settings, "oracle_whatsapp_token", "tok_123", raising=False)

    def fake_get(url, headers, timeout):
        return httpx.Response(
            200,
            json={"connected": True, "state": "connected", "phone": "6592700407", "displayName": "Rejey"},
            request=httpx.Request("GET", url),
        )

    def fake_post(url, headers, json, timeout):
        if "connect" in url:
            return httpx.Response(
                200,
                json={"connected": False, "state": "qr", "qrDataUrl": "data:image/png;base64,test"},
                request=httpx.Request("POST", url),
            )
        return httpx.Response(200, json={"connected": False, "state": "disconnected"}, request=httpx.Request("POST", url))

    monkeypatch.setattr(httpx, "get", fake_get)
    monkeypatch.setattr(httpx, "post", fake_post)

    # Status
    res = client.get("/api/whatsapp/admin/status", headers=auth)
    assert res.status_code == 200
    assert res.json()["connected"] is True
    assert res.json()["phone"] == "6592700407"

    # Connect
    res = client.post("/api/whatsapp/admin/connect", headers=auth)
    assert res.status_code == 200
    assert res.json()["state"] == "qr"
    assert "data:image/png;base64" in res.json()["qrDataUrl"]

    # Disconnect
    res = client.post("/api/whatsapp/admin/disconnect", headers=auth)
    assert res.status_code == 200
    assert res.json()["connected"] is False


def test_oracle_client_error_preserves_provider_metadata(monkeypatch):
    def fake_get(url, headers, timeout):
        return httpx.Response(530, text="error code: 1033", request=httpx.Request("GET", url))

    monkeypatch.setattr(httpx, "get", fake_get)
    client = OracleWhatsAppClient(
        base_url="https://whatsapp.community-unlimited.com",
        user_id="user_123",
        token="tok_123",
    )
    status = client.get_status()
    assert status["ok"] is False
    assert status["state"] == "error"
    assert status["provider"] == "oracle"
    assert status["bridgeHost"] == "whatsapp.community-unlimited.com"
    assert "530" in status["error"]


def test_oracle_provider_sends_native_poll_for_event_invite(monkeypatch):
    from app.whatsapp import templates

    posted: list[tuple[str, dict]] = []

    def fake_get(url, headers, timeout):
        return httpx.Response(
            200,
            json={"connected": True, "sessionGeneration": "gen_poll_1"},
            request=httpx.Request("GET", url),
        )

    def fake_post(url, headers, json, timeout):
        posted.append((url, json))
        return httpx.Response(
            200,
            json={"ok": True, "messageId": "poll_msg_001"},
            request=httpx.Request("POST", url),
        )

    monkeypatch.setattr(httpx, "get", fake_get)
    monkeypatch.setattr(httpx, "post", fake_post)

    provider = OracleWhatsAppProvider(
        base_url="https://mock.bridge", user_id="user_123", token="tok_123"
    )
    payload = templates.event_invite(
        "6598765432",
        preferred_name="Alice",
        event_title="CB1 Kopi Basics",
        when_text="Sat 10 Oct 2026, 09:00am-11:00am",
        venue="BLCC Studio",
    )
    res = provider.send(payload)
    assert res.ok is True
    assert res.provider_message_id == "poll_msg_001"
    assert len(posted) == 1
    assert posted[0][0].endswith("/send-poll")
    assert posted[0][1]["options"] == ["Yes, I'll come", "Can't make it", "Maybe"]
    assert posted[0][1]["selectableCount"] == 1


def test_oracle_provider_falls_back_to_text_when_poll_unsupported(monkeypatch):
    from app.whatsapp import templates

    posted_urls: list[str] = []

    def fake_get(url, headers, timeout):
        return httpx.Response(
            200,
            json={"connected": True, "sessionGeneration": "gen_fb"},
            request=httpx.Request("GET", url),
        )

    def fake_post(url, headers, json, timeout):
        posted_urls.append(url)
        if url.endswith("/send-poll"):
            return httpx.Response(404, text="not found", request=httpx.Request("POST", url))
        return httpx.Response(
            200,
            json={"ok": True, "messageId": "text_fb_001"},
            request=httpx.Request("POST", url),
        )

    monkeypatch.setattr(httpx, "get", fake_get)
    monkeypatch.setattr(httpx, "post", fake_post)

    provider = OracleWhatsAppProvider(
        base_url="https://mock.bridge", user_id="user_123", token="tok_123"
    )
    payload = templates.event_invite(
        "6598765432",
        preferred_name="Alice",
        event_title="CB1 Kopi Basics",
        when_text="Sat 10 Oct 2026, 09:00am-11:00am",
        venue="BLCC Studio",
    )
    res = provider.send(payload)
    assert res.ok is True
    assert res.provider_message_id == "text_fb_001"
    assert posted_urls[0].endswith("/send-poll")
    assert posted_urls[1].endswith("/send")


def test_chat_inbox_direct_send_poll_vote_receipts_and_phone_sync(
    client: TestClient, auth: dict, db
):
    from datetime import datetime, timedelta, timezone
    from sqlalchemy import select
    from app.models import EventAcknowledgment, OutboundMessage

    sgt = timezone(timedelta(hours=8))

    reg = client.post(
        "/api/register",
        json={
            "preferred_name": "Mei Ling",
            "phone": "+6591112233",
            "consent_participation": True,
            "consent_whatsapp": True,
        },
    )
    assert reg.status_code == 200
    person_id = reg.json()["person"]["id"]

    no_consent = client.post(
        "/api/register",
        json={
            "preferred_name": "Quiet Sam",
            "phone": "+6591112244",
            "consent_participation": True,
            "consent_whatsapp": False,
        },
    )
    no_consent_id = no_consent.json()["person"]["id"]

    # Direct message refused without consent
    refused = client.post(
        f"/api/whatsapp/admin/conversations/{no_consent_id}/send",
        json={"text": "Hello"},
        headers=auth,
    )
    assert refused.status_code == 400

    # Create event + send invite
    starts = datetime(2026, 11, 14, 9, 0, tzinfo=sgt)
    ev = client.post(
        "/api/events",
        json={
            "title": "CB1 Kopi Basics",
            "kind": "community",
            "venue": "BLCC Studio",
            "starts_at": starts.isoformat(),
            "ends_at": (starts + timedelta(hours=2)).isoformat(),
            "capacity": 20,
        },
        headers=auth,
    )
    assert ev.status_code == 201
    event_id = ev.json()["id"]

    inv = client.post(
        f"/api/events/{event_id}/invite",
        json={"person_ids": [person_id], "send_now": True},
        headers=auth,
    )
    assert inv.status_code == 200

    outbound = db.scalar(
        select(OutboundMessage).where(OutboundMessage.person_id == person_id)
    )
    assert outbound is not None
    outbound.provider_message_id = "poll_msg_xyz"
    db.commit()

    # Delivery & read receipts advance status monotonically
    ack_del = client.post(
        "/api/whatsapp/open/webhook",
        json={"event": "message.ack", "payload": {"id": "poll_msg_xyz", "status": "delivered"}},
    )
    assert ack_del.status_code == 200
    assert ack_del.json()["status"] == "delivered"

    ack_read = client.post(
        "/api/whatsapp/open/webhook",
        json={"event": "message.ack", "payload": {"id": "poll_msg_xyz", "status": "read"}},
    )
    assert ack_read.status_code == 200
    assert ack_read.json()["status"] == "read"

    # Never downgrades from read back to delivered
    ack_stale = client.post(
        "/api/whatsapp/open/webhook",
        json={"event": "message.ack", "payload": {"id": "poll_msg_xyz", "status": "delivered"}},
    )
    assert ack_stale.status_code == 200
    assert ack_stale.json().get("ignored") == 1

    # Poll vote webhook records EventAcknowledgment + inbound chat text
    base_ts = int(datetime.now(timezone.utc).timestamp()) + 60
    vote = client.post(
        "/api/whatsapp/open/webhook",
        json={
            "event": "poll.vote",
            "payload": {
                "id": "vote_msg_001",
                "from": "6591112233@c.us",
                "timestamp": base_ts,
                "pollMessageId": "poll_msg_xyz",
                "selectedOptions": ["Yes, I'll come"],
            },
        },
    )
    assert vote.status_code == 200
    assert vote.json()["acknowledged"] == 1
    db.expire_all()
    rsvp = db.scalar(
        select(EventAcknowledgment).where(
            EventAcknowledgment.person_id == person_id,
            EventAcknowledgment.event_id == event_id,
        )
    )
    assert rsvp is not None and rsvp.response == "yes"

    # Phone-sent message sync: stores for registered member, ignores unknown contact
    self_known = client.post(
        "/api/whatsapp/open/webhook",
        json={
            "event": "message.self",
            "payload": {
                "id": "phone_msg_001",
                "to": "6591112233@c.us",
                "timestamp": base_ts + 10,
                "body": "See you at 9am sharp!",
            },
        },
    )
    assert self_known.status_code == 200
    assert self_known.json()["stored_self"] == 1

    self_unknown = client.post(
        "/api/whatsapp/open/webhook",
        json={
            "event": "message.self",
            "payload": {
                "id": "phone_msg_private",
                "to": "6599998888@c.us",
                "timestamp": base_ts + 20,
                "body": "Private personal chat",
            },
        },
    )
    assert self_unknown.status_code == 200
    assert self_unknown.json()["ignored"] == 1

    # Direct reply from CU-OS inbox
    direct = client.post(
        f"/api/whatsapp/admin/conversations/{person_id}/send",
        json={"text": "Thanks Mei Ling, we saved your seat!"},
        headers=auth,
    )
    assert direct.status_code == 200
    assert direct.json()["message"]["kind"] == "direct_message"

    # Conversations list + thread timeline
    convs_res = client.get("/api/whatsapp/admin/conversations", headers=auth)
    assert convs_res.status_code == 200
    convs = convs_res.json()["conversations"]
    assert len(convs) == 1
    assert convs[0]["person_id"] == person_id
    assert convs[0]["latest_rsvp"]["response"] == "yes"

    thread_res = client.get(
        f"/api/whatsapp/admin/conversations/person:{person_id}", headers=auth
    )
    assert thread_res.status_code == 200
    msgs = thread_res.json()["messages"]
    assert len(msgs) == 4  # invite poll, direct_message, poll vote, phone_sync
    by_kind = {m["kind"]: m for m in msgs}
    assert by_kind["event_invite"]["poll_options"] == ["Yes, I'll come", "Can't make it", "Maybe"]
    assert by_kind["event_invite"]["status"] == "read"
    assert by_kind["button"]["direction"] == "inbound"
    assert by_kind["button"]["text"] == "Yes, I'll come"
    assert by_kind["button"]["rsvp_response"] == "yes"
    assert by_kind["phone_sync"]["text"] == "See you at 9am sharp!"
    assert by_kind["direct_message"]["text"] == "Thanks Mei Ling, we saved your seat!"


def test_whatsapp_business_labels_endpoints(client: TestClient, auth: dict, monkeypatch):
    from app.config import get_settings

    settings = get_settings()
    monkeypatch.setattr(settings, "whatsapp_provider", "oracle", raising=False)
    monkeypatch.setattr(settings, "oracle_whatsapp_user_id", "user_123", raising=False)
    monkeypatch.setattr(settings, "oracle_whatsapp_token", "tok_123", raising=False)

    reg = client.post(
        "/api/register",
        json={
            "preferred_name": "Ah Seng",
            "phone": "+6592223344",
            "consent_participation": True,
            "consent_whatsapp": True,
        },
    )
    person_id = reg.json()["person"]["id"]

    def fake_get(url, headers, timeout):
        return httpx.Response(
            200,
            json={
                "ok": True,
                "isBusiness": True,
                "labels": [{"id": "1", "name": "CB1 Cohort", "color": 2}],
                "chatLabels": {"6592223344": ["1"]},
            },
            request=httpx.Request("GET", url),
        )

    def fake_post(url, headers, json, timeout):
        return httpx.Response(
            200,
            json={"ok": True, "label": {"id": "2", "name": "Deployable", "color": 4}},
            request=httpx.Request("POST", url),
        )

    monkeypatch.setattr(httpx, "get", fake_get)
    monkeypatch.setattr(httpx, "post", fake_post)

    labels_res = client.get("/api/whatsapp/admin/labels", headers=auth)
    assert labels_res.status_code == 200
    assert labels_res.json()["isBusiness"] is True
    assert labels_res.json()["labels"][0]["name"] == "CB1 Cohort"

    create_res = client.post(
        "/api/whatsapp/admin/labels",
        json={"name": "Deployable", "color": 4},
        headers=auth,
    )
    assert create_res.status_code == 200
    assert create_res.json()["ok"] is True

    tag_res = client.post(
        f"/api/whatsapp/admin/conversations/{person_id}/labels",
        json={"label_id": "2", "action": "add"},
        headers=auth,
    )
    assert tag_res.status_code == 200
    assert tag_res.json()["ok"] is True
