"""Durable, restart-safe order simulator. Multiple workers use row-level locks."""

import time
import logging
import signal
from threading import Event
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


def run(shutdown):
    logging.info("Twiggy simulator started")
    while not shutdown.is_set():
        try:
            tick()
        except Exception:
            logging.exception("Simulator tick failed; retrying")
        shutdown.wait(1)
    logging.info("Twiggy simulator stopped after completing the current tick")


if __name__ == "__main__":
    logging.basicConfig(level=logging.INFO)
    stopping = Event()
    signal.signal(signal.SIGTERM, lambda *_: stopping.set())
    signal.signal(signal.SIGINT, lambda *_: stopping.set())
    run(stopping)
