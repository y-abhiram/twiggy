# Twiggy Genie architecture and flows

The preferred deployment target is **one Vercel project**: native Next.js frontend, FastAPI/MCP packaged as a container service, and a separate simulator daemon. PostgreSQL is supplied by an external Marketplace provider. The repository-root `vercel.json` configures these services and routes. The Render blueprints remain an alternative. Local verification covers the implementation; a live Vercel build, account limits and public TLS checks remain deployment steps.

## Deployment architecture

```mermaid
flowchart TB
    CUSTOMER["Customer browser"]
    CLIENT["External MCP client: Inspector, Cursor or Claude"]
    SPEECH["Browser speech input and optional playback"]
    subgraph VERCEL["One Vercel project and HTTPS origin"]
        ROUTER["Root vercel.json rewrites"]
        WEB["Next.js service: storefront, Genie and tracking"]
        subgraph API["FastAPI container service: port 80"]
            REST["REST: auth, catalogue, carts and orders"]
            GENIE["Genie controller and typed planning"]
            EXEC["Bounded MCP executor"]
            MCP["Official FastMCP: /mcp, stateless HTTP"]
            COMMERCE["Shared commerce rules and transactions"]
            GROUPS["Member-owned groups and host cart freeze"]
            PICKS["Safe menu ranking: IST and optional weather"]
            EVENTS["Owned order SSE; cooperative stream rotation"]
        end
        WORKER["Continuous simulator daemon"]
    end
    DB[("External PostgreSQL: owned state, groups and order events")]
    RELEASE["Explicit migration and seed command before deployment"]
    MODELS["Selected LLM: novel interpretation only"]
    WEATHER["Optional Open-Meteo city-centre weather"]
    CUSTOMER --> ROUTER
    CLIENT -->|"User bearer token"| ROUTER
    ROUTER -->|"Pages, images and Next assets"| WEB
    ROUTER -->|"/api, /mcp, /docs and /openapi.json"| API
    CUSTOMER <--> SPEECH
    REST --> COMMERCE
    GENIE --> EXEC
    GENIE -->|"Typed planning; one attempt per provider"| MODELS
    EXEC -->|"Authenticated loopback HTTP on port 80"| MCP
    MCP --> COMMERCE
    COMMERCE --> DB
    GROUPS --> DB
    GROUPS --> COMMERCE
    PICKS --> DB
    PICKS -->|"Opt-in, cached, bounded timeout"| WEATHER
    GENIE -->|"Owned conversation and approval state"| DB
    WORKER -->|"Persist lifecycle transitions"| DB
    EVENTS -->|"Read owned persisted state"| DB
    EVENTS -->|"SSE; browser reconnects when needed"| CUSTOMER
    RELEASE -->|"Migrations and original dataset; no cold-start writes"| DB
```


On Vercel the browser uses relative same-origin URLs (`NEXT_PUBLIC_API_URL=same-origin`). Rewrites preserve paths and send `/api` and `/mcp` to the API service before the catch-all frontend route. The API container uses the `#vercel` Docker stage with its own port-80 HTTP startup command; migrations run separately. The daemon uses the same image with a worker-only command and starts in Production. API functions may scale down; the daemon drives order transitions independently of HTTP traffic. External PostgreSQL is the source of truth. The Vercel root directory must be the repository root, not `frontend`.

The agent's MCP connection remains actual bearer-authenticated HTTP inside its API container. Port 80 may omit the port in the HTTP Host header, so both bare loopback hosts and explicit loopback ports are allowed. Arbitrary hosts remain blocked. `PUBLIC_API_URL` identifies the canonical public origin; the platform-provided Vercel deployment host is also permitted. The public MCP endpoint remains exactly `/mcp`.

