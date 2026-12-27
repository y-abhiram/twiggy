# Provider fallback verification — 27 December 2026

The selected provider is the first choice. With `LLM_FALLBACK_ENABLED=true`, unavailable or rate-limited providers can fall back to remaining configured providers in OpenAI / Gemini / Groq order, at most once per provider. This is automatic planning fallback before any commerce execution. Checkout still requires a human confirmation; routine shopping and approval turns make no provider requests.

## Verification

- **103 backend tests passed**, including all three preferred-provider choices, bounded all-provider failure, cooldown skipping, credential rotation, request/global opt-out, missing keys, invalid plans, per-provider cost accounting, HTTP-date Retry-After, unavailable backups and cancellation.
- A real-commerce transaction integration test confirms primary 429 → backup plan → exactly one preview → no order before yes → one order after yes, with zero additional model requests during approval. Provider responses and MCP transport are controlled test doubles in this integration test; commerce transactions and persisted conversations are real.
- **17 production browser journeys passed** through a local same-origin gateway. The new controlled SSE scenario verifies that the actual backup is visible and the preferred dropdown does not change. Existing checkout, two-user sharing, diet/profile, voice, Hinglish, tracking and reconnect journeys also pass.
- **Six storage tests**, strict TypeScript, native Next.js production build, production Docker builds, Ruff and whitespace checks passed.
- Actual HTTP MCP deployment-contract verification passed with the production stack: eight typed tools, bearer auth, ownership, confirmation, retry, checkout, cancellation, compiled API-origin metadata and optimized images. See [fallback-local-check.json](fallback-local-check.json).

Unit tests explicitly remove local cloud credentials and reset cooldowns. The production verification stack has no cloud provider keys. Rate-limit/unavailable responses are simulated for repeatability; **this does not establish live failover with the keys entered in Vercel**. No real provider limit was deliberately exhausted. Existing live GPT evidence remains a separate earlier artifact.

## Behavior and limits

- SDK retries are disabled; a request tries at most three configured providers sequentially.
- HTTP 429 handles rate/quota exhaustion. HTTP 400/401/403/404 can mark credentials/model unavailable and try the next configured provider. The later live-fix release also allows HTTP 5xx and SDK connection/time-out errors to activate backups. Malformed plans and commerce operations are not retried across providers.
- Missing keys and active cooldowns make no network request. Cooldown identity includes provider, model and an unexported credential fingerprint. Cooldowns are per process, not a shared global admission limiter.
- Retry-After accepts numeric seconds or an HTTP date. Default cooldown is 60 seconds; supported delays are bounded from one second to one day.
- Live SSE emits `provider_fallback` and `provider_selected`. The actual-provider notice is saved with the assistant message and restored in conversation history.
- `done` includes requested/actual provider, attempt statuses, total requests and per-attempt usage. Costs use the actual provider's configured rates. Unknown failed-request costs remain null; `known_cost_usd` is separate. Failed model calls are never labelled free.
- A backup needs its own valid key, compatible model access and quota. It may consume paid quota. New defaults are Gemini `gemini-3.1-flash-lite` and Groq `openai/gpt-oss-20b`, documented as available models; live account verification remains required.

## Deploy

Add actual `GEMINI_API_KEY` and `GROQ_API_KEY` values to Vercel Production settings, alongside the OpenAI key. Set `LLM_FALLBACK_ENABLED=true`, keep the desired `LLM_PROVIDER`, and redeploy. Update older imported model overrides if necessary. Follow [VERCEL_DEPLOYMENT.md](../VERCEL_DEPLOYMENT.md).

Diagnostics explicitly disable fallback so another provider cannot masquerade as the provider being checked:

```bash
python scripts/check_providers.py --base-url https://YOUR-APP.vercel.app --provider gemini --suite
python scripts/check_providers.py --base-url https://YOUR-APP.vercel.app --provider groq --suite
```

Each suite makes live model requests and consumes that provider's quota. Use only your own deployment. Documentation: [Groq rate limits](https://console.groq.com/docs/rate-limits), [OpenAI errors](https://developers.openai.com/api/docs/guides/error-codes), [Gemini compatibility](https://ai.google.dev/gemini-api/docs/openai), [Gemini model](https://ai.google.dev/gemini-api/docs/models/gemini-3.1-flash-lite), [Groq models](https://console.groq.com/docs/models).
