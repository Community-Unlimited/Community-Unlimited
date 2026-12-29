"""Integration tests for CU-OS administrator redesign APIs and reversible migration."""

from __future__ import annotations

from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone
from pathlib import Path
from threading import Barrier

from alembic import command
from alembic.config import Config
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, inspect
from sqlalchemy.orm import Session, sessionmaker

from app.config import get_settings
from app.db import get_db
from app.models import Base, Person, StaffUser
from app.security import hash_password
from app.whatsapp.oracle_client import OracleWhatsAppClient
from app.whatsapp.provider import get_fake_provider


def _register_person(
    client: TestClient,
    *,
    name: str,
    phone: str,
    nric: str = "123A",
    whatsapp: bool = True,
) -> int:
    resp = client.post(
        "/api/register",
        json={
            "preferred_name": name,
            "phone": phone,
            "nric_last4": nric,
            "consent_participation": True,
            "consent_health_safety": True,
            "consent_whatsapp": whatsapp,
            "interests": ["coffee"],
        },
    )
    assert resp.status_code == 200, resp.text
    return resp.json()["person"]["id"]


def test_action_queue_lifecycle_dedupe_concurrency_and_bulk(
    client: TestClient, auth: dict[str, str], db: Session, pathway
):
    # Create a second staff member to verify two-admin ownership & concurrency
    second = StaffUser(
        email="coord@test.local",
        full_name="Coord Two",
        password_hash=hash_password("coord-pass"),
        role="precinct_coordinator",
    )
    readonly = StaffUser(
        email="partner@test.local",
        full_name="Partner Viewer",
        password_hash=hash_password("partner-pass"),
        role="partner_user",
    )
    db.add_all([second, readonly])
    db.commit()

    coord_token = client.post(
        "/api/auth/login", json={"email": "coord@test.local", "password": "coord-pass"}
    ).json()["access_token"]
    coord_auth = {"Authorization": f"Bearer {coord_token}"}

    partner_token = client.post(
        "/api/auth/login",
        json={"email": "partner@test.local", "password": "partner-pass"},
    ).json()["access_token"]
    partner_auth = {"Authorization": f"Bearer {partner_token}"}

    # 1. Create a task for a Launch Control finding -> deduplicates on repeat
    t1 = client.post(
        "/api/tasks",
        headers=auth,
        json={
            "workspace": "kopinity",
            "task_type": "readiness_blocker",
            "source_type": "finding",
            "source_id": "training_capacity",
            "title": "Resolve training capacity gap",
            "priority": "critical",
        },
    )
    assert t1.status_code == 201, t1.text
    task_data = t1.json()
    assert task_data["already_existed"] is False
    assert task_data["version"] == 1

    t1_dup = client.post(
        "/api/tasks",
        headers=coord_auth,
        json={
            "workspace": "kopinity",
            "task_type": "readiness_blocker",
            "source_type": "finding",
            "source_id": "training_capacity",
            "title": "Duplicate attempt",
            "priority": "critical",
        },
    )
    assert t1_dup.status_code == 201
    assert t1_dup.json()["id"] == task_data["id"]
    assert t1_dup.json()["already_existed"] is True

    # 2. Optimistic concurrency: Admin 1 claims version 1 -> bumps to 2
    claim = client.patch(
        f"/api/tasks/{task_data['id']}",
        headers=auth,
        json={"owner_id": second.id, "expected_version": 1},
    )
    assert claim.status_code == 200, claim.text
    assert claim.json()["version"] == 2
    assert claim.json()["status"] == "assigned"

    # Admin 2 tries stale version 1 -> 409 Conflict
    stale = client.patch(
        f"/api/tasks/{task_data['id']}",
        headers=coord_auth,
        json={"status": "in_progress", "expected_version": 1},
    )
    assert stale.status_code == 409

    # Read-only partner role cannot mutate tasks or read audit logs
    denied_task = client.patch(
        f"/api/tasks/{task_data['id']}",
        headers=partner_auth,
        json={"status": "resolved", "resolution_note": "nope"},
    )
    assert denied_task.status_code == 403
    assert client.get("/api/admin/audit-logs", headers=partner_auth).status_code == 403

    # 3. Resolve the finding task -> underlying Launch Control blocker stays RED
    resolve = client.patch(
        f"/api/tasks/{task_data['id']}",
        headers=auth,
        json={
            "status": "resolved",
            "resolution_note": "Escalated to venue partners",
            "expected_version": 2,
        },
    )
    assert resolve.status_code == 200
    assert resolve.json()["status"] == "resolved"

    lc = client.get("/api/launch-control", headers=auth).json()
    cap_finding = next(f for f in lc["findings"] if f["code"] == "training_capacity")
    assert cap_finding["severity"] == "red"

    # 4. Bulk operations return item-level successes and failures
    t2 = client.post(
        "/api/tasks",
        headers=auth,
        json={"title": "Follow up venue confirmation", "priority": "normal"},
    ).json()
    bulk = client.post(
        "/api/tasks/bulk",
        headers=auth,
        json={
            "task_ids": [t2["id"], task_data["id"], 999999],
            "action": "resolve",
            "resolution_note": "Confirmed by coordinator",
        },
    )
    assert bulk.status_code == 200, bulk.text
    bres = bulk.json()
    assert bres["succeeded"] == 1
    assert bres["failed"] == 2


