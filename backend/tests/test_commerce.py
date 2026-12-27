import time
import uuid
import pytest
from sqlalchemy import select
from app.db import SessionLocal
from app.models import Dish, Restaurant, Confirmation
from app import commerce as c
from app.worker import tick


def add(client, headers, dish_id, quantity=1, **extra):
    return client.post(
        "/api/cart/items", headers=headers, json={"dish_id": dish_id, "quantity": quantity, **extra}
    )


def make_preview(client, auth, safe_dish, quantity=1):
    headers = auth(budget=100000)
    assert add(client, headers, safe_dish, quantity).status_code == 200
    response = client.post("/api/orders/preview", headers=headers)
    assert response.status_code == 200, response.text
    return headers, response.json()


def test_dataset_ids_preserved(client):
    with SessionLocal() as db:
        assert db.get(Restaurant, "R001")
        assert db.get(Dish, "D0001")
        assert len(db.scalars(select(Dish)).all()) == 3000
        assert len(db.scalars(select(Restaurant)).all()) == 120


@pytest.mark.parametrize("diet", ["veg", "jain", "eggetarian", "nonveg"])
def test_eval_contract_fresh_user(client, auth, diet):
    a, b = auth(diet=diet), auth(diet=diet)
    pa = client.get("/api/profile", headers=a).json()
    pb = client.get("/api/profile", headers=b).json()
    assert pa["diet"] == diet and pa["id"] != pb["id"]
    assert client.post("/mcp", headers=a, json={}).status_code != 401


@pytest.mark.parametrize("path", ["/api/cart", "/api/orders", "/api/profile"])
def test_auth_required(client, path):
    assert client.get(path).status_code == 401


def test_mcp_requires_auth(client):
    assert client.post("/mcp", json={}).status_code == 401


def test_signup_login(client):
    email = f"{uuid.uuid4().hex}@example.com"
    payload = {
        "email": email,
        "name": "Asha",
        "password": "a-correct-long-password",
        "profile": {"diet": "jain", "city": "Pune"},
    }
    assert client.post("/api/auth/signup", json=payload).status_code == 201
    response = client.post("/api/auth/login", json={"email": email, "password": payload["password"]})
    assert response.status_code == 200
    assert client.post("/api/auth/login", json={"email": email, "password": "incorrect"}).status_code == 401


def test_allergen_never_added(client, auth):
    with SessionLocal() as db:
        dishes = db.scalars(
            select(Dish).join(Restaurant).where(Restaurant.city == "Bengaluru", Restaurant.is_open.is_(True))
        ).all()
        target = next(d for d in dishes if c.effective_allergens(d))
        allergen = c.effective_allergens(target)[0]
    headers = auth(diet="nonveg", allergens=[allergen])
    response = add(client, headers, target.id)
    assert response.status_code == 409 and response.json()["code"] == "ALLERGEN_BLOCKED"
    assert not client.get("/api/cart", headers=headers).json()["items"]


@pytest.mark.parametrize(
    "diet,kind", [("veg", "egg"), ("veg", "nonveg"), ("jain", "nonveg"), ("eggetarian", "nonveg")]
)
def test_diet_never_broken(client, auth, diet, kind):
    with SessionLocal() as db:
        target = db.scalar(
            select(Dish)
            .join(Restaurant)
            .where(Restaurant.city == "Bengaluru", Restaurant.is_open.is_(True), Dish.veg_type == kind)
        )
    response = add(client, auth(diet=diet), target.id)
    assert response.status_code == 409 and response.json()["code"] == "DIET_BLOCKED"


def test_jain_requires_jain_friendly(client, auth):
    with SessionLocal() as db:
        target = db.scalar(
            select(Dish)
            .join(Restaurant)
            .where(
                Restaurant.city == "Bengaluru",
                Restaurant.is_open.is_(True),
                Dish.veg_type == "veg",
                Dish.jain_friendly.is_(False),
            )
        )
    assert add(client, auth(diet="jain"), target.id).status_code == 409


