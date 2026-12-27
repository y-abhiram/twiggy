# API startup verification — 27 December 2026

The live site continued returning `FUNCTION_INVOCATION_FAILED` for API routes while its frontend and direct photographs worked. The public error did not identify the cause, and authenticated Vercel logs were unavailable. This change aligns the container's declared port/start command and adds safe application-level startup diagnostics. It does not claim the original cloud failure has been diagnosed or fixed before deployment.

## Change

- `backend/Dockerfile#vercel` explicitly exposes port 80, defaults to production and owns its HTTP startup command, with an absolute interpreter path and app directory. The API service no longer depends on a Vercel command override.
- `#runtime` is used for the daemon with its existing worker command. The final standard stage preserves local/Render default behavior on port 8000.
- `app.bootstrap` delegates to the original app when initialization succeeds. On a configuration/import failure it responds with HTTP 503 and generic customer text. Only `/api/health` adds a code and setting names; no raw exception, secret or database URL is published. No private action can succeed through this fallback.
- Production requires PostgreSQL and Vercel requires production mode, preventing accidental local SQLite/development configuration.

## Checks

- **107 backend tests passed**; Ruff passed.
- Current Vercel JSON instance validates against the published schema, including named Docker stages.
- Actual `#vercel` production image built.
- Actual bad-config container: malformed CORS produced HTTP 503 with `CONFIGURATION_INVALID` and `CORS_ORIGINS`, while the HTTP process remained available for diagnosis.
- Actual healthy container: fresh PostgreSQL migration/seed, HTTP 200 health and all eight MCP tools through authenticated search/menu/cart/preview/place/retry/isolation/track/cancel passed.

The next check is the public `/api/health` response after this revision deploys. A safe configuration diagnostic enables correction of the named setting. A continued platform invocation failure still needs the private runtime exception. No cloud secrets or dashboard settings were changed by preparing this revision.

## First live result and origin correction

Revision `b41b7db` restored the live API: `/api/health`, `/api/providers`, catalogue and time-based suggestions returned HTTP 200 on `https://twiggyy.vercel.app`. Eight concurrent checkout requests produced one order, and the actual worker pushed ACCEPTED through SSE. This confirms the port/startup packaging change addressed the opaque invocation failure.

The public contract check then exposed stale manual origin settings: browser preflight failed and external MCP requests received HTTP 421. The next correction derives exact allowed production/deployment origins from trusted Vercel system variables; it does not trust request Host/Origin values or permit wildcard domains. It passed **109 backend tests** plus an actual production-container check with deliberately stale manual settings: the production-domain preflight/MCP client succeeded and an unrelated origin was rejected. The public contract is rerun after this correction deploys.
