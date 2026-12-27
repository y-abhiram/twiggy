# Twiggy Genie architecture and flows

The deployment target is **Next.js on Vercel**, with **FastAPI, the authenticated MCP server, the simulator worker and PostgreSQL on Render**. `frontend/vercel.json` configures the frontend build; `render.backend.yaml` defines the backend services. `render.yaml` remains an alternative for hosting all services on Render. These diagrams describe the implemented system and intended hosting layout; public cloud deployment remains pending.

## Deployment architecture

```mermaid
flowchart TB
    CUSTOMER["Customer browser"]
    CLIENT["External MCP client: Inspector, Cursor or Claude"]

    subgraph VERCEL["Vercel: frontend project, root directory frontend"]
        WEB["Next.js storefront, Genie, cart and tracking UI"]
    end

    subgraph RENDER["Render: backend services"]
        subgraph API["FastAPI API service"]
            REST["REST: auth, profiles, catalogue, carts and orders"]
            GENIE["Genie: chat controller and typed request planning"]
            EXEC["Bounded commerce executor"]
            MCP["Official SDK FastMCP: /mcp"]
            COMMERCE["Shared commerce rules and transactions"]
            EVENTS["Authenticated order SSE endpoint"]
        end
        WORKER["Separate simulator worker"]
        DB[("PostgreSQL: users, carts, confirmations, orders and events")]
        SEED["Alembic migrations and dataset seed"]
    end

    MODELS["Selected LLM: OpenAI default and Groq or Gemini optional"]
    DATA["Dataset: 120 restaurants and 3,000 dishes"]

    WEB -->|"HTML, JavaScript and food images"| CUSTOMER
    CUSTOMER -->|"HTTPS REST and bearer token for private routes"| REST
    CUSTOMER -->|"POST /api/chat and SSE tool progress and reply"| GENIE
    CUSTOMER -->|"Subscribe to owned order updates"| EVENTS
    CLIENT -->|"Bearer-authenticated Streamable HTTP"| MCP
    GENIE --> EXEC
    GENIE -->|"Novel language only: one typed planning call"| MODELS
    MODELS -->|"Validated FoodPlan"| GENIE
    EXEC -->|"Actual authenticated HTTP MCP client"| MCP
    MCP --> COMMERCE
    REST --> COMMERCE
    COMMERCE --> DB
    GENIE -->|"Owned conversation, constraints and pending approval"| DB
    WORKER -->|"Read deadlines and persist statuses and events"| DB
    EVENTS -->|"Read owned order state once per second"| DB
    EVENTS -->|"SSE changes and heartbeat"| CUSTOMER
    DATA --> SEED
    SEED --> DB
```

The browser calls the API origin directly. Vercel serves the Next.js application; it does not proxy the current commerce requests or run the simulator. Database writes and MCP tools share `commerce.py`, so both transports apply the same policy. PostgreSQL does not push directly into the browser: the API reads owned state and streams changes over SSE.

| Boundary | Implementation | Responsibility |
|---|---|---|
| Customer frontend | `frontend/app`, `frontend/components`, `frontend/lib` | Discovery, accounts, address/preferences, menus, cart, checkout, Genie, history and tracking |
| REST/auth/SSE | `backend/app/main.py`, `auth.py` | Bearer authentication, public catalogue, owned resources and streaming responses |
| Agent controller | `backend/app/agent.py` | Conversation lease, planning route, explicit approval and usage metrics |
| Request plan | `backend/app/planning.py` | Local catalogue grammar and Pydantic schema for provider interpretation |
| MCP execution | `backend/app/execution.py` | Bounded search/menu/cart operations using the authenticated HTTP client |
| MCP server | `backend/app/mcp_server.py` | Official SDK FastMCP, eight typed tools, Streamable HTTP at `/mcp` |
| Commerce policy | `backend/app/commerce.py` | Diet/allergens, availability, totals, ETA, previews, checkout and ownership |
| Persistence | `models.py`, `schemas.py`, `backend/alembic` | SQLAlchemy models, validation, transactions and migrations |
| Simulator | `backend/app/worker.py` | Durable lifecycle transitions in a separate worker process |

The agent uses a custom Python controller and an OpenAI-compatible client; **LangGraph is not used**. Groq, Gemini and OpenAI remain selectable. OpenAI is the verified live default; current optional Groq/Gemini credentials need replacement.

## Authentication and account ownership

Sign up creates an account, or converts the authenticated guest account while preserving its cart/history. Login verifies the existing account's Argon2 password hash and issues an expiring JWT; it does not create a new user. Logout clears the browser session and does not delete persisted account data. Current JWTs expire after 24 hours; logout does not implement server-side token revocation.

`POST /api/eval/token` is deliberately different: every call creates a fresh isolated user with the submitted profile and returns exactly `{"token":"..."}`. Its token works on private REST routes and `/mcp`. Every MCP request verifies its bearer token before setting a context-local user identity; tool inputs never accept an arbitrary user ID. Carts, confirmations, orders, conversations, favourites and preference memory are scoped to the authenticated owner.