def test_member_360_contacts_and_is_test_exclusion(
    client: TestClient, auth: dict[str, str], pathway
):
    real_id = _register_person(client, name="Mei Ling", phone="91234561", nric="111A", whatsapp=True)
    qa_id = _register_person(client, name="QA Tester", phone="91234562", nric="222B", whatsapp=True)
    no_wa_id = _register_person(client, name="Uncle Tan", phone="91234563", nric="333C", whatsapp=False)

    # Mark QA Tester as is_test=True
    patch_resp = client.patch(
        f"/api/people/{qa_id}",
        headers=auth,
        json={"is_test": True, "notes": "Internal QA verification account"},
    )
    assert patch_resp.status_code == 200, patch_resp.text
    assert patch_resp.json()["is_test"] is True

    # Default people list excludes is_test; include_test=true includes it
    default_people = client.get("/api/people", headers=auth).json()
    assert {p["id"] for p in default_people} == {real_id, no_wa_id}
    all_people = client.get("/api/people?include_test=true", headers=auth).json()
    assert {p["id"] for p in all_people} == {real_id, qa_id, no_wa_id}

    # Launch Control excludes QA test record from registered count
    lc = client.get("/api/launch-control", headers=auth).json()
    assert lc["headline"]["registered"] == 2

    # Submit CB1 feedback for both real and QA person
    for phone, nric in [("91234561", "111A"), ("91234562", "222B")]:
        fb = client.post(
            "/api/passport/feedback",
            json={
                "module_code": "CB1",
                "session_enjoyment": "loved",
                "brewing_confidence": "confident",
                "improvement_priority": "more_hands_on",
                "wants_more_kopi": "yes",
                "wants_to_volunteer": "yes",
                "contact_opt_in_cb2": True,
                "phone": phone,
                "nric_last4": nric,
            },
        )
        assert fb.status_code == 200, fb.text

    # Feedback queue excludes QA by default and tracks test_responses_excluded
    fb_default = client.get("/api/feedback", headers=auth).json()
    assert fb_default["summary"]["total_responses"] == 1
    assert fb_default["summary"]["test_responses_excluded"] == 1
    assert fb_default["items"][0]["person_id"] == real_id

    fb_all = client.get("/api/feedback?include_test=true", headers=auth).json()
    assert fb_all["summary"]["total_responses"] == 2
    assert fb_all["summary"]["test_responses_excluded"] == 0

    # Auto-synced Action Queue creates follow-up only for genuine member, not QA
    tasks = client.get("/api/tasks", headers=auth).json()
    fb_tasks = [t for t in tasks if t["task_type"] == "feedback_followup"]
    assert len(fb_tasks) == 1
    assert fb_tasks[0]["person_id"] == real_id

    # Record manual contact outcome linked to task -> visible in task & Member 360°
    contact = client.post(
        f"/api/people/{real_id}/contacts",
        headers=auth,
        json={
            "channel": "phone",
            "purpose": "cb2_followup",
            "outcome": "confirmed",
            "notes": "Happy to join Saturday CB2",
            "task_id": fb_tasks[0]["id"],
        },
    )
    assert contact.status_code == 201, contact.text

    profile = client.get(f"/api/people/{real_id}/profile", headers=auth).json()
    assert profile["member_code"] == f"CU-{real_id:04d}"
    assert profile["whatsapp_consent"] is True
    assert len(profile["contact_logs"]) == 1
    assert profile["contact_logs"][0]["outcome"] == "confirmed"
    assert len(profile["tasks"]) == 1
    assert profile["tasks"][0]["latest_contact_outcome"] == "confirmed"
    assert len(profile["qualifications"]) == 7

    # Create a session on a non-holiday training date (6 Jan 2027 09:00 SGT)
    starts = datetime(2027, 1, 6, 1, 0, 0, tzinfo=timezone.utc)
    ev_resp = client.post(
        "/api/events",
        headers=auth,
        json={
            "title": "CB2 Practice Session",
            "kind": "training",
            "module_code": "CB2",
            "venue": "BLCC Culinary Studio",
            "starts_at": starts.isoformat(),
            "ends_at": (starts + timedelta(hours=3)).isoformat(),
            "capacity": 2,
        },
    )
    assert ev_resp.status_code == 201, ev_resp.text
    event_id = ev_resp.json()["id"]

    bulk_enr = client.post(
        f"/api/events/{event_id}/enroll-bulk",
        headers=auth,
        json={"person_ids": [real_id, no_wa_id, qa_id, real_id]},
    )
    assert bulk_enr.status_code == 200, bulk_enr.text
    bdata = bulk_enr.json()
    assert bdata["enrolled"] == 2
    assert bdata["waitlisted"] == 1

    # Invite review includes consent and roster exclusions.
    preview = client.get(f"/api/events/{event_id}/invite-preview", headers=auth).json()
    assert preview["eligible_count"] == 1
    assert preview["excluded_count"] == 2
    eligible_ids = [r["person_id"] for r in preview["recipients"] if r["eligible"]]
    assert eligible_ids == [real_id]

    # Cancel no_wa_id enrollment -> promote waitlisted qa_id cleanly
    enr_list = client.get(f"/api/events/{event_id}/enrollments", headers=auth).json()
    no_wa_enr = next(e for e in enr_list if e["person_id"] == no_wa_id)
    qa_enr = next(e for e in enr_list if e["person_id"] == qa_id)
    assert qa_enr["status"] == "waitlisted"

    cancel_r = client.patch(
        f"/api/events/{event_id}/enrollments/{no_wa_enr['id']}",
        headers=auth,
        json={"status": "cancelled"},
    )
    assert cancel_r.status_code == 200
    promote_r = client.patch(
        f"/api/events/{event_id}/enrollments/{qa_enr['id']}",
        headers=auth,
        json={"status": "registered"},
    )
    assert promote_r.status_code == 200
    assert promote_r.json()["status"] == "registered"

    request = {"person_ids": [real_id, no_wa_id, qa_id], "roster_only": True, "send_now": True}
    first_send = client.post(f"/api/events/{event_id}/invite", headers=auth, json=request)
    assert first_send.status_code == 200, first_send.text
    assert first_send.json()["flush"]["sent"] == 1
    retry = client.post(f"/api/events/{event_id}/invite", headers=auth, json=request)
    assert retry.json()["queued"] == 0
    assert len(get_fake_provider().sent) == 1

    # Soft cancellation leaves the roster and invitation records available.
    cancel = client.patch(
        f"/api/events/{event_id}",
        headers=auth,
        json={"status": "cancelled", "notify_users": False},
    )
    assert cancel.status_code == 200, cancel.text
    assert cancel.json()["status"] == "cancelled"
    assert len(client.get(f"/api/events/{event_id}/enrollments", headers=auth).json()) == 3
    assert client.post(
        f"/api/events/{event_id}/invite", headers=auth, json=request
    ).status_code == 409

    # Global search finds member by CU-ID and isolates workspaces
    sr = client.get(f"/api/search?q=CU-{real_id:04d}", headers=auth).json()
    assert any(h["kind"] == "member" and h["id"] == real_id for h in sr["hits"])
    sr_fit = client.get("/api/search?q=Mei&workspace=fitness", headers=auth).json()
    assert sr_fit["hits"] == []

    # Admin endpoints return staff, redacted audit logs, and config
    assert len(client.get("/api/admin/staff", headers=auth).json()) >= 1
    assert len(client.get("/api/admin/audit-logs", headers=auth).json()) >= 1
    cfg = client.get("/api/admin/config", headers=auth).json()
    assert cfg["target_deployable_people"] == 300
    assert cfg["max_class_size"] == 10


