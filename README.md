# Twiggy

A customer food-ordering app with a FastAPI commerce backend, an authenticated MCP server, and **Genie**, an assistant that uses the same MCP tools. Customers can browse, order with friends, speak or type in English/Hinglish, review their cart and follow a simulated delivery.

## Architecture and flow

```mermaid
flowchart LR
    U["Customer browser"]
    V["Vercel: same-origin routing and Next.js"]
    A["Vercel: FastAPI container service and Genie"]
    M["FastMCP: authenticated /mcp"]
    L["Selected LLM: novel language only"]
    D[("External Marketplace PostgreSQL")]
    W["Vercel simulator daemon"]
    S["Browser speech input and output"]
    G["Member-owned shared carts"]
    C["IST menu ranking"]
    O["Optional Open-Meteo city weather"]
    V -->|"UI, JavaScript and images"| U
    U -->|"REST and authenticated chat/SSE"| A
    A -->|"Agent commerce actions over HTTP"| M
    A -->|"Bounded typed planning when needed"| L
    A -->|"REST commerce and owned state"| D
    M -->|"Shared commerce rules"| D
    W -->|"Persist delivery status/events"| D
    A -->|"Stream order updates"| U
    U <-->|"Editable dictation and optional spoken replies"| S
    A -->|"Join, contribute, freeze and review"| G
    G --> D
    A --> C
    C -->|"Opt-in city-centre request"| O
    C -->|"Current safe menu items"| D
```

**Shopping flow:** choose dishes or ask Genie → validate constraints → build cart → display preview → explicit yes → second yes above ₹2,000 → create order → simulator updates → live tracking. Routine shopping needs no model call. Login restores the same account; the evaluator token endpoint creates a fresh test user each time.

See [ARCHITECTURE.md](ARCHITECTURE.md) for detailed flow diagrams. The new [Vercel deployment guide](VERCEL_DEPLOYMENT.md) uses one project for the frontend, API/MCP and simulator, plus external PostgreSQL. Change the Vercel Root Directory from `frontend` to `.` to deploy this configuration. Local checks and cloud deployment status are recorded separately in [Vercel verification](reports/VERCEL_VERIFICATION.md).

## Customer experience

- Browse restaurants and menus before signing in. Search by dish, restaurant or cuisine; filter price, rating and delivery time; sort by price, rating or speed.
- Explore cuisines and highly rated dishes with real food photography. Dataset restaurant/dish IDs, names, prices and classifications remain intact.
- Set a delivery address, use browser location for more accurate distance estimates, save a diet/default budget, and exclude allergens.
- Add dishes, adjust quantities, and explicitly approve replacing a cart when switching restaurants.
- Save restaurants to a private favourites list. Create an account from a guest session without losing the cart, favourites or order history.
- Review the exact cart and total before confirming. Orders above ₹2,000 require a second approval. Default-budget overages are called out.
- Follow a live, persisted order timeline, cancel before preparation, view previous orders, and reorder with current availability and safety checks.
- Ask Genie for recommendations and multi-turn edits. Replies stream with readable tool-call traces, a live cart preview, preference memory and order updates in chat. Choose Groq, Gemini or OpenAI/GPT from the assistant dropdown.

## Voice, Hinglish, shared carts and contextual picks

