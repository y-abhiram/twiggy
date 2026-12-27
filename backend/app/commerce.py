"""Authoritative commerce rules. Both REST and MCP enter through this service."""

import math
import re
import time
from sqlalchemy import select, delete
from sqlalchemy.orm import Session
from .config import settings
from .models import User, Restaurant, Dish, CartItem, Confirmation, Order, OrderEvent
from .schemas import (
    CartOut,
    CartLine,
    PreviewOut,
    OrderOut,
    DishOut,
    RestaurantOut,
    SearchOut,
    MenuOut,
    normalize_allergen,
)


class CommerceError(ValueError):
    def __init__(self, code: str, message: str, status: int = 409):
        self.code, self.message, self.status = code, message, status
        super().__init__(f"{code}: {message}")


def user_for(db: Session, user_id: str, lock=False):
    stmt = select(User).where(User.id == user_id)
    if lock:
        stmt = stmt.with_for_update()
    user = db.scalar(stmt)
    if not user:
        raise CommerceError("NOT_FOUND", "User not found", 404)
    return user


def distance(restaurant: Restaurant, profile: dict):
    lat1, lat2 = math.radians(restaurant.lat), math.radians(profile["lat"])
    a = (
        math.sin((lat2 - lat1) / 2) ** 2
        + math.cos(lat1) * math.cos(lat2) * math.sin(math.radians(profile["lng"] - restaurant.lng) / 2) ** 2
    )
    return 6371 * 2 * math.asin(min(1, math.sqrt(a)))


def eta(dish: Dish, restaurant: Restaurant, profile: dict):
    return dish.prep_minutes + math.ceil(distance(restaurant, profile) / 20 * 60)


def effective_allergens(dish: Dish):
    allergens = {normalize_allergen(a) for a in dish.allergens}
    name = dish.name.lower()
    # Conservative ingredient hints supplement, never remove, dataset labels.
    hints = {
        "peanut": ["peanut", "groundnut"],
        "dairy": ["paneer", "cheese", "milk", "butter", "cream", "lassi", "yogurt"],
        "egg": ["egg"],
        "shellfish": ["prawn", "shrimp", "crab", "lobster"],
        "fish": ["fish"],
        "soy": ["tofu", "soy"],
        "tree_nut": ["cashew", "almond", "walnut", "pistachio"],
    }
    for allergen, words in hints.items():
        if any(word in name for word in words):
            allergens.add(allergen)
    if dish.veg_type == "egg":
        allergens.add("egg")
    return sorted(allergens)


def blocked(dish: Dish, profile: dict):
    collision = set(effective_allergens(dish)) & set(profile["allergens"])
    if collision:
        return "ALLERGEN_BLOCKED: contains " + ", ".join(sorted(collision))
    diet = profile["diet"]
    if diet in ("veg", "jain") and dish.veg_type != "veg":
        return "DIET_BLOCKED: requires vegetarian food"
    if diet == "jain" and not dish.jain_friendly:
        return "DIET_BLOCKED: dish is not Jain-friendly"
    if diet == "eggetarian" and dish.veg_type == "nonveg":
        return "DIET_BLOCKED: meat and fish are excluded"
    return None


def validate_dish(dish: Dish, restaurant: Restaurant, profile: dict):
    reason = blocked(dish, profile)
    if reason:
        code, message = reason.split(": ", 1)
        raise CommerceError(code, message)
    if not restaurant.is_open:
        raise CommerceError("RESTAURANT_CLOSED", "This restaurant is closed")
    if restaurant.city != profile["city"]:
        raise CommerceError("OUTSIDE_DELIVERY_AREA", "Restaurant is outside your city")


def dish_out(dish: Dish, restaurant: Restaurant, profile: dict):
    reason = blocked(dish, profile)
    return DishOut(
        id=dish.id,
        restaurant_id=dish.restaurant_id,
        name=dish.name,
        veg_type=dish.veg_type,
        jain_friendly=dish.jain_friendly,
        spice_level=dish.spice_level,
        allergens=effective_allergens(dish),
        price=dish.price_paise / 100,
        prep_minutes=dish.prep_minutes,
        rating=dish.rating,
        eta_minutes=eta(dish, restaurant, profile),
        eligible=reason is None,
        blocked_reason=reason,
    )


def search_words(text: str) -> list[str]:
    words = re.findall(r"[^\W_]+", text.casefold())
    return [
        word[:-3] + "y"
        if word.endswith("ies") and len(word) > 4
        else word[:-1]
        if word.endswith("s") and len(word) > 3 and not word.endswith(("ss", "us"))
        else word
        for word in words
    ]


