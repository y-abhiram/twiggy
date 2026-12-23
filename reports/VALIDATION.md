# Local validation — 23 December 2026

Runtime: user's **Conda base**, Python 3.12.9; Node.js 24.15.0; PostgreSQL 17 in a local Docker container. Local services: web `:3000`, FastAPI/MCP `:8000`, PostgreSQL `:55432`, separate simulator process.

| Check | Observed result |
|---|---|
| Backend tests | **33 passed**: auth, user isolation, exact dataset IDs, diet/allergen traps, Jain/eggetarian restrictions, closed restaurants, cart replacement rollback, stale/expired confirmations, high-value/default-budget approvals, retries, lifecycle/cancellation, safe memory, and the agent approval boundary |
| Model attempting an invented `place_order` call | Rejected by dispatch; no checkout call sent to MCP |
| Real HTTP Python MCP SDK client | Passed all eight tools; missing auth rejected; other users cannot read/use orders or confirmations |
| Actual MCP Inspector CLI | Discovered typed schemas and completed authenticated search → menu → cart → preview → place → track → cancel |
| Browser tests | **3 passed**: complete manual checkout through MCP approval, three-provider dropdown and persisted profile settings, mobile layout with no horizontal overflow |
| Worker-driven SSE | Authenticated stream received the simulator transition to **ACCEPTED** |
| PostgreSQL concurrency | Eight simultaneous checkout requests returned **one identical order ID** |
| Next.js production build | Passed compilation, TypeScript checks, and static page generation |
| Python lint | Ruff checks passed |
| Container configuration | Compose configuration validates; PostgreSQL container runs. Full API/web images have not been built in this session |
| Public deployment / GitHub | **Not published**, per user instruction. No Git remote configured |
| Live LLM intents | **Blocked**: Groq/Gemini/OpenAI keys are blank. Runner targets all 40 supplied intents; zero completed live model cases are claimed |

Reproduce with the commands in the README. `scripts/check_runtime.py` also checks worker-driven authenticated SSE status updates. Screenshots: `desktop-home.png`, `desktop-order.png`, `mobile-home.png`, and `preferences.png`.

The backend suite uses isolated SQLite data for fast rule tests. The HTTP MCP, browser, concurrency, and runtime checks use the running PostgreSQL-backed application. Passing these checks is not represented as a live model task-success score.

During browser verification, an exact accessible label was missing from the diet selector; adding an explicit label fixed the preference-flow test. Early checks also caught stale frontend assets while rebuilding a running production server; subsequent browser checks were run against a fresh server. Live model failure analysis remains pending until credentials are supplied.
