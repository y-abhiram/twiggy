import asyncio
import json
import time
from contextlib import asynccontextmanager
from collections import defaultdict, deque
from fastapi import FastAPI, Depends, HTTPException, Request, Query
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse, StreamingResponse
from sqlalchemy import select, text, delete
from sqlalchemy.exc import IntegrityError
from .config import settings
from .db import Base, engine, SessionLocal
from .models import User, Order, Conversation, Confirmation, Favourite, Restaurant, CartItem
from .schemas import (
    Profile,
    ReorderInput,
    Diet,
    Signup,
    Login,
    TokenOut,
    CartChange,
    PlaceInput,
    ChatInput,
    CartOut,
    PreviewOut,
    OrderOut,
    SearchOut,
    MenuOut,
)
from .auth import current_user, passwords, issue_token, MCPAuthMiddleware, decode_token
from .mcp_server import mcp
from .seed import seed
from . import commerce as c
from . import agent, groups, suggestions
from .schemas import GroupCreate, GroupJoin, GroupChange, GroupPrepare

mcp_app = mcp.streamable_http_app()


@asynccontextmanager
async def lifespan(app):
    if settings().environment != "production":
        Base.metadata.create_all(engine)
        seed()
    async with mcp.session_manager.run():
        yield


app = FastAPI(title="Twiggy Commerce & Genie", version="0.1.0", lifespan=lifespan)
app.add_middleware(MCPAuthMiddleware)
app.add_middleware(
    CORSMiddleware,
    allow_origins=settings().browser_origins,
    allow_credentials=False,
    allow_methods=["GET", "POST", "PUT", "DELETE"],
    allow_headers=["Authorization", "Content-Type"],
)


@app.exception_handler(c.CommerceError)
async def commerce_error(request, exc):
    return JSONResponse({"code": exc.code, "detail": exc.message}, status_code=exc.status)


# A process-local limiter for the demo; deploy behind gateway rate limiting when horizontally scaled.
_attempts = defaultdict(deque)


def throttle(request, category, maximum):
    key = (category, request.client.host if request.client else "unknown")
    now = time.time()
    queue = _attempts[key]
    while queue and queue[0] < now - 60:
        queue.popleft()
    if len(queue) >= maximum:
        raise HTTPException(429, "Too many requests; retry in one minute")
    queue.append(now)


@app.get("/api/health")
def health():
    with SessionLocal() as db:
        db.execute(text("SELECT 1"))
    return {"status": "ok", "service": "twiggy", "providers": agent.providers()}


@app.get("/api/providers")
def provider_options():
    return {"providers": agent.providers(), "default": settings().llm_provider}


@app.post("/api/auth/guest", response_model=TokenOut, status_code=201)
def guest_session(profile: Profile, request: Request):
    throttle(request, "guest", 20)
    with SessionLocal.begin() as db:
        user = User(profile=profile.model_dump(), name="Guest", is_eval=False)
        db.add(user)
        db.flush()
        return TokenOut(token=issue_token(user))


@app.get("/api/catalogue", response_model=SearchOut)
def catalogue(
    city: str = "Bengaluru",
    diet: Diet = "nonveg",
    allergens: list[str] = Query(default=[]),
    query: str | None = None,
    cuisine: str | None = None,
    max_price: float | None = Query(default=None, ge=0),
    min_rating: float = Query(default=0, ge=0, le=5),
    max_eta: int | None = Query(default=None, ge=1),
    lat: float | None = None,
    lng: float | None = None,
    limit: int = Query(default=30, ge=1, le=30),
):
    profile = Profile(city=city, diet=diet, allergens=allergens, lat=lat, lng=lng)
    with SessionLocal() as db:
        return c.search_profile(
            db,
            profile.model_dump(),
            query=query,
            cuisine=cuisine,
            max_price=max_price,
            min_rating=min_rating,
            max_eta=max_eta,
            limit=limit,
        )


