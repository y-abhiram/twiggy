# Deploy Twiggy on Vercel

The repository-root `vercel.json` defines one project containing the Next.js storefront, the FastAPI/MCP container service and a continuous simulator daemon. PostgreSQL is connected through a Marketplace provider such as Neon. Render is optional; its existing blueprints remain an alternative.

**Change your existing project's Root Directory from `frontend` to the repository root (`.`).** Leaving it at `frontend` deploys only the storefront and ignores the full application configuration.

## What runs where

```mermaid
flowchart LR
    Customer["Customer and external MCP clients"] --> Router["One Vercel HTTPS domain"]
    Router -->|"Pages, images and Next assets"| Web["Next.js service"]
    Router -->|"/api, /mcp, /docs and /openapi.json"| API["FastAPI container service"]
    API -->|"Bearer-authenticated loopback HTTP"| MCP["FastMCP on the same API process"]
    API --> DB[("External Marketplace PostgreSQL")]
    MCP --> DB
    Worker["Vercel simulator daemon"] --> DB
```

The API and daemon use named stages of `backend/Dockerfile`: `#vercel` owns the API command/port, and `#runtime` runs the configured worker command. API functions serve HTTP on port 80; the agent calls `http://127.0.0.1:80/mcp` inside that container. The worker runs separately with `python -m app.worker`, finishes its current transaction on SIGTERM and then exits. Next.js remains a native frontend service. Build steps do not modify the database.

This configuration uses Vercel Services, Container Runtime and Daemons, currently beta features. Daemons run in **Production**, not Preview or Development. Their provisioned memory counts even while idle; review your plan's usage limits before enabling the one-instance, 1 GiB daemon. The default region is Mumbai (`bom1`); choose a nearby database region or change both the API and daemon regions together.

## 1. Connect PostgreSQL

Open your existing Vercel project. Use Storage / Marketplace to create or connect a PostgreSQL database, then attach it to Production. The database is operated by the integrated provider, not stored in a function's filesystem.

Ensure the project has `DATABASE_URL` with the provider's pooled PostgreSQL connection string, including its required TLS options. Some integrations provide differently named variables; copy the correct connection into `DATABASE_URL`. Keep the provider's direct connection URL for migrations. Never paste either URL into GitHub or chat.

## 2. Configure the Vercel project

In Project Settings:

| Setting | Value |
|---|---|
| Repository / branch | `y-abhiram/twiggy` / `main` |
| Root Directory | Repository root: `.` or leave empty |
| Framework Preset | Other; the root file declares each service's framework/runtime |
| Build / install / output overrides | Clear old frontend-specific project overrides; service settings are in `vercel.json` |
| Node.js | 24.x |

Set these environment variables for **Production**. Replace `YOUR-APP.vercel.app` with the existing project's stable production domain, with no trailing slash:

| Variable | Value |
|---|---|
| `DATABASE_URL` | Provider-pooled PostgreSQL URL |
| `JWT_SECRET` | One random secret, at least 32 characters; shared by API and daemon |
| `ENVIRONMENT` | `production` |
| `NEXT_PUBLIC_API_URL` | `same-origin` |
| `PUBLIC_API_URL` | `https://YOUR-APP.vercel.app` |
| `CORS_ORIGINS` | `["https://YOUR-APP.vercel.app"]` |
| `MCP_INTERNAL_URL` | `http://127.0.0.1:80/mcp` |
| `DB_POOL_SIZE` | `2` |
| `DB_MAX_OVERFLOW` | `0` |
| `EVAL_ENABLED` | `true` for grading |
| `LLM_FALLBACK_ENABLED` | `true` to activate configured backups automatically |
| `LLM_PROVIDER` | `openai`, or another provider with a working key |
| `OPENAI_API_KEY` | Your server-side key, if using OpenAI |

