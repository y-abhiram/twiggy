# Twiggy Genie

Food ordering from a web chat or an authenticated MCP client. Built with **FastAPI, Next.js, PostgreSQL, SQLAlchemy, and the official Python MCP SDK**. The web UI offers **Groq, Gemini, and OpenAI/GPT** in a provider dropdown. Keys remain on the server.

## Run locally — Conda base

Requirements: Conda base with Python 3.11+, Node.js 22+, and Docker. The supplied dataset is already imported into `data/`; original `R001` / `D0001` IDs are preserved.

```bash
cd /home/jony/Documents/project
conda activate base
# ROS installations can inject incompatible Python packages into this environment.
unset PYTHONPATH
python -m pip install -e './backend[dev]'
npm ci --prefix frontend
# .env has already been created locally. On a new checkout:
cp -n .env.example .env
```

Edit `.env` and add whichever provider keys you want:

```dotenv
GROQ_API_KEY=
GEMINI_API_KEY=
OPENAI_API_KEY=
```

Select the provider in the chat composer. Missing keys produce an explicit error; there is no fake LLM fallback. Model names are configurable with `GROQ_MODEL`, `GEMINI_MODEL`, and `OPENAI_MODEL`. Account model availability can vary.

```bash
./scripts/dev.sh
```

- Web: http://localhost:3000
- API documentation: http://localhost:8000/docs
- MCP: http://localhost:8000/mcp
- PostgreSQL: localhost:55432 (avoids an existing database on 5432)

The launcher activates your existing Conda `base`, starts the PostgreSQL container, applies migrations, seeds data, and launches API, simulator, and frontend. Ctrl+C stops the API, worker, and all npm/Next child processes; the database volume remains. A checkout lock prevents duplicate launchers, ports 3000/8000 are checked before startup, and a service failure shuts down the remaining services. If preferred, start each process separately:

```bash
# Terminal 1 — repository root
# Use docker-compose instead if Docker's Compose plugin isn't installed.
docker compose up -d db
cd backend
python -m alembic upgrade head
python -m app.seed
python -m uvicorn app.main:app --host 0.0.0.0 --port 8000

# Terminal 2 — backend/, with conda activate base
python -m app.worker

# Terminal 3 — frontend/
npm run dev
```

Click **Explore the demo** to browse without a model key, or sign up for a persistent account. Browsing, safe cart editing, previewing, explicit confirmation, and live simulated delivery work without a model key. Natural-language recommendations require a configured provider.

## Authentication and required test-token contract

`POST /api/auth/signup` accepts `email`, `password` (10+ characters), `name`, and `profile`. `POST /api/auth/login` accepts `email` and `password`. Both return `{ "token": "..." }`. Passwords use Argon2; bearer tokens expire after 24 hours. All carts, orders, conversations, and confirmations are scoped to their authenticated user.

The required evaluation endpoint creates a **fresh user on every call**:

```bash
curl -s http://localhost:8000/api/eval/token \
  -H 'Content-Type: application/json' \
  -d '{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":500}'
```

Response:

```json
{"token":"<bearer-token>"}
```

Use `Authorization: Bearer <bearer-token>` for `/mcp` and all private REST routes. Diets: `veg`, `jain`, `eggetarian`, `nonveg`. Supported cities: Bengaluru, Mumbai, Delhi, Hyderabad, Chennai, Pune. Profiles also support an address plus `lat` and `lng`; when absent, a documented city-centre demo location is used. Both coordinates must be supplied together. `EVAL_ENABLED=true` must remain enabled for the evaluator; set false when public evaluation/demo access is unnecessary.

## MCP tools

The exact Streamable HTTP endpoint is `/mcp`, with per-request bearer authentication. Every tool has Pydantic-derived input and output schemas. Prices are INR; quantities are integers; ETA is minutes. User identity is never accepted as a tool argument.

| Tool | Key inputs | Output |
|---|---|---|
| `search_restaurants` | query, cuisine, veg_only, max_price, min_rating, max_eta, spice_min/max, limit | Open restaurants with safe matching dishes |
| `get_menu` | restaurant_id, safe_only, max_price, max_eta, spice_max | Structured menu, eligibility and allergen labels |
| `add_to_cart` | dish_id, quantity, operation, replace_dish_id | Updated cart |
| `view_cart` | none | Items, total, ETA, version and approval flags |
| `preview_order` | none | confirmation_id, expires_at, exact cart, approval requirements |
| `place_order` | confirmation_id, high_value_approved, budget_approved | Order and status history |
| `track_order` | order_id | Owned order and status history |
| `cancel_order` | order_id | Cancellation before preparation starts |

Cart operations: `add` increments, `set` assigns an exact quantity (`0` removes), `remove` deletes, and `replace` atomically swaps `replace_dish_id` for `dish_id`. A failed replacement preserves the original item. A cart contains one restaurant; switching restaurants requires removing its items first.

### Connect with MCP Inspector

```bash
npx @modelcontextprotocol/inspector
```

Choose **Streamable HTTP**, enter `http://localhost:8000/mcp`, add the `Authorization` header with `Bearer <token>`, and connect. List tools, search, get a menu, add a safe dish, and call `preview_order`. Display that preview and obtain user approval before calling `place_order` with its confirmation ID. Orders above ₹2,000 require an additional user approval; set `high_value_approved=true` only after obtaining it. Similarly, `budget_approved=true` acknowledges exceeding the default budget.

The server enforces token ownership, expiry, cart version, exact snapshot, approval flags, availability, diet, and allergens. An external client is responsible for faithfully collecting human approval before setting acknowledgement flags; a bearer API cannot independently prove that an external assistant displayed a question. Genie enforces approval through authenticated user turns and does not expose `place_order` to the LLM.

