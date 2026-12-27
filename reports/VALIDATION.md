# Customer-product validation — 27 December 2026

**Latest bonus revision:** 85 backend tests and 15 production-container browser journeys pass. Voice, Hinglish, shared carts and time/weather suggestions are covered in [BONUS_VERIFICATION.md](BONUS_VERIFICATION.md); the checks below document the earlier core release.

Runtime: Conda `base` (Python 3.12.9), Node.js 24.15.0, Next.js 16.5.3 and PostgreSQL 17. The frontend dependencies were restored offline from the existing npm cache into this project's own directory. No other project's package folder is required.

| Check | Observed result |
|---|---|
| Backend regression suite | **61 passed** |
| Customer browser journeys | **9 passed** |
| Python lint | Ruff passed |
| TypeScript | Strict compilation, including unused-import checks |
| Production frontend build | Compiled successfully and generated the home route |
| Official MCP SDK HTTP client | All eight typed tools passed auth, cart, preview, checkout, isolation, tracking and cancellation |
| Actual MCP Inspector CLI | Discovered eight tools and completed authenticated search → menu → cart → preview → place → track → cancel |
| Delivery simulator | Browser received the worker-driven ACCEPTED status over authenticated SSE |
| Concurrency | Eight simultaneous PostgreSQL checkouts produced one order ID in this revision |
| Images | Local real food photos load; inspected desktop/mobile screenshots had no broken images |
| Mobile | 390px browsing, restaurant search and menus have no horizontal overflow |
| Publication | Source publication authorized separately; no cloud deployment performed |

The nine browser journeys cover:

1. Anonymous browsing, guest cart, address entry, exact checkout preview, explicit yes, and live tracking.
2. Persistent Jain/allergen preferences and all three provider selections.
3. Saved restaurants surviving reload.
4. Explicit approval before switching restaurant carts.
5. No order on the first approval above ₹2,000; successful order after the second approval.
6. Customer account creation, sign out and sign in.
7. Mobile browsing/menu layout.
8. Genie's actual live cart and a single clarification for a vague meal request, without prematurely preparing an order.
9. A real Genie order, exact quantity edit and explicit confirmation with the Groq selection and **zero provider calls**.

Backend checks additionally cover JWT auth and owner isolation, original IDs/counts, allergen/diet/Jain/eggetarian guards, restaurant closure, cart replacement rollback, fresh evaluation users, expired and stale confirmations, consumed-confirmation expiry, budget approvals, idempotency, lifecycle/cancellation, preference memory, guest-to-account preservation, saved-place privacy, address snapshots, reorder validation, tolerant search, model attempts to invent checkout, deterministic clarification, and safe nested provider-error handling.

## Hybrid evaluation — current revision

`eval-results.json` records **40 supplied intents** through the actual chat → hybrid planner → authenticated HTTP MCP → PostgreSQL path. The evaluator supplies explicit yes turns and inspects persisted orders:

- Task success: **35/40 (87.5%)**.
- Observed constraint violations: **0**.
- Provider requests: **0**; all **57 chat turns** were handled locally.
- Average MCP tool calls: **6.925** per intent.
- Average latency: **282.9 ms** per intent.
- Model cost: **$0**.

These are hybrid application results, not live-LLM accuracy claims. Runtime local planning reads catalogue names and general grammar, never sample intents or expected outcomes. Novel requests receive at most one typed interpretation call to the selected provider, then run through the same MCP executor. Provider exhaustion does not prevent routine orders, cart edits, previews, confirmations or tracking. No cross-provider spend is hidden.

The **five strict failures remain in the denominator**. Source inventory audit (`eval-inventory-audit.json`) found no matching open inventory for paneer biryani in Pune (intent 5), chicken biryani in Delhi/Pune (15/29), or open dessert restaurants in Mumbai/Hyderabad (20/34). No dishes, cities or expected outcomes were changed. The agent returns a safe unavailable-item response. High-value approval is separately exercised by both backend and browser tests using inventory that exists.

