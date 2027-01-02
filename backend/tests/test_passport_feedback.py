"""User-facing Kopinity Passport, CB1 brief feedback, opt-ins, deduplication & analytics tests."""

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
    **extra,
) -> dict:
    payload = {
        "preferred_name": name,
        "phone": phone,
        "nric_last4": nric_last4,
        "interests": ["coffee"],
        "consent_participation": True,
        "consent_health_safety": True,
        "consent_whatsapp": whatsapp,
        **extra,
    }
    res = client.post("/api/register", json=payload)
    assert res.status_code == 200, res.text
    return res.json()


def test_registration_issues_passport_token_and_duplicate_does_not(
    client: TestClient, pathway
) -> None:
    first = _register(client, name="Ah Huat", phone="9123 4567", nric_last4="123A")
    assert first["already_registered"] is False
    assert first["passport_token"]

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
    assert client.get("/api/feedback/analytics", headers=headers).status_code == 401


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

    # Short 3-character NRIC suffix is rejected (full 4 chars required).
    short_nric = client.post(
        "/api/passport/lookup",
        json={"phone": "9333 4444", "nric_last4": "89c"},
    )
    assert short_nric.status_code == 422

    # Wrong NRIC and unregistered phone return identical 401 + message (no phone oracle).
    wrong_nric = client.post(
        "/api/passport/lookup",
        json={"phone": "9333 4444", "nric_last4": "000Z"},
    )
    missing_phone = client.post(
        "/api/passport/lookup",
        json={"phone": "9888 9999", "nric_last4": "789C"},
    )
    assert wrong_nric.status_code == 401
    assert missing_phone.status_code == 401
    assert wrong_nric.json()["detail"] == missing_phone.json()["detail"]


def test_passport_progress_board_tracks_enrolment_attendance_and_approval(
    client: TestClient, auth, pathway
) -> None:
    reg = _register(client, name="Raj", phone="9444 5555", nric_last4="321D")
    person_id = reg["person"]["id"]
    p_headers = {"Authorization": f"Bearer {reg['passport_token']}"}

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

    pub_ev = client.get(f"/api/passport/events/{event_id}")
    assert pub_ev.status_code == 200, pub_ev.text
    assert pub_ev.json()["module_code"] == "CB1"
    assert pub_ev.json()["next_module_code"] == "CB2"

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