def search_profile(
    db,
    profile,
    query=None,
    cuisine=None,
    veg_only=None,
    max_price=None,
    min_rating=0,
    max_eta=None,
    spice_min=None,
    spice_max=None,
    limit=12,
):
    restaurants = db.scalars(
        select(Restaurant).where(
            Restaurant.city == profile["city"], Restaurant.is_open.is_(True), Restaurant.rating >= min_rating
        )
    ).all()
    found = []
    by_restaurant = {restaurant.id: [] for restaurant in restaurants}
    if by_restaurant:
        for dish in db.scalars(select(Dish).where(Dish.restaurant_id.in_(by_restaurant))):
            by_restaurant[dish.restaurant_id].append(dish)
    terms = search_words(query) if query else []
    for r in restaurants:
        if cuisine and cuisine.lower() not in r.cuisine.lower():
            continue
        dishes = by_restaurant[r.id]
        matching = []
        for d in dishes:
            if blocked(d, profile) or (veg_only and d.veg_type != "veg"):
                continue
            if max_price is not None and d.price_paise > max_price * 100:
                continue
            if max_eta is not None and eta(d, r, profile) > max_eta:
                continue
            if spice_min is not None and d.spice_level < spice_min:
                continue
            if spice_max is not None and d.spice_level > spice_max:
                continue
            haystack = " ".join(search_words(" ".join((r.name, r.cuisine, d.name))))
            if terms and not all(term in haystack for term in terms):
                continue
            matching.append(d)
        if matching:
            found.append(
                RestaurantOut(
                    id=r.id,
                    name=r.name,
                    city=r.city,
                    cuisine=r.cuisine,
                    rating=r.rating,
                    is_open=r.is_open,
                    price_band=r.price_band,
                    distance_km=round(distance(r, profile), 2),
                    eta_minutes=min(eta(d, r, profile) for d in matching),
                    min_price=min(d.price_paise for d in matching) / 100,
                    matching_dishes=len(matching),
                    max_dish_rating=max(d.rating for d in matching),
                )
            )
    found.sort(key=lambda r: (-r.rating, r.eta_minutes, r.id))
    return SearchOut(restaurants=found[:limit], total=len(found))


def search(
    db,
    user_id,
    query=None,
    cuisine=None,
    veg_only=None,
    max_price=None,
    min_rating=0,
    max_eta=None,
    spice_min=None,
    spice_max=None,
    limit=12,
):
    return search_profile(
        db,
        user_for(db, user_id).profile,
        query,
        cuisine,
        veg_only,
        max_price,
        min_rating,
        max_eta,
        spice_min,
        spice_max,
        limit,
    )


def menu_profile(db, profile, restaurant_id, safe_only=True, max_price=None, max_eta=None, spice_max=None):
    restaurant = db.get(Restaurant, restaurant_id)
    if not restaurant or restaurant.city != profile["city"]:
        raise CommerceError("NOT_FOUND", "Restaurant not found in your city", 404)
    dishes = [
        dish_out(d, restaurant, profile)
        for d in db.scalars(select(Dish).where(Dish.restaurant_id == restaurant_id).order_by(Dish.id)).all()
    ]
    return MenuOut(
        restaurant_id=restaurant_id,
        restaurant_name=restaurant.name,
        dishes=[
            d
            for d in dishes
            if (not safe_only or d.eligible)
            and (max_price is None or d.price <= max_price)
            and (max_eta is None or d.eta_minutes <= max_eta)
            and (spice_max is None or d.spice_level <= spice_max)
        ],
    )


def menu(db, user_id, restaurant_id, safe_only=True, max_price=None, max_eta=None, spice_max=None):
    return menu_profile(
        db, user_for(db, user_id).profile, restaurant_id, safe_only, max_price, max_eta, spice_max
    )


