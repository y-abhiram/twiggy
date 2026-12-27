"""Member-owned shared contributions, frozen into the host's normal approval flow.

Group mutations lock the group before sorted user rows. Commerce checkout locks
sorted user rows but only reads groups: it never waits for a group row lock.
Order binding lives on Confirmation, so placement does not update a group row.
"""

import secrets
import time
from collections import Counter
from sqlalchemy import select, delete, exists
from .models import (
    GroupSession,
    GroupMember,
    GroupItem,
    User,
    Restaurant,
    Dish,
    CartItem,
    Confirmation,
    Order,
)
from . import commerce as c


def placed_order(db, group_id):
    return db.scalar(select(Order).join(Confirmation).where(Confirmation.group_id == group_id).limit(1))


def active_cart_group(db, owner_id):
    ordered = exists(select(Order.id).join(Confirmation).where(Confirmation.group_id == GroupSession.id))
    return db.scalar(
        select(GroupSession).where(
            GroupSession.owner_id == owner_id, GroupSession.status == "LOCKED", ~ordered
        )
    )


def members(db, group_id):
    return db.scalars(
        select(GroupMember).where(GroupMember.group_id == group_id).order_by(GroupMember.joined_at)
    ).all()


def lock_users(db, user_ids):
    return db.scalars(
        select(User)
        .where(User.id.in_(set(user_ids)))
        .order_by(User.id)
        .with_for_update()
        .execution_options(populate_existing=True)
    ).all()


def lock_cart_users(db, owner_id):
    group = active_cart_group(db, owner_id)
    if group:
        lock_users(db, [m.user_id for m in members(db, group.id)])
    return group


def get_group(db, group_id, user_id, lock=False):
    statement = select(GroupSession).where(GroupSession.id == group_id)
    if lock:
        statement = statement.with_for_update()
    group = db.scalar(statement)
    if not group or not db.scalar(
        select(GroupMember.id).where(GroupMember.group_id == group_id, GroupMember.user_id == user_id)
    ):
        raise c.CommerceError("NOT_FOUND", "Shared cart not found", 404)
    if lock:
        lock_users(db, [m.user_id for m in members(db, group_id)])
    return group


def require_host(group, user_id):
    if group.owner_id != user_id:
        raise c.CommerceError("HOST_ONLY", "Only the host can manage checkout or invitations", 403)


def require_open(db, group):
    if group.status != "OPEN" or placed_order(db, group.id):
        raise c.CommerceError(
            "GROUP_LOCKED", "This shared cart is locked or closed. Ask the host to reopen it."
        )


def profiles(db, group):
    return [c.user_for(db, m.user_id).profile for m in members(db, group.id)]


def contributions(db, group_id):
    return db.scalars(select(GroupItem).where(GroupItem.group_id == group_id).order_by(GroupItem.id)).all()


def safe_for_group(db, group, dish, group_profiles=None):
    restaurant = db.get(Restaurant, group.restaurant_id)
    if dish.restaurant_id != group.restaurant_id:
        raise c.CommerceError("SINGLE_RESTAURANT", "Choose an item from this group’s restaurant")
    for profile in group_profiles or profiles(db, group):
        try:
            c.validate_dish(dish, restaurant, profile)
        except c.CommerceError as exc:
            raise c.CommerceError(
                "GROUP_SAFETY_CONFLICT",
                "This item does not fit every group member’s current diet, allergens or delivery city.",
            ) from exc


def view(db, group, user_id):
    restaurant = db.get(Restaurant, group.restaurant_id)
    order = placed_order(db, group.id)
    historical = {line["dish_id"]: line for line in order.snapshot["items"]} if order else {}
    people = members(db, group.id)
    names = {m.user_id: m.display_name for m in people}
    group_profiles = profiles(db, group)
    lines = []
    for item in contributions(db, group.id):
        dish = db.get(Dish, item.dish_id)
        reason = None
        try:
            if not order:
                safe_for_group(db, group, dish, group_profiles)
        except c.CommerceError:
            reason = "This item no longer fits the shared cart’s safety or availability requirements."
        original = historical.get(dish.id)
        price_paise = round(original["unit_price"] * 100) if original else dish.price_paise
        lines.append(
            {
                "dish_id": dish.id,
                "contributor_id": item.user_id,
                "contributor": names[item.user_id],
                "name": original["name"] if original else dish.name,
                "quantity": item.quantity,
                "unit_price": price_paise / 100,
                "line_total": price_paise * item.quantity / 100,
                "blocked_reason": reason,
                "can_edit": item.user_id == user_id,
                "can_remove": item.user_id == user_id or group.owner_id == user_id,
            }
        )
    return {
        "id": group.id,
        "name": group.name,
        "owner_id": group.owner_id,
        "restaurant_id": restaurant.id,
        "restaurant_name": restaurant.name,
        "city": restaurant.city,
        "status": "ORDERED" if order else group.status,
        "order_status": order.status if order else None,
        "order_id": order.id if order and group.owner_id == user_id else None,
        "invite_token": group.invite_token
        if group.owner_id == user_id and group.status == "OPEN" and not order
        else None,
        "invite_expires_at": group.invite_expires_at,
        "members": [
            {"user_id": m.user_id, "name": m.display_name, "is_host": m.user_id == group.owner_id}
            for m in people
        ],
        "items": lines,
        "total": sum(round(line["line_total"] * 100) for line in lines) / 100,
        "can_prepare": bool(lines)
        and not any(line["blocked_reason"] for line in lines)
        and group.status == "OPEN"
        and not order,
        "safety_note": "Shared items must fit everyone’s saved diet and allergens. Only the host confirms checkout.",
    }