The 61 backend tests include keyless shopping, hard caps persisting across turns, soft default-budget overages without reducing quantity, atomic strictly less-spicy swaps, typed provider execution, rejected invented checkout, complete allergen lists, deferred unsupported restrictions, and expired high-value previews. Mocked provider tests verify integration and policy boundaries. The separate four-scenario live GPT suite also passed against the production container; these four holdouts supplement, rather than replace, the 40 supplied intents.

## Earlier live-provider baseline

`eval-llm-baseline.json` preserves the original GPT-4.1 mini run: **5/40 passed**, **32 provider-error cases**, no observed constraint violations, **0.575** average tool calls, **2,613.075 ms** average latency, and **$0.0254324** estimated token cost. It predates the hybrid implementation and has not been relabelled as a success.

The earlier Groq/Gemini rejection and OpenAI quota exhaustion are historical measurements. On 27 December, OpenAI passed all four live complex-language scenarios, while Groq returned HTTP 401 `invalid_api_key` and Gemini returned HTTP 400 `INVALID_ARGUMENT`. The latter two selections need working provider credentials before use. Credentials are not included in source, reports or screenshots.

## Deployment package

The Render blueprint now includes frontend, API, durable simulator and PostgreSQL; it passes Render’s published JSON schema. Compose configuration validates with API health dependencies. PostgreSQL Alembic upgrade/check passed, with no model/schema drift. Native production frontend build and strict TypeScript passed.

Both Docker production images now **build successfully**. A separate PostgreSQL/API/simulator/Next.js stack was started with `ENVIRONMENT=production`, fresh migrations and an isolated database. It passed all nine browser journeys, actual MCP Inspector CLI, official SDK, eight-way concurrent checkout, worker-driven SSE, 120/3,000 seeded row counts, Alembic drift check, browser CORS, compiled frontend API-origin verification, and optimized image serving with the runtime node user. The dependency lock also validates, and CI now uses the same frozen Python lock.

`provider-openai-container.json` records **4/4 passing real GPT-4.1 mini scenarios**, one model call each. The checks cover original-language budget extraction, Jain/gluten/mild restrictions, Hinglish and combined spending for two portions. Every case waited for explicit approval, placed exactly one order without another model call, and cancelled the simulated test order. Estimated cost: **$0.001278** for this suite. `provider-verification.json` retains the initial all-provider availability probe, including the rejected optional credentials.

`deployment-check.json` records the reusable no-LLM deployment gate passing: health, CORS, fresh eval users for all four diets, bearer auth, frontend bundles/API origin, image optimization and all eight MCP tools through checkout/isolation/cancellation. Run the same command against the public HTTPS origins after deployment. See `DEPLOYMENT_VERIFICATION.md` for image IDs and commands. Cloud deployment and public HTTPS checks remain separate from this local verification.

## Customer screenshots

- `customer-home-desktop.png` — restaurant discovery, cuisine categories, photos and filters.
- `customer-home-mobile.png` — responsive customer home.
- `customer-menu-mobile.png` — mobile dish selection.
- `customer-checkout.png` — address, preferences, line items, payment and explicit confirmation.
- `customer-tracking.png` — illustrative route with real simulator-driven timeline events.
- `customer-genie.png` — assistant and provider selection.

Photos illustrate servings rather than verified merchant plating. Order/route simulation and absence of real merchant dispatch/payment collection are labelled in the product and README. The backend suite uses isolated SQLite test data; customer/browser/MCP checks use the local PostgreSQL-backed application.

## Browser storage quota recovery

The provider selector, session adoption, preferences and logout now use guarded storage access. Full or blocked browser storage falls back to memory for the current tab instead of throwing a generic quota error. Six Node regression tests passed, including the exact `QuotaExceededError` message, blocked storage access, failed token deletion, resumed persistence and preservation of unrelated data. TypeScript checks passed. No browser data was cleared. This is separate from model-provider API quotas and credential errors.
