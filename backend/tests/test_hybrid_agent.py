"""Hybrid routing and cart invariants with real commerce transactions and no cloud keys."""

from contextlib import asynccontextmanager
from types import SimpleNamespace
import pytest
from app import agent, commerce
from app.auth import decode_token
from app.config import settings
from app.db import SessionLocal
from app.planning import local_plan
from app.schemas import ChatInput
from app.models import Conversation


@pytest.fixture
def hybrid(client, auth, monkeypatch):
    headers = auth()
    token = headers["Authorization"].split()[1]
    uid = decode_token(token)
    for name in ("groq_api_key", "gemini_api_key", "openai_api_key"):
        monkeypatch.setattr(settings(), name, "")

    class Transport:
        async def call_tool(self, name, args):
            fn = {
                "search_restaurants": commerce.search,
                "get_menu": commerce.menu,
                "view_cart": commerce.cart,
                "add_to_cart": commerce.change_cart,
                "preview_order": commerce.preview,
                "place_order": commerce.place,
                "track_order": commerce.track,
                "cancel_order": commerce.cancel,
            }[name]
            with SessionLocal.begin() as db:
                try:
                    result = fn(db, uid, **args).model_dump(mode="json")
                except commerce.CommerceError as exc:
                    result = {"error": exc.message}
            return SimpleNamespace(isError=False, structuredContent=result)

    @asynccontextmanager
    async def connection(_):
        yield Transport()

    monkeypatch.setattr(agent, "mcp_client", connection)
    cid = agent.acquire(uid, None)

    async def send(text):
        return [e async for e in agent.run_agent(uid, token, ChatInput(message=text, provider="groq"), cid)]

    return send, headers, cid


@pytest.mark.parametrize(
    "text",
    [
        "get me a mild dosa below ₹450",
        "add three idlis",
        "find a vegan meal within 35 minutes under ₹600",
        "make it three",
        "swap the paneer for something less spicy",
        "track my order",
        "show my cart",
        "order my usual",
        "get dinner without dairy under 700",
    ],
)
def test_routine_holdout_language_has_local_plan(text):
    assert local_plan(text, True) is not None


def test_complex_language_defers_instead_of_silently_dropping_meaning():
    assert local_plan("a meal evoking coastal childhood memories") is None
    assert local_plan("not vegetarian please") is None
    assert local_plan("make it two and remove the rice", True) is None


def test_eta_is_not_confused_with_explicit_money_cap():
    plan = local_plan("food within 35 minutes under ₹420")
    assert plan.max_total == 420 and plan.max_eta == 35


async def test_keyless_order_edit_preview_approval_tracking(client, hybrid):
    send, headers, cid = hybrid
    events = await send("get me vegetarian dinner under ₹900")
    preview = next(e["data"] for e in events if e["event"] == "preview")
    assert preview["cart"]["items"] and preview["cart"]["total"] <= 900
    done = events[-1]["data"]
    assert done["route"] == "local" and done["llm_requests"] == 0 and done["cost_usd"] == 0
    assert not client.get("/api/orders", headers=headers).json()["orders"]
    events = await send("make it two")
    # Exact quantity is either affordable or rejected without changing the old cart.
    cart = client.get("/api/cart", headers=headers).json()
    assert cart["total"] <= 900
    if preview["cart"]["total"] * 2 <= 900:
        assert cart["items"][0]["quantity"] == 2
        assert any(e["event"] == "preview" for e in events)
    else:
        assert cart["items"][0]["quantity"] == 1
        assert any("exceed" in e["data"].get("delta", "") for e in events)
        await send("preview")
    await send("yes")
    orders = client.get("/api/orders", headers=headers).json()["orders"]
    assert len(orders) == 1
    events = await send("track my order")
    assert any(e["event"] == "tool_result" and e["data"]["name"] == "track_order" for e in events)
    with SessionLocal() as db:
        assert db.get(Conversation, cid).pending_confirmation is None


