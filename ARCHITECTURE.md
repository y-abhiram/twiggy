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
  A --> L[Selected Groq / Gemini / OpenAI provider]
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

PostgreSQL user-row locks serialize cart/profile/preview/checkout transactions. One confirmation creates at most one order (unique constraint). A retry of a consumed confirmation returns its existing order. Failed replacements/checkout roll back. Confirmation IDs are random UUIDs, stored server-side and checked against the authenticated user; possession alone is insufficient.

## Ask versus act

The system policy tells the model to ask one focused question when a request lacks a usable target or a reference cannot be resolved. A bare “make it two” requires a question with an empty cart and an exact quantity update with one unambiguous item. Search/menu tools supply structured candidates, not unrestricted prose. Explicit budget/ETA/spice constraints are model search constraints, while saved diet/allergens, default-budget acknowledgement, and high-value approval are enforced in code. Model quality for interpreting novel natural language must be measured through live evals, not inferred from passing commerce tests.

## Untrusted data

The dataset is preserved, including malicious restaurant descriptions. Description fields are excluded from tool outputs and LLM context. Structured prices, dish IDs, classifications, allergen labels, and ETA are selected by code. The agent has no shell/network browsing tools, cannot change profile restrictions through an invented tool, and cannot place an order through a hallucinated tool name. Ingredient-name hints conservatively supplement allergen labels; actual commercial allergen guarantees require verified restaurant data and cross-contact information beyond this dataset.

## Streaming, persistence, and workers

The controller emits `conversation`, `text`, `tool_start`, `tool_result`, `preview`, `error`, and `done` SSE events. `done` reports tool calls, latency, token usage, optional configured cost, and provider. Conversation history contains complete assistant/tool exchanges; no tool-result pair is blindly sliced. A per-conversation database lease prevents overlapping active turns. Order events are persisted independently. SSE polls owned order state once per second and pushes status changes; clients receive the latest full history on reconnect.

The simulator locks due order rows using `FOR UPDATE SKIP LOCKED`, transitions according to stored deadlines, and catches up after downtime. It never relies on an in-memory timer per order. Cancellation and worker updates lock the same order row. Multiple workers can safely share the database. Default delivery speed is deliberately accelerated for a walkthrough.

## Provider abstraction and measurements

The async OpenAI-compatible client is configured with fixed server-controlled endpoints for Groq, Gemini, or OpenAI. Provider choice is validated, keys stay server-side, retries/timeouts are bounded, and no unannounced fallback spends money on another provider. Models must support Chat Completions function calling; use an appropriate configured model rather than assuming every GPT model supports this endpoint. Tool names/schemas come from MCP discovery.

The live evaluator creates a fresh authenticated profile per intent, drives the actual streaming chat endpoint, supplies user approvals, inspects cart/order state and tool traces, and records failures. Models and prices are configuration, not claims about permanently available provider offerings. Unknown cost is explicitly `null`. No keys means a blocked report, not simulated model success.

## Tradeoffs and next steps

- A modular monolith keeps policy changes consistent; no need for separate catalogue/cart microservices at this dataset size.
- SQLAlchemy/PostgreSQL supplies transactions, foreign keys and row locks. SQLite supports isolated tests but is not the concurrent deployment target.
- The simulator uses the dataset's fixed `is_open`; interpreting opening hours in real time would make grading depend on the wall clock.
- Single-restaurant carts simplify delivery/checkout semantics. Atomic same-cart replacements are supported.
- Persistent conversations and recent-order preferences provide multi-turn context and memory. Long histories need a future token-budget summarization policy; current tool loops are bounded.
- Auth is implemented in FastAPI with Argon2/JWT, replacing the earlier Supabase Auth proposal. OAuth discovery for consumer MCP clients, password reset, refresh-token rotation, payments, real geocoding/routing, and restaurant fulfillment are future integrations, not implied by the demo.
- Gateway rate limiting, database backups, managed secrets and monitoring should be configured on the selected production host. The included process-local limiter is intended for the single-instance demo.