| Boundary | Implementation | Responsibility |
|---|---|---|
| Customer frontend | `frontend/app`, `frontend/components`, `frontend/lib` | Discovery, accounts, address/preferences, menus, cart, checkout, Genie, history and tracking |
| REST/auth/SSE | `backend/app/main.py`, `auth.py` | Bearer authentication, public catalogue, owned resources and streaming responses |
| Agent controller | `backend/app/agent.py` | Conversation lease, planning route, explicit approval and usage metrics |
| Provider routing | `backend/app/provider_routing.py` | Preferred-provider-first fallback, bounded attempts, key/model-specific cooldowns and actual-provider usage/cost accounting |
| Request plan | `backend/app/planning.py` | Local catalogue grammar and Pydantic schema for provider interpretation |
| MCP execution | `backend/app/execution.py` | Bounded search/menu/cart operations using the authenticated HTTP client |
| MCP server | `backend/app/mcp_server.py` | Official SDK FastMCP, eight typed tools, Streamable HTTP at `/mcp` |
| Commerce policy | `backend/app/commerce.py` | Diet/allergens, availability, totals, ETA, previews, checkout and ownership |
| Persistence | `models.py`, `schemas.py`, `backend/alembic` | SQLAlchemy models, validation, transactions and migrations |
| Simulator | `backend/app/worker.py` | Durable lifecycle transitions in a separate worker process |
| Speech UI | `frontend/lib/use-voice.ts`, `frontend/components/genie.tsx` | Editable dictation, optional playback and permission/compatibility fallback |
| Hinglish | `backend/app/language.py` | Conservative normalization and localized application replies before the existing planning/approval flow |
| Shared orders | `backend/app/groups.py`, `frontend/components/group-orders.tsx` | Membership, owned contributions, all-member safety and host-only cart freeze |
| Context suggestions | `backend/app/suggestions.py`, `frontend/components/context-picks.tsx` | IST meal ranking, optional cached city weather and deterministic failure fallback |

The agent uses a custom Python controller and an OpenAI-compatible client; **LangGraph is not used**. Groq, Gemini and OpenAI remain selectable. OpenAI is the verified live default; newly configured Groq/Gemini credentials require live verification.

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
    LOCAL -->|"No"| LLM["Current provider: one attempt with bounded history"]
    LLM --> LIMITED{"Rate limited or unavailable?"}
    LIMITED -->|"Yes"| BACKUP{"Configured, untried backup available?"}
    BACKUP -->|"Yes: visible fallback, at most three providers"| LLM
    BACKUP -->|"No"| ERROR["Readable error; preserve cart"]
    LIMITED -->|"No"| VALIDATE{"Pydantic validates the typed plan?"}
    VALIDATE -->|"No"| ERROR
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

Local planning reads catalogue names and general shopping grammar, never sample intents or expected answers. Unknown language starts with the selected provider. The routing layer can try configured backups when that provider is rate limited or unavailable, at most once each. The model returns only `plan_food_request`; it receives no direct commerce-dispatch or checkout capability. Fallback emits visible `provider_fallback` / `provider_selected` events and never retries an invalid plan or an executed commerce action.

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

Chat streams `provider_fallback`, `provider_selected`, `conversation`, `tool_start`, `tool_result`, `preview`, `approval_required`, `text`, `error` and `done` events. Tool progress is live; the final application-rendered reply is emitted as one text message, not model token streaming. `done` records route, selected provider, actual model request count, MCP calls, latency, tokens and configured cost. A database lease prevents overlapping turns in one conversation. The tracking map is an illustrative route, not courier GPS telemetry.

## Data and guardrails

- `commerce.py` checks saved diet, conservative effective allergens and restaurant availability on cart additions and again at preview/checkout. Jain requires vegetarian and `jain_friendly`; eggetarian excludes meat/fish.
- Raw restaurant descriptions remain in the supplied dataset but are excluded from MCP outputs and provider context. Embedded instructions cannot change profiles, tool permissions or approval stages.
- Prices use integer paise internally. Totals equal menu prices times quantity; this simulator adds no invented taxes or delivery charges.
- ETA is dish preparation time plus Haversine-distance travel at 20 km/h, rounded up. Cart preparation uses the maximum preparation time. Dataset `is_open` is authoritative; opening-hours text does not make grading depend on the wall clock.
- Orders snapshot delivery address, location and payment method. Profile changes do not rewrite historical delivery details.
- Recent-order preferences, favourites and reorders remain user-owned. Reorder rebuilds a cart using current menu/profile checks and never directly places an order.

## Bonus feature flows

