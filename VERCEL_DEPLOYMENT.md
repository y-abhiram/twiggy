# Vercel frontend deployment

Use Vercel for the existing Next.js frontend and `render.backend.yaml` for the existing FastAPI/MCP API, simulator and PostgreSQL. This preserves the verified architecture and avoids creating an unused second frontend on Render. No hosting resources have been created by preparing these files.

## Deployment flow

```mermaid
flowchart TD
    SOURCE["Push reviewed source to y-abhiram/twiggy main"] --> BACKEND["Create backend from render.backend.yaml"]
    BACKEND --> MIGRATE["PostgreSQL, migrations, seed, API and worker"]
    MIGRATE --> API["Record assigned public HTTPS API origin"]
    API --> PROJECT["Import GitHub repository into Vercel and root frontend"]
    PROJECT --> ENV["Set NEXT_PUBLIC_API_URL to the API origin"]
    ENV --> BUILD["Build Next.js with Node 24.x and obtain Vercel origin"]
    BUILD --> CORS["Set backend PUBLIC_API_URL and exact Vercel CORS_ORIGINS"]
    CORS --> CHECK["Run public deployment and MCP checks"]
    CHECK --> LIVE["Publish verified frontend URL and backend /mcp URL"]
```

Hostnames in the diagrams are deployment outputs, not pre-existing live URLs. If origins change, update backend CORS/host settings and rebuild the frontend. The public application depends on the API and the separate worker being healthy.

## Vercel project settings

| Setting | Value |
|---|---|
| Git repository | `y-abhiram/twiggy` |
| Production branch | `main` |
| Root Directory | `frontend` |
| Framework | Next.js |
| Node.js | 24.x (also set in package.json) |
| Install | `npm ci` |
| Build | `npm run build` |
| Output Directory | Framework default |
| Public environment variable | `NEXT_PUBLIC_API_URL=https://YOUR-PUBLIC-API-HOST` |

Do not put database credentials, JWT secrets or model API keys in the Vercel frontend. Those belong to the API service. Set the real API origin before the Vercel build; changing it requires redeployment. A localhost API URL cannot provide a functional public storefront.

References: [Vercel monorepo root directories](https://vercel.com/docs/monorepos), [Node versions](https://vercel.com/docs/functions/runtimes/node-js/node-js-versions), [environment variables](https://vercel.com/docs/environment-variables).

## Backend settings

Create the Render Blueprint from `render.backend.yaml`. It defines the API, simulator worker and PostgreSQL, using the same verified Docker image source and migrations. These resources use paid plans; review the resource plan and hosting cost before creating them.

After hostnames are assigned, set:

- API `PUBLIC_API_URL` to its own public HTTPS origin.
- API `CORS_ORIGINS` to a JSON array containing the exact production Vercel origin, for example `["https://YOUR-PROJECT.vercel.app"]`.
- API `OPENAI_API_KEY` to the working server-side credential. `LLM_PROVIDER` defaults to `openai`.
- Vercel `NEXT_PUBLIC_API_URL` to that public API origin, without a trailing slash.

Keep the generated JWT secret, database reference and internal MCP URL from the blueprint. The worker must remain running for simulated delivery transitions. Add preview origins explicitly if preview deployments need API access; production access is scoped to the configured origin.

## Verify the public application

```bash
python scripts/check_deployment.py \
  --api-url https://YOUR-PUBLIC-API-HOST \
  --web-url https://YOUR-PROJECT.vercel.app

python scripts/check_providers.py \
  --base-url https://YOUR-PUBLIC-API-HOST --provider openai --suite
```

Only report a working live application after the public-origin check passes. The required external MCP endpoint remains `https://YOUR-PUBLIC-API-HOST/mcp`.