async def test_new_request_clears_approval_and_never_silently_switches_restaurant(client, hybrid):
    send, headers, _ = hybrid
    await send("veg dinner under 800")
    before = client.get("/api/cart", headers=headers).json()
    assert before["items"]
    events = await send("order from A Restaurant That Does Not Exist")
    assert not any(e["event"] == "preview" for e in events)
    # Complex unknown names without a key fail explicitly and preserve the cart.
    assert client.get("/api/cart", headers=headers).json() == before
    await send("yes")
    assert not client.get("/api/orders", headers=headers).json()["orders"]


async def test_typed_provider_plan_executes_same_mcp_path(client, hybrid, monkeypatch):
    send, _, _ = hybrid
    monkeypatch.setattr(settings(), "groq_api_key", "test-key")

    class Provider:
        def __init__(self, **kwargs):
            assert kwargs["max_retries"] == 0
            self.chat = SimpleNamespace(completions=self)

        async def __aenter__(self):
            return self

        async def __aexit__(self, *args):
            pass

        async def create(self, **kwargs):
            assert [t["function"]["name"] for t in kwargs["tools"]] == ["plan_food_request"]
            return SimpleNamespace(
                usage=SimpleNamespace(prompt_tokens=25, completion_tokens=10),
                choices=[
                    SimpleNamespace(
                        message=SimpleNamespace(
                            tool_calls=[
                                SimpleNamespace(
                                    function=SimpleNamespace(
                                        name="plan_food_request",
                                        arguments='{"action":"order","diet":"veg","max_total":800}',
                                    )
                                )
                            ]
                        )
                    )
                ],
            )

    monkeypatch.setattr(agent, "AsyncOpenAI", Provider)
    events = await send("Something evoking a comforting childhood supper")
    assert any(e["event"] == "preview" for e in events)
    assert events[-1]["data"]["llm_requests"] == 1
    assert events[-1]["data"]["route"] == "llm"


async def test_swap_requires_strictly_less_spice_and_retains_hard_budget(client, hybrid):
    send, headers, _ = hybrid
    first = await send("spicy vegetarian dinner under ₹800")
    original = next(e["data"]["cart"] for e in first if e["event"] == "preview")
    old = original["items"][0]
    events = await send("swap the " + old["name"] + " for something less spicy")
    cart = client.get("/api/cart", headers=headers).json()
    assert cart["total"] <= 800
    if any(e["event"] == "preview" for e in events):
        assert cart["items"][0]["spice_level"] < old["spice_level"]
        assert cart["items"][0]["quantity"] == old["quantity"]
    else:
        assert cart == original


async def test_soft_default_budget_does_not_reduce_requested_quantity(client, hybrid):
    send, headers, _ = hybrid
    events = await send("order ten dosas")
    preview = next(e["data"] for e in events if e["event"] == "preview")
    assert preview["cart"]["items"][0]["quantity"] == 10
    assert preview["cart"]["high_value"]
    await send("yes")
    assert not client.get("/api/orders", headers=headers).json()["orders"]
    await send("yes")
    assert len(client.get("/api/orders", headers=headers).json()["orders"]) == 1


def test_provider_exclusions_are_normalized_and_unknown_exclusions_rejected():
    from pydantic import ValidationError
    from app.planning import FoodPlan

    assert FoodPlan(action="order", exclude_allergens=["Peanuts", "Milk"]).exclude_allergens == [
        "dairy",
        "peanut",
    ]
    with pytest.raises(ValidationError):
        FoodPlan(action="order", exclude_allergens=["not-a-known-allergen"])


def test_local_allergen_lists_are_complete_and_uncertain_wording_defers():
    assert local_plan("veg lunch without peanuts and cashews under 600").exclude_allergens == [
        "peanut",
        "tree_nut",
    ]
    assert local_plan("chinese food soy allergy") is None
    assert local_plan("vegetarian food without onion") is None