def create(db, user_id, restaurant_id, name, display_name):
    host = c.user_for(db, user_id, lock=True)
    # One hosted active session; order history does not block future groups.
    for existing in db.scalars(
        select(GroupSession).where(
            GroupSession.owner_id == user_id, GroupSession.status.in_(["OPEN", "LOCKED"])
        )
    ):
        if not placed_order(db, existing.id):
            raise c.CommerceError("GROUP_EXISTS", "Close your current shared cart before creating another")
    restaurant = db.get(Restaurant, restaurant_id)
    if not restaurant or restaurant.city != host.profile["city"]:
        raise c.CommerceError("NOT_FOUND", "Restaurant not found in your city", 404)
    if not restaurant.is_open:
        raise c.CommerceError("RESTAURANT_CLOSED", "This restaurant is closed")
    group = GroupSession(
        owner_id=user_id,
        restaurant_id=restaurant_id,
        name=name.strip() or "A meal together",
        invite_token=secrets.token_urlsafe(24),
        invite_expires_at=time.time() + 86400,
    )
    db.add(group)
    db.flush()
    db.add(GroupMember(group_id=group.id, user_id=user_id, display_name=display_name.strip() or "Host"))
    db.flush()
    return view(db, group, user_id)


def invitation(db, token):
    group = (
        db.scalar(select(GroupSession).where(GroupSession.invite_token == token))
        if 24 <= len(token) <= 64
        else None
    )
    if (
        not group
        or group.status != "OPEN"
        or group.invite_expires_at <= time.time()
        or placed_order(db, group.id)
    ):
        raise c.CommerceError(
            "INVITE_UNAVAILABLE", "This invitation has expired or the shared cart is closed", 404
        )
    restaurant = db.get(Restaurant, group.restaurant_id)
    return group, {
        "name": group.name,
        "restaurant_name": restaurant.name,
        "city": restaurant.city,
        "member_count": len(members(db, group.id)),
    }


def join(db, user_id, invite_token, display_name):
    group, _ = invitation(db, invite_token)
    group = db.scalar(select(GroupSession).where(GroupSession.id == group.id).with_for_update())
    require_open(db, group)
    if group.invite_token != invite_token or group.invite_expires_at <= time.time():
        raise c.CommerceError("INVITE_UNAVAILABLE", "This invitation is no longer valid", 404)
    people = members(db, group.id)
    lock_users(db, [m.user_id for m in people] + [user_id])
    if any(m.user_id == user_id for m in people):
        return view(db, group, user_id)
    if len(people) >= 12:
        raise c.CommerceError("GROUP_FULL", "A shared cart supports up to 12 people")
    user = c.user_for(db, user_id)
    if user.profile["city"] != c.user_for(db, group.owner_id).profile["city"]:
        raise c.CommerceError("GROUP_CITY", "Set your delivery city to this group’s city before joining")
    restaurant = db.get(Restaurant, group.restaurant_id)
    for item in contributions(db, group.id):
        try:
            c.validate_dish(db.get(Dish, item.dish_id), restaurant, user.profile)
        except c.CommerceError as exc:
            raise c.CommerceError(
                "GROUP_SAFETY_CONFLICT",
                "The existing shared cart conflicts with your profile. Ask the host to remove conflicting items before you join.",
            ) from exc
    db.add(GroupMember(group_id=group.id, user_id=user_id, display_name=display_name.strip() or "Friend"))
    db.flush()
    return view(db, group, user_id)


def menu(db, group_id, user_id):
    group = get_group(db, group_id, user_id)
    restaurant = db.get(Restaurant, group.restaurant_id)
    host = c.user_for(db, group.owner_id)
    group_profiles = profiles(db, group)
    dishes = []
    for dish in db.scalars(select(Dish).where(Dish.restaurant_id == restaurant.id).order_by(Dish.id)):
        output = c.dish_out(dish, restaurant, host.profile).model_dump()
        try:
            safe_for_group(db, group, dish, group_profiles)
        except c.CommerceError:
            output.update(
                eligible=False,
                blocked_reason="Blocked by shared dietary preferences or restaurant availability",
            )
        dishes.append(output)
    return {"restaurant_id": restaurant.id, "restaurant_name": restaurant.name, "dishes": dishes}


