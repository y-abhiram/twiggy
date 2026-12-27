"""Automatic backup routing remains bounded, observable and separate from execution."""

import asyncio
from datetime import datetime, timedelta, timezone
from email.utils import format_datetime
from types import SimpleNamespace
import pytest
from app.config import settings
from app.provider_routing import PlannerRouter, RoutingError, BACKUP_ORDER, failure_details
from app import provider_routing as routing


class Limited(Exception):
    status_code = 429
    response = SimpleNamespace(headers={"retry-after": "120"})


def response(arguments='{"action":"order","diet":"veg","max_total":800}', name="plan_food_request"):
    return SimpleNamespace(
        usage=SimpleNamespace(prompt_tokens=20, completion_tokens=10),
        choices=[
            SimpleNamespace(
                message=SimpleNamespace(
                    tool_calls=[SimpleNamespace(function=SimpleNamespace(name=name, arguments=arguments))]
                )
            )
        ],
    )


@pytest.fixture
def configured(monkeypatch):
    s = settings()
    for provider in BACKUP_ORDER:
        monkeypatch.setattr(s, provider + "_api_key", "fake-" + provider)
    monkeypatch.setattr(s, "llm_fallback_enabled", True)
    monkeypatch.setattr(routing, "_provider_backoff", {})
    return s


def factory(outcomes, calls):
    class SDK:
        def __init__(self, **kwargs):
            self.provider = next(p for p in BACKUP_ORDER if kwargs["base_url"] == routing.PROVIDERS[p][0])
            assert kwargs["max_retries"] == 0
            self.chat = SimpleNamespace(completions=self)

        async def __aenter__(self):
            return self

        async def __aexit__(self, *args):
            pass

        async def create(self, **kwargs):
            calls.append(self.provider)
            assert kwargs["tools"][0]["function"]["name"] == "plan_food_request"
            item = outcomes[self.provider]
            if isinstance(item, BaseException):
                raise item
            return item

    return SDK


@pytest.mark.parametrize("preferred", BACKUP_ORDER)
async def test_selected_provider_first_then_one_configured_backup(configured, preferred):
    calls = []
    outcomes = {p: response() for p in BACKUP_ORDER}
    outcomes[preferred] = Limited("private provider response and credentials")
    router = PlannerRouter(preferred, factory(outcomes, calls))
    events = [e async for e in router.stream([])]
    expected = next(p for p in BACKUP_ORDER if p != preferred)
    assert calls == [preferred, expected]
    assert router.plan.action == "order"
    assert router.metrics()["provider"] == expected
    assert router.metrics()["requested_provider"] == preferred
    assert router.metrics()["llm_requests"] == 2
    assert router.metrics()["cost_usd"] is None
    assert [e["event"] for e in events] == ["provider_fallback", "provider_selected"]
    assert "private" not in str(events) and "fake-" not in str(router.metrics())


async def test_all_limited_stops_after_three_and_never_returns_a_plan(configured):
    calls = []
    router = PlannerRouter("openai", factory({p: Limited("secret") for p in BACKUP_ORDER}, calls))
    with pytest.raises(RoutingError) as error:
        _ = [e async for e in router.stream([])]
    assert calls == list(BACKUP_ORDER) and router.plan is None
    assert error.value.detail["code"] == "PROVIDER_RATE_LIMITED"
    assert router.metrics()["llm_requests"] == 3
    assert "secret" not in str(error.value.detail)


async def test_cooldown_skips_primary_until_key_changes(configured, monkeypatch):
    calls = []
    outcomes = {"openai": Limited("secret"), "gemini": response(), "groq": response()}
    sdk = factory(outcomes, calls)
    first = PlannerRouter("openai", sdk)
    _ = [e async for e in first.stream([])]
    second = PlannerRouter("openai", sdk)
    _ = [e async for e in second.stream([])]
    assert calls == ["openai", "gemini", "gemini"]
    assert second.metrics()["llm_requests"] == 1
    assert second.attempts[0]["status"] == "cooldown"
    monkeypatch.setattr(configured, "openai_api_key", "rotated-fake")
    outcomes["openai"] = response()
    third = PlannerRouter("openai", sdk)
    _ = [e async for e in third.stream([])]
    assert third.active_provider == "openai" and calls[-1] == "openai"


