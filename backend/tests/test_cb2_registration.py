"""Public CB2 self-registration tests (CB1 approval gate, full-slot blocking, dedupe)."""

from __future__ import annotations

from datetime import datetime, timedelta, timezone

from fastapi.testclient import TestClient

SGT = timezone(timedelta(hours=8))


def _register_member(
    client: TestClient,
    *,
    name: str,
    phone: str,
    nric_last4: str,
) -> dict:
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


def _create_event(
    client: TestClient,
    auth: dict[str, str],
    *,
    title: str,
    module_code: str | None = "CB2",
    kind: str = "training",
    days_from_now: int = 30,
    capacity: int = 10,
    venue: str = "BLCC Culinary Studio",
) -> dict:
    # Pick a non-holiday weekday cleanly offset from today in SGT
    base = datetime.now(SGT).replace(hour=9, minute=0, second=0, microsecond=0) + timedelta(
        days=days_from_now
    )
    # Shift if it happens to land on a locked SG holiday
    from app.services.calendar import SG_PUBLIC_HOLIDAYS

    while base.date() in SG_PUBLIC_HOLIDAYS:
        base += timedelta(days=1)

    res = client.post(
        "/api/events",
        json={
            "title": title,
            "kind": kind,
            "module_code": module_code,
            "venue": venue,
            "starts_at": base.isoformat(),
            "ends_at": (base + timedelta(hours=3)).isoformat(),
            "capacity": capacity,
        },
        headers=auth,
    )
    assert res.status_code == 201, res.text
    return res.json()


def _complete_cb1_via_feedback(client: TestClient, passport_token: str) -> None:
    res = client.post(
        "/api/passport/feedback",
        headers={"Authorization": f"Bearer {passport_token}"},
        json={
            "module_code": "CB1",
            "session_enjoyment": "loved",
            "brewing_confidence": "confident",
            "improvement_priority": "just_right",
            "wants_more_kopi": "yes",
            "wants_to_volunteer": "maybe",
            "contact_opt_in_cb2": True,
            "contact_opt_in_community": False,
        },
    )
    assert res.status_code == 200, res.text


def test_cb2_endpoints_require_passport_token(
    client: TestClient, auth, pathway
) -> None:
    cb2 = _create_event(client, auth, title="CB2 Morning Cohort")

    assert client.get("/api/passport/cb2/status").status_code == 401
    assert (
        client.post("/api/passport/cb2/register", json={"event_id": cb2["id"]}).status_code
        == 401
    )

    # Staff token must not be accepted as a member passport token
    assert client.get("/api/passport/cb2/status", headers=auth).status_code == 401
    assert (
        client.post(
            "/api/passport/cb2/register",
            json={"event_id": cb2["id"]},
            headers=auth,
        ).status_code
        == 401
    )


