"""Apply migrations and seed an explicitly selected deployment database.

Requires TWIGGY_DEPLOY_DATABASE_URL; never falls back to the local .env database.
Run from the full checkout before promoting a deployment, never at function startup.
"""

import os
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


def main():
    url = os.environ.get("TWIGGY_DEPLOY_DATABASE_URL", "")
    if not url.startswith(("postgres://", "postgresql://", "postgresql+psycopg://")):
        print("Set TWIGGY_DEPLOY_DATABASE_URL to the target PostgreSQL connection string.")
        return 2
    os.environ["DATABASE_URL"] = url
    # This process only runs schema/data maintenance, never an auth or HTTP server.
    os.environ["ENVIRONMENT"] = "development"
    sys.path.insert(0, str(ROOT / "backend"))
    try:
        from alembic import command
        from alembic.config import Config
        from sqlalchemy import select, func
        from app.db import SessionLocal
        from app.models import Restaurant, Dish
        from app.seed import seed

        command.upgrade(Config(str(ROOT / "backend/alembic.ini")), "head")
        seed()
        with SessionLocal() as db:
            counts = (
                db.scalar(select(func.count()).select_from(Restaurant)),
                db.scalar(select(func.count()).select_from(Dish)),
            )
        if counts != (120, 3000):
            print("Unexpected catalogue counts; check the target database before deployment.")
            return 2
        print("Deployment database ready: migrations current; 120 restaurants and 3,000 dishes.")
        return 0
    except Exception as exc:
        # Database driver errors can contain credentials: never print the raw exception.
        print(f"Database preparation failed ({type(exc).__name__}). Check the target connection and schema.")
        return 2


if __name__ == "__main__":
    raise SystemExit(main())
