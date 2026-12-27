# Production deployment verification — 27 December 2026

**Latest bonus revision:** 85 backend tests and 15 production-container browser journeys pass. Voice, Hinglish, shared carts and time/weather suggestions are covered in [BONUS_VERIFICATION.md](BONUS_VERIFICATION.md); the checks below document the earlier core release.

**Ready for deployment with the verified OpenAI selection.** Production checks passed. Cloud deployment and public HTTPS verification remain pending.

## Actual production containers

The images built successfully from the project Dockerfiles:

| Image | Verified image ID |
|---|---|
| `twiggy-api:submission` | `sha256:e889c71aca3389e313382eb2584b97a9de528f0f198abdf59597d583155e343c` |
| `twiggy-web:submission` | `sha256:78a1f4e5031aaf11c9883d6e7f8b2edbe3084ae038665542862dab1bb520d00a` |
| `twiggy-web:verification` | `sha256:7ea553e6157eb1d170a87ad67f7d647a7607953a4a18e0838bb687c14e3422e0` |

The frontend verification image differs only in its build-time API origin (`http://localhost:8001`). The regular image uses `http://localhost:8000`; set the real HTTPS API origin before a production build.

A separate four-service Compose project ran PostgreSQL 17, the production API, durable simulator and standalone Next.js frontend. It used a new database/volume, production environment, the actual Alembic chain and no host database port. Container runtime versions were Python **3.12.16** and Node **24.24.0**. The native Conda/Node production build was checked separately.

| Check | Observed result |
|---|---|
| Docker builds | Both completed successfully |
| Fresh PostgreSQL migrations | Passed; Alembic check found no pending operations |
| Seed | Exactly 120 restaurants and 3,000 dishes |
| Customer browser suite | 9/9 passed against the container API/frontend |
| Official SDK and actual MCP Inspector CLI | All eight typed tools completed the authenticated flow |
| Concurrent checkout | Eight simultaneous requests returned one order ID |
| Worker and authenticated SSE | ACCEPTED received from the simulator |
| Frontend assets and compiled API origin | Passed |
| Image optimization/cache permissions | HTTP 200 image, 77,916 bytes, running as node user |
| CORS and bearer auth | Passed |
| Fresh evaluation profiles | All four diets preserved; repeated calls created distinct users |
| Backend regression suite | 61 passed |
| Browser-storage suite | Six passed |
| TypeScript / Python lint / frozen dependency lock | Passed |
| Render blueprint / local Compose schema | Validated |

## Live model checks

[provider-openai-container.json](provider-openai-container.json) records **4/4 passing real GPT-4.1 mini scenarios**:

1. Delegated vegetarian supper with a written-number total budget.
2. Jain supper with gluten exclusion and maximum spice level two.
3. Hinglish ordering with a ₹350 hard cap and peanut exclusion.
4. Two vegetarian portions under one ₹700 combined cap.

Each scenario made **one real provider call**, used actual authenticated MCP for commerce, displayed a valid cart preview and created no order before explicit yes. The scripted approval then placed one order with zero further provider calls. The simulated order was cancelled afterward. Estimated token cost for the four scenarios was **$0.001278** at configured token rates.

The all-provider probe is preserved in [provider-verification.json](provider-verification.json). OpenAI works. Current Groq/Gemini credentials are rejected (Groq: HTTP 401 `invalid_api_key`; Gemini: HTTP 400 `INVALID_ARGUMENT`). The native Gemini model-list endpoint also independently reported an invalid API key. Their integration options remain available, but those credentials must be replaced before using them. The deployment blueprint defaults to OpenAI.

## Supplied-intent evaluation

The production container completed all **40 supplied intents**: **35 passed**, **zero observed constraint violations**, **6.925 average MCP calls**, **282.9 ms average latency**, **zero model requests**, **$0 model cost**. These are hybrid application results, distinct from the four live model holdouts.

The five strict inventory-related failures remain in the denominator and in [eval-results.json](eval-results.json). No source inventory or expected outcome was modified. See [eval-inventory-audit.json](eval-inventory-audit.json).

## Repeat after deployment

With the local Conda base activated:

```bash
# No provider requests; creates fresh evaluation users and cancels a simulated MCP order.
python scripts/check_deployment.py \
  --api-url https://YOUR-API-HOST \
  --web-url https://YOUR-FRONTEND-HOST

# Four actual provider calls, plus local approval/cancellation checks.
python scripts/check_providers.py \
  --base-url https://YOUR-API-HOST --provider openai --suite

python scripts/eval.py --base-url https://YOUR-API-HOST --limit 40
```

Keep `EVAL_ENABLED=true` for these checks/grading. The deployment gate requires HTTPS for non-local origins. Live cloud URLs, platform TLS/proxy behavior and public-client connectivity can only be checked after deployment; they are not claimed as already verified.

The Render blueprint uses paid plans and has automatic deployments disabled. Supply the assigned API/frontend origins, the working OpenAI key, and review hosting cost before creating resources. Full instructions are in [SUBMISSION.md](../SUBMISSION.md).

The local legacy Compose 1.29 CLI hit `ContainerConfig` when recreating the stateless verification frontend after its image changed. Removing only that test frontend container and creating it fresh resolved the issue; the database was preserved. Use the maintained `docker compose` CLI for self-hosted updates ([Docker guidance](https://docs.docker.com/retired/#docker-compose-v1-replaced-by-compose-v2)). Render does not use this local CLI. No global Docker installation was changed.