def test_cb2_requires_approved_cb1_strictly(
    client: TestClient, auth, pathway
) -> None:
    cb1 = _create_event(client, auth, title="CB1 Morning", module_code="CB1", days_from_now=10)
    cb2 = _create_event(client, auth, title="CB2 Espresso", module_code="CB2", days_from_now=20)

    reg = _register_member(client, name="Ah Huat", phone="9123 4567", nric_last4="123A")
    person_id = reg["person"]["id"]
    p_headers = {"Authorization": f"Bearer {reg['passport_token']}"}

    # 1. Registered but never completed CB1 -> ineligible + 403 on register
    st1 = client.get("/api/passport/cb2/status", headers=p_headers)
    assert st1.status_code == 200, st1.text
    b1 = st1.json()
    assert b1["eligible"] is False
    assert b1["cb1_completed"] is False
    assert b1["cb1_pending"] is False
    assert b1["eligibility_state"] == "cb1_incomplete"
    assert b1["sessions"] == []

    r1 = client.post(
        "/api/passport/cb2/register",
        json={"event_id": cb2["id"]},
        headers=p_headers,
    )
    assert r1.status_code == 403

    # 2. Attended & passed CB1 (pending trainer approval) -> STILL ineligible!
    assert (
        client.post(
            f"/api/events/{cb1['id']}/enroll",
            json={"person_id": person_id},
            headers=auth,
        ).status_code
        == 200
    )
    assert (
        client.post(
            f"/api/events/{cb1['id']}/attendance",
            json={
                "person_id": person_id,
                "attended": True,
                "assessment_outcome": "pass",
            },
            headers=auth,
        ).status_code
        == 200
    )

    st2 = client.get("/api/passport/cb2/status", headers=p_headers).json()
    assert st2["eligible"] is False
    assert st2["cb1_completed"] is False
    assert st2["cb1_pending"] is True
    assert st2["eligibility_state"] == "cb1_incomplete"
    assert "trainer" in st2["message"].lower()

    r2 = client.post(
        "/api/passport/cb2/register",
        json={"event_id": cb2["id"]},
        headers=p_headers,
    )
    assert r2.status_code == 403
    assert "trainer approval" in r2.json()["detail"].lower()

    # 3. Once staff approves CB1 -> immediately eligible and sees open CB2 sessions
    assert (
        client.post(
            "/api/qualifications/approve",
            json={"person_id": person_id, "module_code": "CB1"},
            headers=auth,
        ).status_code
        == 200
    )
    st3 = client.get("/api/passport/cb2/status", headers=p_headers).json()
    assert st3["eligible"] is True
    assert st3["cb1_completed"] is True
    assert st3["eligibility_state"] == "eligible"
    assert [s["id"] for s in st3["sessions"]] == [cb2["id"]]


def test_cb2_status_lists_only_upcoming_open_or_full_cb2_sessions(
    client: TestClient, auth, pathway
) -> None:
    reg = _register_member(client, name="Mary", phone="9222 1111", nric_last4="222B")
    p_headers = {"Authorization": f"Bearer {reg['passport_token']}"}
    _complete_cb1_via_feedback(client, reg["passport_token"])

    open_cb2 = _create_event(client, auth, title="CB2 Open", module_code="CB2", days_from_now=25)
    draft_cb2 = _create_event(client, auth, title="CB2 Draft", module_code="CB2", days_from_now=26)
    cancelled_cb2 = _create_event(
        client, auth, title="CB2 Cancelled", module_code="CB2", days_from_now=27
    )
    past_cb2 = _create_event(client, auth, title="CB2 Past", module_code="CB2", days_from_now=-5)
    _create_event(client, auth, title="CB3 Ops", module_code="CB3", days_from_now=28)
    _create_event(
        client,
        auth,
        title="Community Brew",
        module_code=None,
        kind="community",
        days_from_now=29,
    )

    assert (
        client.patch(
            f"/api/events/{draft_cb2['id']}",
            json={"status": "draft"},
            headers=auth,
        ).status_code
        == 200
    )
    assert (
        client.patch(
            f"/api/events/{cancelled_cb2['id']}",
            json={"status": "cancelled"},
            headers=auth,
        ).status_code
        == 200
    )

    st = client.get("/api/passport/cb2/status", headers=p_headers).json()
    assert st["eligible"] is True
    assert [s["id"] for s in st["sessions"]] == [open_cb2["id"]]

    # Direct attempts against draft, cancelled, past, or non-CB2 sessions are rejected
    for bad_id in (draft_cb2["id"], cancelled_cb2["id"], past_cb2["id"]):
        assert (
            client.post(
                "/api/passport/cb2/register",
                json={"event_id": bad_id},
                headers=p_headers,
            ).status_code
            == 409
        )


