# Cold-start oriented image (Cloud Run, min-instances=0): small, few files, and
# precompiled bytecode that Python can load without stat'ing/recompiling sources.
# Slim base: the full python image is ~1GB and made Cloud Run pull a 1.75GB image
# on every cold start.

# ---- build stage: uv + venv live here only, so uv isn't in the runtime image ----
FROM python:3.11-slim AS builder
COPY --from=ghcr.io/astral-sh/uv:latest /uv /uvx /bin/
WORKDIR /root

# Dependencies first (only pyproject/uv.lock), so this layer is cached across
# app-code changes. --no-dev drops ipykernel/ruff (~35MB, thousands of files).
# Bytecode is compiled below as unchecked-hash pycs, so skip uv's checked pycs.
COPY pyproject.toml uv.lock ./
RUN UV_COMPILE_BYTECODE=0 uv sync --frozen --no-dev

# unchecked-hash pycs: Python never stats the .py or compares mtimes on import
# and never recompiles, which saves file I/O on a cold page cache. Safe because
# the image is immutable (sources can't change after build).
COPY app app
RUN .venv/bin/python -m compileall -q -j0 --invalidation-mode unchecked-hash .venv app

# ---- runtime stage ----
FROM python:3.11-slim
WORKDIR /root
COPY --from=builder /root/.venv .venv
COPY --from=builder /root/app app

# The slim base image ships the stdlib without any .pyc, so every cold start
# would compile asyncio/typing/dataclasses/... from source (~0.7s measured).
# Precompile it once at build time as well.
RUN python -m compileall -q -j0 --invalidation-mode unchecked-hash /usr/local/lib/python3.11

# List the exact .pyc/.so files loaded at startup; app.prefetch reads them into
# the page cache in parallel at process start (cold imports are I/O bound).
RUN .venv/bin/python -m app.prefetch --write

EXPOSE 8080
# app.serve starts the prefetch, then runs uvicorn in-process (no `uv run`
# env re-check, no FastAPI CLI discovery/typer/rich imports).
CMD ["/root/.venv/bin/python", "-m", "app.serve"]