def test_concurrent_last_seat_and_task_claim(
    client: TestClient, tmp_path: Path
):
    # Use a file-backed database so each racing request has a real connection.
    engine = create_engine(f"sqlite:///{(tmp_path / 'race.db').as_posix()}")
    Base.metadata.create_all(engine)
    sessions = sessionmaker(bind=engine, expire_on_commit=False)
    with sessions.begin() as db:
        db.add_all([
            StaffUser(email=f"{name}@test.local", full_name=name,
                      password_hash=hash_password("test-password"), role="ops_admin")
            for name in ("first", "second")
        ])

    original_dependency = client.app.dependency_overrides[get_db]

    def isolated_db():
        with sessions() as db:
            yield db

    client.app.dependency_overrides[get_db] = isolated_db
    try:
        auth = []
        for name in ("first", "second"):
            login = client.post("/api/auth/login", json={
                "email": f"{name}@test.local", "password": "test-password"
            })
            assert login.status_code == 200
            auth.append({"Authorization": f"Bearer {login.json()['access_token']}"})

        people = [
            _register_person(client, name=f"Synthetic member {i}", phone=f"9123423{i}")
            for i in range(2)
        ]
        event = client.post("/api/events", headers=auth[0], json={
            "kind": "community", "title": "Synthetic session", "venue": "Training room",
            "starts_at": "2027-01-06T09:00:00+08:00",
            "ends_at": "2027-01-06T10:00:00+08:00", "capacity": 1,
        })
        assert event.status_code == 201, event.text
        event_id = event.json()["id"]
        task_id = client.post("/api/tasks", headers=auth[0], json={
            "title": "Synthetic concurrent task", "task_type": "general",
        }).json()["id"]
        owners = [client.get("/api/auth/me", headers=h).json()["id"] for h in auth]
        seat_gate = Barrier(2, timeout=5)
        claim_gate = Barrier(2, timeout=5)

        def enrol(i: int):
            seat_gate.wait()
            endpoint = "enroll" if i == 0 else "enroll-bulk"
            body = {"person_id": people[i]} if i == 0 else {"person_ids": [people[i]]}
            return client.post(f"/api/events/{event_id}/{endpoint}", headers=auth[i], json=body)

        def claim(i: int):
            claim_gate.wait()
            return client.patch(f"/api/tasks/{task_id}", headers=auth[i], json={
                "owner_id": owners[i], "expected_version": 1,
            })

        with ThreadPoolExecutor(2) as workers:
            assert [res.status_code for res in workers.map(enrol, range(2))] == [200, 200]
            assert sorted(res.status_code for res in workers.map(claim, range(2))) == [200, 409]
        roster = client.get(f"/api/events/{event_id}/enrollments", headers=auth[0]).json()
        assert {enrollment["status"] for enrollment in roster} == {"registered", "waitlisted"}
    finally:
        client.app.dependency_overrides[get_db] = original_dependency
        engine.dispose()


