"""In-process sliding-window rate limiting and progressive account lockout.

CU-OS runs as a single Uvicorn worker (``--workers 1``), so a thread-safe
in-memory store protects authentication and public intake endpoints without
requiring Redis.

Two complementary controls are enforced together:
  1. Per-target-identity failure lockouts (keyed on normalized ``phone_e164``
     or ``email``) — cannot be bypassed by rotating proxies or spoofing IPs,
     and apply identically whether or not the target exists in the database
     (preventing account enumeration via lockout behavior).
  2. Per-client-IP sliding windows — stop distributed spraying across many
     different phone numbers or emails from a single source, while leaving
     headroom for 10–30 seniors registering on shared venue Wi-Fi.
"""

from __future__ import annotations

import ipaddress
import math
import threading
import time
from collections import deque
from dataclasses import dataclass, field

from fastapi import HTTPException, Request, status

from app.config import get_settings

_MAX_TRACKED_KEYS = 50_000


def _valid_ip(raw: str) -> str | None:
    cleaned = raw.strip()
    if not cleaned:
        return None
    try:
        return str(ipaddress.ip_address(cleaned))
    except ValueError:
        return None


def get_client_ip(request: Request) -> str:
    """Resolve the client IP resistant to caller-supplied X-Forwarded-For spoofing.

    Reverse proxies (Render edge, Cloudflare) append the real connecting IP to
    the *right* of X-Forwarded-For. Reading from the right by the configured
    hop count prevents callers from bypassing per-IP limits by prepending fake
    leftmost addresses.
    """
    settings = get_settings()
    if settings.trust_cf_connecting_ip:
        cf_ip = _valid_ip(request.headers.get("cf-connecting-ip") or "")
        if cf_ip:
            return cf_ip

    forwarded = (request.headers.get("x-forwarded-for") or "").strip()
    if forwarded:
        hops = [part.strip() for part in forwarded.split(",") if part.strip()]
        if hops:
            trusted = max(1, settings.trusted_proxy_hops)
            idx = max(0, len(hops) - trusted)
            parsed = _valid_ip(hops[idx])
            if parsed:
                return parsed

    if request.client and request.client.host:
        return request.client.host
    return "unknown"


@dataclass
class _FailureRecord:
    timestamps: deque[float] = field(default_factory=deque)
    locked_until: float = 0.0
    total_recent_failures: int = 0
    last_seen: float = 0.0


