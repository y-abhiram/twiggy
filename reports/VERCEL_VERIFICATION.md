# Vercel preparation verification — 27 December 2026

The repository now has a root `vercel.json` for Next.js, a FastAPI/MCP container service and a production simulator daemon. PostgreSQL remains external through a Marketplace provider. **This report verifies local production behavior and configuration; it is not a successful Vercel cloud deployment.** The actual project root, environment, database, account quota and public release need dashboard configuration and live checks.

## Changes

- Root services route `/api`, `/mcp`, API docs and OpenAPI to the backend before the Next.js catch-all. Both services share one public domain.
- `NEXT_PUBLIC_API_URL=same-origin` compiles relative browser calls; existing absolute-origin local/split-host configurations remain supported.
- Backend and daemon reuse the frozen-lock Docker image, with HTTP-only and worker-only commands. The Vercel API command listens on port 80. No build or production cold start performs schema/seed writes.
- Explicit `scripts/prepare_database.py` rejects a missing target, applies migrations and seeds the original catalogue. Its errors omit raw connection strings.
- Bare default-port loopback hosts work with MCP DNS-rebinding protection enabled; arbitrary Host headers remain blocked.
- Database pool size/overflow can be bounded per process. Verification used two connections and zero overflow.
- The simulator handles SIGTERM and completes its current transaction before exiting.
- Tracking streams rotate before the API duration limit; the browser reconnects after clean closure or transient failures and stops at terminal states or persistent access errors.

## Results

| Check | Result |
|---|---|
| Root Vercel configuration | Instance validated against the current published schema with Draft7Validator; Vercel CLI/cloud build not run |
| Backend regression suite | **88 passed**, including port-80 MCP host rejection and worker shutdown/recovery |
| Ruff | Passed |
| Frontend TypeScript and production Docker build | Passed |
| Browser storage tests | **6 passed** |
| Same-origin production browser suite | **16 passed**, including voice/Hinglish, two-user shared checkout, personal-cart replacement, order SSE and a deliberately closed-stream reconnection regression |
| Fresh PostgreSQL preparation | Passed twice; 120 restaurants / 3,000 dishes; second run preserved the seeded catalogue |
| PostgreSQL schema drift | `alembic check`: no new operations |
| Public-contract emulator | Health, CORS, fresh evaluation users, auth, API-origin build metadata, images and all eight MCP tools passed |
| Shared-cart race check | Three concurrent edit/freeze races passed, with actual MCP preview/place/retry/cancel and host ownership |
| Concurrent checkout | Eight requests produced exactly one order |
| Actual worker/SSE | Received persisted ACCEPTED update from the separate simulator |
| Actual MCP Inspector CLI | All eight tools completed through the shared-domain gateway |
| SIGTERM | Worker logged completion of its current tick and stopped cleanly |
| Fresh 40-intent evaluation | **35/40**, **zero observed constraint violations**, **6.925 average calls**, **261.125 ms average latency**, **0 model requests / $0 model cost** |

Evaluation failures remain the five documented unavailable-inventory cases. No data or expectations were altered. [Evaluation artifact](eval-results.json). [Shared-origin deployment check](vercel-local-check.json).

The local emulator used PostgreSQL 17, the production API image on port 80, the production Next.js image compiled with `same-origin`, a separate worker and an Nginx gateway preserving the public Host and disabling SSE buffering. No provider credentials were passed to this verification stack. Browser speech events and the explicit reconnect scenario use controlled fixtures; the original worker-driven tracking journey uses the actual simulator. Physical microphone/voice playback remains a device check.

Production image IDs:

- API: `sha256:1c697ff76b325f45b20db8e0ab65fec9076e76a701ec6a8c4b4473e93ebc9e27`
- Frontend: `sha256:228de90da7265b64cdaab1679a41ba930b9f020fe54cdea311d59942e7426d24`

## Required cloud checks

Change Vercel Root Directory to `.`, connect and prepare PostgreSQL, set the production variables, deploy the new revision and confirm the simulator daemon is running. Services/Container Runtime/Daemons use beta offerings; idle daemon memory consumes quota and previews do not start daemons. Follow [the deployment guide](../VERCEL_DEPLOYMENT.md).

```bash
python scripts/check_deployment.py --api-url https://YOUR-APP.vercel.app --web-url https://YOUR-APP.vercel.app
python scripts/check_groups.py --base-url https://YOUR-APP.vercel.app
TWIGGY_API_URL=https://YOUR-APP.vercel.app python scripts/check_runtime.py
python scripts/eval.py --base-url https://YOUR-APP.vercel.app --limit 40
```

A public Vercel build, platform routing/TLS behavior, public evaluator access, marketplace connectivity and production daemon/quota checks have **not** been performed here. Existing cloud resources were not modified. No new hosting service or paid subscription was created.
