"""Password hashing and JWT issuing for staff/admin accounts.

Community members never need a password - they are reached over WhatsApp.
Only CU staff roles authenticate here.
"""

from __future__ import annotations

from datetime import datetime, timedelta, timezone
from typing import Any

import jwt
from pwdlib import PasswordHash

from app.config import get_settings

_password_hash = PasswordHash.recommended()
# Precomputed Argon2id hash used solely to equalize timing when a login email
# does not exist (avoids a double-hash spike on the first unknown-email request).
_DUMMY_HASH = _password_hash.hash("cuos-dummy-timing-equalizer")


def hash_password(plain: str) -> str:
    return _password_hash.hash(plain)


def verify_password(plain: str, hashed: str) -> bool:
    try:
        return _password_hash.verify(plain, hashed)
    except Exception:
        # A malformed stored hash must read as "wrong password", never a 500.
        return False


def dummy_verify_password(plain: str) -> None:
    """Spend comparable Argon2 work when a login email does not exist."""
    verify_password(plain, _DUMMY_HASH)


def create_access_token(subject: str, role: str) -> str:
    settings = get_settings()
    now = datetime.now(timezone.utc)
    payload = {
        "sub": subject,
        "role": role,
        "typ": "staff",
        "iat": now,
        "exp": now + timedelta(minutes=settings.jwt_expire_minutes),
    }
    return jwt.encode(payload, settings.jwt_secret, algorithm=settings.jwt_algorithm)


def decode_access_token(token: str) -> dict[str, Any] | None:
    settings = get_settings()
    try:
        return jwt.decode(
            token, settings.jwt_secret, algorithms=[settings.jwt_algorithm]
        )
    except jwt.PyJWTError:
        return None


def create_passport_token(person_id: int, expires_days: int = 30) -> str:
    """Issue a scoped, passwordless member passport token for a resident.

    Distinct ``typ='passport'`` ensures a member token can never be accepted by
    staff-authenticated endpoints.
    """
    settings = get_settings()
    now = datetime.now(timezone.utc)
    payload = {
        "sub": f"person:{person_id}",
        "person_id": person_id,
        "typ": "passport",
        "iat": now,
        "exp": now + timedelta(days=expires_days),
    }
    return jwt.encode(payload, settings.jwt_secret, algorithm=settings.jwt_algorithm)


def decode_passport_token(token: str) -> int | None:
    payload = decode_access_token(token)
    if payload is None or payload.get("typ") != "passport":
        return None
    person_id = payload.get("person_id")
    if isinstance(person_id, bool) or not isinstance(person_id, int):
        return None
    return person_id