def test_disconnected_bridge_refuses_send(client: TestClient, auth, monkeypatch):
    event = client.post("/api/events", headers=auth, json={
        "kind": "community", "title": "Synthetic session", "venue": "Training room",
        "starts_at": "2027-01-06T09:00:00+08:00",
        "ends_at": "2027-01-06T10:00:00+08:00", "capacity": 1,
    })
    assert event.status_code == 201
    event_id = event.json()["id"]
    monkeypatch.setattr(get_settings(), "whatsapp_provider", "oracle")
    monkeypatch.setattr(OracleWhatsAppClient, "get_status", lambda _: {
        "connected": False, "state": "disconnected",
    })
    preview = client.get(f"/api/events/{event_id}/invite-preview", headers=auth)
    assert preview.json()["bridge_connected"] is False
    response = client.post(
        f"/api/events/{event_id}/invite", headers=auth, json={"send_now": True}
    )
    assert response.status_code == 409
    assert get_fake_provider().sent == []


def test_invitation_retry_preserves_an_unknown_provider_outcome(client: TestClient, auth, monkeypatch):
    person_id = _register_person(client, name="Synthetic recipient", phone="91234980")
    event = client.post("/api/events", headers=auth, json={
        "kind": "community", "title": "Synthetic session", "venue": "Training room",
        "starts_at": "2027-01-06T09:00:00+08:00",
        "ends_at": "2027-01-06T10:00:00+08:00", "capacity": 1,
    })
    assert event.status_code == 201
    event_id = event.json()["id"]
    enrolled = client.post(
        f"/api/events/{event_id}/enroll", headers=auth, json={"person_id": person_id}
    )
    assert enrolled.status_code == 200

    attempts = []

    def time_out(payload):
        attempts.append(payload)
        raise TimeoutError

    monkeypatch.setattr(get_fake_provider(), "send", time_out)
    endpoint = f"/api/events/{event_id}/invite"
    invite = {"roster_only": True, "send_now": True, "person_ids": [person_id]}
    first = client.post(endpoint, headers=auth, json=invite)
    assert first.json()["flush"]["unknown"] == 1
    repeated = client.post(endpoint, headers=auth, json=invite)
    assert repeated.json()["queued"] == 0
    assert len(attempts) == 1


