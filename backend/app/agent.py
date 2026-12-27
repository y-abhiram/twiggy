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
from .planning import FoodPlan, local_plan, PLANNER_INSTRUCTIONS
from .execution import Execution
from .language import normalize_hinglish, localize

PROVIDERS = {
    "groq": ("https://api.groq.com/openai/v1", "groq_api_key", "groq_model"),
    "gemini": ("https://generativelanguage.googleapis.com/v1beta/openai/", "gemini_api_key", "gemini_model"),
    "openai": ("https://api.openai.com/v1", "openai_api_key", "openai_model"),
}
# Avoid repeated requests to a provider that has already rejected this process.
_provider_backoff = {}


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


def failure_details(exc: BaseException) -> dict:
    leaves = []

    def visit(error):
        children = getattr(error, "exceptions", None)
        if children:
            for child in children:
                visit(child)
        else:
            leaves.append(error)

    visit(exc)
    limited = next((e for e in leaves if getattr(e, "status_code", None) == 429), None)
    if limited:
        response = getattr(limited, "response", None)
        header = response.headers.get("retry-after") if response is not None else None
        try:
            retry_after = max(1, int(float(header))) if header else 60
        except (ValueError, TypeError):
            retry_after = 60
        return {
            "code": "PROVIDER_RATE_LIMITED",
            "retry_after": retry_after,
            "message": "This assistant provider has reached its request limit. Please try later or choose another provider.",
        }
    if any(getattr(e, "status_code", None) in (400, 401, 403) for e in leaves):
        return {
            "code": "PROVIDER_UNAVAILABLE",
            "message": "This assistant provider is unavailable right now. Please choose another provider or browse the menus.",
        }
    return {
        "code": "ASSISTANT_UNAVAILABLE",
        "message": "Genie couldn’t finish that request. Please try again or browse the menus.",
    }


async def run_agent(user_id, token, request, conversation_id):
    disconnected = False
    started = time.perf_counter()
    calls = 0
    input_tokens = output_tokens = 0
    provider = request.provider or settings().llm_provider
    route = "local"
    llm_requests = 0
    usage_received = False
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
                s = settings()
                base, key_field, model_field = PROVIDERS[provider]
                key = getattr(s, key_field)
                if not key:
                    yield {
                        "event": "error",
                        "data": {
                            "code": "PROVIDER_UNAVAILABLE",
                            "message": f"{provider} is not configured. Routine dish searches, cart changes and tracking still work. For complex requests, add {key_field.upper()} to .env and restart the API.",
                        },
                    }
                    return
                blocked = _provider_backoff.get(provider)
                if blocked and blocked[0] > time.time():
                    yield {"event": "error", "data": blocked[1]}
                    return
                # One typed interpretation call; execution and approvals stay in application code.
                history = [
                    {"role": m["role"], "content": m["content"]}
                    for m in messages[-12:]
                    if m.get("role") in ("user", "assistant") and m.get("content")
                ]
                async with AsyncOpenAI(api_key=key, base_url=base, timeout=35, max_retries=0) as client:
                    llm_requests += 1
                    response = await client.chat.completions.create(
                        model=getattr(s, model_field),
                        messages=[{"role": "system", "content": PLANNER_INSTRUCTIONS}, *history],
                        tools=[
                            {
                                "type": "function",
                                "function": {
                                    "name": "plan_food_request",
                                    "description": "Extract the food request; the application validates and executes it.",
                                    "parameters": FoodPlan.model_json_schema(),
                                },
                            }
                        ],
                        tool_choice={"type": "function", "function": {"name": "plan_food_request"}},
                        temperature=0,
                    )
                    if response.usage:
                        usage_received = True
                        input_tokens = response.usage.prompt_tokens
                        output_tokens = response.usage.completion_tokens
                    tool_calls = response.choices[0].message.tool_calls or []
                    if len(tool_calls) != 1 or tool_calls[0].function.name != "plan_food_request":
                        raise ValueError("Provider did not return a typed food plan")
                    plan = FoodPlan.model_validate_json(tool_calls[0].function.arguments)
            executor = Execution(session, result_data, profile, preferences, recent_orders, policy)
            try:
                async for event in executor.stream(plan):
                    if event["event"] == "text":
                        event["data"]["delta"] = localize(event["data"]["delta"], request.language)
                    yield event
            finally:
                calls += executor.calls
            executor.text = localize(executor.text, request.language)
            messages.append({"role": "assistant", "content": executor.text})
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

        detail = failure_details(exc)
        if route == "llm" and detail["code"] in ("PROVIDER_RATE_LIMITED", "PROVIDER_UNAVAILABLE"):
            _provider_backoff[provider] = (time.time() + detail.get("retry_after", 60), detail)
        logging.getLogger(__name__).warning("Agent turn failed: %s (%s)", detail["code"], type(exc).__name__)
        yield {"event": "error", "data": detail}
    finally:
        with SessionLocal.begin() as db:
            convo = db.get(Conversation, conversation_id)
            if convo:
                convo.busy_until = 0
        if not disconnected:
            cost = 0.0 if not llm_requests else None
            input_price = getattr(settings(), f"{provider}_input_price_per_million")
            output_price = getattr(settings(), f"{provider}_output_price_per_million")
            if provider == settings().llm_provider:
                input_price = (
                    input_price if input_price is not None else settings().llm_input_price_per_million
                )
                output_price = (
                    output_price if output_price is not None else settings().llm_output_price_per_million
                )
            if usage_received and input_price is not None and output_price is not None:
                cost = (input_tokens * input_price + output_tokens * output_price) / 1_000_000
            yield {
                "event": "done",
                "data": {
                    "conversation_id": conversation_id,
                    "tool_calls": calls,
                    "latency_ms": round((time.perf_counter() - started) * 1000),
                    "input_tokens": input_tokens,
                    "output_tokens": output_tokens,
                    "cost_usd": cost,
                    "provider": provider,
                    "route": route,
                    "llm_requests": llm_requests,
                },
            }
