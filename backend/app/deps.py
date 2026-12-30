"""Shared FastAPI dependencies."""

from __future__ import annotations

from typing import Annotated

from fastapi import Depends, HTTPException, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.db import get_db
from app.models import Person, StaffUser
from app.security import decode_access_token, decode_passport_token

bearer = HTTPBearer(auto_error=False)

DbSession = Annotated[Session, Depends(get_db)]


def current_staff(
    db: DbSession,
    credentials: Annotated[HTTPAuthorizationCredentials | None, Depends(bearer)] = None,
) -> StaffUser:
    if credentials is None:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED, detail="not authenticated"
        )
    payload = decode_access_token(credentials.credentials)
    if payload is None or payload.get("typ") == "passport":
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED, detail="invalid or expired token"
        )
    user = db.scalar(select(StaffUser).where(StaffUser.email == payload.get("sub")))
    if user is None or not user.active:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED, detail="account not active"
        )
    return user


CurrentStaff = Annotated[StaffUser, Depends(current_staff)]


def current_passport_person(
    db: DbSession,
    credentials: Annotated[HTTPAuthorizationCredentials | None, Depends(bearer)] = None,
) -> Person:
    if credentials is None:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Please unlock your Kopinity Passport first.",
        )
    person_id = decode_passport_token(credentials.credentials)
    if person_id is None:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Your passport session has expired. Please unlock it again.",
        )
    person = db.get(Person, person_id)
    if person is None:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Member record not found. Please unlock your passport again.",
        )
    return person


CurrentPassportPerson = Annotated[Person, Depends(current_passport_person)]

# Canonical allowlist of internal roles permitted to read/search individual
# member PII (names, partial NRIC, phone numbers, health/emergency details).
PII_READ_ROLES: tuple[str, ...] = (
    "ops_admin",
    "data_custodian",
    "zone_coordinator",
    "precinct_coordinator",
    "trainer",
)


def require_roles(*roles: str):
    """14: role-based access. Checks the role code, never a display title."""

    def _guard(user: CurrentStaff) -> StaffUser:
        if roles and user.role not in roles:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail=f"requires one of: {', '.join(roles)}",
            )
        return user

    return _guard