@app.get("/api/catalogue/picks")
def catalogue_picks(
    city: str = "Bengaluru",
    diet: Diet = "nonveg",
    allergens: list[str] = Query(default=[]),
    lat: float | None = None,
    lng: float | None = None,
):
    profile = Profile(city=city, diet=diet, allergens=allergens, lat=lat, lng=lng).model_dump()
    picks = []
    with SessionLocal() as db:
        restaurants = c.search_profile(db, profile, limit=30).restaurants
        for restaurant in restaurants:
            menu = c.menu_profile(db, profile, restaurant.id)
            if menu.dishes:
                photographed = [
                    dish
                    for dish in menu.dishes
                    if any(
                        term in dish.name.lower()
                        for term in (
                            "biryani",
                            "dosa",
                            "paneer",
                            "idli",
                            "gulab jamun",
                            "noodles",
                            "salad",
                            "butter chicken",
                            "dal makhani",
                            "fish fry",
                            "brownie",
                            "rasmalai",
                        )
                    )
                ]
                if not photographed:
                    continue
                best = sorted(photographed, key=lambda dish: (-dish.rating, dish.price))[0]
                picks.append(
                    {**best.model_dump(), "restaurant_name": restaurant.name, "cuisine": restaurant.cuisine}
                )
    return {"dishes": sorted(picks, key=lambda dish: (-dish["rating"], dish["eta_minutes"]))[:8]}


@app.get("/api/catalogue/{restaurant_id}/menu", response_model=MenuOut)
def public_menu(
    restaurant_id: str,
    city: str = "Bengaluru",
    diet: Diet = "nonveg",
    allergens: list[str] = Query(default=[]),
    lat: float | None = None,
    lng: float | None = None,
):
    profile = Profile(city=city, diet=diet, allergens=allergens, lat=lat, lng=lng)
    with SessionLocal() as db:
        return c.menu_profile(db, profile.model_dump(), restaurant_id, safe_only=False)


@app.post("/api/eval/token", response_model=TokenOut)
def eval_token(profile: Profile, request: Request):
    if not settings().eval_enabled:
        raise HTTPException(404, "Evaluation endpoint is disabled")
    throttle(request, "eval", 120)
    with SessionLocal.begin() as db:
        user = User(profile=profile.model_dump(), is_eval=True, name="Demo explorer")
        db.add(user)
        db.flush()
        return TokenOut(token=issue_token(user))


@app.post("/api/auth/signup", response_model=TokenOut, status_code=201)
def signup(body: Signup, request: Request):
    throttle(request, "signup", 10)
    try:
        with SessionLocal.begin() as db:
            header = request.headers.get("authorization", "")
            guest = (
                c.user_for(db, decode_token(header[7:]), lock=True)
                if header.lower().startswith("bearer ")
                else None
            )
            if guest and guest.email is None and not guest.is_eval:
                user = guest
                user.email = str(body.email).lower()
                user.name = body.name
                user.password_hash = passwords.hash(body.password)
                user.profile = body.profile.model_dump()
                c.cart(db, user.id, validate=True)
                user.cart_version += 1
            else:
                user = User(
                    email=str(body.email).lower(),
                    name=body.name,
                    password_hash=passwords.hash(body.password),
                    profile=body.profile.model_dump(),
                )
                db.add(user)
            db.flush()
            return TokenOut(token=issue_token(user))
    except IntegrityError as exc:
        raise HTTPException(409, "Email already registered") from exc


@app.post("/api/auth/login", response_model=TokenOut)
def login(body: Login, request: Request):
    throttle(request, "login", 20)
    with SessionLocal() as db:
        user = db.scalar(select(User).where(User.email == str(body.email).lower()))
        # Use the same expensive verification for an unknown account.
        valid = passwords.verify(
            body.password, user.password_hash if user and user.password_hash else DUMMY_HASH
        )
        if not valid or not user:
            raise HTTPException(401, "Invalid email or password")
        return TokenOut(token=issue_token(user))


DUMMY_HASH = passwords.hash("not-a-user-password-for-timing")


@app.get("/api/profile")
def get_profile(user_id: str = Depends(current_user)):
    with SessionLocal() as db:
        user = c.user_for(db, user_id)
        return {
            "id": user.id,
            "name": user.name,
            "email": user.email,
            "is_demo": user.is_eval,
            "is_guest": user.email is None and not user.is_eval,
            **user.profile,
        }


@app.put("/api/profile")
def update_profile(profile: Profile, user_id: str = Depends(current_user)):
    with SessionLocal.begin() as db:
        user = c.user_for(db, user_id, lock=True)
        # Refuse profile changes that would silently leave unsafe/out-of-city cart items.
        previous = user.profile
        user.profile = profile.model_dump()
        try:
            c.cart(db, user_id, validate=True)
        except c.CommerceError:
            user.profile = previous
            raise c.CommerceError(
                "CLEAR_CART_FIRST", "Remove incompatible cart items before changing this profile"
            )
        user.cart_version += 1
    return {"saved": True}


