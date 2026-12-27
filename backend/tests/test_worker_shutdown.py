"""Daemon shutdown and recovery do not interrupt the current transaction."""

from threading import Event
from app import worker


def test_shutdown_before_start_does_not_process_another_tick(monkeypatch):
    stopping = Event()
    stopping.set()
    monkeypatch.setattr(worker, "tick", lambda: (_ for _ in ()).throw(AssertionError("unexpected tick")))
    worker.run(stopping)


def test_worker_retries_failure_and_finishes_current_tick_before_shutdown(monkeypatch, caplog):
    stopping = Event()
    calls = []

    def tick():
        calls.append("started")
        if len(calls) == 1:
            raise RuntimeError("temporary database disconnect")
        stopping.set()
        calls.append("committed")

    monkeypatch.setattr(worker, "tick", tick)
    worker.run(stopping)
    assert calls == ["started", "started", "committed"]
    assert "Simulator tick failed; retrying" in caplog.text
