#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."

# One launcher per checkout. The lock is released automatically on exit.
mkdir -p .run
exec 9>.run/dev.lock
if ! flock -n 9; then
  echo 'Twiggy is already running from this folder.'
  echo 'Open http://localhost:3000, or press Ctrl+C in its terminal before restarting.'
  exit 1
fi

# User-requested environment; no separate Conda environment is created.
source "$HOME/miniconda3/etc/profile.d/conda.sh"
conda activate base
unset PYTHONPATH
if [[ ! -f .env ]]; then cp .env.example .env; fi

# Fail before starting any services instead of letting Next silently change ports.
python - <<'PY'
import socket
import sys
busy = []
for port in (3000, 8000):
    with socket.socket() as sock:
        sock.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
        try:
            sock.bind(('0.0.0.0', port))
        except OSError:
            busy.append(str(port))
if busy:
    print('Cannot start Twiggy: port(s) ' + ', '.join(busy) + ' are already in use.', file=sys.stderr)
    print('Stop the existing server before restarting. No services were started.', file=sys.stderr)
    sys.exit(1)
PY

if docker compose version >/dev/null 2>&1; then
  docker compose up -d db
else
  docker-compose up -d db
fi

(cd backend && python - <<'PY'
import time
from sqlalchemy import text
from app.db import engine
for attempt in range(30):
    try:
        with engine.connect() as connection:
            connection.execute(text('SELECT 1'))
        break
    except Exception:
        if attempt == 29:
            raise SystemExit('PostgreSQL is not ready. Check the database container and DATABASE_URL.')
        time.sleep(0.5)
PY
python -m alembic upgrade head
python -m app.seed)

# Each service owns a process group, including npm/Next child processes.
# Stopping this launcher or any service stops all three groups.
PIDS=()
cleanup() {
  trap - EXIT INT TERM
  for pid in "${PIDS[@]}"; do
    kill -TERM -- "-$pid" 2>/dev/null || true
  done
  for pid in "${PIDS[@]}"; do
    wait "$pid" 2>/dev/null || true
  done
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

setsid bash -c 'cd backend; exec python -m uvicorn app.main:app --host 0.0.0.0 --port 8000' &
PIDS+=("$!")
setsid bash -c 'cd backend; exec python -m app.worker' &
PIDS+=("$!")
setsid bash -c 'cd frontend; exec npm run dev -- --port 3000' &
PIDS+=("$!")

echo 'Starting Twiggy: http://localhost:3000 · API: http://localhost:8000'
status=0
wait -n "${PIDS[@]}" || status=$?
echo 'A Twiggy service stopped; shutting down the remaining services.' >&2
if [[ "$status" -eq 0 ]]; then status=1; fi
exit "$status"
