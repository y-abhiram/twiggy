"""Streaming, bounded agent. All commerce execution goes over the actual MCP transport."""

import asyncio
import json
import re
import time
from contextlib import asynccontextmanager
from openai import AsyncOpenAI
from mcp import ClientSession
from mcp.client.streamable_http import streamablehttp_client
from sqlalchemy import select
from .config import settings
from .db import SessionLocal
from .models import Conversation, Confirmation, CartItem, Order
from .commerce import user_for, memory, CommerceError
from .planning import local_plan
from .execution import Execution
from .language import normalize_hinglish, localize

from .provider_routing import PROVIDERS, PlannerRouter, RoutingError, failure_details


def providers():
    s = settings()
    return [
        {
            "id": name,
            "name": {"groq": "Groq", "gemini": "Gemini", "openai": "OpenAI / GPT"}[name],
            "model": getattr(s, attrs[2]),
            "configured": bool(getattr(s, attrs[1])),
        }
        for name, attrs in PROVIDERS.items()
    ]


@asynccontextmanager
async def mcp_client(token):
    async with streamablehttp_client(
        settings().mcp_internal_url, headers={"Authorization": f"Bearer {token}"}
    ) as streams:
        async with ClientSession(streams[0], streams[1]) as session:
            await session.initialize()
            yield session


def result_data(result):
    if result.isError:
        return {"error": " ".join(c.text for c in result.content if hasattr(c, "text"))}
    if result.structuredContent is not None:
        return result.structuredContent
    for content in result.content:
        if hasattr(content, "text"):
            try:
                return json.loads(content.text)
            except json.JSONDecodeError:
                return {"message": content.text}
    return {}


def acquire(user_id, conversation_id):
    with SessionLocal.begin() as db:
        user_for(db, user_id, lock=True)
        if conversation_id:
            convo = db.scalar(
                select(Conversation)
                .where(Conversation.id == conversation_id, Conversation.user_id == user_id)
                .with_for_update()
            )
            if not convo:
                raise CommerceError("NOT_FOUND", "Conversation not found", 404)
        else:
            convo = Conversation(user_id=user_id, messages=[])
            db.add(convo)
            db.flush()
        if convo.busy_until > time.time():
            raise CommerceError("TURN_IN_PROGRESS", "Wait for the current response to finish")
        convo.busy_until = time.time() + 180
        return convo.id


def save(conversation_id, messages, pending=None, stage=0, constraints=None):
    with SessionLocal.begin() as db:
        convo = db.get(Conversation, conversation_id)
        convo.messages = messages
        convo.pending_confirmation = pending
        convo.approval_stage = stage
        if constraints is not None:
            convo.constraints = constraints


YES = re.compile(r"^(yes|yes please|yes,? confirm|confirm|place (the )?order|haan|ha|ok|okay)[.!\s]*$", re.I)


def clarification_question(text: str, has_cart: bool) -> str | None:
    """Require a usable meal preference or reference before preparing a cart."""
    words = set(re.findall(r"[a-z0-9]+", text.casefold()))
    generic = {
        "something",
        "anything",
        "nice",
        "good",
        "tasty",
        "delicious",
        "food",
        "meal",
        "please",
        "order",
        "me",
        "i",
        "want",
        "would",
        "like",
        "a",
        "an",
        "some",
        "get",
        "can",
        "you",
        "hungry",
        "eat",
        "have",
        "to",
        "for",
        "dinner",
        "lunch",
        "breakfast",
        "today",
        "now",
        "tonight",
        "am",
        "im",
        "really",
        "very",
    }
    if not words or words <= generic:
        return "What are you craving—a particular dish or cuisine, or do you have a budget in mind?"
    references = {"make", "it", "them", "two", "2", "please", "one", "1", "three", "3", "double", "quantity"}
    if not has_cart and words <= references and words & {"make", "double", "quantity"}:
        return "Which dish would you like me to change the quantity of?"
    return None


