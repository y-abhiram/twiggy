"""Shared-cart ownership, privacy and end-to-end checkout safety."""

import time
from app.db import SessionLocal
from app.models import GroupSession, Confirmation


def setup(client, auth, **profile):
    host = auth(budget=100000, **profile)
    restaurants = client.get("/api/restaurants", headers=host).json()["restaurants"]
    restaurant_id = restaurants[0]["id"]
    response = client.post(
        "/api/groups",
        headers=host,
        json={"restaurant_id": restaurant_id, "name": "Lunch together", "display_name": "Host"},
    )
    assert response.status_code == 201, response.text
    return host, response.json()


def join(client, group, headers, name="Friend"):
    return client.post(
        "/api/groups/join",
        headers=headers,
        json={"invite_token": group["invite_token"], "display_name": name},
    )


def add(client, group, headers, dish=None, quantity=1, **extra):
    if dish is None:
        dish = next(
            d
            for d in client.get(f"/api/groups/{group['id']}/menu", headers=headers).json()["dishes"]
            if d["eligible"]
        )
    response = client.put(
        f"/api/groups/{group['id']}/items",
        headers=headers,
        json={"dish_id": dish["id"], "quantity": quantity, **extra},
    )
    return dish, response


def test_group_contributions_are_private_and_owned(client, auth):
    host, group = setup(client, auth)
    friend, stranger = auth(), auth()
    assert client.get(f"/api/groups/{group['id']}", headers=stranger).status_code == 404
    preview = client.get("/api/groups/invite/" + group["invite_token"]).json()
    assert "members" not in preview and "items" not in preview and "address" not in preview
    joined = join(client, group, friend).json()
    assert joined["invite_token"] is None
    dish, response = add(client, group, friend)
    assert response.status_code == 200, response.text
    assert client.get("/api/cart", headers=host).json()["items"] == []
    assert client.get("/api/cart", headers=friend).json()["items"] == []
    friend_id = client.get("/api/profile", headers=friend).json()["id"]
    blocked = client.put(
        f"/api/groups/{group['id']}/items",
        headers=host,
        json={"dish_id": dish["id"], "quantity": 2, "contributor_id": friend_id},
    )
    assert blocked.status_code == 403
    assert (
        client.put(
            f"/api/groups/{group['id']}/items",
            headers=host,
            json={"dish_id": dish["id"], "quantity": 0, "contributor_id": friend_id},
        ).status_code
        == 200
    )


def test_group_order_uses_host_cart_and_confirmation_and_stops_late_edits(client, auth):
    host, group = setup(client, auth)
    friend = auth()
    assert join(client, group, friend).status_code == 200
    dish, response = add(client, group, friend)
    assert response.status_code == 200
    assert client.post(f"/api/groups/{group['id']}/prepare", headers=friend, json={}).status_code == 403
    response = client.post(f"/api/groups/{group['id']}/prepare", headers=host, json={})
    assert response.status_code == 200, response.text
    assert response.json()["status"] == "LOCKED"
    assert add(client, group, friend, dish)[1].status_code == 409
    assert client.post("/api/cart/items", headers=host, json={"dish_id": dish["id"]}).status_code == 409
    preview = client.post("/api/orders/preview", headers=host).json()
    with SessionLocal() as db:
        assert db.get(Confirmation, preview["confirmation_id"]).group_id == group["id"]
    placed = client.post("/api/orders", headers=host, json={"confirmation_id": preview["confirmation_id"]})
    assert placed.status_code == 200, placed.text
    assert client.get("/api/orders", headers=friend).json()["orders"] == []
    friend_group = client.get(f"/api/groups/{group['id']}", headers=friend).json()
    assert friend_group["status"] == "ORDERED" and friend_group["order_id"] is None
    assert client.get("/api/orders/" + placed.json()["order_id"], headers=friend).status_code == 404
    assert client.post("/api/cart/items", headers=host, json={"dish_id": dish["id"]}).status_code == 200


def test_join_and_checkout_recheck_every_members_current_diet(client, auth):
    host, group = setup(client, auth)
    friend = auth()
    assert join(client, group, friend).status_code == 200
    menu = client.get(f"/api/groups/{group['id']}/menu", headers=host).json()["dishes"]
    dish = next(d for d in menu if d["eligible"] and not d["jain_friendly"])
    assert add(client, group, host, dish)[1].status_code == 200
    jain = auth(diet="jain")
    assert join(client, group, jain).status_code == 409
    assert client.post(f"/api/groups/{group['id']}/prepare", headers=host, json={}).status_code == 200
    preview = client.post("/api/orders/preview", headers=host).json()
    profile = client.get("/api/profile", headers=friend).json()
    allowed = {k: profile[k] for k in ("diet", "allergens", "city", "budget", "address", "lat", "lng")}
    allowed["diet"] = "jain"
    assert client.put("/api/profile", headers=friend, json=allowed).status_code == 200
    placed = client.post("/api/orders", headers=host, json={"confirmation_id": preview["confirmation_id"]})
    assert placed.status_code == 409, placed.text
    assert placed.json()["code"] == "GROUP_SAFETY_CONFLICT"
    assert client.get("/api/orders", headers=host).json()["orders"] == []