- **Voice:** open Ask Genie, choose English or Hindi / Hinglish, then click the microphone. Dictation fills an editable draft; click Send after reviewing it. Listen to individual replies or opt into “Read replies aloud.” Nothing is ordered from microphone activation. Text input remains available when speech is unsupported or permission is denied. Recognition uses the browser’s speech service, which may process audio remotely; it is not an offline transcription guarantee. See [browser support and privacy behavior](https://developer.mozilla.org/en-US/docs/Web/API/SpeechRecognition). No additional paid speech API is required.
- **Hinglish:** common requests such as `bhai mujhe veg khana 300 ke andar chahiye`, `ise do kar do` and `haan` use local normalization and the same MCP execution and approval rules. Common Devanagari food/quantity words are supported. Unknown language falls through to the selected provider or asks for clarification; arbitrary Hindi understanding is not claimed. A second approval still applies above ₹2,000.
- **Shared carts:** use Group order or Order with friends from a restaurant, create a cart and share its link. Friends explicitly join with their own session and add their own contributions. Invitations expire after 24 hours and the host can rotate them. Up to 12 members share one restaurant in one city. Each item must satisfy every member’s current diet and allergens; those profiles remain private. Personal carts remain separate until the host explicitly replaces theirs. The host freezes the shared cart, reviews the normal preview and confirms the order. Reopening invalidates that preview. Only the host owns the resulting order and sees its address/details; members see group status. This is a shared cart with host checkout, not split payments.
- **Right-now suggestions:** real, open menu items are ranked for breakfast, lunch, snacks, dinner or late night in India time. “Use city weather” optionally adds current Open-Meteo conditions using only the city’s centre coordinates. No delivery address, precise GPS or profile is sent to the weather service. Cached weather has a four-second request limit and failures fall back to time-based picks. No LLM call is needed. Weather attribution is visible in the interface. The keyless service is for this non-commercial challenge demo; for commercial use set `OPENMETEO_API_KEY` from an appropriate subscription. See [Open-Meteo terms](https://open-meteo.com/en/terms).

Latest local regression suite: **115 backend tests and 6 storage tests**. Public browser checks and deployment status are recorded in [live verification](reports/LIVE_VERIFICATION.md). Earlier provider-fallback verification covered **17 browser journeys**, a production frontend build, three PostgreSQL shared-cart edit/freeze races followed by actual MCP checkout, and a live city-weather response. Browser speech events are simulated in automation; a physical microphone and device voice still need a manual smoke test. See [Vercel verification](reports/VERCEL_VERIFICATION.md) and the earlier [bonus verification](reports/BONUS_VERIFICATION.md).

The supplied dataset contains **no images**. Local photos are licensed Pexels photographs used as representative serving imagery, not verified images from the dataset restaurants. Credits and license links are in `frontend/public/food/sources.json` and the app’s Photo credits dialog.

## Run locally — Conda base

Requirements: your existing Conda `base` with Python 3.11+, Node.js 24, and Docker. No additional Conda environment is needed. Twiggy now has its own frontend dependencies, restored from the existing npm cache; it no longer relies on another project's `node_modules` folder.

```bash
cd /home/jony/Documents/project
conda activate base
unset PYTHONPATH
# Only on a fresh checkout:
python -m pip install -e './backend[dev]'
npm ci --prefix frontend
cp -n .env.example .env

./scripts/dev.sh
```

- App: http://localhost:3000
- FastAPI documentation: http://localhost:8000/docs
- MCP endpoint: http://localhost:8000/mcp
- PostgreSQL: localhost:55432

The launcher starts PostgreSQL, applies Alembic migrations, seeds the dataset, then starts the API, simulator and frontend. A checkout lock prevents duplicate launches. Ports are checked before startup; any service failure shuts down the others. Ctrl+C stops all application child processes and leaves the database volume intact.

Browse, place a manual test order, and use Genie for routine shopping without an LLM key. Guest sessions are separate from evaluation users and work even with `EVAL_ENABLED=false`.

Set provider credentials in the root `.env` and restart the launcher:

```dotenv
LLM_PROVIDER=openai
GROQ_API_KEY=
GROQ_MODEL=openai/gpt-oss-20b
GEMINI_API_KEY=
GEMINI_MODEL=gemini-3.1-flash-lite
OPENAI_API_KEY=
OPENAI_MODEL=gpt-4.1-mini
```

Genie uses a **hybrid route**. Common dish/cuisine/budget requests, quantity edits, safer swaps, previews, confirmations, tracking and cancellation run locally through the actual authenticated MCP endpoint. They require **zero provider calls**. The parser uses catalogue names and general shopping grammar; it does not read evaluation intents or expected answers. Unknown language goes to the provider selected in the dropdown for a typed interpretation call. If that provider is rate limited or unavailable, configured backups are tried sequentially, with at most one request per provider (three total). A validated plan then uses the same bounded MCP executor. The provider cannot execute checkout. Explicit cart constraints are persisted across turns. Tool progress streams over SSE; the final customer reply is an application-rendered message.

Automatic fallback is enabled by `LLM_FALLBACK_ENABLED=true`. The selected provider remains the first choice; remaining configured providers follow OpenAI → Gemini → Groq order, excluding the first choice. Missing keys are skipped. HTTP 429/quota limits and unavailable credentials/models trigger a visible backup attempt; cooldowns respect `Retry-After`. All providers failing produces an explicit error and preserves the cart. HTTP 5xx responses and SDK connection/time-out failures can also activate a configured backup. Invalid plans and commerce actions are not replayed on another provider. Browse/manual/routine ordering and confirmation turns still use zero model requests.

Add `OPENAI_API_KEY`, `GEMINI_API_KEY` and `GROQ_API_KEY` in Vercel's **server-side Production environment variables**, then redeploy. Each provider needs valid credentials and available quota. Keep `LLM_PROVIDER=openai` for the default primary, or choose the preferred provider from the chat dropdown. Backups can consume their own quota/balance. The chat shows the provider actually used without changing the preferred selection. `done` reports requested/actual provider, attempt statuses, total requests and per-provider usage. Failed-request cost stays unknown; known token costs are reported separately using the actual provider's rates. The cooldown is per process and resets on deployment; it is not a shared global rate limiter. Disable fallback globally with `LLM_FALLBACK_ENABLED=false` or for a diagnostic request with `allow_fallback=false`.

Keys stay on the server. Model names are configurable and must support Chat Completions function calling. Provider failures have explicit error categories; a configured key is not claimed to be valid just because it exists. On 27 December 2026, OpenAI GPT-4.1 mini passed live complex-language order/approval/cancellation checks from the production container. The earlier quota exhaustion is retained in the historical baseline. Earlier Groq/Gemini credentials failed verification; keys added to the new Vercel deployment need a fresh provider check. The deployment blueprint defaults to OpenAI. No secret values are recorded in this repository.

## Required evaluator contract

Every `POST /api/eval/token` call creates a **fresh user** with that exact profile and returns a bearer token:

```bash
curl -s http://localhost:8000/api/eval/token \
  -H 'Content-Type: application/json' \
  -d '{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":500}'
```

```json
{"token":"<bearer-token>"}
```

Use `Authorization: Bearer <bearer-token>` for `/mcp` and private commerce endpoints. Supported diets: `veg`, `jain`, `eggetarian`, `nonveg`. Supported cities: Bengaluru, Mumbai, Delhi, Hyderabad, Chennai, Pune. Optional `address`, `lat` and `lng` are supported; profiles without coordinates use city-centre defaults for reproducible evaluation. Set `EVAL_ENABLED=true` for grading.

The original `R001`–`R120` and `D0001`–`D3000` IDs are preserved. Authentication uses Argon2 password hashes and expiring JWTs; cart/order/conversation/favourite/confirmation ownership is derived from the authenticated user. Sign up with `POST /api/auth/signup`; sign in with `POST /api/auth/login`. API schemas are available in `/docs`.

## MCP tools

Remote transport is **Streamable HTTP** at exactly `/mcp`, authenticated per request with a user bearer token. All eight tools have Pydantic-derived typed input/output schemas.

| Tool | Inputs | Behavior |
|---|---|---|
| `search_restaurants` | query, cuisine, veg_only, max_price, min_rating, max_eta, spice_min/max, limit | Open restaurants with safe matching dishes |
| `get_menu` | restaurant_id, safe_only, max_price, max_eta, spice_max | Structured menu with eligibility and allergens |
| `add_to_cart` | dish_id, quantity, operation, replace_dish_id | Validated cart edit |
| `view_cart` | none | Exact items, total, ETA and approval flags |
| `preview_order` | none | User-bound confirmation ID, expiry and cart snapshot |
| `place_order` | confirmation_id, high_value_approved, budget_approved | Validated, idempotent checkout |
| `track_order` | order_id | Owned order, delivery snapshot and lifecycle history |
| `cancel_order` | order_id | Cancellation before preparation |

`add` increments quantity; `set` assigns quantity (`0` removes); `remove` deletes; `replace` atomically swaps `replace_dish_id` for `dish_id`. Failed edits roll back. Carts contain one restaurant.

### Verify with a real MCP client

```bash
npx @modelcontextprotocol/inspector
```

Choose Streamable HTTP, enter `http://localhost:8000/mcp`, and add `Authorization: Bearer <token>`. List tools, search, get a menu, add a safe dish and call `preview_order`. Display the exact preview and obtain user approval before calling `place_order`. Set `high_value_approved=true` only after the additional approval above ₹2,000 and `budget_approved=true` only after default-budget approval.

Reproducible checks:

```bash
python scripts/smoke_mcp.py
python scripts/check_inspector.py
```

Genie does not expose `place_order` to the model. An authenticated human yes after the persisted preview drives checkout in application code. External MCP clients are responsible for faithfully obtaining human approval before setting acknowledgement flags; the server independently enforces ownership, expiry, cart version, current snapshot, availability and safety.

## Commerce and guardrails

- Diet and allergens are checked when adding items and again at preview/checkout. Jain requires vegetarian **and** `jain_friendly`; eggetarian excludes meat/fish. Ingredient-name hints conservatively supplement declared allergen labels.
- Restaurant descriptions are excluded from agent/MCP context. The dataset’s embedded instructions cannot alter permissions or checkout rules.
- Previews expire after five minutes. Cart/profile edits invalidate them; changed prices, ETA and availability are rechecked.
- PostgreSQL user-row locks serialize cart/profile/checkout mutations. Creating an order, consuming a confirmation and clearing the cart happen in one transaction. A unique confirmation constraint and idempotent retries prevent duplicate orders.
- Prices are integer paise internally. No invented taxes, coupons or charges: totals equal menu prices × quantities; delivery is free in this simulator.
- ETA = preparation time + Haversine distance / 20 km/h, with travel rounded up. For a cart, use the maximum preparation time. These estimates are not traffic-aware.
- Dataset `is_open` is authoritative. `open_hours` is descriptive so fixed evaluation data does not depend on wall-clock time.
- The separate worker drives `PLACED → ACCEPTED → PREPARING → OUT_FOR_DELIVERY → DELIVERED`. Transitions are persisted, lock-safe and catch up after a restart. Default: 20 seconds per step.
- Authenticated SSE pushes changes to tracking views and chat. The map is an explicitly illustrative overview, not a fabricated courier GPS location.
- Saved order preferences are revalidated before suggestions/reorders. Historical delivery addresses and payment method are snapshotted with orders.
- Generic meal requests and quantity edits without an item reference trigger one focused question in code. Routine requests use the local planner; novel language uses bounded typed planning with configured provider backups. Every plan executes through MCP and the same safety/approval boundaries.

## Tests and live evaluations

```bash
conda activate base
unset PYTHONPATH
PYTEST_DISABLE_PLUGIN_AUTOLOAD=1 python -m pytest -p pytest_asyncio.plugin backend/tests -q
ruff check backend/app backend/tests scripts
python scripts/smoke_mcp.py
python scripts/check_runtime.py
python scripts/check_groups.py
python scripts/check_deployment.py
# Makes four real model requests to the selected provider:
python scripts/check_providers.py --provider openai --suite
npm run test:unit --prefix frontend
npm run typecheck --prefix frontend
npm run build --prefix frontend
# With the API, worker and frontend running:
npm run test:e2e --prefix frontend
```

If Playwright’s expected browser is absent, use an existing local Chromium binary:

```bash
PLAYWRIGHT_CHROMIUM_PATH=/path/to/chrome npm run test:e2e --prefix frontend
```

The evaluator attempts all 40 supplied intents through the actual chat → hybrid planner → MCP → PostgreSQL path, supplies scripted human confirmations, and records constraints, tool calls, latency, tokens, estimated cost, local/LLM route counts and full traces:

```bash
python scripts/eval.py --provider openai --limit 40
# The provider is used only when the request needs complex interpretation:
python scripts/eval.py --provider groq --limit 40 --output reports/eval-groq.json
python scripts/eval.py --provider gemini --limit 40 --output reports/eval-gemini.json
```

The default provider follows the API configuration. Local routes run even without keys; failed provider requests on complex routes remain failures. A local pass is never reported as a live-LLM pass. The scoring is a conservative deterministic heuristic, not a human quality verdict. Some sample expectations do not match available catalogue inventory—for example, Pune has no paneer biryani. The system does not fabricate that dish or relax dietary constraints to obtain a passing score.

Cost is an estimate based on configured per-model input/output token rates and excludes cache discounts. Set e.g. `OPENAI_INPUT_PRICE_PER_MILLION` and `OPENAI_OUTPUT_PRICE_PER_MILLION`. Unknown cost remains `null`. Validation used GPT-4.1 mini’s listed $0.40 input / $1.60 output per million tokens: [model pricing](https://developers.openai.com/api/docs/models/gpt-4.1-mini). Models and pricing are configurable; verify current availability before deploying.

**Measured hybrid run:** **35/40 passed (87.5%)**, **0 observed constraint violations**, **0 provider requests**, **$0 model cost**, averaging **3.7 MCP calls** and **258.575 ms per intent**. All 57 chat turns in this run were handled locally; this measures the hybrid application, not novel-language LLM accuracy. Five strict failures remain because requested catalogue inventory is absent: paneer biryani in Pune; chicken biryani in Delhi/Pune; and open dessert restaurants in Mumbai/Hyderabad. See [inventory diagnostics](reports/eval-inventory-audit.json). No items or expected results were changed to increase the score.

The earlier live-provider baseline is preserved in [eval-llm-baseline.json](reports/eval-llm-baseline.json): 5/40 passed, 32 provider-error cases, $0.0254324 estimated cost. That baseline predates the hybrid implementation. The current typed provider planner also passed **4/4 independent live GPT scenarios** from the production container: delegated choice, Jain/gluten/mild restrictions, Hinglish, and a combined budget for two. Every scenario used one actual model request, previewed the cart, waited for explicit yes, placed the simulated order and cancelled it. Approval turns used zero model calls. Estimated live-suite cost: **$0.001278**. See [live provider verification](reports/provider-openai-container.json). These four holdouts are separate from the 40 supplied-intent results.

<!-- EVAL_RESULTS_START -->
```json
{
  "status": "completed",
  "agent_mode": "hybrid",
  "llm_requests": 0,
  "local_turns": 57,
  "llm_turns": 0,
  "provider": "openai",
  "model": "gpt-4.1-mini",
  "completed_cases": 40,
  "task_success_rate": 0.875,
  "provider_error_cases": 0,
  "cases_with_tool_calls": 34,
  "constraint_violations": 0,
  "average_tool_calls": 3.7,
  "average_latency_ms": 258.575,
  "cost_basis": "Local turns cost $0; LLM usage estimated from configured token rates; failed requests may have unknown cost",
  "cost_usd": 0
}
```
<!-- EVAL_RESULTS_END -->

See [live verification](reports/LIVE_VERIFICATION.md) for the current public deployment evidence, [fallback verification](reports/FALLBACK_VERIFICATION.md) for earlier 103 backend / 17 browser / 6 storage checks, [Vercel verification](reports/VERCEL_VERIFICATION.md) for the earlier hosting preparation, [reports/VALIDATION.md](reports/VALIDATION.md) for earlier core evidence, and [SUBMISSION.md](SUBMISSION.md) for the requirement checklist.

## Deploying

The preferred target is one Vercel project configured by the repository-root `vercel.json`: native Next.js, a FastAPI/MCP container service and a continuous simulator daemon. Connect an external PostgreSQL provider through Vercel Marketplace. Follow [VERCEL_DEPLOYMENT.md](VERCEL_DEPLOYMENT.md) for exact settings and database preparation.

Use **Root Directory `.`**, clear previous frontend-specific build overrides, and set `NEXT_PUBLIC_API_URL=same-origin`. The root rewrites send `/api`, `/mcp` and API documentation to the backend and all other paths to Next.js. API and daemon reuse `backend/Dockerfile` with separate commands. The API listens on port 80; its authenticated MCP loopback URL is `http://127.0.0.1:80/mcp`. The required external endpoint is `https://YOUR-APP.vercel.app/mcp`.

Run `scripts/prepare_database.py` against an explicit deployment database before promoting a release. Builds and production cold starts do not run migrations or seed writes. Database credentials, JWT secret and provider keys remain server-side. Use the provider-pooled database URL for runtime and a small per-process connection pool. SSE reconnects after cooperative stream rotation. Services, Container Runtime and Daemons are currently beta; the daemon runs in Production only and uses memory quota while idle. See the [Vercel guide](VERCEL_DEPLOYMENT.md) for source documentation and quota considerations.

Local production tests are not a live Vercel deployment. Run the public deployment, MCP, group and worker checks after the actual cloud build. The Render blueprints remain an optional alternative; the earlier split-host verification is historical evidence, not a requirement to use Render. Review [SUBMISSION.md](SUBMISSION.md) and [Vercel verification](reports/VERCEL_VERIFICATION.md) before submitting.

The app contains genuine persisted commerce flows against the provided dataset. **Delivery/restaurant fulfillment remains the simulator required by the brief.** No real merchant is contacted and no online payment is taken. A commercial launch still needs merchant onboarding/inventory, actual payment and fulfillment integrations, verified allergen data, operational support and production monitoring. The customer interface labels test orders clearly.

The original dataset is retained under `data/`. Photo licenses and credits are retained under `frontend/public/food/`. See [ARCHITECTURE.md](ARCHITECTURE.md) for code boundaries and the confirmation trust model. Deployment steps and production verification evidence are in [SUBMISSION.md](SUBMISSION.md).
