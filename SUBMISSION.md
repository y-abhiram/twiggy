# Twiggy Genie submission guide

Repository: https://github.com/y-abhiram/twiggy — verified public, created **2026-12-23 16:57:34 UTC**. Compare that time with your brief-unlock time before submitting; the unlock time is not recorded here. Production verification is complete; cloud deployment and public HTTPS verification remain pending.

The preferred target is now one Vercel project for Next.js, FastAPI/MCP and the simulator daemon, with external Marketplace PostgreSQL. See [architecture diagrams](ARCHITECTURE.md), the [Vercel deployment flow](VERCEL_DEPLOYMENT.md) and [current verification](reports/VERCEL_VERIFICATION.md). Render remains optional.

## Requirement evidence

| Requirement | Implementation and evidence |
|---|---|
| M1 — auth/profile/isolation | Argon2/JWT signup/login; guest-to-account conversion; user-owned carts, orders, favourites and conversations. Profiles persist address, coordinates, diet, allergens and budget. Backend auth/customer/commerce regressions. |
| M2 — commerce/simulator | Original 120 restaurants and 3,000 dishes; cuisine/veg/price/rating/ETA filters; safe menus/carts; closed-restaurant rejection; durable five-state simulator. Concurrent PostgreSQL checkout and live SSE verified. |
| M3 — MCP | Official Python SDK, authenticated Streamable HTTP at `/mcp`, eight exact typed tools. Official HTTP client and actual MCP Inspector CLI completed all eight tools. Confirmation ownership, expiry, staleness and idempotency tested. |
| M4 — Genie | Local routine planning plus selected-provider typed interpretation for novel language; all execution goes over MCP. Multi-turn quantity and strict less-spicy swaps; one focused clarification; cart preview and explicit yes; no model checkout capability. Browser test completes keyless chat order/edit/confirmation. |
| M5 — code guardrails | Commerce validates diet/allergens on add, preview and checkout; conservative ingredient hints; second yes above ₹2,000; descriptions excluded from MCP/model context. Hard requested totals persist across chat edits. |
| M6 — evals | `python scripts/eval.py --limit 40`; full request/tool traces and success/violations/calls/latency/cost in `reports/eval-results.json` and README. 35/40 strict successes; five unchanged-inventory failures retained. Local and LLM routes reported separately. |
| G1 — streaming/trace | SSE streams readable tool progress and results; application renders the final reply. This is not model token streaming. |
| G2 — memory | Recent owned orders yield safe favourites; “usual” requests recheck current menu, availability and profile. |
| G3 — live tracking | Persisted order events pushed through authenticated SSE into tracking and Genie. |
| Bonus — voice / Hinglish | Editable browser dictation, optional spoken replies, English/Hinglish selector, local common-language normalization; approval rules preserved. Automated speech events are mocked; hardware smoke test remains. |
| Bonus — group orders | Expiring shared links, explicit joins, owned contributions, all-member safety, host-only cart freeze/preview/confirmation, private host-owned order. |
| Bonus — time / weather | IST meal periods, actual safe menu suggestions, opt-in cached city weather and time-only fallback. No model request required. |

The frontend is a customer storefront: public discovery, menus/photos, account/preferences/address, saved restaurants, cart, explicit checkout, history/reorder/cancel, delivery timeline and Genie. Photos are real licensed representative images with credits. Fulfillment and delivery remain the required simulator; no real payment or merchant dispatch is claimed.

## Review locally

```bash
conda activate base
cd /home/jony/Documents/project
./scripts/dev.sh
```

If already running, stop the existing launcher's terminal with Ctrl+C and rerun it to load this revision. Do not launch a second copy. The launcher applies migrations, seeds unchanged IDs, and starts API, simulator and frontend.

```bash
unset PYTHONPATH
PYTEST_DISABLE_PLUGIN_AUTOLOAD=1 python -m pytest -p pytest_asyncio.plugin backend/tests -q
ruff check backend/app backend/tests scripts
npm run test:unit --prefix frontend
npm run typecheck --prefix frontend
npm run build --prefix frontend
python scripts/smoke_mcp.py
python scripts/check_inspector.py
python scripts/check_runtime.py
npm run test:e2e --prefix frontend
python scripts/eval.py --limit 40
python scripts/audit_eval_inventory.py
```

The strict evaluator returns exit code 2 for any failed intent, including unavailable inventory. It does not silently exclude those cases. The local planner does not import the intents or their expected outcomes. Tests use isolated SQLite; end-to-end validation uses PostgreSQL and the actual HTTP MCP transport. Complex provider planning has mocked regression coverage and **4/4 passing live GPT scenarios** from the production container, including explicit approval and cancellation. Container/browser/MCP verification passed on 27 December 2026. The OpenAI selection is verified; current Groq/Gemini credentials remain rejected.

## Deployment preparation

The repository-root `vercel.json` defines the preferred Vercel deployment. Local production verification passed 88 backend tests, 16 shared-origin browser journeys, database preparation and migration drift, official MCP/Inspector, shared-cart races, concurrent checkout and worker SSE. See [VERCEL_DEPLOYMENT.md](VERCEL_DEPLOYMENT.md) for the dashboard setup and [verification evidence](reports/VERCEL_VERIFICATION.md) for its limits. Vercel cloud builds/public checks remain pending. The existing Render blueprints are an optional alternative.

1. Publish the reviewed revision to `y-abhiram/twiggy` and use branch `main`.
2. Connect external PostgreSQL through the Vercel Marketplace. Set runtime `DATABASE_URL`, a random `JWT_SECRET`, `ENVIRONMENT=production`, `NEXT_PUBLIC_API_URL=same-origin`, `PUBLIC_API_URL` to the canonical Vercel origin, and `CORS_ORIGINS` to that exact origin in a JSON array.
3. Change the existing Vercel project's Root Directory from `frontend` to `.`. Clear previous frontend-specific project build overrides. Root `vercel.json` defines the services, rewrites and daemon. Leave `PORT` unset and use `MCP_INTERNAL_URL=http://127.0.0.1:80/mcp`.
4. Run `python scripts/prepare_database.py` with `TWIGGY_DEPLOY_DATABASE_URL` explicitly set to the deployment database's direct connection URL. Migrations/seeding happen before promotion, never during a frontend build or API cold start.
5. Set a working provider key if needed. Routine shopping works without one. Keep `EVAL_ENABLED=true` for grading. Configure runtime database pools and the worker as described in the deployment guide.
6. Deploy Production and confirm one simulator daemon instance is running. Check applicable beta support and usage quota. Run these against the public origin:

   ```bash
   python scripts/check_deployment.py --api-url https://YOUR-APP.vercel.app --web-url https://YOUR-APP.vercel.app
   python scripts/check_groups.py --base-url https://YOUR-APP.vercel.app
   TWIGGY_API_URL=https://YOUR-APP.vercel.app python scripts/check_runtime.py
   python scripts/check_providers.py --base-url https://YOUR-APP.vercel.app --provider openai --suite
   python scripts/eval.py --base-url https://YOUR-APP.vercel.app --limit 40
   ```

   The provider suite consumes model quota. Other checks use isolated users and simulated orders. Production must be accessible to the evaluator; Vercel Deployment Protection is separate from application bearer authentication.
7. Submit the repository, public app URL, same-origin `/mcp` URL, token instructions and evaluation artifact. Public hosting checks remain pending until run against the actual deployment.

A commercial launch would additionally need real merchant inventory, verified allergen/cross-contact data, payments, delivery operations, support and monitoring. Those integrations are outside this challenge's simulated commerce contract.
