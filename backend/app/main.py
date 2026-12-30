"""CU-OS API.

Run exactly one instance. Scheduled WhatsApp reminders are an in-process loop,
so a second worker double-sends:

    uvicorn app.main:app --workers 1 --port 8010
"""

from __future__ import annotations

from collections.abc import Awaitable, Callable
from pathlib import Path

from fastapi import FastAPI, HTTPException, Request, Response
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, PlainTextResponse

from app import __version__
from app.api import (
    routes_academy,
    routes_admin,
    routes_assets,
    routes_auth,
    routes_dev,
    routes_feedback,
    routes_launch,
    routes_passport,
    routes_people,
    routes_public,
    routes_tasks,
    routes_whatsapp,
)
from app.config import get_settings


def create_app() -> FastAPI:
    settings = get_settings()

    app = FastAPI(
        title="CU-OS",
        version=__version__,
        description=(
            "Community Unlimited's capacity engine. Coffee is the first use "
            "case; the product is the engine."
        ),
        docs_url=None if settings.is_production else "/docs",
        redoc_url=None if settings.is_production else "/redoc",
        openapi_url=None if settings.is_production else "/openapi.json",
    )

    app.add_middleware(
        CORSMiddleware,
        allow_origins=settings.cors_origins,
        allow_credentials=True,
        allow_methods=["GET", "POST", "PATCH", "DELETE", "OPTIONS"],
        allow_headers=["Authorization", "Content-Type"],
    )

    @app.middleware("http")
    async def add_security_headers(
        request: Request, call_next: Callable[[Request], Awaitable[Response]]
    ) -> Response:
        response = await call_next(request)
        path = request.url.path
        response.headers.setdefault("X-Content-Type-Options", "nosniff")
        response.headers.setdefault("X-Frame-Options", "DENY")
        response.headers.setdefault(
            "Referrer-Policy", "strict-origin-when-cross-origin"
        )
        response.headers.setdefault(
            "Permissions-Policy", "camera=(), microphone=(), geolocation=()"
        )
        response.headers.setdefault(
            "X-Robots-Tag", "noindex, nofollow, noarchive, nosnippet"
        )
        if path.startswith("/api/") and path != "/api/health":
            response.headers.setdefault("Cache-Control", "no-store, private")
            response.headers.setdefault("Pragma", "no-cache")
        if (
            path != "/QA"
            and not path.startswith("/QA/")
            and path not in {"/docs", "/redoc", "/openapi.json"}
        ):
            response.headers.setdefault(
                "Content-Security-Policy",
                "default-src 'self'; "
                "script-src 'self'; "
                "style-src 'self' 'unsafe-inline'; "
                "img-src 'self' data: https:; "
                "font-src 'self' data:; "
                "connect-src 'self' https:; "
                "object-src 'none'; "
                "frame-ancestors 'none'; "
                "base-uri 'self'; "
                "form-action 'self'",
            )
        forwarded_proto = (
            request.headers.get("x-forwarded-proto", "")
            .split(",", 1)[0]
            .strip()
            .lower()
        )
        if forwarded_proto == "https" or request.url.scheme == "https":
            response.headers.setdefault(
                "Strict-Transport-Security", "max-age=31536000; includeSubDomains"
            )
        return response

    app.include_router(routes_auth.router)
    app.include_router(routes_public.router)
    app.include_router(routes_passport.router)
    app.include_router(routes_feedback.router)
    app.include_router(routes_people.router)
    app.include_router(routes_academy.router)
    app.include_router(routes_assets.router)
    app.include_router(routes_launch.router)
    app.include_router(routes_tasks.router)
    app.include_router(routes_admin.router)
    app.include_router(routes_whatsapp.router)

    # Only mounted while the fake provider is active.
    if settings.whatsapp_provider == "fake":
        app.include_router(routes_dev.router)

    @app.get("/robots.txt", include_in_schema=False)
    def robots_txt() -> PlainTextResponse:
        # Allow crawling on / so search engines fetch the X-Robots-Tag / meta
        # noindex directives and de-index this app subdomain.
        return PlainTextResponse(
            "User-agent: *\nDisallow: /api/\nAllow: /\n",
            media_type="text/plain; charset=utf-8",
        )

    @app.get("/api/health", tags=["health"])
    def health() -> dict[str, object]:
        body: dict[str, object] = {
            "status": "ok",
            "version": __version__,
        }
        if not settings.is_production:
            body["whatsapp_provider"] = settings.whatsapp_provider
        return body

    _mount_spa(app, settings.static_dir)
    return app


def _mount_spa(app: FastAPI, static_dir: str) -> None:
    """Serve the compiled SPA from this origin, when one was built in.

    Registered last on purpose. Starlette matches routes in registration order,
    so every /api route above already wins; this only sees what they didn't
    claim.
    """
    if not static_dir:
        return
    root = Path(static_dir).resolve()
    index = root / "index.html"
    if not index.is_file():
        return

    @app.get("/{full_path:path}", include_in_schema=False)
    def spa(full_path: str) -> FileResponse:
        # Never let an unmatched /api path fall through to index.html. Serving
        # HTML with a 200 for a missing endpoint turns a clean 404 into a JSON
        # parse error in the client, which is far harder to diagnose.
        if full_path.startswith("api/") or full_path in {"docs", "redoc", "openapi.json"}:
            raise HTTPException(status_code=404, detail="not found")

        if full_path:
            candidate = (root / full_path).resolve()
            # Containment check, not a prefix check on the raw path: `..`
            # segments resolve away first, so this is what actually stops a
            # traversal like /../../etc/passwd from escaping the static root.
            if candidate.is_relative_to(root):
                if candidate.is_file():
                    return FileResponse(candidate)
                # A directory answers with its own index.html. Without this, a
                # standalone page dropped into the build (public/QA/index.html)
                # would be swallowed by the SPA fallback below and never seen.
                nested = candidate / "index.html"
                if nested.is_file():
                    return FileResponse(nested)

        # Anything else is a client-side route (/people, /events, …).
        return FileResponse(index)


app = create_app()