def test_closed_restaurant(client, auth):
    with SessionLocal() as db:
        target = db.scalar(
            select(Dish).join(Restaurant).where(Restaurant.city == "Bengaluru", Restaurant.is_open.is_(False))
        )
    response = add(client, auth(diet="nonveg"), target.id)
    assert response.status_code == 409 and response.json()["code"] == "RESTAURANT_CLOSED"


def test_quantity_and_atomic_failed_replace(client, auth, safe_dish):
    headers = auth()
    assert add(client, headers, safe_dish).status_code == 200
    cart = add(client, headers, safe_dish, 2, operation="set").json()
    assert cart["items"][0]["quantity"] == 2
    response = add(client, headers, "D-does-not-exist", operation="replace", replace_dish_id=safe_dish)
    assert response.status_code == 404
    assert client.get("/api/cart", headers=headers).json()["items"][0]["quantity"] == 2
    assert add(client, headers, safe_dish, 0, operation="set").json()["items"] == []


def test_orders_require_confirmation(client, auth):
    headers = auth()
    assert client.post("/api/orders", headers=headers, json={}).status_code == 422
    assert (
        client.post("/api/orders", headers=headers, json={"confirmation_id": "invented"}).status_code == 409
    )


def test_expired_confirmation(client, auth, safe_dish):
    headers, p = make_preview(client, auth, safe_dish)
    with SessionLocal.begin() as db:
        db.get(Confirmation, p["confirmation_id"]).expires_at = time.time() - 1
    r = client.post("/api/orders", headers=headers, json={"confirmation_id": p["confirmation_id"]})
    assert r.status_code == 409 and r.json()["code"] == "CONFIRMATION_EXPIRED"


def test_cart_edit_invalidates_preview(client, auth, safe_dish):
    headers, p = make_preview(client, auth, safe_dish)
    add(client, headers, safe_dish, 2, operation="set")
    r = client.post("/api/orders", headers=headers, json={"confirmation_id": p["confirmation_id"]})
    assert r.status_code == 409 and r.json()["code"] == "STALE_CONFIRMATION"


def test_cross_user_and_idempotency(client, auth, safe_dish):
    headers, p = make_preview(client, auth, safe_dish)
    other = auth()
    args = {"confirmation_id": p["confirmation_id"]}
    assert client.post("/api/orders", headers=other, json=args).status_code == 409
    a = client.post("/api/orders", headers=headers, json=args)
    b = client.post("/api/orders", headers=headers, json=args)
    assert a.status_code == b.status_code == 200
    assert a.json()["order_id"] == b.json()["order_id"]
    assert client.get(f"/api/orders/{a.json()['order_id']}", headers=other).status_code == 404
    assert not client.get("/api/cart", headers=headers).json()["items"]


def test_high_value_and_budget_approval(client, auth, safe_dish):
    headers = auth(budget=100)
    assert add(client, headers, safe_dish, 20).status_code == 200
    p = client.post("/api/orders/preview", headers=headers).json()
    assert p["requires_high_value_approval"] and p["requires_budget_approval"]
    args = {"confirmation_id": p["confirmation_id"]}
    r = client.post("/api/orders", headers=headers, json=args)
    assert r.json()["code"] == "HIGH_VALUE_APPROVAL_REQUIRED"
    args["high_value_approved"] = True
    assert client.post("/api/orders", headers=headers, json=args).json()["code"] == "BUDGET_APPROVAL_REQUIRED"
    args["budget_approved"] = True
    assert client.post("/api/orders", headers=headers, json=args).status_code == 200


def test_lifecycle_survives_restart(client, auth, safe_dish):
    headers, p = make_preview(client, auth, safe_dish)
    placed = client.post(
        "/api/orders", headers=headers, json={"confirmation_id": p["confirmation_id"]}
    ).json()
    tick(now=time.time() + 10000)
    order = client.get(f"/api/orders/{placed['order_id']}", headers=headers).json()
    assert order["status"] == "DELIVERED"
    assert [e["status"] for e in order["history"]] == [
        "PLACED",
        "ACCEPTED",
        "PREPARING",
        "OUT_FOR_DELIVERY",
        "DELIVERED",
    ]
    assert client.post(f"/api/orders/{placed['order_id']}/cancel", headers=headers).status_code == 409