def cart(db, user_id, validate=False):
    if validate:
        from . import groups

        groups.validate_locked_cart(db, user_id)
    user = user_for(db, user_id)
    lines = []
    for item, d, r in db.execute(
        select(CartItem, Dish, Restaurant)
        .join(Dish, CartItem.dish_id == Dish.id)
        .join(Restaurant, Dish.restaurant_id == Restaurant.id)
        .where(CartItem.user_id == user_id)
        .order_by(CartItem.id)
    ):
        if validate:
            validate_dish(d, r, user.profile)
        lines.append(
            CartLine(
                dish_id=d.id,
                restaurant_id=r.id,
                restaurant_name=r.name,
                name=d.name,
                quantity=item.quantity,
                unit_price=d.price_paise / 100,
                line_total=d.price_paise * item.quantity / 100,
                veg_type=d.veg_type,
                jain_friendly=d.jain_friendly,
                allergens=effective_allergens(d),
                spice_level=d.spice_level,
                eta_minutes=eta(d, r, user.profile),
            )
        )
    total = sum(round(x.unit_price * 100) * x.quantity for x in lines)
    return CartOut(
        items=lines,
        total=total / 100,
        total_paise=total,
        eta_minutes=max((x.eta_minutes for x in lines), default=0),
        version=user.cart_version,
        budget=user.profile["budget"],
        over_budget=total > user.profile["budget"] * 100,
        high_value=total > 200000,
        safety_notes=["Diet and declared allergens checked. No delivery fee in this simulator."],
    )


def change_cart(db, user_id, dish_id, quantity=1, operation="add", replace_dish_id=None):
    from . import groups

    user = user_for(db, user_id, lock=True)
    if groups.active_cart_group(db, user_id):
        raise CommerceError("GROUP_CART_LOCKED", "Reopen the shared cart before changing its checkout items")
    if quantity < 0 or quantity > 100:
        raise CommerceError("INVALID_QUANTITY", "Quantity must be between 0 and 100", 422)
    item = db.scalar(select(CartItem).where(CartItem.user_id == user_id, CartItem.dish_id == dish_id))
    if operation == "remove" or (operation == "set" and quantity == 0):
        if item:
            db.delete(item)
    else:
        dish = db.get(Dish, dish_id)
        if not dish:
            raise CommerceError("NOT_FOUND", "Dish not found", 404)
        validate_dish(dish, db.get(Restaurant, dish.restaurant_id), user.profile)
        if quantity == 0:
            raise CommerceError("INVALID_QUANTITY", "Use remove or set quantity to zero", 422)
        old = None
        if operation == "replace":
            if not replace_dish_id or replace_dish_id == dish_id:
                raise CommerceError("INVALID_REPLACEMENT", "Provide a different replace_dish_id", 422)
            old = db.scalar(
                select(CartItem).where(CartItem.user_id == user_id, CartItem.dish_id == replace_dish_id)
            )
            if not old:
                raise CommerceError("NOT_FOUND", "Item to replace is not in your cart", 404)
        for existing in db.scalars(select(CartItem).where(CartItem.user_id == user_id)).all():
            if old and existing.id == old.id:
                continue
            if db.get(Dish, existing.dish_id).restaurant_id != dish.restaurant_id:
                raise CommerceError(
                    "SINGLE_RESTAURANT", "Remove the existing restaurant items before switching"
                )
        if operation not in ("add", "set", "replace"):
            raise CommerceError("INVALID_OPERATION", "Unknown cart operation", 422)
        if item:
            next_qty = item.quantity + quantity if operation == "add" else quantity
            if next_qty > 100:
                raise CommerceError("INVALID_QUANTITY", "Maximum quantity is 100", 422)
            item.quantity = next_qty
        else:
            db.add(CartItem(user_id=user_id, dish_id=dish_id, quantity=quantity))
        if old:
            db.delete(old)
    user.cart_version += 1
    db.flush()
    return cart(db, user_id)


def preview(db, user_id):
    from . import groups

    groups.lock_cart_users(db, user_id)
    user = user_for(db, user_id, lock=True)
    snapshot = cart(db, user_id, validate=True)
    if not snapshot.items:
        raise CommerceError("EMPTY_CART", "Add an item before requesting a preview")
    confirmation = Confirmation(
        user_id=user_id,
        cart_version=user.cart_version,
        group_id=(
            groups.active_cart_group(db, user_id).id if groups.active_cart_group(db, user_id) else None
        ),
        snapshot=snapshot.model_dump(),
        expires_at=time.time() + settings().confirmation_seconds,
    )
    db.add(confirmation)
    db.flush()
    return PreviewOut(
        confirmation_id=confirmation.id,
        expires_at=confirmation.expires_at,
        cart=snapshot,
        requires_high_value_approval=snapshot.high_value,
        requires_budget_approval=snapshot.over_budget,
        message="Show this exact cart and total to the user and wait for explicit approval. "
        + ("An additional approval above ₹2,000 is required. " if snapshot.high_value else "")
        + ("The default budget is exceeded; ask permission." if snapshot.over_budget else ""),
    )


