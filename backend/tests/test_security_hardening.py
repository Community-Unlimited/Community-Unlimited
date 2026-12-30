"""Defensive security tests for Option A auth hardening, rate limiting, RBAC, and headers."""

from __future__ import annotations

from datetime import datetime, timedelta, timezone

from fastapi.testclient import TestClient
from sqlalchemy.orm import Session

from app.config import Settings
from app.main import create_app
from app.models import ActionTask, Asset, AuditEvent, Person, StaffUser
from app.rate_limit import SecurityRateLimiter, _MAX_TRACKED_KEYS, rate_limiter
from app.security import hash_password


def _register(client: TestClient, *, name: str, phone: str, nric_last4: str) -> dict:
    res = client.post(
        "/api/register",
        json={
            "preferred_name": name,
            "phone": phone,
            "nric_last4": nric_last4,
            "interests": ["coffee"],
            "consent_participation": True,
            "consent_health_safety": True,
            "consent_whatsapp": True,
        },
    )
    assert res.status_code == 200, res.text
    return res.json()


def _login_as(client: TestClient, db: Session, *, email: str, role: str) -> dict[str, str]:
    user = StaffUser(
        email=email,
        full_name=f"Test {role}",
        password_hash=hash_password("strong-pass-123"),
        role=role,
    )
    db.add(user)
    db.commit()
    res = client.post(
        "/api/auth/login", json={"email": email, "password": "strong-pass-123"}
    )
    assert res.status_code == 200, res.text
    return {"Authorization": f"Bearer {res.json()['access_token']}"}


def test_passport_requires_full_4_char_nric_and_blocks_short_suffixes(
    client: TestClient, pathway
) -> None:
    _register(client, name="Mdm Tan", phone="9111 2233", nric_last4="456B")

    # 3-char suffix and 3-digit NRIC without letter are both rejected
    for bad in ("56B", "456", "AB12", "1234"):
        r = client.post(
            "/api/passport/lookup", json={"phone": "9111 2233", "nric_last4": bad}
        )
        assert r.status_code == 422

    # Registration also requires all 4 characters (3 digits + letter) when provided
    reg_short = client.post(
        "/api/register",
        json={
            "preferred_name": "Short NRIC",
            "phone": "9111 9988",
            "nric_last4": "456",
            "consent_participation": True,
            "consent_health_safety": True,
        },
    )
    assert reg_short.status_code == 422

    # Exact 4-character match succeeds
    ok = client.post(
        "/api/passport/lookup", json={"phone": "9111 2233", "nric_last4": "456b"}
    )
    assert ok.status_code == 200, ok.text
    assert ok.json()["passport"]["preferred_name"] == "Mdm Tan"


def test_passport_lookup_locks_out_after_5_failures_even_across_ips(
    client: TestClient, pathway
) -> None:
    _register(client, name="Uncle Lim", phone="9222 3344", nric_last4="789C")

    # 5 failed attempts from 5 different forwarded IPs trigger per-phone lockout
    for i in range(5):
        r = client.post(
            "/api/passport/lookup",
            json={"phone": "9222 3344", "nric_last4": f"00{i}A"},
            headers={"X-Forwarded-For": f"203.0.113.{i + 1}"},
        )
        assert r.status_code == 401

    # 6th attempt — even with the correct NRIC and a fresh IP — is locked out (429)
    locked = client.post(
        "/api/passport/lookup",
        json={"phone": "9222 3344", "nric_last4": "789C"},
        headers={"X-Forwarded-For": "203.0.113.99"},
    )
    assert locked.status_code == 429
    assert int(locked.headers["Retry-After"]) >= 1

    # Identical lockout applies to unregistered numbers too (no lockout-based oracle)
    for i in range(5):
        r = client.post(
            "/api/passport/lookup",
            json={"phone": "9888 0000", "nric_last4": f"10{i}A"},
            headers={"X-Forwarded-For": f"198.51.100.{i + 1}"},
        )
        assert r.status_code == 401
    unreg_locked = client.post(
        "/api/passport/lookup",
        json={"phone": "9888 0000", "nric_last4": "109A"},
        headers={"X-Forwarded-For": "198.51.100.99"},
    )
    assert unreg_locked.status_code == 429


def test_passport_ip_limit_stops_spraying_different_phones(
    client: TestClient, pathway
) -> None:
    # 20 failed attempts across 20 distinct numbers from one IP locks that IP out
    for i in range(20):
        r = client.post(
            "/api/passport/lookup",
            json={"phone": f"9400 {1000 + i}", "nric_last4": "123A"},
            headers={"X-Forwarded-For": "192.0.2.50"},
        )
        assert r.status_code == 401

    blocked = client.post(
        "/api/passport/lookup",
        json={"phone": "9400 9999", "nric_last4": "123A"},
        headers={"X-Forwarded-For": "192.0.2.50"},
    )
    assert blocked.status_code == 429