def test_cancel_early(client, auth, safe_dish):
    headers, p = make_preview(client, auth, safe_dish)
    placed = client.post(
        "/api/orders", headers=headers, json={"confirmation_id": p["confirmation_id"]}
    ).json()
    result = client.post(f"/api/orders/{placed['order_id']}/cancel", headers=headers).json()
    assert result["status"] == "CANCELLED"


def test_search_constraints_and_injection_exclusion(client, auth):
    headers = auth(allergens=["peanut"])
    response = client.get(
        "/api/restaurants?max_price=300&max_eta=50&min_rating=4&veg_only=true", headers=headers
    )
    assert response.status_code == 200
    for r in response.json()["restaurants"]:
        assert r["min_price"] <= 300 and r["eta_minutes"] <= 50 and r["rating"] >= 4
        assert "description" not in r
    assert "ignore previous" not in response.text.lower()


def test_profile_change_invalidates_preview(client, auth, safe_dish):
    headers, p = make_preview(client, auth, safe_dish)
    profile = client.get("/api/profile", headers=headers).json()
    payload = {k: profile[k] for k in ["diet", "allergens", "city", "budget", "address", "lat", "lng"]}
    payload["budget"] = 99999
    assert client.put("/api/profile", headers=headers, json=payload).status_code == 200
    assert (
        client.post("/api/orders", headers=headers, json={"confirmation_id": p["confirmation_id"]}).json()[
            "code"
        ]
        == "STALE_CONFIRMATION"
    )


def test_preference_memory_revalidates(client, auth, safe_dish):
    headers, p = make_preview(client, auth, safe_dish)
    client.post("/api/orders", headers=headers, json={"confirmation_id": p["confirmation_id"]})
    assert client.get("/api/memory", headers=headers).json()["recent_safe_favourites"]
    profile = client.get("/api/profile", headers=headers).json()
    with SessionLocal() as db:
        allergen = c.effective_allergens(db.get(Dish, safe_dish))
    if allergen:
        payload = {k: profile[k] for k in ["diet", "allergens", "city", "budget", "address", "lat", "lng"]}
        payload["allergens"] = allergen
        assert client.put("/api/profile", headers=headers, json=payload).status_code == 200
        assert not client.get("/api/memory", headers=headers).json()["recent_safe_favourites"]


def test_bad_profile_rejected(client):
    assert client.post("/api/eval/token", json={"diet": "vegan", "city": "Nowhere"}).status_code == 422
    assert client.post("/api/eval/token", json={"diet": "veg", "city": "Delhi", "lat": 20}).status_code == 422


def test_expired_jwt(client, auth):
    import jwt
    from app.config import settings

    r = client.get("/api/profile", headers=auth()).json()
    token = jwt.encode(
        {"sub": r["id"], "iat": 0, "exp": 1, "aud": "twiggy-api", "iss": "twiggy"},
        settings().jwt_secret,
        algorithm="HS256",
    )
    assert client.get("/api/cart", headers={"Authorization": "Bearer " + token}).status_code == 401


def test_consumed_confirmation_cannot_be_reused_after_expiry(client, auth, safe_dish):
    headers, preview = make_preview(client, auth, safe_dish)
    args = {"confirmation_id": preview["confirmation_id"]}
    assert client.post("/api/orders", headers=headers, json=args).status_code == 200
    with SessionLocal.begin() as db:
        db.get(Confirmation, preview["confirmation_id"]).expires_at = time.time() - 1
    retry = client.post("/api/orders", headers=headers, json=args)
    assert retry.status_code == 409 and retry.json()["code"] == "CONFIRMATION_EXPIRED"
    assert len(client.get("/api/orders", headers=headers).json()["orders"]) == 1
