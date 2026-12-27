"""Bounded provider fallback for typed planning, before any commerce mutation."""

import hashlib
import time
from datetime import datetime, timezone
from email.utils import parsedate_to_datetime
from .config import settings
from .planning import FoodPlan, PLANNER_INSTRUCTIONS

PROVIDERS = {
    "groq": ("https://api.groq.com/openai/v1", "groq_api_key", "groq_model"),
    "gemini": ("https://generativelanguage.googleapis.com/v1beta/openai/", "gemini_api_key", "gemini_model"),
    "openai": ("https://api.openai.com/v1", "openai_api_key", "openai_model"),
}
LABELS = {"groq": "Groq", "gemini": "Gemini", "openai": "OpenAI"}
BACKUP_ORDER = ("openai", "gemini", "groq")
# Per-process only. Model/key identity prevents rotating keys inheriting an old cooldown.
_provider_backoff = {}


def failure_details(exc: BaseException) -> dict:
    leaves = []

    def visit(error):
        children = getattr(error, "exceptions", None)
        if children:
            for child in children:
                visit(child)
        else:
            leaves.append(error)

    visit(exc)
    routed = next((e for e in leaves if isinstance(e, RoutingError)), None)
    if routed is not None:
        return routed.detail
    limited = next((e for e in leaves if getattr(e, "status_code", None) == 429), None)
    if limited:
        response = getattr(limited, "response", None)
        header = response.headers.get("retry-after") if response is not None else None
        try:
            retry_after = max(1, min(86400, int(float(header)))) if header else 60
        except (ValueError, TypeError, OverflowError):
            try:
                retry_after = max(
                    1,
                    min(
                        86400,
                        int((parsedate_to_datetime(header) - datetime.now(timezone.utc)).total_seconds()),
                    ),
                )
            except (ValueError, TypeError, OverflowError):
                retry_after = 60
        return {
            "code": "PROVIDER_RATE_LIMITED",
            "http_status": 429,
            "retry_after": retry_after,
            "message": "This assistant provider has reached its request limit. Please try later or choose another provider.",
        }
    unavailable = next(
        (
            e
            for e in leaves
            if getattr(e, "status_code", None) in (400, 401, 403, 404)
            or isinstance(getattr(e, "status_code", None), int)
            and 500 <= e.status_code <= 599
        ),
        None,
    )
    if unavailable is not None or any(
        type(e).__name__ in ("APIConnectionError", "APITimeoutError") for e in leaves
    ):
        return {
            "code": "PROVIDER_UNAVAILABLE",
            "http_status": getattr(unavailable, "status_code", None),
            "message": "This assistant provider is unavailable right now. Please choose another provider or browse the menus.",
        }
    return {
        "code": "ASSISTANT_UNAVAILABLE",
        "message": "Genie couldn’t finish that request. Please try again or browse the menus.",
    }


class RoutingError(Exception):
    def __init__(self, detail):
        super().__init__(detail["code"])
        self.detail = detail