def test_cb1_feedback_validation_deduplication_opt_ins_and_session_metadata(
    client: TestClient, auth, pathway
) -> None:
    reg = _register(
        client,
        name="Ah Huat",
        phone="9111 2222",
        nric_last4="123A",
        first_awareness_source="poster_flyer",
        utm_source="qr_blcc_standee",
        utm_medium="qr",
        utm_campaign="cb1_dec",
        utm_content="counter",
    )
    person_id = reg["person"]["id"]
    p_headers = {"Authorization": f"Bearer {reg['passport_token']}"}

    # Schedule & enrol in CB1 so session metadata auto-populates
    start = datetime(2027, 3, 8, 9, 0, tzinfo=timezone(timedelta(hours=8)))
    end = start + timedelta(hours=3)
    ev = client.post(
        "/api/events",
        json={
            "title": "CB1 Cohort 1",
            "kind": "training",
            "module_code": "CB1",
            "venue": "BLCC Culinary Studio",
            "starts_at": start.isoformat(),
            "ends_at": end.isoformat(),
            "capacity": 10,
        },
        headers=auth,
    ).json()
    client.post(
        f"/api/events/{ev['id']}/enroll",
        json={"person_id": person_id},
        headers=auth,
    )

    # CB1 requires Q2 (brewing_confidence) and Q3 (improvement_priority)
    missing_q2 = client.post(
        "/api/passport/feedback",
        headers=p_headers,
        json={
            "module_code": "CB1",
            "session_enjoyment": "loved",
            "improvement_priority": "more_hands_on",
            "wants_more_kopi": "yes",
            "wants_to_volunteer": "maybe",
        },
    )
    assert missing_q2.status_code == 422

    # Valid CB1 submission with conditional "something_else" and optional comment omitted
    res = client.post(
        "/api/passport/feedback",
        headers=p_headers,
        json={
            "module_code": "CB1",
            "session_enjoyment": "loved",
            "brewing_confidence": "getting_there",
            "improvement_priority": "something_else",
            "improvement_other": "More practice pulling teh",
            "wants_more_kopi": "yes",
            "wants_to_volunteer": "maybe",
            "decision_source": "onepa",
        },
    )
    assert res.status_code == 200, res.text
    fb = res.json()["feedback"]
    assert fb["event_id"] == ev["id"]
    assert fb["trainer_id"] is not None
    assert fb["session_date"] is not None
    assert fb["brewing_confidence"] == "getting_there"
    assert fb["improvement_priority"] == "something_else"
    assert fb["improvement_other"] == "More practice pulling teh"
    assert fb["decision_source"] == "onepa"
    assert fb["comments"] is None
    assert fb["contact_opt_in_cb2"] is None
    assert fb["contact_opt_in_community"] is None
    assert fb["keen_to_be_contacted"] is False

    # Deduplication: second submission for CB1 is refused with 409 Conflict
    dup = client.post(
        "/api/passport/feedback",
        headers=p_headers,
        json={
            "module_code": "CB1",
            "session_enjoyment": "good",
            "brewing_confidence": "confident",
            "improvement_priority": "just_right",
            "wants_more_kopi": "no",
            "wants_to_volunteer": "no",
        },
    )
    assert dup.status_code == 409

    # Separate contact opt-ins captured at acknowledgement (CB2 = True, Community = False)
    opt = client.patch(
        f"/api/passport/feedback/{fb['id']}/opt-ins",
        headers=p_headers,
        json={"contact_opt_in_cb2": True, "contact_opt_in_community": False},
    )
    assert opt.status_code == 200, opt.text
    opt_fb = opt.json()["feedback"]
    assert opt_fb["contact_opt_in_cb2"] is True
    assert opt_fb["contact_opt_in_community"] is False
    assert opt_fb["keen_to_be_contacted"] is True

    # Cross-member guard: another participant cannot alter Ah Huat's opt-ins
    other = _register(client, name="Other", phone="9777 8888", nric_last4="999Z")
    forbidden = client.patch(
        f"/api/passport/feedback/{fb['id']}/opt-ins",
        headers={"Authorization": f"Bearer {other['passport_token']}"},
        json={"contact_opt_in_cb2": False},
    )
    assert forbidden.status_code == 404


