import os
import re
from collections import deque
from secrets import compare_digest, token_urlsafe
from time import monotonic
from urllib.parse import parse_qs

from fastapi import FastAPI, HTTPException, Request
from fastapi.responses import JSONResponse, RedirectResponse

SESSION_COOKIE = "__Host-messenger_session"
SESSION_SECONDS = 12 * 60 * 60


class AttemptLimit:
    def __init__(self, attempts: int, seconds: int):
        self.attempts = attempts
        self.seconds = seconds
        self.recent: deque[float] = deque()

    def allow(self) -> bool:
        now = monotonic()
        while self.recent and self.recent[0] <= now - self.seconds:
            self.recent.popleft()
        if len(self.recent) >= self.attempts:
            return False
        self.recent.append(now)
        return True


class PrivateAccess:
    def __init__(self):
        self.enabled = os.environ.get("MESSENGER_PRIVATE_SHARE") == "1"
        self.invite = os.environ.get("MESSENGER_INVITE_CODE", "")
        if self.enabled and not re.fullmatch(r"[A-Za-z0-9_-]{24,128}", self.invite):
            raise RuntimeError("Private mode needs a generated Messenger invitation code.")

        self.sessions: dict[str, float] = {}
        # This share is for one guest. Use a shared budget rather than trusting
        # caller-supplied forwarding headers or allowing a fresh-tab reset.
        self.invite_limit = AttemptLimit(8, 300)
        self.guess_limit = AttemptLimit(20, 60)

    def active_session(self, request: Request) -> str | None:
        token = request.cookies.get(SESSION_COOKIE, "")
        expires = self.sessions.get(token)
        if expires is None:
            return None
        if expires <= monotonic():
            self.sessions.pop(token, None)
            return None
        return token

    def check_guess_limit(self):
        if self.enabled and not self.guess_limit.allow():
            raise HTTPException(
                status_code=429,
                detail="Give Baymax a minute, then try again.",
                headers={"Retry-After": "60"},
            )

    def install(self, app: FastAPI, templates):
        if not self.enabled:
            return

        @app.middleware("http")
        async def require_private_invitation(request: Request, call_next):
            session = self.active_session(request)
            request.state.messenger_session = session
            if request.url.path == "/invite" or session:
                response = await call_next(request)
            elif request.method in {"GET", "HEAD"}:
                response = RedirectResponse("/invite", status_code=303)
            else:
                response = JSONResponse({"detail": "Enter the private invitation code."}, status_code=401)
            response.headers["Cache-Control"] = "no-store"
            response.headers["Referrer-Policy"] = "no-referrer"
            response.headers["X-Frame-Options"] = "DENY"
            response.headers["X-Content-Type-Options"] = "nosniff"
            return response

        def invitation(request: Request, message: str = "", status: int = 200):
            return templates.TemplateResponse(
                request=request,
                name="login.html",
                context={"message": message},
                status_code=status,
            )

        @app.get("/invite", include_in_schema=False)
        async def show_invitation(request: Request):
            if request.state.messenger_session:
                return RedirectResponse("/", status_code=303)
            return invitation(request)

        @app.post("/invite", include_in_schema=False)
        async def accept_invitation(request: Request):
            if not self.invite_limit.allow():
                response = invitation(request, "Please wait a few minutes and try again.", 429)
                response.headers["Retry-After"] = "300"
                return response

            # Read a small, ordinary form. The code goes in the body and stays
            # out of the URL. A bounded body also avoids an extra form dependency.
            media_type = request.headers.get("content-type", "").split(";", 1)[0].strip()
            if media_type != "application/x-www-form-urlencoded":
                return invitation(request, "Enter the code from your invitation.", 415)
            body = bytearray()
            async for chunk in request.stream():
                if len(body) + len(chunk) > 1024:
                    return invitation(request, "The invitation code was too long.", 413)
                body.extend(chunk)
            try:
                code = parse_qs(body.decode("utf-8"), max_num_fields=4).get("code", [""])[0].strip()
            except (UnicodeError, ValueError):
                return invitation(request, "Enter the code from your invitation.", 400)

            if not compare_digest(code.encode("utf-8"), self.invite.encode("ascii")):
                return invitation(request, "That code didn’t match. Check your invitation and try again.", 403)

            now = monotonic()
            self.sessions = {key: expiry for key, expiry in self.sessions.items() if expiry > now}
            if request.state.messenger_session:
                self.sessions.pop(request.state.messenger_session, None)
            session = token_urlsafe(32)
            self.sessions[session] = now + SESSION_SECONDS
            response = RedirectResponse("/", status_code=303)
            response.set_cookie(
                SESSION_COOKIE, session, max_age=SESSION_SECONDS,
                secure=True, httponly=True, samesite="lax", path="/",
            )
            return response
