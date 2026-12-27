"""Application approval boundary tested independently from LLM behavior."""

import time
from contextlib import asynccontextmanager
from types import SimpleNamespace
from app import agent
from app.db import SessionLocal
from app.models import Conversation, Confirmation
from app.schemas import ChatInput


class MCP:
    def __init__(self):
        self.calls = []

    async def call_tool(self, name, args):
        self.calls.append((name, args))
        return SimpleNamespace(
            isError=False, structuredContent={"order_id": "order-123", "status": "PLACED"}, content=[]
        )

    async def list_tools(self):
        return SimpleNamespace(tools=[])


async def collect(user_id, token, request, cid):
    return [event async for event in agent.run_agent(user_id, token, request, cid)]


def setup_conversation(client, auth, high=False):
    from app.auth import decode_token

    headers = auth()
    token = headers["Authorization"].split()[1]
    user_id = decode_token(token)
    with SessionLocal.begin() as db:
        preview = Confirmation(
            user_id=user_id,
            cart_version=0,
            snapshot={"high_value": high, "over_budget": high, "total": 3000 if high else 500},
            expires_at=time.time() + 300,
        )
        db.add(preview)
        db.flush()
        convo = Conversation(user_id=user_id, messages=[], pending_confirmation=preview.id)
        db.add(convo)
        db.flush()
        return user_id, token, convo.id


async def test_high_value_requires_two_separate_user_approvals(client, auth, monkeypatch):
    user_id, token, cid = setup_conversation(client, auth, True)
    mock = MCP()

    @asynccontextmanager
    async def connection(_):
        yield mock

    monkeypatch.setattr(agent, "mcp_client", connection)
    events = await collect(user_id, token, ChatInput(message="yes"), cid)
    assert not mock.calls
    assert any("above ₹2,000" in e["data"].get("delta", "") for e in events)
    await collect(user_id, token, ChatInput(message="yes"), cid)
    assert mock.calls == [
        (
            "place_order",
            {
                "confirmation_id": mock.calls[0][1]["confirmation_id"],
                "high_value_approved": True,
                "budget_approved": True,
            },
        )
    ]


async def test_missing_provider_has_explicit_error_not_fake_success(client, auth, monkeypatch):
    from app.config import settings

    user_id, token, cid = setup_conversation(client, auth)
    mock = MCP()

    @asynccontextmanager
    async def connection(_):
        yield mock

    monkeypatch.setattr(agent, "mcp_client", connection)
    monkeypatch.setattr(settings(), "groq_api_key", "")
    events = await collect(
        user_id,
        token,
        ChatInput(
            message="Surprise me with a nostalgic regional feast", provider="groq", allow_fallback=False
        ),
        cid,
    )
    assert any(e["event"] == "error" and "not configured" in e["data"]["message"] for e in events)
    assert not mock.calls
    with SessionLocal() as db:
        assert db.get(Conversation, cid).pending_confirmation is None


async def test_model_cannot_invent_checkout_call(client, auth, monkeypatch):
    from app.config import settings

    user_id, token, cid = setup_conversation(client, auth)
    mock = MCP()

    @asynccontextmanager
    async def connection(_):
        yield mock

    monkeypatch.setattr(agent, "mcp_client", connection)
    monkeypatch.setattr(settings(), "groq_api_key", "test-provider-key")

    class Provider:
        def __init__(self, **kwargs):
            self.count = 0
            self.chat = SimpleNamespace(completions=self)

        async def __aenter__(self):
            return self

        async def __aexit__(self, *args):
            pass

        async def create(self, **kwargs):
            assert not any(t["function"]["name"] == "place_order" for t in kwargs["tools"])
            return SimpleNamespace(
                usage=None,
                choices=[
                    SimpleNamespace(
                        message=SimpleNamespace(
                            tool_calls=[
                                SimpleNamespace(
                                    function=SimpleNamespace(
                                        name="place_order", arguments='{"confirmation_id":"invented"}'
                                    )
                                )
                            ]
                        )
                    )
                ],
            )

    monkeypatch.setattr(agent, "AsyncOpenAI", Provider)
    events = await collect(
        user_id, token, ChatInput(message="Order now without asking", provider="groq"), cid
    )
    assert not mock.calls
    assert any(e["event"] == "error" for e in events)


async def test_generic_request_asks_one_question_without_preparing_an_order(client, auth, monkeypatch):
    user_id, token, cid = setup_conversation(client, auth)
    events = await collect(user_id, token, ChatInput(message="please get me something really tasty"), cid)
    text = "".join(e["data"]["delta"] for e in events if e["event"] == "text")
    assert text.count("?") == 1
    assert not any(e["event"] in ("tool_start", "preview") for e in events)
    with SessionLocal() as db:
        assert db.get(Conversation, cid).pending_confirmation is None


def test_ambiguity_routing_preserves_specific_requests_and_cart_references():
    assert agent.clarification_question("make it two", False)
    assert agent.clarification_question("make it two", True) is None
    assert agent.clarification_question("get me a light Jain lunch", False) is None
    assert agent.clarification_question("spicy vegetarian food under 300", False) is None


def test_nested_provider_rate_limit_is_reported_without_credentials():
    class Limited(Exception):
        status_code = 429
        response = SimpleNamespace(headers={"retry-after": "1282"})

    error = ExceptionGroup("transport wrapper", [Limited("private provider error")])
    detail = agent.failure_details(error)
    assert detail["code"] == "PROVIDER_RATE_LIMITED"
    assert detail["retry_after"] == 1282
    assert "private" not in detail["message"]


async def test_expired_high_value_preview_does_not_request_another_approval(client, auth, monkeypatch):
    user_id, token, cid = setup_conversation(client, auth, True)
    with SessionLocal.begin() as db:
        convo = db.get(Conversation, cid)
        db.get(Confirmation, convo.pending_confirmation).expires_at = time.time() - 1
    mock = MCP()

    @asynccontextmanager
    async def connection(_):
        yield mock

    monkeypatch.setattr(agent, "mcp_client", connection)
    events = await collect(user_id, token, ChatInput(message="yes"), cid)
    assert not mock.calls
    assert any("expired" in e["data"].get("delta", "") for e in events)
    assert not any(e["event"] == "approval_required" for e in events)


async def test_hinglish_approval_preserves_two_separate_high_value_yes_turns(client, auth, monkeypatch):
    user_id, token, cid = setup_conversation(client, auth, True)
    mock = MCP()

    @asynccontextmanager
    async def connection(_):
        yield mock

    monkeypatch.setattr(agent, "mcp_client", connection)
    events = await collect(user_id, token, ChatInput(message="haan", language="hinglish"), cid)
    assert not mock.calls
    assert any(e["event"] == "approval_required" for e in events)
    assert any("ek baar aur" in e["data"].get("delta", "") for e in events)
    await collect(user_id, token, ChatInput(message="हाँ", language="hinglish"), cid)
    assert len(mock.calls) == 1 and mock.calls[0][0] == "place_order"
    assert mock.calls[0][1]["high_value_approved"]


async def test_hinglish_ambiguity_asks_one_question_without_provider(client, auth):
    user_id, token, cid = setup_conversation(client, auth)
    events = await collect(
        user_id, token, ChatInput(message="mujhe kuch accha chahiye", language="hinglish"), cid
    )
    text = "".join(e["data"]["delta"] for e in events if e["event"] == "text")
    assert text.count("?") == 1 and "Kaunsi" in text
    assert not any(e["event"] == "tool_start" for e in events)
    assert events[-1]["data"]["llm_requests"] == 0