async def run_agent(user_id, token, request, conversation_id):
    disconnected = False
    started = time.perf_counter()
    calls = 0
    provider = request.provider or settings().llm_provider
    route = "local"
    router = PlannerRouter(provider, AsyncOpenAI, request.allow_fallback)
    with SessionLocal() as db:
        convo = db.get(Conversation, conversation_id)
        messages = list(convo.messages)
        policy = dict(convo.constraints)
        recent_orders = [
            {"id": order.id}
            for order in db.scalars(
                select(Order).where(Order.user_id == user_id).order_by(Order.created_at.desc()).limit(5)
            )
        ]
        pending, stage = convo.pending_confirmation, convo.approval_stage
        profile = user_for(db, user_id).profile
        preferences = memory(db, user_id)
        has_cart = db.scalar(select(CartItem.id).where(CartItem.user_id == user_id).limit(1)) is not None
    normalized_message = normalize_hinglish(request.message)
    messages.append({"role": "user", "content": request.message})
    yield {"event": "conversation", "data": {"conversation_id": conversation_id, "provider": provider}}
    try:
        question = clarification_question(normalized_message, has_cart)
        question = localize(question, request.language)
        if question:
            messages.append({"role": "assistant", "content": question})
            save(conversation_id, messages)
            yield {"event": "text", "data": {"delta": question}}
            return
        async with mcp_client(token) as session:

            async def call(name, args):
                return result_data(await session.call_tool(name, args))

            # Approval is interpreted from this authenticated user turn, never from model output.
            if pending and YES.fullmatch(normalized_message):
                with SessionLocal() as db:
                    confirmation = db.get(Confirmation, pending)
                    valid = bool(
                        confirmation
                        and confirmation.user_id == user_id
                        and confirmation.expires_at > time.time()
                    )
                    high = bool(valid and confirmation.snapshot["high_value"])
                    budget = bool(confirmation and confirmation.snapshot["over_budget"])
                if not valid:
                    text = "That preview has expired. Please ask for a fresh cart preview before confirming."
                    text = localize(text, request.language)
                    messages.append({"role": "assistant", "content": text})
                    save(conversation_id, messages)
                    yield {"event": "text", "data": {"delta": text}}
                    return
                if high and stage < 1:
                    text = (
                        "This order is above ₹2,000. Please reply “yes” again to approve this higher amount."
                    )
                    text = localize(text, request.language)
                    messages.append({"role": "assistant", "content": text})
                    save(conversation_id, messages, pending, 1)
                    yield {
                        "event": "approval_required",
                        "data": {"kind": "high_value", "total": confirmation.snapshot["total"]},
                    }
                    yield {"event": "text", "data": {"delta": text}}
                    return
                args = {
                    "confirmation_id": pending,
                    "high_value_approved": high and stage >= 1,
                    "budget_approved": budget,
                }
                yield {"event": "tool_start", "data": {"name": "place_order", "arguments": args}}
                result = await call("place_order", args)
                calls += 1
                yield {"event": "tool_result", "data": {"name": "place_order", "result": result}}
                text = (
                    f"Order placed! Your order is {result['order_id'][:8]}. I’ll keep you updated here."
                    if "order_id" in result
                    else result.get("error", "Please request a new cart preview.")
                )
                text = localize(text, request.language)
                messages.append({"role": "assistant", "content": text})
                save(conversation_id, messages, constraints={})
                yield {"event": "text", "data": {"delta": text}}
                return
            # A change of request must never leave an earlier approval active.
            save(conversation_id, messages)
            plan = local_plan(request.message, has_cart)
            if plan is None:
                route = "llm"
                history = [
                    {"role": m["role"], "content": m["content"]}
                    for m in messages[-12:]
                    if m.get("role") in ("user", "assistant") and m.get("content")
                ]
                async for event in router.stream(history):
                    yield event
                plan = router.plan
            executor = Execution(session, result_data, profile, preferences, recent_orders, policy)
            try:
                async for event in executor.stream(plan):
                    if event["event"] == "text":
                        event["data"]["delta"] = localize(event["data"]["delta"], request.language)
                    yield event
            finally:
                calls += executor.calls
            executor.text = localize(executor.text, request.language)
            messages.append({"role": "assistant", "content": executor.text, "provider_notice": router.notice})
            next_policy = policy
            if plan.action in ("order", "quantity", "replace") and executor.preview:
                next_policy = plan.model_dump(
                    include={"max_total", "max_eta", "spice_min", "spice_max", "diet", "exclude_allergens"},
                    exclude_none=True,
                )
            save(
                conversation_id,
                messages,
                executor.preview["confirmation_id"] if executor.preview else None,
                constraints=next_policy,
            )
    except (asyncio.CancelledError, GeneratorExit):
        disconnected = True
        raise
    except Exception as exc:
        import logging

        detail = exc.detail if isinstance(exc, RoutingError) else failure_details(exc)
        logging.getLogger(__name__).warning("Agent turn failed: %s (%s)", detail["code"], type(exc).__name__)
        yield {"event": "error", "data": detail}
    finally:
        with SessionLocal.begin() as db:
            convo = db.get(Conversation, conversation_id)
            if convo:
                convo.busy_until = 0
        if not disconnected:
            yield {
                "event": "done",
                "data": {
                    "conversation_id": conversation_id,
                    "tool_calls": calls,
                    "latency_ms": round((time.perf_counter() - started) * 1000),
                    "route": route,
                    **router.metrics(),
                },
            }
