import uuid
from sqlalchemy import select, func
from app.db import SessionLocal
from app.models import User


def test_anonymous_catalogue_does_not_create_users(client):
    with SessionLocal() as db:
        before = db.scalar(select(func.count()).select_from(User))
    data = client.get("/api/catalogue?city=Bengaluru&diet=veg&allergens=peanut").json()
    assert data["restaurants"]
    restaurant = data["restaurants"][0]
    menu = client.get(
        f"/api/catalogue/{restaurant['id']}/menu?city=Bengaluru&diet=veg&allergens=peanut"
    ).json()
    assert menu["dishes"] and any(d["eligible"] for d in menu["dishes"])
    with SessionLocal() as db:
        assert before == db.scalar(select(func.count()).select_from(User))


def test_guest_favourites_are_private_and_survive_registration(client, safe_dish):
    profile = {"diet": "veg", "city": "Bengaluru", "allergens": [], "budget": 500}
    result = client.post("/api/auth/guest", json=profile)
    assert result.status_code == 201
    headers = {"Authorization": "Bearer " + result.json()["token"]}
    me = client.get("/api/profile", headers=headers).json()
    assert me["is_guest"] and not me["is_demo"]
    from app.models import Dish

    with SessionLocal() as db:
        restaurant_id = db.get(Dish, safe_dish).restaurant_id
    client.post(f"/api/favourites/{restaurant_id}", headers=headers).raise_for_status()
    client.post(
        "/api/cart/items", headers=headers, json={"dish_id": safe_dish, "quantity": 2}
    ).raise_for_status()
    signup = client.post(
        "/api/auth/signup",
        headers=headers,
        json={
            "email": f"{uuid.uuid4().hex}@example.com",
            "password": "a-long-good-password",
            "name": "Asha",
            "profile": profile,
        },
    )
    assert signup.status_code == 201, signup.text
    updated = {"Authorization": "Bearer " + signup.json()["token"]}
    account = client.get("/api/profile", headers=updated).json()
    assert account["id"] == me["id"] and not account["is_guest"]
    assert client.get("/api/cart", headers=updated).json()["items"][0]["quantity"] == 2
    assert restaurant_id in client.get("/api/favourites", headers=updated).json()["restaurant_ids"]
    other = client.post("/api/auth/guest", json=profile).json()["token"]
    assert (
        client.get("/api/favourites", headers={"Authorization": "Bearer " + other}).json()["restaurant_ids"]
        == []
    )


def test_delivery_snapshot_and_safe_reorder(client, auth, safe_dish):
    headers = auth(budget=100000, address="Flat 12, Main Road, Bengaluru")
    client.post(
        "/api/cart/items", headers=headers, json={"dish_id": safe_dish, "quantity": 2}
    ).raise_for_status()
    preview = client.post("/api/orders/preview", headers=headers).json()
    order = client.post(
        "/api/orders", headers=headers, json={"confirmation_id": preview["confirmation_id"]}
    ).json()
    assert order["delivery"]["address"] == "Flat 12, Main Road, Bengaluru"
    assert order["delivery"]["simulated"] is True
    response = client.post(f"/api/orders/{order['order_id']}/reorder", headers=headers, json={})
    assert response.status_code == 200 and response.json()["items"][0]["quantity"] == 2
    conflict = client.post(f"/api/orders/{order['order_id']}/reorder", headers=headers, json={})
    assert conflict.status_code == 409 and conflict.json()["code"] == "CART_NOT_EMPTY"
    replace = client.post(
        f"/api/orders/{order['order_id']}/reorder", headers=headers, json={"replace_cart": True}
    )
    assert replace.status_code == 200 and replace.json()["items"][0]["quantity"] == 2


def test_failed_restaurant_switch_preserves_cart(client, auth, safe_dish):
    headers = auth()
    client.post(
        "/api/cart/items", headers=headers, json={"dish_id": safe_dish, "quantity": 2}
    ).raise_for_status()
    failed = client.post("/api/cart/switch", headers=headers, json={"dish_id": "invalid", "quantity": 1})
    assert failed.status_code == 404
    assert client.get("/api/cart", headers=headers).json()["items"][0]["quantity"] == 2


def test_customer_search_handles_plural_and_reordered_words(client):
    singular = client.get("/api/catalogue?city=Bengaluru&query=noodle").json()
    plural = client.get("/api/catalogue?city=Bengaluru&query=noodles").json()
    assert singular["restaurants"] and singular["restaurants"] == plural["restaurants"]
    normal = client.get("/api/catalogue?city=Bengaluru&query=masala%20dosa").json()
    reversed_words = client.get("/api/catalogue?city=Bengaluru&query=dosa%20masala").json()
    assert normal["restaurants"] == reversed_words["restaurants"]
