FROM python:3.12-slim AS runtime
COPY --from=ghcr.io/astral-sh/uv:0.9.21 /uv /usr/local/bin/uv
WORKDIR /app/backend
COPY backend/pyproject.toml backend/uv.lock ./
RUN uv sync --frozen --no-dev --no-install-project
ENV PATH="/app/backend/.venv/bin:$PATH"
COPY backend/ ./
COPY data/ /app/data/

# Vercel builds this named stage; its image owns the HTTP command and port.
FROM runtime AS vercel
ENV PORT=80 ENVIRONMENT=production
EXPOSE 80
CMD ["sh", "-c", "exec /app/backend/.venv/bin/python -m uvicorn app.bootstrap:app --app-dir /app/backend --host 0.0.0.0 --port ${PORT:-80}"]

# Preserve the original default image for local Compose and the Render alternative.
FROM runtime AS standard
EXPOSE 8000
CMD ["sh", "-c", "alembic upgrade head && python -m app.seed && uvicorn app.main:app --host 0.0.0.0 --port 8000"]
