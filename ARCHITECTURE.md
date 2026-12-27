# Architecture

## Boundaries

```mermaid
flowchart TD
  W[Next.js browser UI] -->|Authenticated SSE chat| A[FastAPI agent controller]
  X[External MCP client] -->|Bearer Streamable HTTP| M[Official Python MCP SDK /mcp]
  A -->|Real MCP client over HTTP| M
  W -->|REST browse, profiles, cart| R[FastAPI commerce routes]
  M --> S[Shared commerce service + policy checks]
  R --> S
  S --> P[(PostgreSQL)]
  O[Simulator worker] --> P
  P -->|Authenticated polling to SSE| W
  A --> H[Local catalogue grammar / typed request plan]
  H -->|Unknown language only: one call| L[Selected Groq / Gemini / OpenAI provider]
  H --> E[Bounded MCP executor]
  E --> M
```

`backend/app/commerce.py` is the authoritative service. Transport adapters do not duplicate business rules. `mcp_server.py` exposes eight typed functions; `main.py` exposes REST/auth/SSE. `agent.py` uses the SDK's HTTP client rather than importing tool handlers directly. `models.py`, `schemas.py`, and Alembic separate persistence, validation, and migrations. `worker.py` is a standalone durable simulator. The frontend uses React with plain CSS and Lucide icons; no component framework is required.

## Identity and data ownership

Signup stores an Argon2 password hash. Login or fresh evaluation-profile creation produces a short-lived signed bearer JWT. Every HTTP MCP request is authenticated before SDK handling. A context-local identity carries the verified user into tools; tool signatures never accept arbitrary user IDs. REST handlers also derive identity from the token. Carts, previews, orders, memory, and conversation endpoints scope all reads and writes by owner. Evaluation users are isolated records, not a shared guest account.

MCP uses stateless HTTP sessions so transport session state is not mistaken for identity. The SDK checks allowed hosts/origins. A single app lifespan starts the MCP session manager. Application keys and model credentials never enter frontend bundles.

## Confirmation and checkout

```mermaid
sequenceDiagram
  participant U as User
  participant A as Genie controller
  participant M as MCP service
  participant D as PostgreSQL
  A->>M: preview_order
  M->>D: Validate and persist cart snapshot + version + expiry
  M-->>A: Confirmation ID + exact preview
  A-->>U: Render items, total, ETA; ask for yes
  U->>A: yes
  opt Total above INR 2000
    A-->>U: Ask again for high-value approval
    U->>A: yes
  end
  A->>M: place_order(confirmation_id, acknowledgements)
  M->>D: Lock user, revalidate snapshot, create order, consume preview, clear cart
  M-->>A: Order ID and PLACED status
```

The model cannot call `place_order` through Genie. Its tool schema is excluded from provider requests and the dispatch layer rejects any invented call with that name. The controller checks an explicit affirmative user turn against a persisted pending preview. Changing the request clears pending approval. Above INR 2000 the first yes advances an approval stage and the second yes places the order. Model text and tool results cannot advance this stage. Genie’s manual review button uses MCP `preview_order` and the same authenticated approval controller.

External MCP clients have `place_order` because the contract requires it. The service enforces a valid owned unexpired confirmation, unchanged cart/profile/snapshot, and required acknowledgement flags. External client honesty about the human approval UI remains a trust boundary; the API cannot observe an external assistant's screen or conversation.

PostgreSQL user-row locks serialize cart/profile/preview/checkout transactions. One confirmation creates at most one order (unique constraint). A retry of a consumed, still-unexpired confirmation returns its existing order. Expired confirmations are rejected even on retries. Failed replacements/checkout roll back. Confirmation IDs are random UUIDs, stored server-side and checked against the authenticated user; possession alone is insufficient.

## Ask versus act

`planning.py` recognizes routine catalogue-based shopping grammar locally, without reading sample intents. Unknown words or unsupported composite/negated requests defer to one typed provider interpretation, so local parsing does not silently discard unfamiliar meaning. A bare “make it two” asks one question with an empty cart and sets the exact quantity when one item is unambiguous. Search and menu results are structured data from actual MCP calls. The executor checks explicit hard totals, quantity, ETA, spice, temporary diet/exclusions and existing cart compatibility before mutations. Persistent conversation constraints retain hard caps across edits; saved diet/allergens remain authoritative in commerce. A less-spicy swap must have strictly lower spice and is atomic; no available candidate leaves the cart unchanged. The default profile budget is a soft preference with explicit overage acknowledgement, never a reason to reduce quantity.

The same executor accepts locally parsed and provider-parsed plans. Provider errors cannot disable local operations. A per-provider backoff respects rate-limit retry times, and no automatic cross-provider fallback spends unselected credits. Novel-language interpretation remains dependent on the configured model and available quota.

## Untrusted data

The dataset is preserved, including malicious restaurant descriptions. Description fields are excluded from tool outputs and LLM context. Structured prices, dish IDs, classifications, allergen labels, and ETA are selected by code. The agent has no shell/network browsing tools, cannot change profile restrictions through an invented tool, and cannot place an order through a hallucinated tool name. Ingredient-name hints conservatively supplement allergen labels; actual commercial allergen guarantees require verified restaurant data and cross-contact information beyond this dataset.

