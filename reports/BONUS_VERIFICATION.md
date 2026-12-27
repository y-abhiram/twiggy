# Bonus verification — 27 December 2026

The bonus features are implemented in the local workspace. These results cover local production processes and an isolated production Docker stack. They do not establish that the public frontend is connected to a deployed backend.

## Features and boundaries

| Feature | Implemented behavior | Verification |
|---|---|---|
| Speech in/out | User-initiated dictation creates an editable draft; user sends it. Per-reply playback and optional automatic reading. English / hi-IN recognition. Permission failure and unsupported-browser text fallback. | Automated browser recognition/synthesis events, editable draft/no-order assertions, permission-denial path. **Physical microphone and device voice still need a manual check.** |
| Hinglish | Common Roman Hindi and selected Devanagari food/quantity/approval normalization, localized replies, same typed MCP execution and yes gates. Unknown restrictions remain available to provider interpretation/clarification. | Unit tests for quantities, budgets, allergens, unknown script and high-value double approval; browser preview with zero LLM requests. |
| Group orders | Explicit shared-link join, 24-hour rotating invitation, member-owned contributions, up to 12 people, one restaurant/city, intersection of diets/allergens, host-only freeze and checkout. | Ownership/privacy/expiry/safety/stale-preview/history tests; two independent browser sessions; real PostgreSQL edit/freeze races and MCP checkout/cancel. |
| Time/weather picks | Real open dishes ranked for IST meal period; optional cached city weather, four-second timeout, time-only fallback. No model requests. | Boundary/cache/coarse-coordinate/safety unit tests, browser weather-off/failure fixture, one successful live Bengaluru weather request. |

The browser may send audio to its speech vendor; Twiggy does not upload audio to an LLM or require a new paid speech API. Speech support depends on the browser. See [SpeechRecognition documentation](https://developer.mozilla.org/en-US/docs/Web/API/SpeechRecognition).

Weather uses city-centre coordinates only, excluding address, exact user GPS and identity. Open-Meteo attribution appears beside conditions. The keyless endpoint is for non-commercial demo use; a commercial deployment should configure an appropriate subscription through `OPENMETEO_API_KEY`. See [Open-Meteo terms](https://open-meteo.com/en/terms).

## Checks

- Backend: **85 passed** with isolated SQLite; Ruff passed.
- Frontend: production Next.js build and strict TypeScript passed; **6 storage tests passed**.
- Production Docker: API and frontend images rebuilt with the new migration and feature code; isolated PostgreSQL, API, worker and frontend started successfully. Fresh database migrations and seeding completed; PostgreSQL `alembic check` reported no new operations.
- PostgreSQL shared-cart runtime: three edit-versus-freeze races passed, both locally and in containers. Shared quantities exactly matched the frozen host cart. Actual HTTP MCP preview/place/retry/cancel passed; friends could not read the host order. The exact eight MCP tools are unchanged.
- Production container browser: **15/15 passed**, including the personal-cart replacement consent regression and the original checkout/tracking/account flows.
- Native production browser: 14 journeys passed before the additional personal-cart replacement regression was added.
- Deployment contract: health, CORS, fresh users for all four diets, bearer auth, compiled API origin, optimized images and full eight-tool MCP checkout/isolation/cancel passed against containers. Artifact: [deployment-bonus-check.json](deployment-bonus-check.json).
- Actual MCP Inspector CLI passed all eight tools against the updated native API.
- Fresh 40-intent API → MCP → PostgreSQL evaluation: **35/40**, **0 observed constraint violations**, **6.925 average calls**, **235.5 ms average latency**, **0 model requests / $0 model cost**. Five known inventory gaps remain, without changing supplied data or expectations. Artifact: [eval-bonus-regression.json](eval-bonus-regression.json).

## Reproduce

```bash
cd backend
PYTEST_DISABLE_PLUGIN_AUTOLOAD=1 python -m pytest -p pytest_asyncio.plugin -q
cd ..
npm run test:unit --prefix frontend
npm run build --prefix frontend
python scripts/check_groups.py --base-url http://localhost:8000
python scripts/check_deployment.py
python scripts/check_inspector.py
python scripts/eval.py --limit 40
cd frontend
npm run test:e2e
```

Run the runtime scripts only against your own simulated deployment: they create fresh test users and place/cancel simulated orders. The race check is intended for PostgreSQL. Microphone/device playback, public HTTPS origins, the deployed backend connection, and commercial service configuration remain deployment/device checks.

Production image IDs for this bonus check:

- API: `sha256:fbfb3375aed54b256fc664980faae70ec5b015d217011e13e536144ec7899cec`
- Frontend: `sha256:f5aeb80b2c8c6c9ef4c6cef25664ea0f60ce9cffeaa719a51bc72cbdd9219ce1`