def test_staff_login_locks_out_after_5_failed_attempts(client: TestClient) -> None:
    for i in range(5):
        r = client.post(
            "/api/auth/login",
            json={"email": "admin@test.local", "password": f"wrong-{i}"},
            headers={"X-Forwarded-For": f"203.0.113.{10 + i}"},
        )
        assert r.status_code == 401

    # Even with the right password and a new IP, account is locked for cooldown
    locked = client.post(
        "/api/auth/login",
        json={"email": "admin@test.local", "password": "test-password"},
        headers={"X-Forwarded-For": "203.0.113.200"},
    )
    assert locked.status_code == 429
    assert int(locked.headers["Retry-After"]) >= 1


def test_public_registration_rate_limits_repeated_phone_probes(
    client: TestClient,
) -> None:
    payload = {
        "preferred_name": "Probe",
        "phone": "9555 0001",
        "nric_last4": "123A",
        "consent_participation": True,
        "consent_health_safety": True,
    }
    for _ in range(5):
        r = client.post("/api/register", json=payload)
        assert r.status_code == 200
    sixth = client.post("/api/register", json=payload)
    assert sixth.status_code == 429


def test_rbac_blocks_low_privilege_roles_from_pii_and_admin_actions(
    client: TestClient, auth: dict[str, str], db: Session, pathway
) -> None:
    reg = _register(client, name="Sensitive Member", phone="9777 1234", nric_last4="321D")
    person_id = reg["person"]["id"]

    # Create an event and an asset for testing
    start = datetime(2027, 5, 10, 9, 0, tzinfo=timezone(timedelta(hours=8)))
    ev = client.post(
        "/api/events",
        headers=auth,
        json={
            "title": "CB1 Session",
            "kind": "training",
            "module_code": "CB1",
            "venue": "BLCC",
            "starts_at": start.isoformat(),
            "ends_at": (start + timedelta(hours=2)).isoformat(),
            "capacity": 10,
        },
    ).json()
    asset = Asset(code="A99", name="Test Asset", zone="Boon Lay", status="not_started")
    db.add(asset)
    db.commit()
    db.refresh(asset)

    partner_auth = _login_as(client, db, email="partner@sec.local", role="partner_user")
    asset_auth = _login_as(client, db, email="asset@sec.local", role="asset_coordinator")
    trainer_auth = _login_as(client, db, email="trainer@sec.local", role="trainer")

    # External partner & asset coordinator cannot dump member PII or WhatsApp inbox
    for restricted_auth in (partner_auth, asset_auth):
        assert client.get("/api/people", headers=restricted_auth).status_code == 403
        assert client.get(f"/api/people/{person_id}", headers=restricted_auth).status_code == 403
        assert client.get(f"/api/people/{person_id}/profile", headers=restricted_auth).status_code == 403
        assert client.get("/api/feedback", headers=restricted_auth).status_code == 403
        assert client.get("/api/whatsapp/admin/conversations", headers=restricted_auth).status_code == 403
        assert client.post("/api/whatsapp/admin/connect", headers=restricted_auth).status_code == 403
        assert client.get(f"/api/events/{ev['id']}/enrollments", headers=restricted_auth).status_code == 403

        # Global search omits member PII hits for partner/asset roles
        sr = client.get("/api/search?q=Sensitive", headers=restricted_auth)
        assert sr.status_code == 200
        assert all(h["kind"] != "member" for h in sr.json()["hits"])

    # Partner can still read aggregate non-PII analytics & launch control
    assert client.get("/api/feedback/analytics", headers=partner_auth).status_code == 200
    assert client.get("/api/launch-control", headers=partner_auth).status_code == 200
    assert client.patch(
        f"/api/assets/{asset.id}/gate",
        headers=partner_auth,
        json={"gate": "place_confirmed", "value": True},
    ).status_code == 403

    # Asset coordinator CAN update asset gates
    assert client.patch(
        f"/api/assets/{asset.id}/gate",
        headers=asset_auth,
        json={"gate": "place_confirmed", "value": True},
    ).status_code == 200

    # Trainer cannot connect/disconnect WhatsApp, read WhatsApp inbox, delete events, or edit asset gates
    assert client.get("/api/whatsapp/admin/conversations", headers=trainer_auth).status_code == 403
    assert client.post("/api/whatsapp/admin/disconnect", headers=trainer_auth).status_code == 403
    assert client.delete(f"/api/events/{ev['id']}", headers=trainer_auth).status_code == 403
    assert client.patch(
        f"/api/assets/{asset.id}/gate",
        headers=trainer_auth,
        json={"gate": "place_confirmed", "value": False},
    ).status_code == 403