```mermaid
flowchart TD
    Mic["User starts microphone"] --> Browser["Browser speech recognition: en-IN / hi-IN"]
    Browser --> Draft["Editable transcript; user clicks Send"]
    Typed["Typed English / Hinglish"] --> Normalize["Conservative local normalization"]
    Draft --> Normalize
    Normalize --> Agent["Existing planner and authenticated MCP executor"]
    Agent --> Reply["Visible reply and cart preview"]
    Reply --> Speech["Optional browser speech synthesis"]
    Reply --> Approval["Explicit yes; second yes above ₹2,000"]
    Host["Host creates group"] --> Invite["24-hour random invitation; explicit join"]
    Invite --> Contributions["Member-owned contributions; all-member safety checks"]
    Contributions --> Freeze["Host locks cart; explicit personal-cart replacement"]
    Freeze --> Preview["Normal MCP preview bound to group and cart version"]
    Preview --> Approval
    Approval --> Order["Host-owned order and durable tracking"]
    Reopen["Host reopens shared cart"] --> Invalidate["Clear frozen cart; invalidate prior preview"]
    Time["IST time + current safe catalogue"] --> Rank["Deterministic menu ranking"]
    OptIn["City-weather opt-in"] --> Weather["Cached Open-Meteo; city centre only; bounded timeout"]
    Weather --> Rank
    Rank --> Picks["Real menu suggestions; normal cart-add guardrails"]
```

### Shared-cart lifecycle

```mermaid
stateDiagram-v2
    [*] --> OPEN: Host creates shared cart
    OPEN --> OPEN: Explicit join or member-owned edit
    OPEN --> LOCKED: Host freezes into personal cart
    LOCKED --> OPEN: Host reopens and invalidates preview
    OPEN --> CLOSED: Host closes shared cart
    LOCKED --> CLOSED: Host closes and clears frozen cart
    LOCKED --> ORDERED: Host confirms valid normal checkout
    ORDERED --> [*]
    CLOSED --> [*]
```

`ORDERED` is a derived view of the order linked through `Confirmation.group_id`; placing an order does not write the group row. Invitation expiry only prevents new joins, while existing members retain their authenticated access. The resulting order remains host-owned. Friends see the group’s status but cannot access its delivery address or order endpoint. The group dialog polls group state and safe menus every three seconds while open; order tracking uses the existing authenticated SSE flow.

Group mutations lock the group and then sorted member user rows. Checkout locks those user rows in the same order and reads the group without writing it. Confirmations carry the group binding; placement never needs a group-row write. PostgreSQL races between edits and freezing must produce either a frozen edited cart or a rejected late edit, with identical shared/personal quantities. Profile changes are revalidated at preview and placement. Existing eight MCP tool names and schemas remain the commerce contract; group collaboration uses authenticated REST endpoints.

Voice never sends or confirms automatically. Recognition may use the browser vendor’s network service; unsupported devices retain typed ordering. Context ranking has no model dependency; weather failures never invent conditions. Historical group prices come from the order snapshot.

## Hosting configuration and release flow

See [VERCEL_DEPLOYMENT.md](VERCEL_DEPLOYMENT.md) for the dashboard steps, exact environment variables and release commands. Change the existing project's Root Directory to `.` and clear old project-level frontend build overrides. The root configuration declares native Next.js, the API container and a one-instance simulator daemon in `bom1`.

`NEXT_PUBLIC_API_URL=same-origin` compiles relative browser requests. API `PUBLIC_API_URL` and `CORS_ORIGINS` use the actual Vercel origin. `MCP_INTERNAL_URL=http://127.0.0.1:80/mcp` stays within the API container. A provider-pooled `DATABASE_URL`, a stable random `JWT_SECRET` and optional model/weather keys are server-side project variables. Configure `DB_POOL_SIZE=2` and `DB_MAX_OVERFLOW=0` to bound each process's database pool. SQLite is not the deployment database.

Run `scripts/prepare_database.py` with an explicit `TWIGGY_DEPLOY_DATABASE_URL` before promotion. It applies migrations and seeds the original catalogue; it rejects a missing target instead of using the local database. Neither frontend/container builds nor production API cold starts perform schema or seed writes. Coordinate one migration runner per database. The daemon completes its current transaction when terminated and resumes due persisted transitions after restart.

Order SSE streams end cooperatively after 240 seconds, within the configured 300-second API duration. The browser reconnects after clean ends or transient errors, stops at terminal order states, and aborts subscriptions on logout/unmount. Persistent access errors stop retries. Each reconnection receives the latest persisted state.