@app.get("/api/restaurants", response_model=SearchOut)
def restaurants(
    query: str | None = None,
    cuisine: str | None = None,
    veg_only: bool | None = None,
    max_price: float | None = Query(default=None, ge=0),
    min_rating: float = Query(default=0, ge=0, le=5),
    max_eta: int | None = Query(default=None, ge=1),
    spice_min: int | None = Query(default=None, ge=1, le=5),
    spice_max: int | None = Query(default=None, ge=1, le=5),
    limit: int = Query(default=12, ge=1, le=30),
    user_id: str = Depends(current_user),
):
    with SessionLocal() as db:
        return c.search(
            db, user_id, query, cuisine, veg_only, max_price, min_rating, max_eta, spice_min, spice_max, limit
        )


@app.get("/api/restaurants/{restaurant_id}/menu", response_model=MenuOut)
def get_menu(restaurant_id: str, safe_only: bool = True, user_id: str = Depends(current_user)):
    with SessionLocal() as db:
        return c.menu(db, user_id, restaurant_id, safe_only)


@app.get("/api/cart", response_model=CartOut)
def get_cart(user_id: str = Depends(current_user)):
    with SessionLocal() as db:
        return c.cart(db, user_id)


@app.post("/api/cart/items", response_model=CartOut)
def edit_cart(body: CartChange, user_id: str = Depends(current_user)):
    with SessionLocal.begin() as db:
        return c.change_cart(db, user_id, **body.model_dump())


@app.post("/api/cart/switch", response_model=CartOut)
def switch_cart(body: CartChange, user_id: str = Depends(current_user)):
    with SessionLocal.begin() as db:
        user = c.user_for(db, user_id, lock=True)
        db.execute(delete(CartItem).where(CartItem.user_id == user_id))
        user.cart_version += 1
        return c.change_cart(db, user_id, body.dish_id, body.quantity, "set")


@app.post("/api/orders/preview", response_model=PreviewOut)
def preview_order(user_id: str = Depends(current_user)):
    with SessionLocal.begin() as db:
        return c.preview(db, user_id)


@app.post("/api/orders", response_model=OrderOut)
def place_order(body: PlaceInput, user_id: str = Depends(current_user)):
    with SessionLocal.begin() as db:
        return c.place(db, user_id, **body.model_dump())


@app.get("/api/orders")
def orders(user_id: str = Depends(current_user)):
    with SessionLocal() as db:
        return {
            "orders": [
                c.order_out(db, o)
                for o in db.scalars(
                    select(Order).where(Order.user_id == user_id).order_by(Order.created_at.desc()).limit(50)
                )
            ]
        }


@app.get("/api/orders/{order_id}", response_model=OrderOut)
def order(order_id: str, user_id: str = Depends(current_user)):
    with SessionLocal() as db:
        return c.track(db, user_id, order_id)


@app.post("/api/orders/{order_id}/cancel", response_model=OrderOut)
def cancel_order(order_id: str, user_id: str = Depends(current_user)):
    with SessionLocal.begin() as db:
        return c.cancel(db, user_id, order_id)


@app.get("/api/memory")
def preferences(user_id: str = Depends(current_user)):
    with SessionLocal() as db:
        return c.memory(db, user_id)


def sse(event, data):
    return f"event: {event}\ndata: {json.dumps(data, ensure_ascii=False)}\n\n"


@app.get("/api/orders/{order_id}/events")
async def order_events(order_id: str, request: Request, user_id: str = Depends(current_user)):
    with SessionLocal() as db:
        c.track(db, user_id, order_id)

    async def events():
        last = None
        # End cooperatively before a 300-second hosting limit; clients reconnect.
        for _ in range(240):
            if await request.is_disconnected():
                return
            with SessionLocal() as db:
                current = c.track(db, user_id, order_id)
            if current.status != last:
                yield sse("order_status", current.model_dump())
                last = current.status
            else:
                yield ": heartbeat\n\n"
            if current.status in ("DELIVERED", "CANCELLED"):
                return
            await asyncio.sleep(1)

    return StreamingResponse(
        events(),
        media_type="text/event-stream",
        headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
    )