## Streaming, persistence, and workers

The controller emits `conversation`, `text`, `tool_start`, `tool_result`, `preview`, `error`, and `done` SSE events. `done` reports tool calls, latency, token usage, optional configured cost, selected provider, local/LLM route and actual provider request count. Conversation history persists customer and final assistant messages; explicit constraints and pending approvals have their own database fields. The last 12 text messages inform a novel-language interpretation. Tool progress is streamed live; final reply text is emitted as one application-rendered message. A per-conversation database lease prevents overlapping active turns. Order events are persisted independently. SSE polls owned order state once per second and pushes status changes; clients receive the latest full history on reconnect.

The simulator locks due order rows using `FOR UPDATE SKIP LOCKED`, transitions according to stored deadlines, and catches up after downtime. It never relies on an in-memory timer per order. Cancellation and worker updates lock the same order row. Multiple workers can safely share the database. Default delivery speed is deliberately accelerated for a walkthrough.

## Provider abstraction and measurements

The async OpenAI-compatible client is configured with fixed server-controlled endpoints for Groq, Gemini, or OpenAI. Provider choice is validated, keys stay server-side, retries/timeouts are bounded, and no unannounced fallback spends money on another provider. Models must support Chat Completions function calling; use an appropriate configured model rather than assuming every GPT model supports this endpoint. The model receives only the typed `plan_food_request` function. Pydantic validates the returned action, quantities, budgets, diet and normalized allergen exclusions. `execution.py` executes a bounded search/menu/cart/preview sequence over the real MCP client. Neither an invented model tool name nor a plan can invoke checkout. The selected provider receives no catalogue descriptions and has no direct MCP dispatch access.

The live evaluator creates a fresh authenticated profile per intent, drives the actual streaming chat endpoint, supplies user approvals, inspects cart/order state and tool traces, and records failures. Models and prices are configuration, not claims about permanently available provider offerings. Unknown cost is explicitly `null`. Local turns have zero provider requests and zero model cost. Unknown provider cost stays null. Each run identifies its route counts; no local result is labelled as a live-model result. The original provider baseline is preserved separately.

## Tradeoffs and next steps

- A modular monolith keeps policy changes consistent; no need for separate catalogue/cart microservices at this dataset size.
- SQLAlchemy/PostgreSQL supplies transactions, foreign keys and row locks. SQLite supports isolated tests but is not the concurrent deployment target.
- The simulator uses the dataset's fixed `is_open`; interpreting opening hours in real time would make grading depend on the wall clock.
- Single-restaurant carts simplify delivery/checkout semantics. Atomic same-cart replacements are supported.
- Persistent conversations and recent-order preferences provide multi-turn context and memory. Long histories need a future token-budget summarization policy; current execution and provider context are bounded.
- Auth is implemented in FastAPI with Argon2/JWT, replacing the earlier Supabase Auth proposal. OAuth discovery for consumer MCP clients, password reset, refresh-token rotation, payments, real geocoding/routing, and restaurant fulfillment are future integrations, not implied by the demo.
- Gateway rate limiting, database backups, managed secrets and monitoring should be configured on the selected production host. The included process-local limiter is intended for the single-instance demo.

## Customer-product revision

The frontend now opens on anonymous restaurant discovery, not a chat showcase. `lib/use-shop.ts` coordinates typed catalogue/auth/cart/order state; `lib/api.ts` handles REST/SSE; `components/` separates menus, cart, account, checkout, orders/tracking and Genie. Photography is served locally through Next Image with a source/license manifest. No developer badges, fabricated coupons, invented ratings counts, fake courier contacts or nonfunctional payment options are presented.

`/api/catalogue` and its menu/picks endpoints provide validated read-only public discovery without creating users. `/api/auth/guest` creates an ordinary isolated shopping session independently of the evaluation endpoint. Registering an authenticated guest converts that user in one transaction, preserving the cart, saved restaurants and history. Favourites are persisted in a user-owned table. `/api/cart/switch` requires explicit customer confirmation and replaces a restaurant cart transactionally; failures preserve the old cart. Reorder copies owned past items through current validation, never directly into a placed order.

Orders snapshot delivery address/location/payment details separately from the cart confirmation snapshot. This keeps historical order details stable when the customer edits their profile. Tracking uses persisted lifecycle events with SSE on both order views and Genie. Its visual route is labelled illustrative; there is no invented courier telemetry.

Genie performs local clarification and routine request planning, and never treats model text as human checkout approval. The provider only interprets novel language into a typed request plan; the bounded executor still uses authenticated MCP for every commerce action. Nested provider errors map to safe categories without logging credential-bearing bodies. The unchanged dataset leaves five strict supplied-intent failures in the latest run; those inventory gaps and the earlier provider-quota failures remain documented in separate artifacts.

Deployment verification on 27 December 2026 used the actual production Docker images with an isolated PostgreSQL database. All nine browser journeys, MCP Inspector, concurrency/SSE and the no-LLM public-origin gate passed. Four independent real GPT scenarios additionally completed preview → explicit user approval → placement → cancellation with one model request each. The Render blueprint defaults to that verified OpenAI provider; optional Groq/Gemini credentials still require replacement. CI resolves Python packages from the frozen uv lock, matching the backend image.