def test_alembic_migration_is_cleanly_reversible(tmp_path: Path):
    """Verify alembic upgrade head -> downgrade f3a81d4c90e2 -> upgrade head preserves data."""
    db_file = tmp_path / "rollback_check.db"
    db_url = f"sqlite:///{db_file.as_posix()}"

    backend_dir = Path(__file__).resolve().parents[1]
    alembic_cfg = Config(str(backend_dir / "alembic.ini"))
    alembic_cfg.set_main_option("script_location", str(backend_dir / "alembic"))
    alembic_cfg.set_main_option("sqlalchemy.url", db_url)

    # 1. Upgrade to previous head, insert an existing person row
    command.upgrade(alembic_cfg, "f3a81d4c90e2")
    eng = create_engine(db_url)
    with eng.begin() as conn:
        conn.exec_driver_sql(
            "INSERT INTO people (preferred_name, phone_e164, preferred_language, "
            "requires_pmd, has_health_conditions, is_grassroots_volunteer, status, "
            "registration_source, assisted_registration, created_at, updated_at) "
            "VALUES ('Existing Member', '+6599990001', 'en', 0, 0, 0, 'registered', "
            "'self', 0, '2026-12-01 00:00:00', '2026-12-01 00:00:00')"
        )
    eng.dispose()

    # 2. Upgrade to new head -> verify new tables, is_test, and rank columns exist
    command.upgrade(alembic_cfg, "head")
    eng = create_engine(db_url)
    insp = inspect(eng)
    tables = set(insp.get_table_names())
    assert "action_tasks" in tables
    assert "contact_logs" in tables
    people_cols = {c["name"] for c in insp.get_columns("people")}
    assert "is_test" in people_cols
    assert "rank" in people_cols
    assert "rank_updated_at" in people_cols
    assert "rank_updated_by_id" in people_cols
    with eng.connect() as conn:
        row = conn.exec_driver_sql(
            "SELECT preferred_name, is_test, rank FROM people WHERE phone_e164 = '+6599990001'"
        ).one()
        assert row[0] == "Existing Member"
        assert bool(row[1]) is False
        assert row[2] == "white"
    eng.dispose()

    # 3. Downgrade cleanly back to f3a81d4c90e2 -> verify tables and rank columns removed & data intact
    command.downgrade(alembic_cfg, "f3a81d4c90e2")
    eng = create_engine(db_url)
    insp = inspect(eng)
    tables_after = set(insp.get_table_names())
    assert "action_tasks" not in tables_after
    assert "contact_logs" not in tables_after
    people_cols_after = {c["name"] for c in insp.get_columns("people")}
    assert "is_test" not in people_cols_after
    assert "rank" not in people_cols_after
    with eng.connect() as conn:
        name = conn.exec_driver_sql(
            "SELECT preferred_name FROM people WHERE phone_e164 = '+6599990001'"
        ).scalar_one()
        assert name == "Existing Member"
    eng.dispose()

    # 4. Re-upgrade to head to verify idempotent re-application
    command.upgrade(alembic_cfg, "head")


