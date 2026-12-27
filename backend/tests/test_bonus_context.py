from datetime import datetime
from types import SimpleNamespace
import httpx
import pytest
from app import suggestions
from app.language import normalize_hinglish
from app.planning import local_plan
from app.schemas import CITIES


@pytest.mark.parametrize(
    "hour,expected",
    [
        (4, "late-night"),
        (5, "breakfast"),
        (10, "breakfast"),
        (11, "lunch"),
        (16, "snack"),
        (19, "dinner"),
        (23, "dinner"),
    ],
)
def test_india_meal_period_boundaries(hour, expected):
    assert suggestions.meal_period(datetime(2026, 1, 1, hour, tzinfo=suggestions.IST)) == expected


def test_time_suggestions_are_safe_and_do_not_fetch_weather_by_default(client, monkeypatch):
    async def forbidden(_):
        raise AssertionError("Weather is opt-in")

    monkeypatch.setattr(suggestions, "city_weather", forbidden)
    response = client.get(
        "/api/suggestions", params={"city": "Bengaluru", "diet": "jain", "allergens": "gluten"}
    )
    assert response.status_code == 200
    data = response.json()
    assert data["timezone"] == "Asia/Kolkata" and data["weather_status"] == "off" and data["weather"] is None
    assert data["items"]
    for item in data["items"]:
        assert item["eligible"] and item["jain_friendly"] and item["veg_type"] == "veg"
        assert "gluten" not in item["allergens"]


async def test_weather_uses_city_centres_and_caches_real_response(monkeypatch):
    calls = []

    class Client:
        def __init__(self, **kwargs):
            pass

        async def __aenter__(self):
            return self

        async def __aexit__(self, *args):
            pass

        async def get(self, url, params):
            calls.append((url, params))
            return SimpleNamespace(
                raise_for_status=lambda: None,
                json=lambda: {
                    "current": {
                        "temperature_2m": 18,
                        "weather_code": 63,
                        "time": datetime.now(suggestions.IST).isoformat(),
                    }
                },
            )

    monkeypatch.setattr(suggestions.httpx, "AsyncClient", Client)
    monkeypatch.setattr(suggestions, "_weather_cache", {})
    first = await suggestions.city_weather("Pune")
    assert first["temperature_c"] == 18 and first["label"] == "Rain"
    assert await suggestions.city_weather("Pune") == first
    assert len(calls) == 1
    assert calls[0][1]["latitude"] == CITIES["Pune"][0]
    assert calls[0][1]["longitude"] == CITIES["Pune"][1]
    assert "address" not in calls[0][1] and "user_id" not in calls[0][1]


async def test_weather_failure_never_invents_conditions(monkeypatch):
    class Client:
        def __init__(self, **kwargs):
            pass

        async def __aenter__(self):
            return self

        async def __aexit__(self, *args):
            pass

        async def get(self, *args, **kwargs):
            raise httpx.ConnectError("unavailable")

    monkeypatch.setattr(suggestions.httpx, "AsyncClient", Client)
    monkeypatch.setattr(suggestions, "_weather_cache", {})
    assert await suggestions.city_weather("Delhi") is None


def test_failed_weather_keeps_time_suggestions(client, monkeypatch):
    async def unavailable(_):
        return None

    monkeypatch.setattr(suggestions, "city_weather", unavailable)
    data = client.get("/api/suggestions", params={"weather": "true", "diet": "veg"}).json()
    assert data["weather_status"] == "unavailable" and data["weather"] is None
    assert data["items"] and all(item["veg_type"] == "veg" for item in data["items"])


@pytest.mark.parametrize(
    "message",
    [
        "bhai mujhe kuch teekha 300 rupaye ke andar chahiye",
        "mujhe spicy veg food 300 ke andar chahiye",
    ],
)
def test_routine_hinglish_is_local_and_preserves_budget(message):
    plan = local_plan(message)
    assert plan and plan.action == "order" and plan.max_total == 300 and plan.spice_min == 4


def test_hinglish_quantity_allergens_and_unknown_script():
    assert local_plan("ise do kar do", True).quantity == 2
    assert local_plan("do paneer biryani chahiye").quantity == 2
    assert local_plan("mujhe veg khana 400 ke andar peanut nahi").exclude_allergens == ["peanut"]
    assert local_plan("veg food बिना चीनी under 400") is None
    assert normalize_hinglish("what can you do") == "what can you do"
    assert normalize_hinglish("main course under 500") == "main course under 500"