def test_cb2_self_registration_books_seat_blocks_full_session_and_prevents_duplicates(
    client: TestClient, auth, pathway
) -> None:
    cb2_a = _create_event(
        client, auth, title="CB2 Cohort A", module_code="CB2", days_from_now=15, capacity=1
    )
    cb2_b = _create_event(
        client, auth, title="CB2 Cohort B", module_code="CB2", days_from_now=22, capacity=5
    )
    cb3 = _create_event(
        client, auth, title="CB3 Safety", module_code="CB3", days_from_now=25, capacity=10
    )

    reg1 = _register_member(client, name="Siti", phone="9333 1111", nric_last4="333C")
    reg2 = _register_member(client, name="Raj", phone="9444 1111", nric_last4="444D")
    h1 = {"Authorization": f"Bearer {reg1['passport_token']}"}
    h2 = {"Authorization": f"Bearer {reg2['passport_token']}"}

    _complete_cb1_via_feedback(client, reg1["passport_token"])
    _complete_cb1_via_feedback(client, reg2["passport_token"])

    # Non-CB2 event rejected with 422
    assert (
        client.post(
            "/api/passport/cb2/register",
            json={"event_id": cb3["id"]},
            headers=h1,
        ).status_code
        == 422
    )

    # Member 1 takes the single seat on CB2 Cohort A
    res1 = client.post(
        "/api/passport/cb2/register",
        json={"event_id": cb2_a["id"], "notes": "Prefer front table"},
        headers=h1,
    )
    assert res1.status_code == 200, res1.text
    body1 = res1.json()
    assert body1["enrollment"]["status"] == "registered"
    assert body1["enrollment"]["waitlisted"] is False
    assert body1["enrollment"]["event_id"] == cb2_a["id"]

    # Passport reflects CB2 booked immediately
    stamps1 = {s["code"]: s for s in body1["passport"]["stamps"]}
    assert stamps1["CB1"]["status"] == "approved"
    assert stamps1["CB2"]["status"] == "enrolled"
    assert stamps1["CB2"]["upcoming_event"]["id"] == cb2_a["id"]

    # Status now reports already_enrolled; duplicate on same or second CB2 session -> 409
    st1_after = client.get("/api/passport/cb2/status", headers=h1).json()
    assert st1_after["eligible"] is False
    assert st1_after["eligibility_state"] == "already_enrolled"
    assert st1_after["active_enrollment"]["event_id"] == cb2_a["id"]

    assert (
        client.post(
            "/api/passport/cb2/register",
            json={"event_id": cb2_a["id"]},
            headers=h1,
        ).status_code
        == 409
    )
    assert (
        client.post(
            "/api/passport/cb2/register",
            json={"event_id": cb2_b["id"]},
            headers=h1,
        ).status_code
        == 409
    )

    # Member 2 sees Cohort A is full & unavailable; attempting to book it returns 409
    st2 = client.get("/api/passport/cb2/status", headers=h2).json()
    sess_by_id = {s["id"]: s for s in st2["sessions"]}
    assert sess_by_id[cb2_a["id"]]["is_full"] is True
    assert sess_by_id[cb2_a["id"]]["seats_available"] == 0
    assert sess_by_id[cb2_b["id"]]["is_full"] is False
    assert sess_by_id[cb2_b["id"]]["seats_available"] == 5

    blocked_full = client.post(
        "/api/passport/cb2/register",
        json={"event_id": cb2_a["id"]},
        headers=h2,
    )
    assert blocked_full.status_code == 409
    assert "full" in blocked_full.json()["detail"].lower()

    # Member 2 can book the open Cohort B session instead
    res2 = client.post(
        "/api/passport/cb2/register",
        json={"event_id": cb2_b["id"]},
        headers=h2,
    )
    assert res2.status_code == 200, res2.text
    body2 = res2.json()
    assert body2["enrollment"]["status"] == "registered"
    assert body2["enrollment"]["waitlisted"] is False
    assert body2["enrollment"]["event_id"] == cb2_b["id"]

    # Cohort A roster stays strictly at 1 registered member (no waitlisted entry)
    roster_a = client.get(
        f"/api/events/{cb2_a['id']}/enrollments", headers=auth
    ).json()
    assert len(roster_a) == 1
    assert roster_a[0]["person_id"] == reg1["person"]["id"]
    assert roster_a[0]["status"] == "registered"
    assert roster_a[0]["source"] == "self"

    # Cohort B roster has Member 2 with 4 slots left
    roster_b = client.get(
        f"/api/events/{cb2_b['id']}/enrollments", headers=auth
    ).json()
    assert len(roster_b) == 1
    assert roster_b[0]["person_id"] == reg2["person"]["id"]
    assert roster_b[0]["status"] == "registered"
    assert roster_b[0]["source"] == "self"

    # Event A stays full at 1 seat taken; Event B has 4 seats left
    ev_a_after = client.get(f"/api/events/{cb2_a['id']}", headers=auth).json()
    assert ev_a_after["status"] == "full"
    assert ev_a_after["seats_taken"] == 1
    assert ev_a_after["seats_available"] == 0

    ev_b_after = client.get(f"/api/events/{cb2_b['id']}", headers=auth).json()
    assert ev_b_after["status"] == "open"
    assert ev_b_after["seats_taken"] == 1
    assert ev_b_after["seats_available"] == 4