def test_member_rank_defaults_admin_only_and_bulk(
    client: TestClient, auth: dict[str, str], db: Session, pathway
):
    coord = StaffUser(
        email="coord-rank@test.local",
        full_name="Coordinator",
        password_hash=hash_password("coord-pass"),
        role="precinct_coordinator",
    )
    trainer = StaffUser(
        email="trainer-rank@test.local",
        full_name="Trainer",
        password_hash=hash_password("trainer-pass"),
        role="trainer",
    )
    db.add_all([coord, trainer])
    db.commit()

    coord_token = client.post(
        "/api/auth/login",
        json={"email": "coord-rank@test.local", "password": "coord-pass"},
    ).json()["access_token"]
    coord_auth = {"Authorization": f"Bearer {coord_token}"}

    trainer_token = client.post(
        "/api/auth/login",
        json={"email": "trainer-rank@test.local", "password": "trainer-pass"},
    ).json()["access_token"]
    trainer_auth = {"Authorization": f"Bearer {trainer_token}"}

    p1 = _register_person(client, name="Alice", phone="91235501", nric="101A")
    p2 = _register_person(client, name="Bob", phone="91235502", nric="102B")

    # Everyone starts at white (Community Cup) on registration
    person_resp = client.get(f"/api/people/{p1}", headers=auth)
    assert person_resp.status_code == 200
    assert person_resp.json()["rank"] == "white"

    # Non-admin staff cannot assign or update badges (403)
    assert (
        client.patch(
            f"/api/people/{p1}/badge", headers=coord_auth, json={"rank": "green"}
        ).status_code
        == 403
    )
    assert (
        client.patch(
            f"/api/people/{p1}/rank", headers=trainer_auth, json={"rank": "green"}
        ).status_code
        == 403
    )
    assert (
        client.post(
            "/api/people/badges/bulk",
            headers=coord_auth,
            json={"person_ids": [p1, p2], "rank": "green"},
        ).status_code
        == 403
    )

    # Admin can assign any badge across the KOPINITY Recognition Cup colours
    for target in ("green", "gold", "platinum", "black", "purple", "white"):
        r = client.patch(
            f"/api/people/{p1}/badge",
            headers=auth,
            json={"rank": target, "note": f"Awarded {target} badge"},
        )
        assert r.status_code == 200, r.text
        data = r.json()
        assert data["rank"] == target
        assert data["rank_updated_at"] is not None
        assert data["rank_updated_by_name"] is not None

    # Bulk badge update by admin
    bulk = client.post(
        "/api/people/badges/bulk",
        headers=auth,
        json={"person_ids": [p1, p2, 999999], "rank": "platinum", "note": "Event leadership"},
    )
    assert bulk.status_code == 200, bulk.text
    bres = bulk.json()
    assert bres["succeeded"] == 2
    assert bres["failed"] == 1

    # Filter people by badge & verify pipeline badge counts
    plat_people = client.get("/api/people?badge=platinum", headers=auth).json()
    assert {p["id"] for p in plat_people} == {p1, p2}
    pipe = client.get("/api/people-summary/pipeline", headers=auth).json()
    assert pipe["by_badge"]["platinum"] == 2
    assert pipe["by_rank"]["white"] == 0

    # Verify audit event recorded
    logs = client.get(
        "/api/admin/audit-logs?entity_type=person&action=person.rank_updated",
        headers=auth,
    ).json()
    assert len(logs) >= 2