def test_member_360_redacts_sensitive_audit_fields_and_repr_hides_pii(
    client: TestClient, auth: dict[str, str], db: Session, pathway
) -> None:
    reg = _register(client, name="Audit Test", phone="9666 7788", nric_last4="555E")
    person_id = reg["person"]["id"]

    person = db.get(Person, person_id)
    assert person is not None
    assert "96667788" not in repr(person)
    assert "Audit Test" not in repr(person)

    # Record a sensitive audit event directly and verify Member 360 redacts it
    db.add(
        AuditEvent(
            actor_type="staff",
            actor_label="admin@test.local",
            action="person.updated",
            entity_type="person",
            entity_id=person_id,
            summary="updated sensitive fields",
            detail={
                "changes": {
                    "nric_last4": {"old": "555E", "new": "888H"},
                    "health_notes": {"old": None, "new": "Severe peanut allergy"},
                    "nested": [{"emergency_contact_phone": "+6599998888"}],
                }
            },
        )
    )
    db.commit()

    profile = client.get(f"/api/people/{person_id}/profile", headers=auth)
    assert profile.status_code == 200
    assert "no-store" in profile.headers.get("cache-control", "")

    audit_text = str(profile.json()["audit_events"])
    assert "Severe peanut allergy" not in audit_text
    assert "555E" not in audit_text
    assert "888H" not in audit_text
    assert "99998888" not in audit_text
    assert "[REDACTED]" in audit_text


def test_production_disables_swagger_docs_and_hides_provider_in_health(
    session_factory, monkeypatch
) -> None:
    import app.main as main_mod
    from app.db import get_db

    prod_settings = Settings(
        _env_file=None,
        env="production",
        jwt_secret="prod-test-secret-with-plenty-of-entropy-12345",
        whatsapp_provider="oracle",
        cors_origins=["https://app.community-unlimited.com"],
        static_dir="",
    )
    monkeypatch.setattr(main_mod, "get_settings", lambda: prod_settings)
    prod_app = create_app()

    def _override():
        db = session_factory()
        try:
            yield db
        finally:
            db.close()

    prod_app.dependency_overrides[get_db] = _override
    with TestClient(prod_app) as prod_client:
        assert prod_client.get("/docs").status_code == 404
        assert prod_client.get("/redoc").status_code == 404
        assert prod_client.get("/openapi.json").status_code == 404

        health = prod_client.get("/api/health")
        assert health.status_code == 200
        assert "whatsapp_provider" not in health.json()
        assert "Permissions-Policy" in health.headers
        assert "Content-Security-Policy" in health.headers


def test_xff_leftmost_spoofing_cannot_bypass_ip_rate_limit(
    client: TestClient, pathway
) -> None:
    """Appended rightmost proxy hop wins over caller-prepended fake X-Forwarded-For."""
    real_ip = "198.51.100.77"
    for i in range(20):
        # Caller prepends a different spoofed IP on the left every attempt,
        # while the reverse proxy appends the true client IP on the right.
        r = client.post(
            "/api/passport/lookup",
            json={"phone": f"9411 {1000 + i}", "nric_last4": "123A"},
            headers={
                "X-Forwarded-For": f"203.0.113.{i + 1}, {real_ip}",
                "CF-Connecting-IP": f"203.0.113.{100 + i}",
            },
        )
        assert r.status_code == 401

    blocked = client.post(
        "/api/passport/lookup",
        json={"phone": "9411 9999", "nric_last4": "123A"},
        headers={"X-Forwarded-For": f"203.0.113.250, {real_ip}"},
    )
    assert blocked.status_code == 429


def test_active_lockout_survives_map_pruning() -> None:
    limiter = SecurityRateLimiter()
    target_key = "passport:fail:phone:+6591234567"
    for _ in range(5):
        limiter.record_failure(
            target_key, max_attempts=5, window_seconds=900, lockout_seconds=900
        )
    # Simulate pressure from unlocked entries and verify the locked target stays locked
    for i in range(200):
        limiter.record_failure(
            f"noise:{i}", max_attempts=5, window_seconds=900, lockout_seconds=900
        )
    # Trigger prune with a lower temporary cap
    import app.rate_limit as rl_mod

    orig_cap = rl_mod._MAX_TRACKED_KEYS
    rl_mod._MAX_TRACKED_KEYS = 50
    try:
        limiter.record_failure(
            "noise:trigger", max_attempts=5, window_seconds=900, lockout_seconds=900
        )
        assert target_key in limiter._failures
    finally:
        rl_mod._MAX_TRACKED_KEYS = orig_cap


