"""User-facing Kopinity Passport, 2-minute post-session feedback, and priority queue tests."""

from __future__ import annotations

from datetime import datetime, timedelta, timezone

from fastapi.testclient import TestClient


def _register(
    client: TestClient,
    *,
    name: str = "Ah Huat",
    phone: str = "9123 4567",
    nric_last4: str = "123A",
    whatsapp: bool = True,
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
            "consent_whatsapp": whatsapp,
        },
    )
    assert res.status_code == 200, res.text
    return res.json()


def test_registration_issues_passport_token_and_duplicate_does_not(
    client: TestClient, pathway
) -> None:
    first = _register(client, name="Ah Huat", phone="9123 4567", nric_last4="123A")
    assert first["already_registered"] is False
    assert first["passport_token"]

    # Token unlocks the member's own Passport immediately.
    me = client.get(
        "/api/passport/me",
        headers={"Authorization": f"Bearer {first['passport_token']}"},
    )
    assert me.status_code == 200, me.text
    body = me.json()
    assert body["preferred_name"] == "Ah Huat"
    assert body["core_progress"] == {"completed": 0, "total": 4, "percent": 0}
    assert [s["code"] for s in body["stamps"][:4]] == ["CB1", "CB2", "CB3", "CB4"]
    assert body["stamps"][0]["status"] == "next"

    # Repeat registration must not leak existing record or issue a token.
    second = _register(client, name="Probe", phone="9123 4567", nric_last4="999Z")
    assert second["already_registered"] is True
    assert second["person"] is None
    assert second["passport_token"] is None


def test_passport_token_cannot_access_staff_endpoints(
    client: TestClient, pathway
) -> None:
    reg = _register(client, name="Mary", phone="9222 3333", nric_last4="456B")
    headers = {"Authorization": f"Bearer {reg['passport_token']}"}

    assert client.get("/api/people", headers=headers).status_code == 401
    assert client.get("/api/feedback", headers=headers).status_code == 401


def test_passport_lookup_requires_matching_phone_and_nric(
    client: TestClient, pathway
) -> None:
    _register(client, name="Siti", phone="9333 4444", nric_last4="789C")

    ok = client.post(
        "/api/passport/lookup",
        json={"phone": "+65 9333 4444", "nric_last4": "789c"},
    )
    assert ok.status_code == 200, ok.text
    assert ok.json()["passport"]["preferred_name"] == "Siti"
    assert ok.json()["passport_token"]

    # Last 3 characters of NRIC (e.g. "89C" for "789C") also unlocks cleanly.
    ok_last3 = client.post(
        "/api/passport/lookup",
        json={"phone": "9333 4444", "nric_last4": "89c"},
    )
    assert ok_last3.status_code == 200, ok_last3.text
    assert ok_last3.json()["passport"]["preferred_name"] == "Siti"

    wrong_nric = client.post(
        "/api/passport/lookup",
        json={"phone": "9333 4444", "nric_last4": "000Z"},
    )
    missing_phone = client.post(
        "/api/passport/lookup",
        json={"phone": "9888 9999", "nric_last4": "789C"},
    )
    assert wrong_nric.status_code == 401
    # Unregistered phone returns 404 so the UI routes them straight to registration.
    assert missing_phone.status_code == 404