def test_cancelled_member_can_re_register_and_completed_cb2_member_is_blocked(
    client: TestClient, auth, pathway
) -> None:
    cb2 = _create_event(client, auth, title="CB2 Rebook Test", module_code="CB2", days_from_now=18)
    reg = _register_member(client, name="Grace", phone="9555 2222", nric_last4="555E")
    h = {"Authorization": f"Bearer {reg['passport_token']}"}
    _complete_cb1_via_feedback(client, reg["passport_token"])

    first = client.post(
        "/api/passport/cb2/register", json={"event_id": cb2["id"]}, headers=h
    )
    assert first.status_code == 200, first.text
    enr_id = first.json()["enrollment"]["enrollment_id"]

    # Staff cancels enrollment -> member becomes eligible again & can re-book SAME session cleanly
    assert (
        client.patch(
            f"/api/events/{cb2['id']}/enrollments/{enr_id}",
            json={"status": "cancelled"},
            headers=auth,
        ).status_code
        == 200
    )

    st_reopen = client.get("/api/passport/cb2/status", headers=h).json()
    assert st_reopen["eligible"] is True
    assert st_reopen["eligibility_state"] == "eligible"

    rebook = client.post(
        "/api/passport/cb2/register", json={"event_id": cb2["id"]}, headers=h
    )
    assert rebook.status_code == 200, rebook.text
    assert rebook.json()["enrollment"]["enrollment_id"] == enr_id
    assert rebook.json()["enrollment"]["status"] == "registered"

    # Once CB2 is completed via feedback -> status is already_completed & register returns 409
    assert (
        client.post(
            "/api/passport/feedback",
            headers=h,
            json={
                "module_code": "CB2",
                "session_enjoyment": "loved",
                "wants_more_kopi": "yes",
                "wants_to_volunteer": "yes",
                "keen_to_be_contacted": True,
            },
        ).status_code
        == 200
    )

    st_done = client.get("/api/passport/cb2/status", headers=h).json()
    assert st_done["eligible"] is False
    assert st_done["cb2_completed"] is True
    assert st_done["eligibility_state"] == "already_completed"

    blocked = client.post(
        "/api/passport/cb2/register", json={"event_id": cb2["id"]}, headers=h
    )
    assert blocked.status_code == 409