def test_group_menu_and_add_enforce_all_member_allergens(client, auth):
    host, group = setup(client, auth)
    friend = auth(allergens=["dairy"])
    assert join(client, group, friend).status_code == 200
    menu = client.get(f"/api/groups/{group['id']}/menu", headers=host).json()["dishes"]
    unsafe = next((d for d in menu if "dairy" in d["allergens"]), None)
    if unsafe:
        assert not unsafe["eligible"]
        assert add(client, group, host, unsafe)[1].status_code == 409
    safe = next(d for d in menu if d["eligible"])
    assert add(client, group, friend, safe)[1].status_code == 200


def test_group_prepare_is_reversible_and_requires_personal_cart_replacement_consent(client, auth):
    host, group = setup(client, auth)
    dish, _ = add(client, group, host)
    assert (
        client.post("/api/cart/items", headers=host, json={"dish_id": dish["id"], "quantity": 3}).status_code
        == 200
    )
    assert client.post(f"/api/groups/{group['id']}/prepare", headers=host, json={}).status_code == 409
    assert client.get("/api/cart", headers=host).json()["items"][0]["quantity"] == 3
    assert (
        client.post(
            f"/api/groups/{group['id']}/prepare", headers=host, json={"replace_cart": True}
        ).status_code
        == 200
    )
    preview = client.post("/api/orders/preview", headers=host).json()
    assert client.post(f"/api/groups/{group['id']}/reopen", headers=host).status_code == 200
    assert client.get("/api/cart", headers=host).json()["items"] == []
    assert (
        client.post(
            "/api/orders", headers=host, json={"confirmation_id": preview["confirmation_id"]}
        ).status_code
        == 409
    )


def test_invite_rotation_expiry_city_and_member_leave(client, auth):
    host, group = setup(client, auth)
    old_token = group["invite_token"]
    updated = client.post(f"/api/groups/{group['id']}/invite", headers=host).json()
    assert updated["invite_token"] != old_token
    assert join(client, group, auth()).status_code == 404
    assert join(client, updated, auth(city="Mumbai")).status_code == 409
    friend = auth()
    assert join(client, updated, friend).status_code == 200
    add(client, updated, friend)
    assert client.post(f"/api/groups/{group['id']}/leave", headers=friend).status_code == 200
    assert client.get(f"/api/groups/{group['id']}", headers=friend).status_code == 404
    with SessionLocal.begin() as db:
        db.get(GroupSession, group["id"]).invite_expires_at = time.time() - 1
    assert join(client, updated, auth()).status_code == 404
    assert client.post(f"/api/groups/{group['id']}/close", headers=host).status_code == 200


def test_combined_group_quantity_is_bounded_across_contributors(client, auth):
    host, group = setup(client, auth)
    friend = auth()
    assert join(client, group, friend).status_code == 200
    dish, response = add(client, group, host, quantity=70)
    assert response.status_code == 200
    assert add(client, group, friend, dish, quantity=31)[1].status_code == 409
    assert add(client, group, friend, dish, quantity=30)[1].status_code == 200
    assert (
        sum(i["quantity"] for i in client.get(f"/api/groups/{group['id']}", headers=host).json()["items"])
        == 100
    )


def test_ordered_group_keeps_snapshot_prices_and_allows_new_group(client, auth):
    from app.models import Dish

    host, group = setup(client, auth)
    dish, _ = add(client, group, host)
    total = client.get(f"/api/groups/{group['id']}", headers=host).json()["total"]
    client.post(f"/api/groups/{group['id']}/prepare", headers=host, json={}).raise_for_status()
    preview = client.post("/api/orders/preview", headers=host).json()
    client.post(
        "/api/orders", headers=host, json={"confirmation_id": preview["confirmation_id"]}
    ).raise_for_status()
    with SessionLocal.begin() as db:
        db.get(Dish, dish["id"]).price_paise += 12300
    history = client.get(f"/api/groups/{group['id']}", headers=host).json()
    assert history["total"] == total
    assert history["status"] == "ORDERED"
    assert all(item["blocked_reason"] is None for item in history["items"])
    response = client.post(
        "/api/groups",
        headers=host,
        json={"restaurant_id": group["restaurant_id"], "name": "Next lunch", "display_name": "Host"},
    )
    assert response.status_code == 201, response.text