@app.get("/api/conversations")
def conversations(user_id: str = Depends(current_user)):
    with SessionLocal() as db:
        convos = db.scalars(
            select(Conversation)
            .where(Conversation.user_id == user_id)
            .order_by(Conversation.created_at.desc())
            .limit(20)
        ).all()
        return {
            "conversations": [
                {
                    "id": v.id,
                    "created_at": v.created_at,
                    "title": next(
                        (m["content"][:60] for m in v.messages if m["role"] == "user"), "New conversation"
                    ),
                }
                for v in convos
            ]
        }


@app.get("/api/conversations/{conversation_id}")
def conversation(conversation_id: str, user_id: str = Depends(current_user)):
    with SessionLocal() as db:
        convo = db.get(Conversation, conversation_id)
        if not convo or convo.user_id != user_id:
            raise HTTPException(404, "Conversation not found")
        preview = db.get(Confirmation, convo.pending_confirmation) if convo.pending_confirmation else None
        return {
            "id": convo.id,
            "messages": [
                m for m in convo.messages if m["role"] in ("user", "assistant") and m.get("content")
            ],
            "preview": {
                "confirmation_id": preview.id,
                "cart": preview.snapshot,
                "expires_at": preview.expires_at,
            }
            if preview
            else None,
        }


@app.post("/api/chat")
async def chat(body: ChatInput, request: Request, user_id: str = Depends(current_user)):
    throttle(request, "chat:" + user_id, 30)
    conversation_id = agent.acquire(user_id, body.conversation_id)
    token = request.headers["authorization"].split(" ", 1)[1]

    async def events():
        try:
            async with asyncio.timeout(150):
                async for event in agent.run_agent(user_id, token, body, conversation_id):
                    yield sse(event["event"], event["data"])
        except TimeoutError:
            yield sse("error", {"message": "The turn timed out. Please narrow your request and try again."})

    return StreamingResponse(
        events(),
        media_type="text/event-stream",
        headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
    )


@app.post("/api/checkout/preview")
async def checkout_preview(
    request: Request, conversation_id: str | None = None, user_id: str = Depends(current_user)
):
    cid = agent.acquire(user_id, conversation_id)
    token = request.headers["authorization"].split(" ", 1)[1]
    try:
        async with agent.mcp_client(token) as session:
            result = agent.result_data(await session.call_tool("preview_order", {}))
        if "error" in result:
            raise c.CommerceError("PREVIEW_FAILED", result["error"])
        with SessionLocal.begin() as db:
            convo = db.get(Conversation, cid)
            convo.pending_confirmation = result["confirmation_id"]
            convo.approval_stage = 0
            convo.messages = [
                *convo.messages,
                {
                    "role": "assistant",
                    "content": f"Cart preview: ₹{result['cart']['total']:.0f}. Review the items and reply yes to confirm.",
                },
            ]
        return {"conversation_id": cid, **result}
    finally:
        with SessionLocal.begin() as db:
            db.get(Conversation, cid).busy_until = 0


@app.get("/api/favourites")
def favourites(user_id: str = Depends(current_user)):
    with SessionLocal() as db:
        return {
            "restaurant_ids": list(
                db.scalars(select(Favourite.restaurant_id).where(Favourite.user_id == user_id))
            )
        }


@app.post("/api/favourites/{restaurant_id}")
def save_favourite(restaurant_id: str, user_id: str = Depends(current_user)):
    with SessionLocal.begin() as db:
        c.user_for(db, user_id, lock=True)
        if not db.get(Restaurant, restaurant_id):
            raise HTTPException(404, "Restaurant not found")
        saved = db.scalar(
            select(Favourite).where(Favourite.user_id == user_id, Favourite.restaurant_id == restaurant_id)
        )
        if not saved:
            db.add(Favourite(user_id=user_id, restaurant_id=restaurant_id))
    return {"saved": True}


@app.delete("/api/favourites/{restaurant_id}")
def remove_favourite(restaurant_id: str, user_id: str = Depends(current_user)):
    with SessionLocal.begin() as db:
        db.execute(
            delete(Favourite).where(Favourite.user_id == user_id, Favourite.restaurant_id == restaurant_id)
        )
    return {"saved": False}