def test_passport_progress_board_tracks_enrolment_attendance_and_approval(
    client: TestClient, auth, pathway
) -> None:
    reg = _register(client, name="Raj", phone="9444 5555", nric_last4="321D")
    person_id = reg["person"]["id"]
    p_headers = {"Authorization": f"Bearer {reg['passport_token']}"}

    # Schedule a future CB1 session (non-holiday Monday in 2027)
    start = datetime(2027, 3, 1, 9, 0, tzinfo=timezone(timedelta(hours=8)))
    end = start + timedelta(hours=3)
    ev_res = client.post(
        "/api/events",
        json={
            "title": "CB1 Morning Brew",
            "kind": "training",
            "module_code": "CB1",
            "venue": "BLCC Culinary Studio",
            "starts_at": start.isoformat(),
            "ends_at": end.isoformat(),
            "capacity": 10,
        },
        headers=auth,
    )
    assert ev_res.status_code == 201, ev_res.text
    event_id = ev_res.json()["id"]

    # Public non-PII event metadata works for QR feedback links
    pub_ev = client.get(f"/api/passport/events/{event_id}")
    assert pub_ev.status_code == 200, pub_ev.text
    assert pub_ev.json()["module_code"] == "CB1"
    assert pub_ev.json()["next_module_code"] == "CB2"

    # Enrol Raj -> CB1 stamp becomes "enrolled"
    assert (
        client.post(
            f"/api/events/{event_id}/enroll",
            json={"person_id": person_id},
            headers=auth,
        ).status_code
        == 200
    )
    stamps = {
        s["code"]: s
        for s in client.get("/api/passport/me", headers=p_headers).json()["stamps"]
    }
    assert stamps["CB1"]["status"] == "enrolled"
    assert stamps["CB1"]["upcoming_event"]["id"] == event_id

    # Mark attended -> CB1 becomes "pending_approval" (human must still approve!)
    assert (
        client.post(
            f"/api/events/{event_id}/attendance",
            json={
                "person_id": person_id,
                "attended": True,
                "assessment_outcome": "pass",
            },
            headers=auth,
        ).status_code
        == 200
    )
    passport_pending = client.get("/api/passport/me", headers=p_headers).json()
    stamps_pending = {s["code"]: s for s in passport_pending["stamps"]}
    assert stamps_pending["CB1"]["status"] == "pending_approval"
    assert passport_pending["core_progress"]["completed"] == 0

    # Staff approves CB1 -> CB1 becomes "approved", progress 1/4, CB2 becomes "next"
    assert (
        client.post(
            "/api/qualifications/approve",
            json={"person_id": person_id, "module_code": "CB1"},
            headers=auth,
        ).status_code
        == 200
    )
    passport_done = client.get("/api/passport/me", headers=p_headers).json()
    stamps_done = {s["code"]: s for s in passport_done["stamps"]}
    assert stamps_done["CB1"]["status"] == "approved"
    assert stamps_done["CB2"]["status"] == "next"
    assert passport_done["core_progress"] == {"completed": 1, "total": 4, "percent": 25}