@pytest.mark.parametrize("disabled_by_request", [True, False])
async def test_fallback_can_be_disabled(configured, monkeypatch, disabled_by_request):
    if not disabled_by_request:
        monkeypatch.setattr(configured, "llm_fallback_enabled", False)
    calls = []
    router = PlannerRouter(
        "openai",
        factory({p: Limited("secret") for p in BACKUP_ORDER}, calls),
        allow_fallback=not disabled_by_request,
    )
    with pytest.raises(RoutingError):
        _ = [e async for e in router.stream([])]
    assert calls == ["openai"]


async def test_missing_keys_make_no_requests(configured, monkeypatch):
    for p in BACKUP_ORDER:
        monkeypatch.setattr(configured, p + "_api_key", "")
    calls = []
    router = PlannerRouter("openai", factory({}, calls))
    with pytest.raises(RoutingError):
        _ = [e async for e in router.stream([])]
    assert calls == [] and router.metrics()["cost_usd"] == 0


async def test_invalid_plan_is_not_retried_on_another_provider(configured):
    calls = []
    router = PlannerRouter("openai", factory({"openai": response('{"action":"place_order"}')}, calls))
    with pytest.raises(ValueError):
        _ = [e async for e in router.stream([])]
    assert calls == ["openai"] and router.plan is None


async def test_failed_attempt_cost_stays_unknown_and_backup_uses_own_price(configured, monkeypatch):
    monkeypatch.setattr(configured, "gemini_input_price_per_million", 0.3)
    monkeypatch.setattr(configured, "gemini_output_price_per_million", 1.2)
    monkeypatch.setattr(configured, "openai_input_price_per_million", 100)
    router = PlannerRouter("openai", factory({"openai": Limited("secret"), "gemini": response()}, []))
    _ = [e async for e in router.stream([])]
    metrics = router.metrics()
    assert metrics["input_tokens"] == 20 and metrics["output_tokens"] == 10
    assert metrics["known_cost_usd"] == pytest.approx(0.000018)
    assert metrics["cost_usd"] is None


@pytest.mark.parametrize("status", [401, 404, 500])
async def test_unavailable_backup_does_not_hide_third_working_provider(configured, status):
    class Unauthorized(Exception):
        status_code = status

    calls = []
    router = PlannerRouter(
        "openai",
        factory({"openai": Limited("secret"), "gemini": Unauthorized("bad key"), "groq": response()}, calls),
    )
    _ = [e async for e in router.stream([])]
    assert calls == list(BACKUP_ORDER) and router.active_provider == "groq"


async def test_cancelled_request_does_not_activate_backup(configured):
    calls = []
    router = PlannerRouter("openai", factory({"openai": asyncio.CancelledError()}, calls))
    with pytest.raises(asyncio.CancelledError):
        _ = [e async for e in router.stream([])]
    assert calls == ["openai"]


def test_retry_after_http_date_is_respected():
    error = Limited("hidden")
    error.response = SimpleNamespace(
        headers={
            "retry-after": format_datetime(datetime.now(timezone.utc) + timedelta(seconds=180), usegmt=True)
        }
    )
    assert 178 <= failure_details(error)["retry_after"] <= 180


def test_nested_routing_error_keeps_its_sanitized_classification():
    detail = {"code": "PROVIDER_UNAVAILABLE", "http_status": 401, "message": "Provider unavailable"}
    error = ExceptionGroup("MCP client cleanup", [RoutingError(detail)])
    assert failure_details(error) == detail


async def test_network_failure_can_use_a_working_backup(configured):
    class APIConnectionError(Exception):
        pass

    calls = []
    router = PlannerRouter(
        "openai",
        factory({"openai": APIConnectionError("private transport detail"), "gemini": response()}, calls),
    )
    _ = [e async for e in router.stream([])]
    assert calls == ["openai", "gemini"] and router.active_provider == "gemini"
    assert router.attempts[0]["error_type"] == "APIConnectionError"
    assert "private transport" not in str(router.metrics())


def test_pasted_provider_keys_do_not_retain_leading_or_trailing_whitespace():
    from app.config import Settings
    configured = Settings(_env_file=None, openai_api_key="  test-openai\n", gemini_api_key="test-gemini\r\n", groq_api_key=" test-groq ")
    assert configured.openai_api_key == "test-openai"
    assert configured.gemini_api_key == "test-gemini"
    assert configured.groq_api_key == "test-groq"