def order_out(db, order):
    events = db.scalars(
        select(OrderEvent).where(OrderEvent.order_id == order.id).order_by(OrderEvent.created_at)
    ).all()
    return OrderOut(
        order_id=order.id,
        status=order.status,
        created_at=order.created_at,
        cart=order.snapshot,
        delivery=order.delivery,
        history=[{"status": e.status, "at": e.created_at} for e in events],
    )


def place(db, user_id, confirmation_id, high_value_approved=False, budget_approved=False):
    from . import groups

    groups.lock_cart_users(db, user_id)
    user = user_for(db, user_id, lock=True)
    confirmation = db.get(Confirmation, confirmation_id)
    if not confirmation or confirmation.user_id != user_id:
        raise CommerceError("INVALID_CONFIRMATION", "A preview confirmation belonging to you is required")
    if confirmation.expires_at <= time.time():
        raise CommerceError("CONFIRMATION_EXPIRED", "Preview expired; request a new preview")
    # Retries remain idempotent while their confirmation is valid, even after cart clearing.
    if confirmation.order_id:
        return order_out(db, db.get(Order, confirmation.order_id))
    if confirmation.cart_version != user.cart_version:
        raise CommerceError("STALE_CONFIRMATION", "Cart or profile changed; request a new preview")
    if confirmation.group_id:
        group = groups.active_cart_group(db, user_id)
        if not group or group.id != confirmation.group_id:
            raise CommerceError("STALE_CONFIRMATION", "Shared cart changed; request a new preview")
    current = cart(db, user_id, validate=True)
    if current.model_dump() != confirmation.snapshot:
        raise CommerceError("STALE_CONFIRMATION", "Prices or availability changed; request a new preview")
    if current.high_value and not high_value_approved:
        raise CommerceError("HIGH_VALUE_APPROVAL_REQUIRED", "Ask again: total is above ₹2,000")
    if current.over_budget and not budget_approved:
        raise CommerceError("BUDGET_APPROVAL_REQUIRED", "Ask permission to exceed the default budget")
    restaurant = db.get(Restaurant, current.items[0].restaurant_id)
    delivery = {
        "address": user.profile["address"],
        "city": user.profile["city"],
        "lat": user.profile["lat"],
        "lng": user.profile["lng"],
        "restaurant_lat": restaurant.lat,
        "restaurant_lng": restaurant.lng,
        "payment_method": "Pay on delivery",
        "simulated": True,
    }
    order = Order(
        delivery=delivery,
        user_id=user_id,
        confirmation_id=confirmation.id,
        snapshot=current.model_dump(),
        next_transition_at=time.time() + settings().order_step_seconds,
    )
    db.add(order)
    db.flush()
    confirmation.order_id = order.id
    db.add(OrderEvent(order_id=order.id, status="PLACED"))
    db.execute(delete(CartItem).where(CartItem.user_id == user_id))
    user.cart_version += 1
    db.flush()
    return order_out(db, order)


def track(db, user_id, order_id):
    order = db.get(Order, order_id)
    if not order or order.user_id != user_id:
        raise CommerceError("NOT_FOUND", "Order not found", 404)
    return order_out(db, order)


def cancel(db, user_id, order_id):
    user_for(db, user_id, lock=True)
    order = db.scalar(select(Order).where(Order.id == order_id, Order.user_id == user_id).with_for_update())
    if not order:
        raise CommerceError("NOT_FOUND", "Order not found", 404)
    if order.status == "CANCELLED":
        return order_out(db, order)
    if order.status not in ("PLACED", "ACCEPTED"):
        raise CommerceError("TOO_LATE_TO_CANCEL", "Cancellation is available before preparation starts")
    order.status = "CANCELLED"
    db.add(OrderEvent(order_id=order.id, status="CANCELLED"))
    db.flush()
    return order_out(db, order)


def memory(db, user_id):
    orders = db.scalars(
        select(Order)
        .where(Order.user_id == user_id, Order.status != "CANCELLED")
        .order_by(Order.created_at.desc())
        .limit(5)
    ).all()
    profile = user_for(db, user_id).profile
    recent = []
    for order in orders:
        for line in order.snapshot["items"]:
            dish = db.get(Dish, line["dish_id"])
            r = db.get(Restaurant, line["restaurant_id"])
            if dish and r and r.is_open and r.city == profile["city"] and not blocked(dish, profile):
                recent.append(
                    {
                        "dish_id": dish.id,
                        "dish": dish.name,
                        "restaurant": r.name,
                        "quantity": line["quantity"],
                    }
                )
    return {"recent_safe_favourites": recent[:5]}