class SecurityRateLimiter:
    """Thread-safe in-memory rate limiter + progressive lockout tracker."""

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._windows: dict[str, deque[float]] = {}
        self._failures: dict[str, _FailureRecord] = {}

    def reset(self) -> None:
        """Clear all tracked counters (used by automated test fixtures)."""
        with self._lock:
            self._windows.clear()
            self._failures.clear()

    def _prune_if_oversized(self, now: float) -> None:
        if len(self._windows) > _MAX_TRACKED_KEYS:
            stale = [k for k, dq in self._windows.items() if not dq or dq[-1] < now - 3600]
            for k in stale:
                self._windows.pop(k, None)
            if len(self._windows) > _MAX_TRACKED_KEYS:
                # Drop oldest half by last timestamp
                ordered = sorted(
                    self._windows.items(), key=lambda kv: kv[1][-1] if kv[1] else 0.0
                )
                for k, _ in ordered[: len(ordered) // 2]:
                    self._windows.pop(k, None)

        if len(self._failures) > _MAX_TRACKED_KEYS:
            stale_f = [
                k
                for k, rec in self._failures.items()
                if rec.locked_until <= now and rec.last_seen < now - 3600
            ]
            for k in stale_f:
                self._failures.pop(k, None)
            if len(self._failures) > _MAX_TRACKED_KEYS:
                # Partition so unlocked entries are evicted first — active
                # lockouts must not be flushed by flooding bogus keys.
                unlocked = sorted(
                    ((k, rec) for k, rec in self._failures.items() if rec.locked_until <= now),
                    key=lambda kv: kv[1].last_seen,
                )
                target_removals = len(self._failures) - (_MAX_TRACKED_KEYS // 2)
                for k, _ in unlocked[:target_removals]:
                    self._failures.pop(k, None)
                if len(self._failures) > _MAX_TRACKED_KEYS:
                    # Only if active lockouts alone exceed the cap, drop those expiring soonest.
                    active = sorted(
                        self._failures.items(), key=lambda kv: kv[1].locked_until
                    )
                    excess = len(self._failures) - _MAX_TRACKED_KEYS
                    for k, _ in active[:excess]:
                        self._failures.pop(k, None)

    def check_window(
        self,
        key: str,
        *,
        limit: int,
        window_seconds: int,
        detail: str = "Too many requests. Please wait a few minutes and try again.",
    ) -> None:
        """Enforce a hard request cap per rolling window (records the hit)."""
        now = time.monotonic()
        cutoff = now - window_seconds
        with self._lock:
            self._prune_if_oversized(now)
            dq = self._windows.setdefault(key, deque())
            while dq and dq[0] <= cutoff:
                dq.popleft()
            if len(dq) >= limit:
                retry_after = max(1, math.ceil(dq[0] + window_seconds - now))
                raise HTTPException(
                    status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                    detail=detail,
                    headers={"Retry-After": str(retry_after)},
                )
            dq.append(now)

    def check_lockout(
        self,
        key: str,
        *,
        detail: str = "Too many unsuccessful attempts. Please wait a few minutes and try again.",
    ) -> None:
        """Reject immediately with 429 if the key is currently locked out."""
        now = time.monotonic()
        with self._lock:
            rec = self._failures.get(key)
            if rec is None:
                return
            if rec.locked_until > now:
                retry_after = max(1, math.ceil(rec.locked_until - now))
                raise HTTPException(
                    status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                    detail=detail,
                    headers={"Retry-After": str(retry_after)},
                )

    def record_failure(
        self,
        key: str,
        *,
        max_attempts: int,
        window_seconds: int,
        lockout_seconds: int,
        escalated_attempts: int | None = None,
        escalated_lockout_seconds: int | None = None,
    ) -> None:
        """Record a failed verification attempt and engage lockout when threshold hits."""
        now = time.monotonic()
        cutoff = now - window_seconds
        with self._lock:
            self._prune_if_oversized(now)
            rec = self._failures.setdefault(key, _FailureRecord())
            while rec.timestamps and rec.timestamps[0] <= cutoff:
                rec.timestamps.popleft()
            rec.timestamps.append(now)
            rec.last_seen = now
            # Reset escalation counter once an hour has elapsed since the previous lock
            if rec.locked_until and rec.locked_until < now - 3600:
                rec.total_recent_failures = 0
            rec.total_recent_failures += 1

            if (
                escalated_attempts is not None
                and escalated_lockout_seconds is not None
                and rec.total_recent_failures >= escalated_attempts
            ):
                rec.locked_until = max(rec.locked_until, now + escalated_lockout_seconds)
            elif len(rec.timestamps) >= max_attempts:
                rec.locked_until = max(rec.locked_until, now + lockout_seconds)

    def record_success(self, key: str) -> None:
        """Clear failure history for a target once a legitimate login/unlock succeeds."""
        with self._lock:
            self._failures.pop(key, None)


# Process-wide singleton used by auth, passport, and public registration routes.
rate_limiter = SecurityRateLimiter()


# ---------------------------------------------------------------------------
# Policy helpers (shared across routes)
# ---------------------------------------------------------------------------

_PASSPORT_LOCKOUT_DETAIL = (
    "Too many unsuccessful verification attempts. "
    "Please wait 15 minutes and try again, or ask a Community Unlimited coordinator for help."
)
_LOGIN_LOCKOUT_DETAIL = (
    "Too many failed sign-in attempts. Please wait 15 minutes and try again."
)
_REGISTER_LIMIT_DETAIL = (
    "Too many registration requests right now. Please wait a few minutes and try again."
)


def check_passport_attempt(request: Request, phone_e164: str) -> tuple[str, str]:
    """Enforce per-IP ceiling and per-phone / per-IP failure lockouts."""
    ip = get_client_ip(request)
    ip_fail_key = f"passport:fail:ip:{ip}"
    phone_fail_key = f"passport:fail:phone:{phone_e164}"

    # 1. Check active lockouts first (both per-phone and per-IP)
    rate_limiter.check_lockout(phone_fail_key, detail=_PASSPORT_LOCKOUT_DETAIL)
    rate_limiter.check_lockout(ip_fail_key, detail=_PASSPORT_LOCKOUT_DETAIL)

    # 2. Cap total lookups per IP (generous enough for 30+ seniors on venue Wi-Fi)
    rate_limiter.check_window(
        f"passport:req:ip:{ip}",
        limit=60,
        window_seconds=900,
        detail=_PASSPORT_LOCKOUT_DETAIL,
    )
    return phone_fail_key, ip_fail_key


def record_passport_failure(phone_fail_key: str, ip_fail_key: str) -> None:
    """Record a failed Passport verification (5 fails/phone -> 15m lock; 10 -> 60m)."""
    rate_limiter.record_failure(
        phone_fail_key,
        max_attempts=5,
        window_seconds=900,
        lockout_seconds=900,
        escalated_attempts=10,
        escalated_lockout_seconds=3600,
    )
    rate_limiter.record_failure(
        ip_fail_key,
        max_attempts=20,
        window_seconds=900,
        lockout_seconds=900,
        escalated_attempts=40,
        escalated_lockout_seconds=3600,
    )


def record_passport_success(phone_fail_key: str) -> None:
    rate_limiter.record_success(phone_fail_key)


def check_staff_login_attempt(request: Request, email_normalized: str) -> tuple[str, str]:
    """Enforce per-email and per-IP lockouts on staff sign-in."""
    ip = get_client_ip(request)
    email_fail_key = f"staff:fail:email:{email_normalized}"
    ip_fail_key = f"staff:fail:ip:{ip}"

    rate_limiter.check_lockout(email_fail_key, detail=_LOGIN_LOCKOUT_DETAIL)
    rate_limiter.check_lockout(ip_fail_key, detail=_LOGIN_LOCKOUT_DETAIL)
    rate_limiter.check_window(
        f"staff:req:ip:{ip}",
        limit=30,
        window_seconds=900,
        detail=_LOGIN_LOCKOUT_DETAIL,
    )
    return email_fail_key, ip_fail_key


def record_staff_login_failure(email_fail_key: str, ip_fail_key: str) -> None:
    rate_limiter.record_failure(
        email_fail_key,
        max_attempts=5,
        window_seconds=900,
        lockout_seconds=900,
        escalated_attempts=10,
        escalated_lockout_seconds=3600,
    )
    rate_limiter.record_failure(
        ip_fail_key,
        max_attempts=15,
        window_seconds=900,
        lockout_seconds=900,
        escalated_attempts=30,
        escalated_lockout_seconds=3600,
    )


def record_staff_login_success(email_fail_key: str) -> None:
    rate_limiter.record_success(email_fail_key)


def check_public_registration_attempt(request: Request, phone_e164: str) -> None:
    """Rate limit public intake to stop phone-number spraying via /api/register."""
    ip = get_client_ip(request)
    rate_limiter.check_window(
        f"register:phone:{phone_e164}",
        limit=5,
        window_seconds=900,
        detail=_REGISTER_LIMIT_DETAIL,
    )
    rate_limiter.check_window(
        f"register:ip:{ip}",
        limit=40,
        window_seconds=900,
        detail=_REGISTER_LIMIT_DETAIL,
    )
    rate_limiter.check_window(
        f"register:ip:day:{ip}",
        limit=120,
        window_seconds=86400,
        detail=_REGISTER_LIMIT_DETAIL,
    )