def test_cb2_self_registration_sends_automatic_whatsapp_confirmation(
    client: TestClient, auth, pathway, db, monkeypatch
) -> None:
    from sqlalchemy import select
    from app.models import OutboundMessage, Person
    from app.whatsapp.provider import SendResult, get_fake_provider

    cb2 = _create_event(
        client,
        auth,
        title="CB2: Crema Commander",
        module_code="CB2",
        days_from_now=21,
        venue="BLCC Culinary Studio",
    )

    # 1. English member (even with legacy consent_whatsapp=False) receives EN seat confirmation
    en_res = client.post(
        "/api/register",
        json={
            "preferred_name": "Mei Ling",
            "phone": "9666 1111",
            "nric_last4": "666F",
            "preferred_language": "en",
            "interests": ["coffee"],
            "consent_participation": True,
            "consent_health_safety": True,
            "consent_whatsapp": False,
        },
    )
    assert en_res.status_code == 200, en_res.text
    en_token = en_res.json()["passport_token"]
    _complete_cb1_via_feedback(client, en_token)

    get_fake_provider().clear()
    book_en = client.post(
        "/api/passport/cb2/register",
        json={"event_id": cb2["id"]},
        headers={"Authorization": f"Bearer {en_token}"},
    )
    assert book_en.status_code == 200, book_en.text
    sent_en = get_fake_provider().sent
    assert len(sent_en) == 1
    assert sent_en[0]["to"] == "6596661111"
    en_body = sent_en[0]["text"]["body"]
    assert "Mei Ling" in en_body
    assert "CB2: Crema Commander" in en_body
    assert "has been confirmed" in en_body
    assert "9:00 AM - 12:00 PM" in en_body
    assert "BLCC Culinary Studio" in en_body

    db_msg = db.scalar(
        select(OutboundMessage).where(
            OutboundMessage.person_id == en_res.json()["person"]["id"],
            OutboundMessage.kind == "enrollment_confirmed",
        )
    )
    assert db_msg is not None
    assert db_msg.status == "sent"
    assert db_msg.event_id == cb2["id"]

    # 2. Chinese-preferred member receives ZH seat confirmation
    zh_res = client.post(
        "/api/register",
        json={
            "preferred_name": "Mdm Lim",
            "phone": "9666 2222",
            "nric_last4": "777G",
            "preferred_language": "zh",
            "interests": ["coffee"],
            "consent_participation": True,
            "consent_health_safety": True,
            "consent_whatsapp": True,
        },
    )
    assert zh_res.status_code == 200, zh_res.text
    zh_token = zh_res.json()["passport_token"]
    _complete_cb1_via_feedback(client, zh_token)

    get_fake_provider().clear()
    book_zh = client.post(
        "/api/passport/cb2/register",
        json={"event_id": cb2["id"]},
        headers={"Authorization": f"Bearer {zh_token}"},
    )
    assert book_zh.status_code == 200, book_zh.text
    sent_zh = get_fake_provider().sent
    assert len(sent_zh) == 1
    zh_body = sent_zh[0]["text"]["body"]
    assert "Mdm Lim 您好" in zh_body
    assert "名额已确认" in zh_body
    assert "CB2: Crema Commander" in zh_body
    assert "9:00 AM - 12:00 PM" in zh_body

    # 3. QA/test member does NOT send WhatsApp
    qa_reg = _register_member(client, name="QA User", phone="9666 3333", nric_last4="888H")
    qa_person = db.get(Person, qa_reg["person"]["id"])
    assert qa_person is not None
    qa_person.is_test = True
    db.commit()
    _complete_cb1_via_feedback(client, qa_reg["passport_token"])

    get_fake_provider().clear()
    book_qa = client.post(
        "/api/passport/cb2/register",
        json={"event_id": cb2["id"]},
        headers={"Authorization": f"Bearer {qa_reg['passport_token']}"},
    )
    assert book_qa.status_code == 200, book_qa.text
    assert get_fake_provider().sent == []

    # 4. WhatsApp send failure never breaks the member's booking
    fail_reg = _register_member(client, name="Resilient", phone="9666 4444", nric_last4="999J")
    _complete_cb1_via_feedback(client, fail_reg["passport_token"])
    monkeypatch.setattr(
        get_fake_provider(),
        "send",
        lambda _payload: SendResult(ok=False, error="bridge offline"),
    )
    book_fail = client.post(
        "/api/passport/cb2/register",
        json={"event_id": cb2["id"]},
        headers={"Authorization": f"Bearer {fail_reg['passport_token']}"},
    )
    assert book_fail.status_code == 200, book_fail.text
    assert book_fail.json()["enrollment"]["status"] == "registered"

    failed_msg = db.scalar(
        select(OutboundMessage).where(
            OutboundMessage.person_id == fail_reg["person"]["id"],
            OutboundMessage.kind == "enrollment_confirmed",
        )
    )
    assert failed_msg is not None
    assert failed_msg.status == "failed"
    assert failed_msg.error == "bridge offline"