Vercel Services, Container Runtime and Daemons currently use beta offerings. Daemons run only in Production and consume provisioned memory while idle, subject to account quota. Isolated Preview database/origin configuration is necessary; previews do not start a simulator. Public-origin checks, platform build success, daemon availability and billing/quota remain account-specific deployment validation. The supplied Render configurations continue to support the alternative split-host setup.

## Validation and limits

The Vercel preparation passed **88 backend tests, 16 browser journeys and six storage tests**. Local production containers with a shared-origin gateway passed exact-port MCP access, actual MCP Inspector, same-origin checkout, stream reconnection, PostgreSQL shared-cart races, eight-way idempotent checkout and worker-driven SSE. Fresh migrations/seeding and PostgreSQL drift checks passed. See [Vercel verification](reports/VERCEL_VERIFICATION.md) for the commands, artifacts and cloud-validation boundary.

The 40 supplied intents achieved 35 strict successes with zero observed constraint violations and zero model requests; five inventory gaps remain documented in [evaluation results](reports/eval-results.json). The earlier four live GPT scenarios and full bonus evidence remain separately recorded in [production verification](reports/DEPLOYMENT_VERIFICATION.md) and [bonus verification](reports/BONUS_VERIFICATION.md).

GitHub CI uses the frozen Python dependency lock and runs backend checks, frontend build/storage checks, deployment-contract checks and browser journeys. Public TLS/proxy behavior and live hosting URLs require the post-deployment check. Shared gateway rate limits, backups and monitoring belong to the selected production environment; the built-in limiter is process-local. Password reset, refresh-token rotation, real payments, merchant integrations and courier routing are future commercial integrations, outside the simulated challenge contract.

## Provider fallback and accounting

`LLM_FALLBACK_ENABLED` enables automatic backups by default; a request may opt out with `allow_fallback=false`. Selected provider is first, followed by remaining configured providers in OpenAI / Gemini / Groq order. Missing credentials and cooling-down providers do not make requests. HTTP 429, unavailable credentials/models, HTTP 5xx responses and SDK connection/time-out failures can advance the chain; malformed typed plans and commerce errors stop the turn. Each provider is attempted at most once with SDK retries disabled, and no tool execution starts until one plan validates.

Cooldown identity includes provider, model and a non-exported credential fingerprint. `Retry-After` accepts seconds or an HTTP date. Cooldowns are per instance, not shared across scaled functions. The preferred dropdown selection remains unchanged; the actual provider is displayed and persisted with the assistant message. Diagnostics disable fallback so another provider cannot be mislabeled as the tested provider.

The final event includes `requested_provider`, `actual_provider`, `fallback_used`, `provider_attempts`, total `llm_requests`, usage tokens and cost. Attempt usage uses that provider's price settings; a failed request without usage/pricing remains unknown. `known_cost_usd` sums known costs; `cost_usd` remains null if any attempted request has unknown cost. Routine routes and approval turns keep zero requests/cost. Existing preview, allergy/diet and human-approval boundaries are unchanged.

Startup uses `app.bootstrap:app` in the Vercel image. Healthy initialization delegates to the unchanged FastAPI/MCP application. An import/configuration failure serves HTTP 503 with generic customer text and field-name-only diagnostics on `/api/health`; private routes never become usable through the fallback. Raw exception values are never returned. This makes configuration failures inspectable from the public health endpoint without publishing credentials or requiring private dashboard access.

Search results expose an optimistic maximum eligible dish rating. The executor skips menus only when their best possible score cannot beat an already inspected candidate, retaining the same diet, allergy, price, rating and ETA ranking. This reduces remote MCP round trips without inventing inventory or weakening restrictions. Provider errors wrapped by the MCP client task group retain their sanitized error code; attempt traces expose only exception class and HTTP status, never credential values or raw provider messages.

Public verification of the unified deployment is recorded in [live verification](reports/LIVE_VERIFICATION.md): exact-domain CORS/MCP, static photos, user-owned checkout, tracking, three shared-cart races and actual Groq-to-OpenAI fallback passed. This supersedes earlier local-only hosting verification boundaries. Physical browser speech capture remains a device check; current Groq/Gemini settings returned 401/400 respectively.