@app.post("/api/orders/{order_id}/reorder", response_model=CartOut)
def reorder(order_id: str, body: ReorderInput, user_id: str = Depends(current_user)):
    with SessionLocal.begin() as db:
        user = c.user_for(db, user_id, lock=True)
        previous = c.track(db, user_id, order_id)
        if c.cart(db, user_id).items and not body.replace_cart:
            raise c.CommerceError("CART_NOT_EMPTY", "Your cart has items. Replace them to reorder this meal.")
        if body.replace_cart:
            db.execute(delete(CartItem).where(CartItem.user_id == user_id))
            user.cart_version += 1
        for item in previous.cart.items:
            c.change_cart(db, user_id, item.dish_id, item.quantity, "set")
        return c.cart(db, user_id)


# Mount last: SDK serves exactly /mcp; commerce routes keep their normal paths.


@app.get("/api/suggestions")
async def context_suggestions(
    city: str = "Bengaluru",
    diet: Diet = "nonveg",
    allergens: list[str] = Query(default=[]),
    budget: int = Query(default=500, ge=1, le=100000),
    lat: float | None = None,
    lng: float | None = None,
    weather: bool = False,
):
    profile = Profile(city=city, diet=diet, allergens=allergens, budget=budget, lat=lat, lng=lng)
    return await suggestions.recommend(profile.model_dump(), weather)


@app.post("/api/groups", status_code=201)
def create_group(body: GroupCreate, request: Request, user_id: str = Depends(current_user)):
    throttle(request, "group-create:" + user_id, 10)
    with SessionLocal.begin() as db:
        return groups.create(db, user_id, **body.model_dump())


@app.get("/api/groups")
def my_groups(user_id: str = Depends(current_user)):
    from .models import GroupSession, GroupMember

    with SessionLocal() as db:
        rows = db.scalars(
            select(GroupSession)
            .join(GroupMember)
            .where(GroupMember.user_id == user_id)
            .order_by(GroupSession.created_at.desc())
            .limit(20)
        ).all()
        return {"groups": [groups.view(db, group, user_id) for group in rows]}


@app.get("/api/groups/invite/{invite_token}")
def group_invitation(invite_token: str, request: Request):
    throttle(request, "group-invitation", 60)
    with SessionLocal() as db:
        return groups.invitation(db, invite_token)[1]


@app.post("/api/groups/join")
def join_group(body: GroupJoin, request: Request, user_id: str = Depends(current_user)):
    throttle(request, "group-join:" + user_id, 20)
    with SessionLocal.begin() as db:
        return groups.join(db, user_id, **body.model_dump())


@app.get("/api/groups/{group_id}")
def shared_cart(group_id: str, user_id: str = Depends(current_user)):
    with SessionLocal() as db:
        return groups.view(db, groups.get_group(db, group_id, user_id), user_id)


@app.get("/api/groups/{group_id}/menu")
def shared_menu(group_id: str, user_id: str = Depends(current_user)):
    with SessionLocal() as db:
        return groups.menu(db, group_id, user_id)


@app.put("/api/groups/{group_id}/items")
def shared_item(group_id: str, body: GroupChange, user_id: str = Depends(current_user)):
    with SessionLocal.begin() as db:
        return groups.change(db, group_id, user_id, **body.model_dump())


@app.post("/api/groups/{group_id}/prepare")
def prepare_shared_cart(group_id: str, body: GroupPrepare, user_id: str = Depends(current_user)):
    with SessionLocal.begin() as db:
        return groups.prepare(db, group_id, user_id, **body.model_dump())


@app.post("/api/groups/{group_id}/reopen")
def reopen_shared_cart(group_id: str, user_id: str = Depends(current_user)):
    with SessionLocal.begin() as db:
        return groups.reopen_or_close(db, group_id, user_id)


@app.post("/api/groups/{group_id}/close")
def close_shared_cart(group_id: str, user_id: str = Depends(current_user)):
    with SessionLocal.begin() as db:
        return groups.reopen_or_close(db, group_id, user_id, close=True)


@app.post("/api/groups/{group_id}/leave")
def leave_shared_cart(group_id: str, user_id: str = Depends(current_user)):
    with SessionLocal.begin() as db:
        return groups.leave(db, group_id, user_id)


@app.post("/api/groups/{group_id}/invite")
def rotate_shared_invite(group_id: str, user_id: str = Depends(current_user)):
    with SessionLocal.begin() as db:
        return groups.rotate_invite(db, group_id, user_id)


app.mount("/", mcp_app)