A reproducible real HTTP client check:

```bash
python scripts/smoke_mcp.py
```

## Safety and commerce behavior

- Diet/allergen validation runs at cart addition and again at preview/checkout. Jain means vegetarian **and** `jain_friendly`; eggetarian permits veg/egg but excludes meat/fish.
- Conservative ingredient-name hints supplement declared allergens. Dataset labels are demo data, not a guarantee about real kitchens or cross-contact.
- Restaurant descriptions are stored for dataset fidelity but excluded from MCP and agent context. Untrusted catalogue text cannot change checkout permissions.
- `preview_order` creates a five-minute, user-bound database confirmation. Cart/profile changes invalidate it; current prices/ETA/availability are rechecked at checkout.
- Order creation, confirmation consumption, and cart clearing share a transaction. PostgreSQL user-row locks serialize mutations; retries return the same order.
- An explicit user budget is an agent constraint. Crossing the saved default budget requires approval, and totals **above** ₹2,000 require an additional approval.
- ETA = maximum item preparation time + Haversine distance / 20 km/h, rounded up for travel. No delivery fees or taxes are invented; totals equal menu prices × quantities.
- Dataset `is_open` is the authoritative simulator availability flag; `open_hours` is descriptive. The simulator does not apply the machine's clock to this fixed dataset.
- `PLACED → ACCEPTED → PREPARING → OUT_FOR_DELIVERY → DELIVERED` is driven by a separate worker with persisted transition times. Default: 20 seconds per transition. Cancellation is allowed in PLACED/ACCEPTED.
- Live status is pushed through authenticated SSE. Recent order preferences are revalidated before being suggested again.

## Tests and evaluations

```bash
conda activate base
unset PYTHONPATH
cd backend
PYTEST_DISABLE_PLUGIN_AUTOLOAD=1 python -m pytest -p pytest_asyncio.plugin -q
cd ..
python scripts/smoke_mcp.py
python scripts/check_runtime.py  # PostgreSQL + simulator must be running
npm run build --prefix frontend
# With API and frontend running:
npm exec --prefix frontend -- playwright install chromium
npm run test:e2e --prefix frontend
```

Backend checks cover auth, isolation, diet/allergens, closed restaurants, previews, stale/expired confirmations, budget approvals, idempotency, cancellation, restart-safe lifecycle, memory, and application-controlled high-value approval. Browser tests cover complete checkout, provider/profile selection, and mobile layout. CI runs these checks.

The live evaluator runs **all 40 supplied intents**, through the actual chat → provider → MCP → database path. It sends scripted user confirmations, checks observable expected outcomes and constraints, and saves tool traces. It does not replace the agent with keyword-based ordering. Success scoring is deterministic and heuristic; traces remain available for manual review. The four-turn cap bounds cost and may conservatively mark incomplete conversations as failures.

```bash
python scripts/eval.py --provider groq --limit 40
python scripts/eval.py --provider gemini --limit 40 --output reports/eval-gemini.json
python scripts/eval.py --provider openai --limit 40 --output reports/eval-openai.json
```

The report contains task success, constraint violations, average tool calls, latency, tokens and cost. Cost is `null` until the selected model's prices are supplied in `.env` (for example `GROQ_INPUT_PRICE_PER_MILLION` and `GROQ_OUTPUT_PRICE_PER_MILLION`); the program never invents pricing. The README summary below is updated by the evaluator. A blocked or failing run exits with code 2.

<!-- EVAL_RESULTS_START -->
```json
{
  "status": "blocked",
  "provider": "groq",
  "model": "llama-3.3-70b-versatile",
  "requested_cases": 40,
  "completed_cases": 0,
  "reason": "Add GROQ_API_KEY to .env and restart the API. No live LLM results were fabricated."
}
```
<!-- EVAL_RESULTS_END -->

Backend/MCP/browser verification is separate from live intent success and is recorded in `reports/VALIDATION.md`.

## Deployment

A complete container setup is included:

```bash
docker compose up --build
```

For public deployment: run the Next.js frontend on Vercel or a Node host, FastAPI as a persistent web service, `python -m app.worker` as a separate worker, and PostgreSQL as a managed database. `render.yaml` supplies a starting blueprint for the backend/worker/database. Set these environment variables:

- `ENVIRONMENT=production`, a random `JWT_SECRET` with at least 32 characters, and the production `DATABASE_URL`.
- `PUBLIC_API_URL=https://your-api-host`, `MCP_INTERNAL_URL=http://127.0.0.1:8000/mcp`, and `CORS_ORIGINS=["https://your-web-host"]`.
- Provider API keys/model names. Configure `NEXT_PUBLIC_API_URL` at frontend build time.
- Keep `/mcp` and SSE streaming unbuffered at the reverse proxy, use HTTPS, and configure gateway rate limiting. The built-in auth/eval/chat rate limiter is process-local.

Run `alembic upgrade head` and `python -m app.seed` before serving traffic. If a host injects a `postgres://` or `postgresql://` URL, configuration normalizes it to the psycopg SQLAlchemy dialect. Simulator state and checkout confirmations belong in PostgreSQL, never process memory. SQLite is available for isolated tests/local experiments; PostgreSQL is the supported concurrent runtime.

Hosting accounts/API keys are not included. Local functionality and deployment configuration can be validated without claiming a live public deployment.

See [ARCHITECTURE.md](ARCHITECTURE.md) for module boundaries, sequence diagrams, and tradeoffs.

## Repository status

This project is local only at the user's request. No GitHub repository was created or pushed. The brief's public-repository submission requirement remains pending until publication is explicitly requested.
