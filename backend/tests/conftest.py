import os
import tempfile
from pathlib import Path
import pytest

_test_dir = tempfile.TemporaryDirectory(prefix="twiggy-tests-")
os.environ["DATABASE_URL"] = "sqlite:///" + str(Path(_test_dir.name) / "test.db")
os.environ["ENVIRONMENT"] = "test"
os.environ["JWT_SECRET"] = "test-only-random-secret-with-at-least-32-characters"
os.environ["EVAL_ENABLED"] = "true"


@pytest.fixture(scope="session")
def client():
    from fastapi.testclient import TestClient
    from app.main import app

    with TestClient(app) as value:
        yield value


@pytest.fixture
def auth(client):
    def create(**overrides):
        data = {"diet": "veg", "allergens": [], "city": "Bengaluru", "budget": 500, **overrides}
        response = client.post("/api/eval/token", json=data)
        assert response.status_code == 200, response.text
        return {"Authorization": "Bearer " + response.json()["token"]}

    return create


@pytest.fixture
def safe_dish():
    from app.db import SessionLocal
    from app.models import Dish, Restaurant
    from sqlalchemy import select

    with SessionLocal() as db:
        return db.scalar(
            select(Dish.id)
            .join(Restaurant)
            .where(
                Restaurant.city == "Bengaluru",
                Restaurant.is_open.is_(True),
                Dish.veg_type == "veg",
                Dish.jain_friendly.is_(True),
            )
        )


@pytest.fixture(autouse=True)
def no_real_provider_credentials(monkeypatch):
    """Unit tests must never inherit cloud keys or cooldown state from a local .env."""
    from app.config import settings
    from app import provider_routing

    for key in ("groq_api_key", "gemini_api_key", "openai_api_key"):
        monkeypatch.setattr(settings(), key, "")
    monkeypatch.setattr(provider_routing, "_provider_backoff", {})