def test_post_session_feedback_priority_queue_puts_keen_above_non_keen(
    client: TestClient, auth, pathway
) -> None:
    # 1. Not-keen submits FIRST (earlier timestamp)
    _register(client, name="NotKeen Early", phone="9111 0001", nric_last4="111A")
    fb1 = client.post(
        "/api/passport/feedback",
        json={
            "phone": "9111 0001",
            "nric_last4": "111A",
            "module_code": "CB1",
            "session_enjoyment": "good",
            "wants_more_kopi": "no",
            "wants_to_volunteer": "no",
            "keen_to_be_contacted": False,
            "comments": "Fun workshop, just trying it out.",
        },
    )
    assert fb1.status_code == 200, fb1.text
    assert fb1.json()["feedback"]["next_module_code"] == "CB2"

    # 2. Unsubmitted registrant (standard)
    _register(client, name="NoFeedback Yet", phone="9111 0002", nric_last4="222B")

    # 3. Keen + maybe volunteer submits SECOND
    reg_keen_maybe = _register(
        client, name="Keen MaybeVol", phone="9111 0003", nric_last4="333C"
    )
    fb3 = client.post(
        "/api/passport/feedback",
        headers={"Authorization": f"Bearer {reg_keen_maybe['passport_token']}"},
        json={
            "module_code": "CB1",
            "session_enjoyment": "loved",
            "wants_more_kopi": "yes",
            "wants_to_volunteer": "maybe",
            "keen_to_be_contacted": True,
        },
    )
    assert fb3.status_code == 200, fb3.text

    # 4. Keen + yes volunteer submits THIRD — should still outrank non-keen (and rank top!)
    _register(client, name="Keen SuperVol", phone="9111 0004", nric_last4="444D")
    fb4 = client.post(
        "/api/passport/feedback",
        json={
            "phone": "9111 0004",
            "nric_last4": "444D",
            "module_code": "CB1",
            "session_enjoyment": "loved",
            "wants_more_kopi": "yes",
            "wants_to_volunteer": "yes",
            "keen_to_be_contacted": True,
            "comments": "Super flexible mornings work great!",
        },
    )
    assert fb4.status_code == 200, fb4.text

    # Staff feedback priority queue: ALL keen respondents MUST come before NotKeen Early!
    queue = client.get("/api/feedback?module_code=CB1", headers=auth)
    assert queue.status_code == 200, queue.text
    data = queue.json()
    assert data["summary"]["total_responses"] == 3
    assert data["summary"]["keen_count"] == 2
    assert data["summary"]["not_keen_count"] == 1
    assert data["summary"]["volunteer_yes"] == 1

    ordered_names = [i["preferred_name"] for i in data["items"]]
    assert ordered_names == ["Keen SuperVol", "Keen MaybeVol", "NotKeen Early"]
    assert [i["priority_group"] for i in data["items"]] == [
        "keen",
        "keen",
        "not_keen",
    ]

    # Staff people list with sort=priority: Keen -> Standard -> Declined (pushed below!)
    people_res = client.get("/api/people?sort=priority", headers=auth)
    assert people_res.status_code == 200, people_res.text
    people_names = [p["preferred_name"] for p in people_res.json()]
    assert people_names == [
        "Keen SuperVol",
        "Keen MaybeVol",
        "NoFeedback Yet",
        "NotKeen Early",
    ]
    assert people_res.json()[0]["feedback_summary"]["keen_target_module"] == "CB2"
    assert people_res.json()[-1]["feedback_summary"]["priority_tier"] == "declined"


def test_feedback_supports_cb2_and_updating_mind_upgrades_priority(
    client: TestClient, auth, pathway
) -> None:
    reg = _register(client, name="Grace", phone="9555 6666", nric_last4="555E")
    p_headers = {"Authorization": f"Bearer {reg['passport_token']}"}

    # Initially says not right now after CB2
    first = client.post(
        "/api/passport/feedback",
        headers=p_headers,
        json={
            "module_code": "CB2",
            "session_enjoyment": "good",
            "wants_more_kopi": "maybe",
            "wants_to_volunteer": "no",
            "keen_to_be_contacted": False,
        },
    )
    assert first.status_code == 200, first.text
    assert first.json()["feedback"]["next_module_code"] == "CB3"

    # Changes mind and taps "I'm keen — contact me!" -> upserts cleanly into priority
    updated = client.post(
        "/api/passport/feedback",
        headers=p_headers,
        json={
            "module_code": "CB2",
            "session_enjoyment": "loved",
            "wants_more_kopi": "yes",
            "wants_to_volunteer": "yes",
            "keen_to_be_contacted": True,
        },
    )
    assert updated.status_code == 200, updated.text

    queue = client.get("/api/feedback?module_code=CB2", headers=auth).json()
    assert len(queue["items"]) == 1
    assert queue["items"][0]["keen_to_be_contacted"] is True
    assert queue["items"][0]["priority_group"] == "keen"

    passport = client.get("/api/passport/me", headers=p_headers).json()
    assert passport["priority_status"]["keen_for_next"] is True
    assert passport["priority_status"]["target_module"] == "CB3"
    cb2_stamp = next(s for s in passport["stamps"] if s["code"] == "CB2")
    assert cb2_stamp["feedback_submitted"] is True
    assert cb2_stamp["feedback_keen"] is True
