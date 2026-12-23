import time
from contextvars import ContextVar
import jwt
from fastapi import Depends, HTTPException
from fastapi.security import HTTPBearer, HTTPAuthorizationCredentials
from pwdlib import PasswordHash
from .config import settings
from .db import SessionLocal
from .models import User

passwords = PasswordHash.recommended()
bearer = HTTPBearer(auto_error=False)
identity: ContextVar[str | None] = ContextVar("identity", default=None)


def issue_token(user: User):
    now = int(time.time())
    return jwt.encode(
        {"sub": user.id, "iat": now, "exp": now + 86400, "iss": "twiggy", "aud": "twiggy-api"},
        settings().jwt_secret,
        algorithm="HS256",
    )


def decode_token(token: str):
    try:
        payload = jwt.decode(
            token,
            settings().jwt_secret,
            algorithms=["HS256"],
            issuer="twiggy",
            audience="twiggy-api",
            options={"require": ["sub", "exp", "iat"]},
        )
        with SessionLocal() as db:
            if not db.get(User, payload["sub"]):
                raise ValueError("Unknown user")
        return payload["sub"]
    except (jwt.InvalidTokenError, ValueError, KeyError) as exc:
        raise HTTPException(
            401, "Invalid or expired bearer token", headers={"WWW-Authenticate": "Bearer"}
        ) from exc


def current_user(credentials: HTTPAuthorizationCredentials | None = Depends(bearer)):
    if credentials is None:
        raise HTTPException(401, "Bearer token required", headers={"WWW-Authenticate": "Bearer"})
    return decode_token(credentials.credentials)


class MCPAuthMiddleware:
    def __init__(self, app):
        self.app = app

    async def __call__(self, scope, receive, send):
        if scope["type"] == "http" and scope.get("path", "").rstrip("/") == "/mcp":
            headers = dict(scope["headers"])
            value = headers.get(b"authorization", b"").decode()
            try:
                if not value.lower().startswith("bearer "):
                    raise HTTPException(401, "Bearer token required")
                user_id = decode_token(value[7:])
            except HTTPException:
                from starlette.responses import JSONResponse

                await JSONResponse(
                    {"detail": "Invalid or missing bearer token"},
                    status_code=401,
                    headers={"WWW-Authenticate": "Bearer"},
                )(scope, receive, send)
                return
            token = identity.set(user_id)
            try:
                await self.app(scope, receive, send)
            finally:
                identity.reset(token)
        else:
            await self.app(scope, receive, send)
