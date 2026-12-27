"""Keep startup failures observable without exposing configuration values or secrets."""

import json
import logging
from importlib import import_module


def startup_diagnostic(exc):
    kind = type(exc).__name__
    fields = []
    if kind == "ValidationError":
        for error in exc.errors(include_input=False, include_url=False):
            location = error.get("loc", ())
            if location and str(location[0]).replace("_", "").isalnum():
                fields.append(str(location[0]).upper())
        code = "CONFIGURATION_INVALID"
    elif kind == "SettingsError":
        # Only fixed field names, never a settings value or full exception string.
        text = str(exc).lower()
        fields = [name for name in ("CORS_ORIGINS",) if name.lower() in text]
        code = "CONFIGURATION_INVALID"
    elif kind == "RuntimeError" and "JWT_SECRET" in str(exc):
        fields = ["JWT_SECRET"]
        code = "JWT_SECRET_INVALID"
    elif kind == "RuntimeError" and "DATABASE_URL" in str(exc):
        fields = ["DATABASE_URL"]
        code = "DATABASE_CONFIGURATION_INVALID"
    elif kind == "RuntimeError" and "ENVIRONMENT" in str(exc):
        fields = ["ENVIRONMENT"]
        code = "CONFIGURATION_INVALID"
    elif kind in ("ArgumentError", "NoSuchModuleError"):
        fields = ["DATABASE_URL"]
        code = "DATABASE_CONFIGURATION_INVALID"
    elif kind in ("ImportError", "ModuleNotFoundError"):
        code = "DEPENDENCY_UNAVAILABLE"
    else:
        code = "API_STARTUP_FAILED"
    return {"code": code, "fields": sorted(set(fields))}


class StartupFailure:
    def __init__(self, diagnostic):
        self.diagnostic = diagnostic

    async def __call__(self, scope, receive, send):
        if scope["type"] == "lifespan":
            while True:
                message = await receive()
                if message["type"] == "lifespan.startup":
                    await send({"type": "lifespan.startup.complete"})
                elif message["type"] == "lifespan.shutdown":
                    await send({"type": "lifespan.shutdown.complete"})
                    return
        elif scope["type"] == "http":
            payload = {
                "status": "unavailable",
                "detail": "The restaurant service is temporarily unavailable. Please try again later.",
            }
            if scope["path"] == "/api/health":
                payload["startup"] = self.diagnostic
            body = json.dumps(payload).encode()
            await send(
                {
                    "type": "http.response.start",
                    "status": 503,
                    "headers": [(b"content-type", b"application/json"), (b"cache-control", b"no-store")],
                }
            )
            await send({"type": "http.response.body", "body": body})
        elif scope["type"] == "websocket":
            await send({"type": "websocket.close", "code": 1013})


def load_application():
    try:
        return import_module("app.main").app
    except Exception as exc:
        diagnostic = startup_diagnostic(exc)
        logging.getLogger(__name__).error(
            "Twiggy API startup failed: %s, fields=%s", diagnostic["code"], diagnostic["fields"]
        )
        return StartupFailure(diagnostic)


app = load_application()
