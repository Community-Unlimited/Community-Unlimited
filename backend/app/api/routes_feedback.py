"""Staff-facing post-session feedback & priority contact queue routes.

Guarantees that respondents who selected "I'm keen — contact me!" appear at the
top of the contact list (e.g. for CB2), while respondents who did not opt in
are pushed below every keen respondent.
"""

from __future__ import annotations

from fastapi import APIRouter, Depends, Query
from sqlalchemy import select
from sqlalchemy.orm import selectinload

from app.deps import CurrentStaff, DbSession, PII_READ_ROLES, require_roles
from app.models import Person, ScheduledEvent, SessionFeedback, StaffUser
from app.schemas import (
    CB1AnalyticsOut,
    FeedbackModuleCountOut,
    FeedbackQueueItemOut,
    FeedbackQueueResponse,
    FeedbackQueueSummaryOut,
    TierOut,
)
from app.services.feedback import (
    build_cb1_analytics,
    feedback_priority_sort_key,
    format_member_code,
)
from app.services.qualification import evaluate_tier

router = APIRouter(prefix="/api/feedback", tags=["feedback"])


def _has_whatsapp_consent(person: Person) -> bool:
    return any(
        c.consent_type == "whatsapp_messaging" and c.granted for c in person.consents
    )


@router.get("", response_model=FeedbackQueueResponse)
def list_feedback_queue(
    db: DbSession,
    _user: StaffUser = Depends(require_roles(*PII_READ_ROLES)),
    module_code: str | None = Query(
        default=None,
        description="Filter by session completed, e.g. CB1 or CB2",
    ),
    next_module_code: str | None = Query(
        default=None,
        description="Filter by target next module to contact for, e.g. CB2",
    ),
    keen_only: bool | None = Query(default=None),
    volunteer_interest: str | None = Query(default=None),
    include_test: bool = Query(default=False),
    search: str | None = Query(default=None),
) -> FeedbackQueueResponse:
    all_rows = list(
        db.scalars(
            select(SessionFeedback).options(
                selectinload(SessionFeedback.person).selectinload(Person.consents)
            )
        )
    )
    test_rows_count = sum(1 for r in all_rows if r.person.is_test)
    rows = all_rows if include_test else [r for r in all_rows if not r.person.is_test]

    event_ids = {r.event_id for r in rows if r.event_id is not None}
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

    # Compute overall summary across scoped feedback rows
    by_module: dict[str, dict[str, int]] = {}
    for row in rows:
        bucket = by_module.setdefault(row.module_code, {"total": 0, "keen": 0})
        bucket["total"] += 1
        if row.keen_to_be_contacted:
            bucket["keen"] += 1

    summary = FeedbackQueueSummaryOut(
        total_responses=len(rows),
        test_responses_excluded=0 if include_test else test_rows_count,
        keen_count=sum(1 for r in rows if r.keen_to_be_contacted),
        not_keen_count=sum(1 for r in rows if not r.keen_to_be_contacted),
        cb2_opt_in_count=sum(1 for r in rows if r.contact_opt_in_cb2 is True),
        community_opt_in_count=sum(
            1 for r in rows if r.contact_opt_in_community is True
        ),
        volunteer_yes=sum(1 for r in rows if r.wants_to_volunteer == "yes"),
        volunteer_maybe=sum(1 for r in rows if r.wants_to_volunteer == "maybe"),
        more_kopi_yes=sum(1 for r in rows if r.wants_more_kopi == "yes"),
        by_module={
            code: FeedbackModuleCountOut(total=counts["total"], keen=counts["keen"])
            for code, counts in sorted(by_module.items())
        },
    )

    filtered: list[SessionFeedback] = []
    q = (search or "").strip().lower()
    mod_filter = module_code.strip().upper() if module_code else None
    next_filter = next_module_code.strip().upper() if next_module_code else None
    vol_filter = volunteer_interest.strip().lower() if volunteer_interest else None

    for row in rows:
        if mod_filter and row.module_code.upper() != mod_filter:
            continue
        if next_filter and (row.next_module_code or "").upper() != next_filter:
            continue
        if keen_only is not None and row.keen_to_be_contacted != keen_only:
            continue
        if vol_filter and row.wants_to_volunteer.lower() != vol_filter:
            continue
        if q:
            p = row.person
            haystack = " ".join(
                filter(
                    None,
                    [
                        p.preferred_name,
                        p.full_name,
                        p.phone_e164,
                        format_member_code(p.id),
                        row.module_code,
                        row.next_module_code,
                        row.comments,
                    ],
                )
            ).lower()
            if q not in haystack:
                continue
        filtered.append(row)

    # Priority sort: keen_to_be_contacted=True ALWAYS first, False ALWAYS pushed below.
    filtered.sort(key=feedback_priority_sort_key)

    items: list[FeedbackQueueItemOut] = []
    for idx, row in enumerate(filtered, start=1):
        person = row.person
        tier = evaluate_tier(db, person)
        items.append(
            FeedbackQueueItemOut(
                feedback_id=row.id,
                person_id=person.id,
                member_code=format_member_code(person.id),
                preferred_name=person.preferred_name,
                full_name=person.full_name,
                phone_e164=person.phone_e164,
                preferred_language=person.preferred_language,
                whatsapp_consent=_has_whatsapp_consent(person),
                tier=TierOut(**tier.as_dict),  # type: ignore[arg-type]
                event_id=row.event_id,
                event_title=event_titles.get(row.event_id) if row.event_id else None,
                trainer_id=row.trainer_id,
                session_date=row.session_date,
                module_code=row.module_code,
                next_module_code=row.next_module_code,
                session_enjoyment=row.session_enjoyment,
                brewing_confidence=row.brewing_confidence,
                improvement_priority=row.improvement_priority,
                improvement_other=row.improvement_other,
                wants_more_kopi=row.wants_more_kopi,
                wants_to_volunteer=row.wants_to_volunteer,
                contact_opt_in_cb2=row.contact_opt_in_cb2,
                contact_opt_in_community=row.contact_opt_in_community,
                keen_to_be_contacted=row.keen_to_be_contacted,
                decision_source=row.decision_source,
                decision_source_other=row.decision_source_other,
                comments=row.comments,
                extra_responses=row.extra_responses,
                submitted_at=row.submitted_at,
                is_test=person.is_test,
                priority_group="keen" if row.keen_to_be_contacted else "not_keen",
                priority_rank=idx,
            )
        )

    return FeedbackQueueResponse(summary=summary, items=items)


@router.get("/analytics", response_model=CB1AnalyticsOut)
def get_cb1_analytics(
    db: DbSession,
    user: CurrentStaff,
    include_test: bool = Query(default=False),
) -> CB1AnalyticsOut:
    """Section 07: aggregate CB1 cohort & campaign channel intelligence."""
    return build_cb1_analytics(
        db,
        include_test=include_test,
        include_free_text=user.role in PII_READ_ROLES,
    )