def test_delete_person_permissions_cascade_and_audit(
    client: TestClient, auth: dict[str, str], db: Session, pathway
):
    from sqlalchemy import select
    from app.models import (
        ActionTask,
        ContactLog,
        Enrollment,
        InboundMessage,
        OutboundMessage,
        Qualification,
        SessionFeedback,
    )

    custodian = StaffUser(
        email="custodian@test.local",
        full_name="Data Custodian",
        password_hash=hash_password("custodian-pass"),
        role="data_custodian",
    )
    coord = StaffUser(
        email="coord-del@test.local",
        full_name="Coord Viewer",
        password_hash=hash_password("coord-pass"),
        role="precinct_coordinator",
    )
    db.add_all([custodian, coord])
    db.commit()

    custodian_token = client.post(
        "/api/auth/login",
        json={"email": "custodian@test.local", "password": "custodian-pass"},
    ).json()["access_token"]
    custodian_auth = {"Authorization": f"Bearer {custodian_token}"}

    coord_token = client.post(
        "/api/auth/login",
        json={"email": "coord-del@test.local", "password": "coord-pass"},
    ).json()["access_token"]
    coord_auth = {"Authorization": f"Bearer {coord_token}"}

    # Register two members (one will be mentor of the other)
    mentor_reg = client.post(
        "/api/register",
        json={
            "preferred_name": "Delete Target",
            "phone": "93112233",
            "nric_last4": "321B",
            "consent_participation": True,
            "consent_health_safety": True,
            "consent_whatsapp": True,
            "interests": ["coffee"],
        },
    )
    assert mentor_reg.status_code == 200, mentor_reg.text
    p1 = mentor_reg.json()["person"]["id"]
    p1_passport_token = mentor_reg.json()["passport_token"]

    p2 = _register_person(client, name="Mentee Kept", phone="93112244", nric="654C")
    mentee = db.get(Person, p2)
    assert mentee is not None
    mentee.mentor_id = p1
    db.commit()

    # Attach session enrollment, feedback (awards CB1 qualification), contact log,
    # outbound/inbound messages, and an active action task to p1
    ev = client.post(
        "/api/events",
        headers=auth,
        json={
            "kind": "training",
            "module_code": "CB1",
            "title": "CB1 Deletion Test Session",
            "venue": "Boon Lay CC",
            "starts_at": (datetime.now(timezone.utc) + timedelta(days=2)).isoformat(),
            "ends_at": (
                datetime.now(timezone.utc) + timedelta(days=2, hours=2)
            ).isoformat(),
            "capacity": 10,
        },
    )
    assert ev.status_code == 201, ev.text
    event_id = ev.json()["id"]

    assert (
        client.post(
            f"/api/events/{event_id}/enroll", headers=auth, json={"person_id": p1}
        ).status_code
        == 200
    )
    fb_resp = client.post(
        "/api/passport/feedback",
        headers={"Authorization": f"Bearer {p1_passport_token}"},
        json={
            "module_code": "CB1",
            "event_id": event_id,
            "session_enjoyment": "loved",
            "brewing_confidence": "confident",
            "improvement_priority": "just_right",
            "wants_more_kopi": "yes",
            "wants_to_volunteer": "yes",
            "contact_opt_in_cb2": True,
            "contact_opt_in_community": True,
        },
    )
    assert fb_resp.status_code == 200, fb_resp.text

    assert (
        client.post(
            f"/api/people/{p1}/contacts",
            headers=auth,
            json={
                "channel": "whatsapp",
                "purpose": "cb2_followup",
                "outcome": "reached",
                "notes": "Confirmed interest",
            },
        ).status_code
        == 201
    )

    task_resp = client.post(
        "/api/tasks",
        headers=auth,
        json={
            "workspace": "kopinity",
            "task_type": "feedback_followup",
            "title": "Follow up Delete Target",
            "priority": "high",
            "person_id": p1,
        },
    )
    assert task_resp.status_code == 201, task_resp.text
    task_id = task_resp.json()["id"]

    db.add(
        OutboundMessage(
            person_id=p1,
            event_id=event_id,
            kind="event_invite",
            dedupe_key=f"test:delete:{p1}",
            status="sent",
            to_wa_id="6593112233",
            payload={"body": "hi"},
        )
    )
    inbound = InboundMessage(
        provider_message_id=f"wamid.delete.{p1}",
        person_id=p1,
        from_wa_id="6593112233",
        kind="text",
        text_body="hello",
        provider_timestamp=datetime.now(timezone.utc),
    )
    db.add(inbound)
    db.commit()
    inbound_id = inbound.id

    # Coordinators cannot delete members
    assert client.delete(f"/api/people/{p1}", headers=coord_auth).status_code == 403

    # Missing person returns 404
    assert client.delete("/api/people/999999", headers=auth).status_code == 404

    # ops_admin can delete p1 cleanly
    del_resp = client.delete(f"/api/people/{p1}", headers=auth)
    assert del_resp.status_code == 204, del_resp.text

    # Member and cascaded rows are gone
    assert client.get(f"/api/people/{p1}", headers=auth).status_code == 404
    assert (
        db.scalars(select(Enrollment).where(Enrollment.person_id == p1)).all() == []
    )
    assert (
        db.scalars(select(Qualification).where(Qualification.person_id == p1)).all()
        == []
    )
    assert (
        db.scalars(select(SessionFeedback).where(SessionFeedback.person_id == p1)).all()
        == []
    )
    assert (
        db.scalars(select(ContactLog).where(ContactLog.person_id == p1)).all() == []
    )
    assert (
        db.scalars(select(OutboundMessage).where(OutboundMessage.person_id == p1)).all()
        == []
    )

    # Related mentee, inbound message, and action task are detached / cancelled
    db.expire_all()
    mentee_after = db.get(Person, p2)
    assert mentee_after is not None and mentee_after.mentor_id is None
    inbound_after = db.get(InboundMessage, inbound_id)
    assert inbound_after is not None and inbound_after.person_id is None
    task_after = db.get(ActionTask, task_id)
    assert task_after is not None
    assert task_after.person_id is None
    assert task_after.status == "cancelled"
    assert task_after.active_dedupe_key is None

    # Old passport token for deleted member is rejected
    assert (
        client.get(
            "/api/passport/me",
            headers={"Authorization": f"Bearer {p1_passport_token}"},
        ).status_code
        == 401
    )

    # Audit log recorded the deletion
    del_logs = client.get(
        "/api/admin/audit-logs?entity_type=person&action=person.deleted",
        headers=auth,
    ).json()
    assert any(ev["entity_id"] == p1 for ev in del_logs)

    # data_custodian can also delete p2
    assert client.delete(f"/api/people/{p2}", headers=custodian_auth).status_code == 204
