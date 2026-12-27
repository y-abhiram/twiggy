"""Bounded plan execution over authenticated MCP; no provider or catalogue shortcuts."""

import asyncio
from .planning import words


class Execution:
    def __init__(self, session, decode, profile, preferences, orders, policy=None):
        self.session, self.decode = session, decode
        self.profile, self.preferences, self.orders = profile, preferences, orders
        self.policy = policy or {}
        self.queue = asyncio.Queue()
        self.calls = 0
        self.preview = None
        self.text = ""

    async def call(self, name, **args):
        await self.queue.put({"event": "tool_start", "data": {"name": name, "arguments": args}})
        result = self.decode(await self.session.call_tool(name, args))
        self.calls += 1
        await self.queue.put({"event": "tool_result", "data": {"name": name, "result": result}})
        return result

    def say(self, text):
        self.text = text

    def fits(self, dish, plan):
        if not dish.get("eligible", True):
            return False
        if set(dish["allergens"]) & set(plan.exclude_allergens):
            return False
        if plan.diet in ("veg", "jain") and dish["veg_type"] != "veg":
            return False
        if plan.diet == "jain" and not dish["jain_friendly"]:
            return False
        if plan.diet == "nonveg" and dish["veg_type"] != "nonveg":
            return False
        if plan.diet == "eggetarian" and dish["veg_type"] == "nonveg":
            return False
        return not (
            (plan.spice_min and dish["spice_level"] < plan.spice_min)
            or (plan.spice_max and dish["spice_level"] > plan.spice_max)
            or (plan.max_eta and dish["eta_minutes"] > plan.max_eta)
        )

    async def preview_cart(self):
        result = await self.call("preview_order")
        if "confirmation_id" not in result:
            self.say(result.get("error", "Your cart needs an item before checkout."))
            return
        self.preview = result
        cart = result["cart"]
        self.say(
            f"Your cart is ready: ₹{cart['total']:,.0f}, approximately {cart['eta_minutes']} minutes. "
            + ("This exceeds your default budget. " if cart["over_budget"] else "")
            + "Review the preview and reply “yes” to confirm."
        )

    async def execute(self, plan):
        action = plan.action
        if action in ("help", "clarify", "discard"):
            self.say(
                (plan.question or "What dish or cuisine would you like?")
                if action == "clarify"
                else "Okay, I have cleared the pending approval. Your cart is unchanged."
                if action == "discard"
                else "Tell me a dish, cuisine, or budget. I can build your cart, adjust it, and track your order."
            )
            return
        if action in ("track", "cancel"):
            order_id = plan.order_id or (self.orders[0]["id"] if self.orders else None)
            if not order_id:
                self.say("You have no orders yet. What would you like to eat?")
                return
            result = await self.call(
                "track_order" if action == "track" else "cancel_order", order_id=order_id
            )
            self.say(
                result.get("error")
                or f"Order {order_id[:8]}: {result.get('status', '').replace('_', ' ').lower()}."
            )
            return
        if action == "menu":
            if not plan.restaurant:
                self.say("Which restaurant’s menu would you like to see?")
                return
            result = await self.call("search_restaurants", query=plan.restaurant, limit=30)
            restaurants = [
                r
                for r in result.get("restaurants", [])
                if set(words(r["name"])) == set(words(plan.restaurant))
            ]
            if not restaurants:
                self.say("No matching open restaurant with safe dishes is available in your city.")
                return
            menu = await self.call("get_menu", restaurant_id=restaurants[0]["id"], safe_only=True)
            self.say(
                menu.get("error")
                or menu.get("restaurant_name", "Menu")
                + ": "
                + "; ".join(f"{dish['name']} — ₹{dish['price']:,.0f}" for dish in menu.get("dishes", [])[:12])
            )
            return
        cart = await self.call("view_cart")
        if "error" in cart:
            self.say(cart["error"])
            return
        items = cart["items"]
        if action == "cart":
            self.say(
                "Your cart is empty. What would you like to eat?"
                if not items
                else ", ".join(f"{i['quantity']} × {i['name']}" for i in items)
                + f". Total ₹{cart['total']:,.0f}."
            )
            return
        if action == "preview":
            await self.preview_cart()
            return
        if action in ("order", "quantity", "replace", "remove") and items:
            for field, value in self.policy.items():
                if field == "exclude_allergens":
                    plan.exclude_allergens = sorted(set(plan.exclude_allergens) | set(value))
                    continue
                if field == "spice_min" and plan.spice_max is not None:
                    continue
                if getattr(plan, field) in (None, []):
                    setattr(plan, field, value)
        if action == "order" and any(not self.fits(item, plan) for item in items):
            self.say(
                "Your existing cart doesn’t fit those new constraints. Would you like to remove the conflicting item first?"
            )
            return
        if action in ("quantity", "replace", "remove"):
            matching = [
                i for i in items if not plan.target or set(words(plan.target)) <= set(words(i["name"]))
            ]
            if len(matching) != 1:
                self.say(
                    "Which dish in your cart would you like to change?"
                    if items
                    else "Your cart is empty. Which dish would you like?"
                )
                return
            old = matching[0]
            if action == "remove":
                result = await self.call("add_to_cart", dish_id=old["dish_id"], operation="remove")
                if "error" in result:
                    self.say(result["error"])
                elif result["items"]:
                    await self.preview_cart()
                else:
                    self.say("Removed. Your cart is now empty.")
                return
            quantity = plan.quantity or (old["quantity"] if action == "replace" else 1)
            if action == "quantity" and plan.increment:
                quantity = old["quantity"] + plan.quantity if plan.quantity else old["quantity"] * 2
            if quantity > 100:
                self.say("The maximum is 100 portions per dish. How many would you like?")
                return
            remainder = cart["total"] - old["line_total"]
            if action == "quantity":
                if plan.max_total and remainder + quantity * old["unit_price"] > plan.max_total:
                    self.say(
                        f"That would exceed your ₹{plan.max_total} total limit. Would you like to change the budget?"
                    )
                    return
                result = await self.call(
                    "add_to_cart", dish_id=old["dish_id"], quantity=quantity, operation="set"
                )
                if "error" in result:
                    self.say(result["error"])
                else:
                    await self.preview_cart()
                return
            if plan.spice_max:
                plan.spice_max = min(plan.spice_max, old["spice_level"] - 1)
                if plan.spice_max < 1:
                    self.say("That dish is already at the lowest spice level. Would you like to remove it?")
                    return
            restaurant_id = old["restaurant_id"]
        else:
            quantity = plan.quantity or 1
            remainder = cart["total"]
            restaurant_id = items[0]["restaurant_id"] if items else None
        if plan.query == "__usual__":
            favourites = self.preferences.get("recent_safe_favourites", [])
            if not favourites:
                self.say("You don’t have a usual order yet. What dish or cuisine would you like?")
                return
            plan.query = favourites[0]["dish"]
            plan.restaurant = favourites[0]["restaurant"]
        max_price = (plan.max_total - remainder) / quantity if plan.max_total else None
        if max_price is not None and max_price <= 0:
            self.say("Your cart already uses the requested budget. Would you like to remove an item?")
            return
        # A named unsafe ingredient must not turn into a silent substitution.
        hints = {
            "shellfish": ("prawn", "shrimp", "crab", "lobster"),
            "egg": ("egg",),
            "dairy": ("paneer", "cheese", "milk", "butter", "cream", "lassi"),
            "peanut": ("peanut",),
            "tree_nut": ("cashew", "almond", "walnut"),
            "soy": ("tofu", "soy"),
        }
        restricted = set(self.profile["allergens"]) | set(plan.exclude_allergens)
        query_words = set(words(plan.query or ""))
        collision = [a for a in restricted if query_words & set(hints.get(a, ()))]
        diet = self.profile["diet"]
        if collision:
            self.say(
                "I cannot add that dish because of your "
                + ", ".join(collision)
                + " allergy or exclusion. Would you like a safe alternative?"
            )
            return
        if diet in ("veg", "jain", "eggetarian") and query_words & {
            "chicken",
            "mutton",
            "prawn",
            "fish",
            "beef",
            "pork",
            "shrimp",
            "crab",
        }:
            self.say("That dish does not fit your saved diet. Would you like a safe vegetarian alternative?")
            return
        search = await self.call(
            "search_restaurants",
            query=plan.restaurant or plan.query,
            cuisine=plan.cuisine,
            min_rating=plan.min_rating,
            veg_only=True if plan.diet in ("veg", "jain") else None,
            max_price=max_price,
            max_eta=plan.max_eta,
            spice_min=plan.spice_min,
            spice_max=plan.spice_max,
            limit=30,
        )
        if "error" in search:
            self.say(search["error"])
            return
        restaurants = search["restaurants"]
        if plan.restaurant:
            restaurants = [r for r in restaurants if set(words(plan.restaurant)) == set(words(r["name"]))]
        if restaurant_id:
            restaurants = [r for r in restaurants if r["id"] == restaurant_id]
        choices = []
        for restaurant in restaurants:
            if plan.meal != "dessert" and not plan.query and restaurant["cuisine"] == "Desserts":
                continue
            # Search metadata supplies an optimistic score bound. Temporary
            # exclusions can only reduce it, so skipping cannot hide a better dish.
            upper_score = (
                remainder + restaurant["min_price"] * quantity <= self.profile["budget"],
                restaurant.get("max_dish_rating", 5.0),
                restaurant["rating"],
                -restaurant["eta_minutes"],
            )
            if choices and upper_score <= max(choice[:4] for choice in choices):
                continue
            menu = await self.call(
                "get_menu",
                restaurant_id=restaurant["id"],
                safe_only=True,
                max_price=max_price,
                max_eta=plan.max_eta,
                spice_max=plan.spice_max,
            )
            for dish in menu.get("dishes", []):
                if not self.fits(dish, plan):
                    continue
                if plan.query and not set(words(plan.query)) <= set(words(dish["name"])):
                    continue
                if action == "replace" and dish["id"] == old["dish_id"]:
                    continue
                if plan.meal != "dessert" and not plan.query and restaurant["cuisine"] == "Desserts":
                    continue
                if plan.meal == "light" and not any(
                    t in dish["name"].lower()
                    for t in ("salad", "soup", "idli", "dosa", "khichdi", "poha", "upma", "dal")
                ):
                    continue
                soft_budget = remainder + dish["price"] * quantity <= self.profile["budget"]
                choices.append(
                    (soft_budget, dish["rating"], restaurant["rating"], -dish["eta_minutes"], dish)
                )
        if not choices:
            context = " at that restaurant" if plan.restaurant else " in your city"
            if restaurant_id:
                context += " at the restaurant already in your cart"
            self.say(
                "No matching safe dish is available"
                + context
                + " within your constraints. Would you like a different dish or cuisine?"
            )
            return
        dish = max(choices, key=lambda item: item[:4])[4]
        args = {
            "dish_id": dish["id"],
            "quantity": quantity,
            "operation": "replace" if action == "replace" else "add",
        }
        if action == "replace":
            args["replace_dish_id"] = old["dish_id"]
        result = await self.call("add_to_cart", **args)
        if "error" in result:
            self.say(result["error"])
            return
        await self.preview_cart()

    async def stream(self, plan):
        async def work():
            try:
                await self.execute(plan)
            finally:
                await self.queue.put(None)

        task = asyncio.create_task(work())
        try:
            while True:
                event = await self.queue.get()
                if event is None:
                    break
                yield event
            await task
            if self.preview:
                yield {"event": "preview", "data": self.preview}
            yield {"event": "text", "data": {"delta": self.text}}
        finally:
            if not task.done():
                task.cancel()
            await asyncio.gather(task, return_exceptions=True)