def change(db, group_id, user_id, dish_id, quantity, contributor_id=None):
    group = get_group(db, group_id, user_id, lock=True)
    require_open(db, group)
    target = contributor_id or user_id
    if target != user_id and (group.owner_id != user_id or quantity != 0):
        raise c.CommerceError(
            "FORBIDDEN", "You can edit only your own contribution; the host may remove items", 403
        )
    if not any(m.user_id == target for m in members(db, group_id)):
        raise c.CommerceError("NOT_FOUND", "Member not found", 404)
    item = db.scalar(
        select(GroupItem).where(
            GroupItem.group_id == group_id, GroupItem.user_id == target, GroupItem.dish_id == dish_id
        )
    )
    if quantity == 0:
        if item:
            db.delete(item)
    else:
        dish = db.get(Dish, dish_id)
        if not dish:
            raise c.CommerceError("NOT_FOUND", "Dish not found", 404)
        safe_for_group(db, group, dish)
        existing = contributions(db, group_id)
        total_quantity = (
            sum(i.quantity for i in existing if i.dish_id == dish_id and i.id != (item.id if item else None))
            + quantity
        )
        if total_quantity > 100:
            raise c.CommerceError("INVALID_QUANTITY", "The combined quantity of one dish cannot exceed 100")
        if not item and len(existing) >= 80:
            raise c.CommerceError("GROUP_FULL", "Remove an item before adding more contributions")
        if item:
            item.quantity = quantity
        else:
            db.add(GroupItem(group_id=group_id, user_id=target, dish_id=dish_id, quantity=quantity))
    db.flush()
    return view(db, group, user_id)


def validate_locked_cart(db, user_id):
    group = active_cart_group(db, user_id)
    if not group:
        return None
    totals = Counter()
    group_profiles = profiles(db, group)
    for item in contributions(db, group.id):
        safe_for_group(db, group, db.get(Dish, item.dish_id), group_profiles)
        totals[item.dish_id] += item.quantity
    actual = {
        item.dish_id: item.quantity
        for item in db.scalars(select(CartItem).where(CartItem.user_id == user_id))
    }
    if dict(totals) != actual:
        raise c.CommerceError(
            "GROUP_CART_CHANGED", "The shared checkout cart changed. Reopen it and review again."
        )
    return group


def prepare(db, group_id, user_id, replace_cart=False):
    group = get_group(db, group_id, user_id, lock=True)
    require_host(group, user_id)
    require_open(db, group)
    items = contributions(db, group_id)
    if not items:
        raise c.CommerceError("EMPTY_CART", "Add a group item before checkout")
    group_profiles = profiles(db, group)
    totals = Counter()
    for item in items:
        safe_for_group(db, group, db.get(Dish, item.dish_id), group_profiles)
        totals[item.dish_id] += item.quantity
    if db.scalar(select(CartItem.id).where(CartItem.user_id == user_id).limit(1)) and not replace_cart:
        raise c.CommerceError("CART_NOT_EMPTY", "Replace your personal cart with this shared cart?", 409)
    db.execute(delete(CartItem).where(CartItem.user_id == user_id))
    for dish_id, quantity in totals.items():
        c.change_cart(db, user_id, dish_id, quantity, "set")
    group.status = "LOCKED"
    db.flush()
    return view(db, group, user_id)


def reopen_or_close(db, group_id, user_id, close=False):
    group = get_group(db, group_id, user_id, lock=True)
    require_host(group, user_id)
    if placed_order(db, group.id):
        raise c.CommerceError("GROUP_ORDERED", "This group has already checked out")
    if group.status == "LOCKED":
        db.execute(delete(CartItem).where(CartItem.user_id == user_id))
        c.user_for(db, user_id).cart_version += 1
    group.status = "CLOSED" if close else "OPEN"
    db.flush()
    return view(db, group, user_id)


def leave(db, group_id, user_id):
    group = get_group(db, group_id, user_id, lock=True)
    require_open(db, group)
    if group.owner_id == user_id:
        raise c.CommerceError("HOST_ONLY", "The host can close the shared cart instead")
    db.execute(delete(GroupItem).where(GroupItem.group_id == group_id, GroupItem.user_id == user_id))
    db.execute(delete(GroupMember).where(GroupMember.group_id == group_id, GroupMember.user_id == user_id))
    db.flush()
    return {"left": True}


def rotate_invite(db, group_id, user_id):
    group = get_group(db, group_id, user_id, lock=True)
    require_host(group, user_id)
    require_open(db, group)
    group.invite_token = secrets.token_urlsafe(24)
    group.invite_expires_at = time.time() + 86400
    db.flush()
    return view(db, group, user_id)