def test_conditional_q6_reuses_registration_source_and_unknown_distinct_from_blank(
    client: TestClient, auth, pathway
) -> None:
    # Person 1 answered decision_source at registration -> Passport flags it, Q6 skipped & reused
    reg1 = _register(
        client,
        name="RegSource",
        phone="9101 0001",
        nric_last4="101A",
        decision_source="aac_rn_cc",
        utm_source="whatsapp_blast",
    )
    p1_headers = {"Authorization": f"Bearer {reg1['passport_token']}"}
    me1 = client.get("/api/passport/me", headers=p1_headers).json()
    assert me1["registration_decision_source"] == "aac_rn_cc"

    fb1 = client.post(
        "/api/passport/feedback",
        headers=p1_headers,
        json={
            "module_code": "CB1",
            "session_enjoyment": "loved",
            "brewing_confidence": "confident",
            "improvement_priority": "just_right",
            "wants_more_kopi": "no",
            "wants_to_volunteer": "no",
            "decision_source": None,
        },
    ).json()["feedback"]
    assert fb1["decision_source"] == "aac_rn_cc"

    # Person 2 explicitly picks "Can't quite remember!" ("unknown")
    reg2 = _register(client, name="UnknownSrc", phone="9101 0002", nric_last4="102B")
    fb2 = client.post(
        "/api/passport/feedback",
        headers={"Authorization": f"Bearer {reg2['passport_token']}"},
        json={
            "module_code": "CB1",
            "session_enjoyment": "good",
            "brewing_confidence": "getting_there",
            "improvement_priority": "slower_pace",
            "wants_more_kopi": "maybe",
            "wants_to_volunteer": "no",
            "decision_source": "unknown",
        },
    ).json()["feedback"]
    assert fb2["decision_source"] == "unknown"

    # Person 3 skips Q6 completely (blank / None)
    reg3 = _register(client, name="BlankSrc", phone="9101 0003", nric_last4="103C")
    fb3 = client.post(
        "/api/passport/feedback",
        headers={"Authorization": f"Bearer {reg3['passport_token']}"},
        json={
            "module_code": "CB1",
            "session_enjoyment": "okay",
            "brewing_confidence": "needs_guidance",
            "improvement_priority": "more_tips",
            "wants_more_kopi": "no",
            "wants_to_volunteer": "no",
            "decision_source": None,
        },
    ).json()["feedback"]
    assert fb3["decision_source"] is None

    # Verify analytics keeps known, unknown, and blank strictly separate
    analytics = client.get("/api/feedback/analytics", headers=auth).json()
    assert analytics["attribution_known_count"] == 1
    assert analytics["attribution_unknown_count"] == 1
    assert analytics["attribution_blank_count"] == 1
    assert analytics["attribution_coverage_pct"] == 33.3
    # Observed UTM stored separately from self-reported decision_source
    assert analytics["observed_utm_channels"] == {"whatsapp_blast": 1}
    assert analytics["feedback_completion_pct"] is None  # 0 attendees -> no div by zero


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
            "brewing_confidence": "confident",
            "improvement_priority": "just_right",
            "wants_more_kopi": "no",
            "wants_to_volunteer": "no",
            "contact_opt_in_cb2": False,
            "contact_opt_in_community": False,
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
            "brewing_confidence": "getting_there",
            "improvement_priority": "more_hands_on",
            "wants_more_kopi": "yes",
            "wants_to_volunteer": "maybe",
            "contact_opt_in_cb2": True,
            "contact_opt_in_community": False,
        },
    )
    assert fb3.status_code == 200, fb3.text

    # 4. Keen + yes volunteer submits THIRD — should still rank #1 above non-keen!
    _register(client, name="Keen SuperVol", phone="9111 0004", nric_last4="444D")
    fb4 = client.post(
        "/api/passport/feedback",
        json={
            "phone": "9111 0004",
            "nric_last4": "444D",
            "module_code": "CB1",
            "session_enjoyment": "loved",
            "brewing_confidence": "confident",
            "improvement_priority": "more_hands_on",
            "wants_more_kopi": "yes",
            "wants_to_volunteer": "yes",
            "contact_opt_in_cb2": True,
            "contact_opt_in_community": True,
            "decision_source": "friend_family",
            "comments": "Super flexible mornings work great!",
        },
    )
    assert fb4.status_code == 200, fb4.text

    queue = client.get("/api/feedback?module_code=CB1", headers=auth)
    assert queue.status_code == 200, queue.text
    data = queue.json()
    assert data["summary"]["total_responses"] == 3
    assert data["summary"]["keen_count"] == 2
    assert data["summary"]["not_keen_count"] == 1
    assert data["summary"]["cb2_opt_in_count"] == 2
    assert data["summary"]["community_opt_in_count"] == 1

    ordered_names = [i["preferred_name"] for i in data["items"]]
    assert ordered_names == ["Keen SuperVol", "Keen MaybeVol", "NotKeen Early"]
    assert [i["priority_group"] for i in data["items"]] == [
        "keen",
        "keen",
        "not_keen",
    ]

    people_res = client.get("/api/people?sort=priority", headers=auth)
    assert people_res.status_code == 200, people_res.text
    people_names = [p["preferred_name"] for p in people_res.json()]
    assert people_names == [
        "Keen SuperVol",
        "Keen MaybeVol",
        "NoFeedback Yet",
        "NotKeen Early",
    ]

    # Analytics ranked improvements: more_hands_on (2) ahead of just_right (1)
    analytics = client.get("/api/feedback/analytics", headers=auth).json()
    assert analytics["ranked_improvements"][0]["code"] == "more_hands_on"
    assert analytics["ranked_improvements"][0]["count"] == 2
    assert analytics["cb2_contact_opt_ins"] == 2
    assert analytics["community_contact_opt_ins"] == 1


