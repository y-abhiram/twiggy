# Public deployment verification — 27 December 2026

Target: https://twiggyy.vercel.app/ . Code release: `a1245ed` (following startup release `b41b7db` and exact-domain release `89413e5`).

## Fixed failures

- API container startup is explicit, with a named Vercel Docker stage and sanitized startup health diagnostics.
- Browser CORS and MCP Host checks recognize exact server-provided Vercel project/deployment origins alongside configured origins. Arbitrary origins remain rejected.
- Storefront photos use their existing static URLs for the unified Services deployment; the optimizer route that returned 404 is bypassed.
- Voice dictation displays interim recognition and persistent permission, microphone, silence, language and speech-service connection errors. Recognized words remain an editable draft before sending.
- The agent avoids menus whose optimistic ranking cannot beat an inspected choice. The same 40-intent suite retains 35 strict passes and zero observed constraint violations while reducing average MCP calls from 6.925 to 3.7. The five catalogue gaps are unchanged.
- Wrapped provider errors retain safe error codes. HTTP 5xx and SDK connection/time-out failures can activate bounded backups, and pasted API keys have surrounding whitespace trimmed.

## Verification

- **115 backend tests passed**; Ruff, TypeScript and **six storage tests** passed locally.
- Actual public health, database access, exact-domain CORS, fresh evaluation users for all diets, bearer authentication, compiled same-origin configuration and food images passed. Real HTTP MCP completed all eight typed tools, mandatory confirmation, idempotent retry, ownership isolation, order tracking and cancellation. See [contract report](live-deployment-check.json).
- The public browser suite completed **21/22** journeys on the first long-timeout run. Its remaining high-value checkout timing failure then passed in a targeted repeat (32.3 seconds): first yes did not order, second approval placed exactly one order and opened tracking. Earlier short-timeout runs are not counted as passes. These are multiple runs, not a claim that one complete public suite passed 22/22.
- Public journeys exercised photos, guest checkout, saved profile, signup/login, favorites, shared carts, personal-cart replacement, Genie, order updates and controlled voice/fallback fixtures. Speech recognition events are simulated: **physical microphone capture and device speech playback are not verified**.
- The updated public request “vegetarian dinner under 800” received a preview using **five MCP calls, zero model requests and zero model cost**. Client elapsed time was **27.87 seconds** during concurrent deployment checks; this is evidence of correctness and fewer calls, not a production latency guarantee. See [performance report](live-genie-performance.json).
- Separate actual provider probes: **OpenAI GPT-4.1 mini succeeded**, including preview, human approval, simulated placement and cancellation. **Groq returned HTTP 401 AuthenticationError**. **Gemini returned HTTP 400 BadRequestError**. A configured key flag alone does not establish valid credentials, model access or quota. See [provider report](live-provider-check.json). Raw provider response bodies and secrets are not published. The current Gemini response is not specific enough to distinguish key, model or request compatibility from this report.

- A live **Groq → OpenAI** fallback completed the typed plan and cart preview, emitted the actual provider, and waited for approval without creating an order. See [fallback report](live-fallback-check.json). This demonstrates real unavailable-provider fallback; rate-limit branches also have automated controlled coverage, without deliberately exhausting a real account's quota.
- Three public shared-cart edit/freeze races passed, with matching frozen quantities, real MCP checkout/idempotent retry, host ownership and cancellation.
- GitHub CI for `a1245ed` completed successfully, including backend regression, production frontend build, deployment contract and **22/22 browser tests** in the CI environment.

## Remaining account/device setup

Correct the Groq credential and Gemini key/model settings in server-side Vercel Production variables and redeploy. Keep a working OpenAI key for backup. Browser voice requires microphone permission, a functioning input device and access to the browser speech service; automated tests cannot prove those on the customer's device.

Tracking and checkout are simulated challenge commerce; there is no payment charge, restaurant dispatch integration or real courier GPS. No new hosting subscription was created.