## Genie request and cart flow

```mermaid
flowchart TD
    REQUEST["Authenticated customer message"] --> APPROVAL{"Explicit yes for a pending preview?"}
    APPROVAL -->|"Yes"| CHECKOUT["Application approval controller and checkout flow below"]
    APPROVAL -->|"No"| CLEAR["Clear any earlier pending approval"]
    CLEAR --> AMBIGUOUS{"Missing an essential preference or item reference?"}
    AMBIGUOUS -->|"Yes"| QUESTION["Ask one focused question and leave cart unchanged"]
    AMBIGUOUS -->|"No"| LOCAL{"Routine catalogue grammar produces a plan?"}
    LOCAL -->|"Yes: zero provider calls"| PLAN["Typed FoodPlan"]
    LOCAL -->|"No"| LLM["One call to the selected provider and bounded text history"]
    LLM --> VALIDATE{"Pydantic validates the typed plan?"}
    VALIDATE -->|"No, or provider failure"| ERROR["Readable error and no invented order or provider fallback"]
    VALIDATE -->|"Yes"| PLAN
    PLAN --> EXECUTE["Execute the action through authenticated MCP tools"]
    EXECUTE --> READONLY{"Cart-changing request?"}
    READONLY -->|"No"| RESULT["Return cart, menu, tracking, cancellation or clarification result"]
    READONLY -->|"Yes"| FIND["Search restaurants and inspect current safe menus"]
    FIND --> GUARDS{"Diet, allergens, availability and explicit constraints fit?"}
    GUARDS -->|"No"| UNAVAILABLE["Explain the conflict or ask one question and preserve cart"]
    GUARDS -->|"Yes"| EDIT["Add, set quantity, remove or atomically replace"]
    EDIT --> PREVIEW["Validate cart and call preview_order when nonempty"]
    PREVIEW --> WAIT["Show exact preview and wait for explicit yes"]
```

This is a conceptual decision flow: the controller handles missing-reference clarification before opening an MCP session, and individual execution actions may ask their own focused question. Read-only routes do not build a cart. Successful quantity changes/replacements use the existing restaurant and requested count; an empty cart after removal needs no checkout preview.

Local planning reads catalogue names and general shopping grammar, never sample intents or expected answers. Unknown or unsupported language goes to the selected provider once. The model returns only `plan_food_request`; it receives no direct commerce-dispatch or checkout capability. There is no silent cross-provider fallback.

Profile diet/allergens remain authoritative in commerce. The executor additionally checks temporary restrictions, requested total caps, quantity, spice and ETA. Hard conversation constraints persist across edits; the saved default budget is a soft preference with explicit overage approval. A less-spicy replacement must have strictly lower spice and is atomic. No matching candidate leaves the cart intact. Recent owned orders provide revalidated “usual” suggestions through the same menu/cart checks.

## Preview, approval and order placement

```mermaid
sequenceDiagram
    actor U as Customer
    participant W as Browser UI
    participant A as FastAPI approval controller
    participant M as Authenticated MCP service
    participant D as PostgreSQL

    Note over W,A: Genie prepares a cart, or UI requests /api/checkout/preview
    A->>M: preview_order
    M->>D: Validate owned cart and save snapshot, version and expiry
    D-->>M: Confirmation ID
    M-->>A: ID, exact items, total, ETA and approval flags
    A->>D: Persist pending confirmation in the owned conversation
    A-->>W: Display preview and request explicit yes
    W-->>U: Review exact cart and total
    U->>W: Yes
    W->>A: POST /api/chat with yes and conversation ID
    A->>D: Read pending confirmation and approval stage

    alt Preview missing or expired
        A-->>W: Request a fresh preview and do not place an order
    else Valid pending preview
        opt Total above INR 2000
            A->>D: Persist high-value approval stage
            A-->>W: Ask for a second explicit yes
            U->>W: Yes again
            W->>A: POST /api/chat with yes
        end
        A->>M: place_order with confirmation ID and acknowledgements
        M->>D: Lock user and check ownership, expiry, version and current cart
        alt Cart, profile, price or availability changed
            M-->>A: Reject stale or unsafe confirmation
            A-->>W: Ask for a new preview
        else Current valid snapshot
            M->>D: Atomically create order, consume confirmation and clear cart
            D-->>M: Order ID and PLACED event
            M-->>A: Validated order result
            A-->>W: Order placed and open tracking
        end
    end
```

Both the storefront checkout and Genie use the persisted approval controller. The model cannot produce a human approval turn. Default-budget overages are disclosed in the preview and acknowledged by the customer's yes. Above INR 2000, a second separate yes is required. A changed request clears pending approval. Cart/profile edits invalidate the preview; confirmations expire after five minutes by default.

The eight external MCP tools include `place_order` because the contract requires it. External clients must obtain the human approval before setting acknowledgement flags. The server independently enforces owned, valid, unexpired confirmations and all commerce checks; it cannot observe an external client's screen or conversation.