class PlannerRouter:
    def __init__(self, preferred, client_factory, allow_fallback=True):
        self.preferred = preferred
        self.client_factory = client_factory
        self.allow_fallback = allow_fallback and settings().llm_fallback_enabled
        self.plan = None
        self.active_provider = None
        self.attempts = []
        self.notice = None

    async def stream(self, history):
        order = [self.preferred]
        if self.allow_fallback:
            order.extend(p for p in BACKUP_ORDER if p != self.preferred)
        previous = None
        last_detail = {
            "code": "PROVIDER_UNAVAILABLE",
            "message": "Assistant providers are not configured. Browse the menus or add a provider key in server settings.",
        }
        for provider in order:
            base, key_field, model_field = PROVIDERS[provider]
            s = settings()
            key, model = getattr(s, key_field), getattr(s, model_field)
            attempt = {
                "provider": provider,
                "model": model,
                "status": "not_configured",
                "requests": 0,
                "input_tokens": 0,
                "output_tokens": 0,
                "cost_usd": 0.0,
            }
            self.attempts.append(attempt)
            if not key:
                if previous is None:
                    previous = (provider, "is not configured")
                continue
            identity = (provider, model, hashlib.sha256(key.encode()).hexdigest())
            blocked = _provider_backoff.get(identity)
            if blocked and blocked[0] > time.time():
                attempt.update(
                    status="cooldown",
                    error_code=blocked[1]["code"],
                    retry_after=max(1, int(blocked[0] - time.time())),
                )
                last_detail = {**blocked[1], "retry_after": attempt["retry_after"]}
                previous = (provider, "is cooling down")
                continue
            if previous:
                self.notice = f"{LABELS[previous[0]]} {previous[1]}. Trying {LABELS[provider]}."
                yield {
                    "event": "provider_fallback",
                    "data": {"from_provider": previous[0], "to_provider": provider, "message": self.notice},
                }
            attempt.update(status="started", requests=1, cost_usd=None)
            try:
                async with self.client_factory(
                    api_key=key, base_url=base, timeout=35, max_retries=0
                ) as client:
                    response = await client.chat.completions.create(
                        model=model,
                        messages=[{"role": "system", "content": PLANNER_INSTRUCTIONS}, *history],
                        tools=[
                            {
                                "type": "function",
                                "function": {
                                    "name": "plan_food_request",
                                    "description": "Extract the food request; the application validates and executes it.",
                                    "parameters": FoodPlan.model_json_schema(),
                                },
                            }
                        ],
                        tool_choice={"type": "function", "function": {"name": "plan_food_request"}},
                        temperature=0,
                    )
            except Exception as exc:
                detail = failure_details(exc)
                attempt["error_type"] = type(exc).__name__
                if detail.get("http_status") is not None:
                    attempt["http_status"] = detail["http_status"]
                if detail["code"] not in ("PROVIDER_RATE_LIMITED", "PROVIDER_UNAVAILABLE"):
                    attempt["status"] = "failed"
                    raise
                attempt.update(
                    status="rate_limited" if detail["code"] == "PROVIDER_RATE_LIMITED" else "unavailable",
                    error_code=detail["code"],
                )
                delay = detail.get("retry_after", 60)
                _provider_backoff[identity] = (time.time() + delay, detail)
                last_detail = detail
                previous = (
                    provider,
                    "reached its request limit"
                    if detail["code"] == "PROVIDER_RATE_LIMITED"
                    else "is unavailable",
                )
                continue
            if response.usage:
                attempt.update(
                    input_tokens=response.usage.prompt_tokens, output_tokens=response.usage.completion_tokens
                )
                prices = [getattr(s, f"{provider}_{kind}_price_per_million") for kind in ("input", "output")]
                if provider == s.llm_provider:
                    prices = [
                        value if value is not None else getattr(s, f"llm_{kind}_price_per_million")
                        for value, kind in zip(prices, ("input", "output"))
                    ]
                if all(price is not None for price in prices):
                    attempt["cost_usd"] = (
                        attempt["input_tokens"] * prices[0] + attempt["output_tokens"] * prices[1]
                    ) / 1_000_000
            # Never retry an invalid plan or a commerce action on another model.
            attempt["status"] = "invalid_plan"
            tool_calls = response.choices[0].message.tool_calls or []
            if len(tool_calls) != 1 or tool_calls[0].function.name != "plan_food_request":
                raise ValueError("Provider did not return a typed food plan")
            self.plan = FoodPlan.model_validate_json(tool_calls[0].function.arguments)
            attempt["status"] = "succeeded"
            self.active_provider = provider
            self.notice = (
                f"Using {LABELS[provider]} for this request."
                if provider == self.preferred
                else f"{LABELS[self.preferred]} is unavailable; using {LABELS[provider]} for this request."
            )
            _provider_backoff.pop(identity, None)
            yield {
                "event": "provider_selected",
                "data": {
                    "provider": provider,
                    "requested_provider": self.preferred,
                    "fallback_used": provider != self.preferred,
                    "message": self.notice,
                },
            }
            return
        if any(
            a["status"] in ("rate_limited", "cooldown") and a.get("error_code") == "PROVIDER_RATE_LIMITED"
            for a in self.attempts
        ):
            last_detail = {
                **last_detail,
                "code": "PROVIDER_RATE_LIMITED",
                "message": "All available assistant providers are rate limited or unavailable. Try again later; menus and routine ordering still work.",
            }
        raise RoutingError(last_detail)

    def metrics(self):
        attempted = [a for a in self.attempts if a["requests"]]
        costs = [a["cost_usd"] for a in attempted]
        known = sum(cost for cost in costs if cost is not None)
        return {
            "requested_provider": self.preferred,
            "actual_provider": self.active_provider,
            "provider": self.active_provider or self.preferred,
            "fallback_used": self.active_provider is not None and self.active_provider != self.preferred,
            "provider_attempts": self.attempts,
            "llm_requests": len(attempted),
            "input_tokens": sum(a["input_tokens"] for a in attempted),
            "output_tokens": sum(a["output_tokens"] for a in attempted),
            "known_cost_usd": known,
            "cost_usd": known if all(cost is not None for cost in costs) else None,
        }
