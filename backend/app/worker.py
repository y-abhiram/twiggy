"""Durable, restart-safe order simulator. Multiple workers use row-level locks."""

import time
from sqlalchemy import select
from .db import SessionLocal
from .models import Order, OrderEvent
from .config import settings

LIFECYCLE = ["PLACED", "ACCEPTED", "PREPARING", "OUT_FOR_DELIVERY", "DELIVERED"]


def tick(now=None):
    now = time.time() if now is None else now
    with SessionLocal.begin() as db:
        orders = db.scalars(
            select(Order)
            .where(Order.status.in_(LIFECYCLE[:-1]), Order.next_transition_at <= now)
            .with_for_update(skip_locked=True)
        ).all()
        for order in orders:
            while order.status != "DELIVERED" and order.next_transition_at <= now:
                order.status = LIFECYCLE[LIFECYCLE.index(order.status) + 1]
                db.add(
                    OrderEvent(order_id=order.id, status=order.status, created_at=order.next_transition_at)
                )
                order.next_transition_at += settings().order_step_seconds
    return len(orders)


if __name__ == "__main__":
    import logging

    logging.basicConfig(level=logging.INFO)
    while True:
        try:
            tick()
        except Exception:
            logging.exception("Simulator tick failed; retrying")
        time.sleep(1)
