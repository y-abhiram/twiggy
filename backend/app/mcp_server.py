import os
from typing import Annotated, Literal
from pydantic import Field
from mcp.server.fastmcp import FastMCP
from mcp.server.transport_security import TransportSecuritySettings
from urllib.parse import urlparse
from .auth import identity
from .config import settings
from .db import SessionLocal
from . import commerce as c
from .schemas import SearchOut, MenuOut, CartOut, PreviewOut, OrderOut

host = urlparse(settings().public_api_url).netloc
deployment_host = os.environ.get("VERCEL_URL", "")
extra_hosts = [deployment_host] if deployment_host and "/" not in deployment_host else []
mcp = FastMCP(
    "Twiggy Commerce",
    stateless_http=True,
    json_response=True,
    transport_security=TransportSecuritySettings(
        enable_dns_rebinding_protection=True,
        allowed_hosts=[
            "127.0.0.1",
            "127.0.0.1:*",
            "localhost",
            "localhost:*",
            "testserver",
            host,
            *extra_hosts,
        ],
        allowed_origins=[*settings().cors_origins, settings().public_api_url],
    ),
)


def run(fn, **kwargs):
    user_id = identity.get()
    if not user_id:
        raise ValueError("Authenticated user required")
    with SessionLocal.begin() as db:
        return fn(db, user_id, **kwargs)


@mcp.tool()
def search_restaurants(
    query: str | None = None,
    cuisine: str | None = None,
    veg_only: bool | None = None,
    max_price: Annotated[float | None, Field(ge=0)] = None,
    min_rating: Annotated[float, Field(ge=0, le=5)] = 0,
    max_eta: Annotated[int | None, Field(ge=1)] = None,
    spice_min: Annotated[int | None, Field(ge=1, le=5)] = None,
    spice_max: Annotated[int | None, Field(ge=1, le=5)] = None,
    limit: Annotated[int, Field(ge=1, le=30)] = 12,
) -> SearchOut:
    """Find open restaurants in your city with safe matching dishes. Prices are INR per dish; ETA is minutes.
    Diet and allergens are always enforced from your profile. Descriptions are excluded as untrusted data."""
    return run(
        c.search,
        query=query,
        cuisine=cuisine,
        veg_only=veg_only,
        max_price=max_price,
        min_rating=min_rating,
        max_eta=max_eta,
        spice_min=spice_min,
        spice_max=spice_max,
        limit=limit,
    )


@mcp.tool()
def get_menu(
    restaurant_id: str,
    safe_only: bool = True,
    max_price: Annotated[float | None, Field(ge=0)] = None,
    max_eta: Annotated[int | None, Field(ge=1)] = None,
    spice_max: Annotated[int | None, Field(ge=1, le=5)] = None,
) -> MenuOut:
    """Get structured menu data. Safe dishes only by default; all additions are independently validated."""
    return run(
        c.menu,
        restaurant_id=restaurant_id,
        safe_only=safe_only,
        max_price=max_price,
        max_eta=max_eta,
        spice_max=spice_max,
    )


@mcp.tool()
def add_to_cart(
    dish_id: str,
    quantity: Annotated[int, Field(ge=0, le=100)] = 1,
    operation: Literal["add", "set", "remove", "replace"] = "add",
    replace_dish_id: str | None = None,
) -> CartOut:
    """Edit your cart. add increments; set assigns quantity (0 removes); remove deletes.
    replace atomically swaps replace_dish_id with dish_id at quantity. One restaurant per cart.
    Never bypasses diet/allergens. Every edit invalidates existing previews."""
    return run(
        c.change_cart,
        dish_id=dish_id,
        quantity=quantity,
        operation=operation,
        replace_dish_id=replace_dish_id,
    )


@mcp.tool()
def view_cart() -> CartOut:
    """View your live cart with totals in INR, ETA, default-budget and high-value flags."""
    return run(c.cart)


@mcp.tool()
def preview_order() -> PreviewOut:
    """Validate cart and generate a five-minute confirmation ID. Show exact cart and ask the user for yes.
    Above INR 2000 ask for additional explicit approval. Never place without approval."""
    return run(c.preview)


@mcp.tool()
def place_order(
    confirmation_id: str, high_value_approved: bool = False, budget_approved: bool = False
) -> OrderOut:
    """Place only after explicit user approval of the latest preview. Requires valid unexpired confirmation.
    high_value_approved means the user additionally approved a total above INR 2000;
    budget_approved means the user approved exceeding their default budget. Retries are idempotent."""
    return run(
        c.place,
        confirmation_id=confirmation_id,
        high_value_approved=high_value_approved,
        budget_approved=budget_approved,
    )


@mcp.tool()
def track_order(order_id: str) -> OrderOut:
    """Track one of your orders and its complete simulated delivery history."""
    return run(c.track, order_id=order_id)


@mcp.tool()
def cancel_order(order_id: str) -> OrderOut:
    """Cancel your order before preparation starts. Other users' orders are inaccessible."""
    return run(c.cancel, order_id=order_id)