def test_tasks_rbac_public_register_spoof_and_cb2_notes_stripped(
    client: TestClient, auth: dict[str, str], db: Session, pathway
) -> None:
    # Public /api/register strips caller-supplied assisted_registration / assisted_by
    pub_reg = client.post(
        "/api/register",
        json={
            "preferred_name": "Public Member",
            "phone": "9777 5678",
            "nric_last4": "432E",
            "assisted_registration": True,
            "assisted_by": "Fake Staff",
            "consent_participation": True,
            "consent_health_safety": True,
        },
    )
    assert pub_reg.status_code == 200, pub_reg.text
    p_data = pub_reg.json()["person"]
    assert p_data["assisted_registration"] is False
    assert p_data["assisted_by"] is None
    person_id = p_data["id"]

    # Create a member-linked task and an operational asset task
    member_task = client.post(
        "/api/tasks",
        headers=auth,
        json={"title": "Follow up Public Member", "person_id": person_id},
    ).json()
    site_task = client.post(
        "/api/tasks",
        headers=auth,
        json={"title": "Confirm power supply", "task_type": "readiness_blocker"},
    ).json()

    partner_auth = _login_as(client, db, email="partner2@sec.local", role="partner_user")
    asset_auth = _login_as(client, db, email="asset2@sec.local", role="asset_coordinator")

    # partner_user is blocked from reading/listing tasks
    assert client.get("/api/tasks", headers=partner_auth).status_code == 403
    assert client.get(f"/api/tasks/{member_task['id']}", headers=partner_auth).status_code == 403

    # asset_coordinator sees ONLY non-member tasks and cannot attach/read/edit member tasks
    asset_tasks = client.get("/api/tasks", headers=asset_auth)
    assert asset_tasks.status_code == 200
    assert [t["id"] for t in asset_tasks.json()] == [site_task["id"]]
    assert client.get(f"/api/tasks/{member_task['id']}", headers=asset_auth).status_code == 403
    assert client.post(
        "/api/tasks",
        headers=asset_auth,
        json={"title": "Probe member", "person_id": person_id},
    ).status_code == 403
    assert client.patch(
        f"/api/tasks/{member_task['id']}",
        headers=asset_auth,
        json={"status": "resolved", "resolution_note": "nope"},
    ).status_code == 403

    # Internal staff notes on CB2 sessions are never exposed to members
    start = datetime.now(timezone(timedelta(hours=8))) + timedelta(days=20)
    from app.services.calendar import SG_PUBLIC_HOLIDAYS

    while start.date() in SG_PUBLIC_HOLIDAYS:
        start += timedelta(days=1)
    cb2 = client.post(
        "/api/events",
        headers=auth,
        json={
            "title": "CB2 Confidential Notes Test",
            "kind": "training",
            "module_code": "CB2",
            "venue": "BLCC",
            "starts_at": start.isoformat(),
            "ends_at": (start + timedelta(hours=2)).isoformat(),
            "capacity": 10,
            "notes": "INTERNAL: Trainer personal mobile 98887777",
        },
    ).json()
    # Award CB1 via feedback and inspect /cb2/status
    p_headers = {"Authorization": f"Bearer {pub_reg.json()['passport_token']}"}
    client.post(
        "/api/passport/feedback",
        headers=p_headers,
        json={
            "module_code": "CB1",
            "session_enjoyment": "loved",
            "brewing_confidence": "confident",
            "improvement_priority": "something_else",
            "improvement_other": "Call me at 97775678",
            "wants_more_kopi": "yes",
            "wants_to_volunteer": "yes",
        },
    )
    cb2_status = client.get("/api/passport/cb2/status", headers=p_headers).json()
    matched = [s for s in cb2_status["sessions"] if s["id"] == cb2["id"]]
    assert len(matched) == 1
    assert matched[0]["notes"] is None

    # External partner analytics omits verbatim participant free-text notes
    partner_analytics = client.get("/api/feedback/analytics", headers=partner_auth).json()
    assert "97775678" not in str(partner_analytics)
    admin_analytics = client.get("/api/feedback/analytics", headers=auth).json()
    assert "97775678" in str(admin_analytics)