PostgreSQL user-row locks serialize cart/profile/preview/checkout mutations. A unique confirmation constraint prevents duplicate orders. A retry of an already consumed, still-unexpired confirmation returns the existing order; expired confirmations are rejected even on retries. New-order creation, confirmation consumption and cart clearing are one transaction.

## Order lifecycle

```mermaid
stateDiagram-v2
    [*] --> PLACED: Confirmed checkout
    PLACED --> ACCEPTED: Simulator deadline
    ACCEPTED --> PREPARING: Simulator deadline
    PREPARING --> OUT_FOR_DELIVERY: Simulator deadline
    OUT_FOR_DELIVERY --> DELIVERED: Simulator deadline
    PLACED --> CANCELLED: Customer cancellation
    ACCEPTED --> CANCELLED: Customer cancellation
    DELIVERED --> [*]
    CANCELLED --> [*]
```

The separate worker checks due orders once per second. Each lifecycle step defaults to 20 seconds. Stored deadlines and persisted events allow it to catch up after downtime. `FOR UPDATE SKIP LOCKED` coordinates multiple workers; cancellation locks the same order row. Cancellation is allowed only in PLACED or ACCEPTED. This is simulated restaurant fulfillment and delivery, with no real merchant dispatch or online payment collection.

## Live tracking and streaming

```mermaid
sequenceDiagram
    participant W as Browser tracking and Genie
    participant A as FastAPI SSE endpoint
    participant D as PostgreSQL
    participant S as Simulator worker

    W->>A: Authenticated GET /api/orders/order_id/events
    A->>D: Verify owner and read current order/history
    A-->>W: Initial order_status event
    loop Until delivered, cancelled, disconnected or stream limit
        S->>D: Lock due order and persist status and event at its deadline
        A->>D: Read owned order state once per second
        alt Status changed
            A-->>W: order_status with complete persisted history
        else No status change
            A-->>W: Heartbeat
        end
    end
    Note over W,A: Reconnection receives the latest persisted history
```

Chat streams `conversation`, `tool_start`, `tool_result`, `preview`, `approval_required`, `text`, `error` and `done` events. Tool progress is live; the final application-rendered reply is emitted as one text message, not model token streaming. `done` records route, selected provider, actual model request count, MCP calls, latency, tokens and configured cost. A database lease prevents overlapping turns in one conversation. The tracking map is an illustrative route, not courier GPS telemetry.

## Data and guardrails

- `commerce.py` checks saved diet, conservative effective allergens and restaurant availability on cart additions and again at preview/checkout. Jain requires vegetarian and `jain_friendly`; eggetarian excludes meat/fish.
- Raw restaurant descriptions remain in the supplied dataset but are excluded from MCP outputs and provider context. Embedded instructions cannot change profiles, tool permissions or approval stages.
- Prices use integer paise internally. Totals equal menu prices times quantity; this simulator adds no invented taxes or delivery charges.
- ETA is dish preparation time plus Haversine-distance travel at 20 km/h, rounded up. Cart preparation uses the maximum preparation time. Dataset `is_open` is authoritative; opening-hours text does not make grading depend on the wall clock.
- Orders snapshot delivery address, location and payment method. Profile changes do not rewrite historical delivery details.
- Recent-order preferences, favourites and reorders remain user-owned. Reorder rebuilds a cart using current menu/profile checks and never directly places an order.

## Hosting configuration and release flow

The browser's `NEXT_PUBLIC_API_URL` is a public API origin baked into its Vercel build. API `PUBLIC_API_URL` identifies the backend's own public origin; `CORS_ORIGINS` must contain the exact Vercel production origin. Database credentials, JWT secret and provider keys stay on the API/worker hosts. They are not frontend environment variables.

See [VERCEL_DEPLOYMENT.md](VERCEL_DEPLOYMENT.md) for the deployment flow and settings. The backend-only blueprint runs migrations/seeding before serving traffic, and keeps the worker as a separate service. Vercel's project root must be `frontend`; the external MCP endpoint remains on the backend at `/mcp`.

## Validation and limits

Validation includes 61 backend tests against isolated SQLite. The production Docker stack separately passed nine browser journeys, real MCP Inspector, concurrent PostgreSQL checkout, image serving and worker-driven SSE. Four separate real GPT scenarios completed preview, explicit approval, placement and cancellation with one model request each. The 40 supplied intents achieved 35 strict successes with zero observed constraint violations and zero model requests; five inventory gaps remain documented. See [production verification](reports/DEPLOYMENT_VERIFICATION.md) and [evaluation results](reports/eval-results.json).

GitHub CI uses the frozen Python dependency lock and runs backend checks, frontend build/storage checks, deployment-contract checks and browser journeys. Public TLS/proxy behavior and live hosting URLs require the post-deployment check. Shared gateway rate limits, backups and monitoring belong to the selected production environment; the built-in limiter is process-local. Password reset, refresh-token rotation, real payments, merchant integrations and courier routing are future commercial integrations, outside the simulated challenge contract.