To enable all three providers, add `OPENAI_API_KEY`, `GEMINI_API_KEY` and `GROQ_API_KEY` as server-side Production variables. Keep `LLM_PROVIDER=openai` (or select a preferred provider in chat) and `LLM_FALLBACK_ENABLED=true`, then redeploy. The preferred provider is tried first; unavailable/rate-limited providers can fall back to configured backups, once each. The UI shows the actual provider. All providers need valid credentials and available quota; a backup may incur its own usage cost. Model names remain configurable through `OPENAI_MODEL`, `GEMINI_MODEL` and `GROQ_MODEL`. Defaults are `gpt-4.1-mini`, `gemini-3.1-flash-lite` and `openai/gpt-oss-20b`, respectively. If you previously imported older model settings, update those overrides too. The current [Gemini model documentation](https://ai.google.dev/gemini-api/docs/models/gemini-3.1-flash-lite) and [Groq model list](https://console.groq.com/docs/models) list these backup models; access and quota still depend on your account. Routine shopping, common Hinglish, shared carts and time suggestions require no LLM key. Optional `OPENMETEO_API_KEY` enables a subscribed commercial weather endpoint. Keep `PORT` unset so the API uses port 80. Do not import the whole local `.env`: it contains localhost settings that do not apply here.

To generate a JWT secret locally:

```bash
python -c 'import secrets; print(secrets.token_urlsafe(48))'
```

Only `NEXT_PUBLIC_API_URL` goes into the browser bundle. Set it to the literal value `same-origin`, not localhost. Other service secrets remain server-side.

## 3. Prepare the deployment database

From the full local checkout, use your existing Conda base. This command applies migrations and seeds the original 120 restaurants / 3,000 dishes. It requires an explicit target and never falls back to the local database. Run only one migration process at a time.

```bash
cd /home/jony/Documents/project
conda activate base
unset PYTHONPATH
read -rsp 'Paste deployment database DIRECT connection URL: ' TWIGGY_DEPLOY_DATABASE_URL
export TWIGGY_DEPLOY_DATABASE_URL
python scripts/prepare_database.py
unset TWIGGY_DEPLOY_DATABASE_URL
```

Use the **direct** connection URL belonging to the same database configured in Vercel. The prompt hides it and keeps the value out of shell history. Expected result: `Deployment database ready: migrations current; 120 restaurants and 3,000 dishes.` The command can be rerun for subsequent schema upgrades. Production API startup does not create tables or seed data. Vercel builds do not run migrations against a shared database.

## 4. Deploy and check the worker

After the settings and database are ready, deploy the latest `main` revision in Vercel. A change to the root directory or environment variables needs a new deployment. In the deployment details, verify that both `web` and `api` services build. In Daemons, verify that `simulator` has one running production instance. Its logs should include `Twiggy simulator started`. The API image explicitly exposes port 80 and starts `app.bootstrap:app`; no service-level shell command override is needed.

Keep the production application publicly accessible for customers and graders. Vercel Deployment Protection is separate from Twiggy's per-user bearer authentication; a protected deployment cannot be used by the external evaluator without additional access. The health URL is `https://YOUR-APP.vercel.app/api/health`; the MCP endpoint is `https://YOUR-APP.vercel.app/mcp`.

## 5. Verify the public release

```bash
python scripts/check_deployment.py \
  --api-url https://YOUR-APP.vercel.app \
  --web-url https://YOUR-APP.vercel.app

python scripts/check_groups.py --base-url https://YOUR-APP.vercel.app
TWIGGY_API_URL=https://YOUR-APP.vercel.app python scripts/check_runtime.py

# Optional: four real model requests, using your provider quota.
python scripts/check_providers.py \
  --base-url https://YOUR-APP.vercel.app --provider openai --suite
```

These scripts create isolated users and simulated orders on your own deployment. Keep the required evaluator endpoint enabled through grading. Run `python scripts/eval.py --base-url https://YOUR-APP.vercel.app --limit 40` to capture public-release evaluations.

Order SSE streams end cooperatively after four minutes and the browser reconnects to the latest persisted state. API duration is configured to 300 seconds. The simulator's normal 20-second transitions run independently of open browser requests. Preview deployments need isolated databases and explicit origin settings, and do not start a simulator daemon; use Production to verify continuous tracking.

## Verification status and troubleshooting

Local production Docker tests can verify the container commands, same-origin routing, MCP, checkout, worker transitions and reconnect behavior. They cannot establish Vercel account access, beta availability, successful cloud builds or live TLS behavior. Run the public checks above after deployment before claiming a working release.

- Only storefront / failed restaurant requests: confirm project root is `.`, `NEXT_PUBLIC_API_URL=same-origin`, and the root rewrite configuration is deployed.
- Database error / empty menus: confirm the cloud database URL and successful migration/seed command.
- Order stays PLACED: check the production simulator daemon, matching database and quota.
- MCP rejects host: set `PUBLIC_API_URL` to the exact public origin. The API also permits its Vercel-assigned deployment hostname when supplied by the platform.
- Frontend deployment settings still point to the old API: clear old overrides and redeploy.

References: [Services](https://vercel.com/docs/services), [Container Runtime](https://vercel.com/docs/functions/runtimes/container), [Daemons](https://vercel.com/docs/daemons), [PostgreSQL integrations](https://vercel.com/docs/postgres), [environment variables](https://vercel.com/docs/environment-variables).

## Live image and microphone troubleshooting

The first public deployment exposed two separate failures: API routes returned `FUNCTION_INVOCATION_FAILED`, while native `/_next/image` requests returned 404 even though original `/food/` photographs returned 200. Unified same-origin builds now serve the supplied local photo URLs directly through `FoodImage`; split-host builds retain Next.js optimization. The public checker reads `twiggy-image-mode` metadata to verify the image route actually used by the build.

Microphone input is browser-side. Interim speech is displayed as “Hearing…” before final words become an editable draft. Browser permission, missing microphone, silence, unsupported language and speech-service network failures now remain visible in the composer. Check Chrome's site microphone permission, system input device and the displayed error. A working text box does not establish that the browser's remote speech service is reachable. Speech is never sent to Genie automatically. Browser error messages do not replace a physical-device test.

If `/api/providers` itself returns `FUNCTION_INVOCATION_FAILED`, open Vercel Logs, select the failed API function and expand the first startup/runtime exception. The public error ID does not reveal the cause. Capture the exception type/message without database URLs, passwords or keys. Check that before attributing the failure to provider quota or the order simulator; the provider-list endpoint makes no LLM requests. Private logs require access to the Vercel account.

### Safe startup health diagnostics

If API initialization fails, the Vercel image now serves HTTP 503 from `/api/health` with a safe `startup.code` and `startup.fields` list. It never includes an environment value, connection string, raw exception or token. Normal application requests remain unavailable. Valid configuration delegates to the original FastAPI app and its authentication/MCP lifecycle.

`CONFIGURATION_INVALID` identifies a malformed setting, `JWT_SECRET_INVALID` identifies the required secret, and `DATABASE_CONFIGURATION_INVALID` identifies the production PostgreSQL URL. Production rejects SQLite, and a Vercel deployment must use `ENVIRONMENT=production`. A malformed `CORS_ORIGINS` should be replaced with a JSON array of exact origins, such as `["https://twiggyy.vercel.app"]`. If the platform still returns `FUNCTION_INVOCATION_FAILED` instead of this JSON response, private Vercel runtime logs are still needed to diagnose infrastructure/startup before the application.

### Automatic production-domain recognition

The API adds exact origins from Vercel's server-provided `VERCEL_PROJECT_PRODUCTION_URL` and `VERCEL_URL` to its browser CORS and MCP Host/Origin allowlists. This keeps the live production and generated deployment domains usable even if a manually entered origin still points to localhost or a previous project. No wildcard origins or incoming request headers are trusted. Custom domains not reported by the platform should still be configured explicitly. See [Vercel system variables](https://vercel.com/docs/environment-variables/system-environment-variables).

Current public verification and known provider/device limitations are recorded in [live verification](reports/LIVE_VERIFICATION.md). OpenAI completed a live order flow; Groq returned 401 and Gemini returned 400 with the deployed settings on 27 December 2026. Replace the affected server-side Production settings and redeploy; never put provider keys in `NEXT_PUBLIC_*` variables.