def test_feedback_supports_cb2_and_opt_in_update_upgrades_priority(
    client: TestClient, auth, pathway
) -> None:
    reg = _register(client, name="Grace", phone="9555 6666", nric_last4="555E")
    p_headers = {"Authorization": f"Bearer {reg['passport_token']}"}

    first = client.post(
        "/api/passport/feedback",
        headers=p_headers,
        json={
            "module_code": "CB2",
            "session_enjoyment": "good",
            "wants_more_kopi": "maybe",
            "wants_to_volunteer": "maybe",
            "keen_to_be_contacted": False,
        },
    )
    assert first.status_code == 200, first.text
    fb_id = first.json()["feedback"]["id"]
    assert first.json()["feedback"]["next_module_code"] == "CB3"

    # Opt in via PATCH /opt-ins -> upgrades cleanly into priority without duplicating
    updated = client.patch(
        f"/api/passport/feedback/{fb_id}/opt-ins",
        headers=p_headers,
        json={"contact_opt_in_cb2": True, "contact_opt_in_community": True},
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
    assert cb2_stamp["status"] == "approved"
    assert passport["core_progress"] == {"completed": 1, "total": 4, "percent": 25}


def test_session_feedback_auto_awards_stamp_on_passport_and_admin_views(
    client: TestClient, auth, pathway
) -> None:
    """Completing end-of-class QR feedback awards the module stamp immediately."""
    reg = _register(client, name="Sharon", phone="9459 3355", nric_last4="355A")
    person_id = reg["person"]["id"]
    p_headers = {"Authorization": f"Bearer {reg['passport_token']}"}

    # Before feedback: 0 stamps, CB1 is up next, tier is Registered
    before = client.get("/api/passport/me", headers=p_headers).json()
    assert before["core_progress"] == {"completed": 0, "total": 4, "percent": 0}
    assert before["tier"]["tier_label"] == "Registered"
    assert before["tier"]["core_completed"] == []
    assert before["tier"]["next_module"] == "CB1"

    # Submit CB1 feedback
    res = client.post(
        "/api/passport/feedback",
        headers=p_headers,
        json={
            "module_code": "CB1",
            "session_enjoyment": "good",
            "brewing_confidence": "confident",
            "improvement_priority": "more_hands_on",
            "wants_more_kopi": "yes",
            "wants_to_volunteer": "maybe",
        },
    )
    assert res.status_code == 200, res.text

    # Passport immediately shows CB1 Stamped & Approved, 25% progress, CB2 Up Next
    after = client.get("/api/passport/me", headers=p_headers).json()
    assert after["core_progress"] == {"completed": 1, "total": 4, "percent": 25}
    assert after["tier"]["core_completed"] == ["CB1"]
    assert after["tier"]["tier_label"] == "In training (1 of 4)"
    assert after["tier"]["next_module"] == "CB2"
    stamps = {s["code"]: s for s in after["stamps"]}
    assert stamps["CB1"]["status"] == "approved"
    assert stamps["CB1"]["approved_at"] is not None
    assert stamps["CB2"]["status"] == "next"

    # Admin People & Pipeline immediately reflect CB1 verified (not pending approval)
    person_admin = client.get(f"/api/people/{person_id}", headers=auth).json()
    assert person_admin["tier"]["core_completed"] == ["CB1"]
    assert person_admin["tier"]["pending_approval"] == []
    assert person_admin["tier"]["tier_label"] == "In training (1 of 4)"

    pipeline = client.get("/api/people-summary/pipeline", headers=auth).json()
    assert pipeline["by_module"]["CB1"] == 1
    assert client.get("/api/qualifications/pending", headers=auth).json() == []


def test_feedback_promotes_existing_pending_qualification_and_ignores_community(
    client: TestClient, auth, pathway
) -> None:
    reg = _register(client, name="Catherine", phone="9752 0028", nric_last4="028B")
    person_id = reg["person"]["id"]
    p_headers = {"Authorization": f"Bearer {reg['passport_token']}"}

    # Create pending_approval via attendance first
    start = datetime(2027, 4, 5, 9, 0, tzinfo=timezone(timedelta(hours=8)))
    ev = client.post(
        "/api/events",
        json={
            "title": "CB1 Class",
            "kind": "training",
            "module_code": "CB1",
            "venue": "BLCC Culinary Studio",
            "starts_at": start.isoformat(),
            "ends_at": (start + timedelta(hours=3)).isoformat(),
            "capacity": 10,
        },
        headers=auth,
    ).json()
    client.post(
        f"/api/events/{ev['id']}/enroll",
        json={"person_id": person_id},
        headers=auth,
    )
    client.post(
        f"/api/events/{ev['id']}/attendance",
        json={"person_id": person_id, "attended": True, "assessment_outcome": "pass"},
        headers=auth,
    )
    assert len(client.get("/api/qualifications/pending", headers=auth).json()) == 1

    # Submitting CB1 feedback promotes pending_approval -> approved cleanly
    res = client.post(
        "/api/passport/feedback",
        headers=p_headers,
        json={
            "module_code": "CB1",
            "session_enjoyment": "loved",
            "brewing_confidence": "confident",
            "improvement_priority": "just_right",
            "wants_more_kopi": "yes",
            "wants_to_volunteer": "yes",
        },
    )
    assert res.status_code == 200, res.text
    assert client.get("/api/qualifications/pending", headers=auth).json() == []
    admin_person = client.get(f"/api/people/{person_id}", headers=auth).json()
    assert admin_person["tier"]["core_completed"] == ["CB1"]

    # COMMUNITY feedback succeeds without creating any bogus module qualification
    comm = client.post(
        "/api/passport/feedback",
        headers=p_headers,
        json={
            "module_code": "COMMUNITY",
            "session_enjoyment": "loved",
            "wants_more_kopi": "yes",
            "wants_to_volunteer": "yes",
            "keen_to_be_contacted": True,
        },
    )
    assert comm.status_code == 200, comm.text
    assert client.get(f"/api/people/{person_id}", headers=auth).json()["tier"][
        "core_completed"
    ] == ["CB1"]


def test_inline_opt_ins_on_initial_submit_tailor_priority_banner(
    client: TestClient, pathway
) -> None:
    """Submitting CB2 / Community opt-ins inline sets keen status and exact banner."""
    cases = [
        ("9601 0001", "601A", True, True, "both CB2 details and Kopinity community volunteering"),
        ("9601 0002", "602B", True, False, "CB2 (Espresso Techniques) details"),
        ("9601 0003", "603C", False, True, "help your community with Kopinity"),
        ("9601 0004", "604D", False, False, "Every great community starts somewhere"),
    ]
    for phone, nric, cb2_opt, comm_opt, expected_phrase in cases:
        reg = _register(client, name=f"User {nric}", phone=phone, nric_last4=nric)
        res = client.post(
            "/api/passport/feedback",
            headers={"Authorization": f"Bearer {reg['passport_token']}"},
            json={
                "module_code": "CB1",
                "session_enjoyment": "loved",
                "brewing_confidence": "confident",
                "improvement_priority": "just_right",
                "wants_more_kopi": "yes" if cb2_opt else "maybe",
                "wants_to_volunteer": "yes" if comm_opt else "maybe",
                "contact_opt_in_cb2": cb2_opt,
                "contact_opt_in_community": comm_opt,
            },
        )
        assert res.status_code == 200, res.text
        body = res.json()
        assert body["feedback"]["contact_opt_in_cb2"] is cb2_opt
        assert body["feedback"]["contact_opt_in_community"] is comm_opt
        assert body["feedback"]["keen_to_be_contacted"] is (cb2_opt or comm_opt)
        assert expected_phrase in body["priority_banner"]


def test_cb2_crema_commander_feedback_persists_extra_responses_and_awards_stamp(
    client: TestClient, auth: dict[str, str], pathway
) -> None:
    """CB2 Crema Commander feedback (Q1–Q7) validates choices, stores extra_responses, and awards CB2."""
    reg = _register(client, name="Crema Tester", phone="9602 1111", nric_last4="621A")
    headers = {"Authorization": f"Bearer {reg['passport_token']}"}
    person_id = reg["person"]["id"]

    # Reject >2 skills in Q3
    bad_skills = client.post(
        "/api/passport/feedback",
        headers=headers,
        json={
            "module_code": "CB2",
            "session_enjoyment": "loved",
            "brewing_confidence": "confident",
            "improvement_priority": "more_hands_on",
            "wants_more_kopi": "yes",
            "wants_to_volunteer": "yes",
            "keen_to_be_contacted": True,
            "extra_responses": {
                "cb2_skills_to_improve": [
                    "grinder_dialling",
                    "dosing_tamping",
                    "pulling_espresso",
                ],
                "cb2_counter_readiness": "excited_cant_wait",
                "cb2_cb3_readiness": ["can_already"],
            },
        },
    )
    assert bad_skills.status_code == 422

    # Reject invalid Q5 counter readiness
    bad_counter = client.post(
        "/api/passport/feedback",
        headers=headers,
        json={
            "module_code": "CB2",
            "session_enjoyment": "loved",
            "brewing_confidence": "confident",
            "improvement_priority": "more_hands_on",
            "wants_more_kopi": "yes",
            "wants_to_volunteer": "yes",
            "keen_to_be_contacted": True,
            "extra_responses": {
                "cb2_skills_to_improve": ["pulling_espresso"],
                "cb2_counter_readiness": "bogus_choice",
                "cb2_cb3_readiness": ["can_already"],
            },
        },
    )
    assert bad_counter.status_code == 422

    # Reject empty Q6 selection
    bad_cb3 = client.post(
        "/api/passport/feedback",
        headers=headers,
        json={
            "module_code": "CB2",
            "session_enjoyment": "loved",
            "brewing_confidence": "confident",
            "improvement_priority": "more_hands_on",
            "wants_more_kopi": "yes",
            "wants_to_volunteer": "yes",
            "keen_to_be_contacted": True,
            "extra_responses": {
                "cb2_skills_to_improve": ["pulling_espresso"],
                "cb2_counter_readiness": "confident_with_team",
                "cb2_cb3_readiness": [],
            },
        },
    )
    assert bad_cb3.status_code == 422

    # Valid CB2 submission with 2 skills in Q3 and both options in Q6
    ok = client.post(
        "/api/passport/feedback",
        headers=headers,
        json={
            "module_code": "CB2",
            "session_enjoyment": "loved",
            "brewing_confidence": "getting_there",
            "improvement_priority": "more_hands_on",
            "wants_more_kopi": "yes",
            "wants_to_volunteer": "yes",
            "contact_opt_in_community": True,
            "keen_to_be_contacted": True,
            "comments": "Pulled my first golden crema shot!",
            "extra_responses": {
                "cb2_skills_to_improve": ["grinder_dialling", "pulling_espresso"],
                "cb2_counter_readiness": "confident_with_team",
                "cb2_cb3_readiness": ["can_already", "need_practice"],
            },
        },
    )
    assert ok.status_code == 200, ok.text
    fb = ok.json()["feedback"]
    assert fb["module_code"] == "CB2"
    assert fb["next_module_code"] == "CB3"
    assert fb["brewing_confidence"] == "getting_there"
    assert fb["improvement_priority"] == "more_hands_on"
    assert fb["extra_responses"] == {
        "cb2_skills_to_improve": ["grinder_dialling", "pulling_espresso"],
        "cb2_counter_readiness": "confident_with_team",
        "cb2_cb3_readiness": ["can_already", "need_practice"],
    }

    # Stamp awarded immediately on Passport and Admin
    admin_person = client.get(f"/api/people/{person_id}", headers=auth).json()
    assert "CB2" in admin_person["tier"]["core_completed"]

    # Exposed in /api/feedback admin queue
    queue = client.get("/api/feedback", params={"module_code": "CB2"}, headers=auth).json()
    assert len(queue["items"]) == 1
    assert queue["items"][0]["extra_responses"] == fb["extra_responses"]

    # Duplicate blocked with 409
    dup = client.post(
        "/api/passport/feedback",
        headers=headers,
        json={
            "module_code": "CB2",
            "session_enjoyment": "good",
            "brewing_confidence": "confident",
            "improvement_priority": "just_right",
            "wants_more_kopi": "yes",
            "wants_to_volunteer": "yes",
            "extra_responses": {
                "cb2_skills_to_improve": ["next_challenge"],
                "cb2_counter_readiness": "excited_cant_wait",
                "cb2_cb3_readiness": ["can_already"],
            },
        },
    )
    assert dup.status_code == 409