async def test_rate_limit_fallback_previews_once_and_approval_uses_no_model(client, hybrid, monkeypatch):
    from test_provider_routing import factory, Limited, response
    from app import provider_routing

    send, headers, cid = hybrid
    monkeypatch.setattr(settings(), "groq_api_key", "fake-groq")
    monkeypatch.setattr(settings(), "openai_api_key", "fake-openai")
    monkeypatch.setattr(provider_routing, "_provider_backoff", {})
    calls = []
    monkeypatch.setattr(
        agent, "AsyncOpenAI", factory({"groq": Limited("private"), "openai": response()}, calls)
    )
    events = await send("A comforting supper evocative of childhood")
    assert calls == ["groq", "openai"]
    assert len([e for e in events if e["event"] == "preview"]) == 1
    assert events[-1]["data"]["provider"] == "openai"
    assert events[-1]["data"]["fallback_used"]
    assert client.get("/api/orders", headers=headers).json()["orders"] == []
    with SessionLocal() as db:
        assert (
            db.get(Conversation, cid).messages[-1]["provider_notice"]
            == "Groq is unavailable; using OpenAI for this request."
        )
    approved = await send("yes")
    assert approved[-1]["data"]["llm_requests"] == 0
    assert len(client.get("/api/orders", headers=headers).json()["orders"]) == 1
    assert calls == ["groq", "openai"]


async def test_menu_pruning_keeps_the_exhaustive_best_dish(client, hybrid):
    from app.execution import Execution
    from app.planning import FoodPlan

    send, headers, _ = hybrid
    plan = FoodPlan(action="order", diet="veg", max_total=800)
    profile = client.get("/api/profile", headers=headers).json()
    policy = Execution(None, None, profile, {}, [])
    restaurants = client.get("/api/restaurants?limit=30&max_price=800", headers=headers).json()["restaurants"]
    exhaustive = []
    for restaurant in restaurants:
        if restaurant["cuisine"] == "Desserts":
            continue
        dishes = client.get(
            f"/api/restaurants/{restaurant['id']}/menu?max_price=800", headers=headers
        ).json()["dishes"]
        for dish in dishes:
            if policy.fits(dish, plan):
                exhaustive.append(
                    (
                        dish["price"] <= profile["budget"],
                        dish["rating"],
                        restaurant["rating"],
                        -dish["eta_minutes"],
                        dish["id"],
                    )
                )
    expected = max(exhaustive, key=lambda item: item[:4])[4]
    events = await send("vegetarian dinner under 800")
    preview = next(e["data"] for e in events if e["event"] == "preview")
    assert preview["cart"]["items"][0]["dish_id"] == expected
    calls = [e for e in events if e["event"] == "tool_start" and e["data"]["name"] == "get_menu"]
    assert len(calls) < len(restaurants) // 2


async def test_menu_pruning_does_not_skip_a_higher_rated_dish_at_lower_rated_restaurant(client, hybrid):
    from app.models import Dish, Restaurant
    from sqlalchemy import select

    send, headers, _ = hybrid
    with SessionLocal.begin() as db:
        dish = db.scalar(
            select(Dish)
            .join(Restaurant)
            .where(
                Restaurant.city == "Bengaluru",
                Restaurant.is_open.is_(True),
                Restaurant.cuisine != "Desserts",
                Dish.veg_type == "veg",
            )
            .order_by(Restaurant.rating.asc(), Dish.id)
            .limit(1)
        )
        old_rating, old_price, target = dish.rating, dish.price_paise, dish.id
        dish.rating, dish.price_paise = 5.0, 10000
    try:
        events = await send("vegetarian dinner under 800")
        preview = next(e["data"] for e in events if e["event"] == "preview")
        assert preview["cart"]["items"][0]["dish_id"] == target
        assert preview["cart"]["total"] <= 800
        assert not client.get("/api/orders", headers=headers).json()["orders"]
    finally:
        with SessionLocal.begin() as db:
            dish = db.get(Dish, target)
            dish.rating, dish.price_paise = old_rating, old_price
