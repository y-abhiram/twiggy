# Twiggy Genie submission guide

Repository: https://github.com/y-abhiram/twiggy — verified public, created **2026-12-23 16:57:34 UTC**. Compare that time with your brief-unlock time before submitting; the unlock time is not recorded here. Production verification is complete; cloud deployment and public HTTPS verification remain pending.

For the current Vercel frontend plus Render backend layout, see [architecture diagrams](ARCHITECTURE.md) and the [Vercel deployment flow](VERCEL_DEPLOYMENT.md).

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

`render.yaml` defines the Next.js web service, FastAPI service, simulator worker and PostgreSQL. It uses paid service plans; review actual hosting cost before deploying. Automatic deployment is disabled. Configuration follows the [Render Blueprint reference](https://render.com/docs/blueprint-spec); the YAML passes the published JSON schema. Native and Docker production builds passed. The complete production container stack passed browser, MCP, concurrency, tracking, image and live GPT checks; see `reports/DEPLOYMENT_VERIFICATION.md`. No cloud resources have been created.

1. Push the reviewed revision to the public repository when publication is authorized.
2. Create a Render Blueprint from `render.yaml`. Set the API `PUBLIC_API_URL` to its assigned HTTPS origin and `CORS_ORIGINS` to a JSON list containing the frontend HTTPS origin.
3. Set the frontend `NEXT_PUBLIC_API_URL` to the API's HTTPS origin **before its build**. If the API URL changes, rebuild the frontend.
4. Keep `MCP_INTERNAL_URL=http://127.0.0.1:8000/mcp`. Render generates `JWT_SECRET`; API and worker share PostgreSQL. API pre-deployment runs migrations and seeding.
5. Add your working `OPENAI_API_KEY` on the API service; the blueprint defaults to `openai`. Groq/Gemini are optional: add `GROQ_API_KEY` / `GEMINI_API_KEY` on the API service after obtaining working credentials. The blueprint does not require these optional secrets. Routine chat/manual shopping work without any provider key. Keep `EVAL_ENABLED=true` for grading; disable the evaluator endpoint afterwards.
6. Verify the public API health, frontend, test-token contract and all MCP tools from a real client. Run the following against the deployed revision (the first command makes no LLM requests):

   ```bash
   python scripts/check_deployment.py --api-url https://<api-host> --web-url https://<web-host>
   python scripts/check_providers.py --base-url https://<api-host> --provider openai --suite
   python scripts/eval.py --base-url https://<api-host> --limit 40
   ```
7. Include the public repository, frontend URL, `/mcp` URL, README token instructions and evaluation artifact in the submission.

A commercial launch would additionally need real merchant inventory, verified allergen/cross-contact data, payments, delivery operations, support and monitoring. Those integrations are outside this challenge's simulated commerce contract.
