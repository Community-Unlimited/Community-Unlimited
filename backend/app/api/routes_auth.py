"""Staff authentication."""

from __future__ import annotations

from fastapi import APIRouter, HTTPException, Request, status
from sqlalchemy import select

from app.deps import CurrentStaff, DbSession
from app.models import StaffUser
from app.rate_limit import (
    check_staff_login_attempt,
    record_staff_login_failure,
    record_staff_login_success,
)
from app.schemas import LoginRequest, TokenResponse
from app.security import create_access_token, dummy_verify_password, verify_password

router = APIRouter(prefix="/api/auth", tags=["auth"])


@router.post("/login", response_model=TokenResponse)
def login(payload: LoginRequest, request: Request, db: DbSession) -> TokenResponse:
    email_normalized = payload.email.strip().lower()
    email_fail_key, ip_fail_key = check_staff_login_attempt(request, email_normalized)

    user = db.scalar(select(StaffUser).where(StaffUser.email == email_normalized))
    # Same message and comparable Argon2 work either way - do not reveal whether
    # the email address exists.
    if user is None:
        dummy_verify_password(payload.password)
        password_ok = False
    else:
        password_ok = verify_password(payload.password, user.password_hash)

    if user is None or not user.active or not password_ok:
        record_staff_login_failure(email_fail_key, ip_fail_key)
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="incorrect email or password",
        )
    record_staff_login_success(email_fail_key)
    return TokenResponse(
        access_token=create_access_token(user.email, user.role),
        role=user.role,
        full_name=user.full_name,
    )


@router.get("/me")
def me(user: CurrentStaff) -> dict[str, object]:
    return {
        "id": user.id,
        "email": user.email,
        "full_name": user.full_name,
        "role": user.role,
    }
