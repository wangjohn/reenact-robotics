FROM python:3.13-slim

# git fetches the arm model; the GL libraries let MuJoCo render pictures without a display.
RUN apt-get update && apt-get install -y --no-install-recommends git libegl1 libgl1 libosmesa6 \
    && rm -rf /var/lib/apt/lists/*
COPY --from=ghcr.io/astral-sh/uv:latest /uv /usr/local/bin/uv

WORKDIR /app/backend
COPY backend/pyproject.toml backend/uv.lock ./
RUN uv sync --frozen --no-dev --no-install-project
COPY backend/ ./
COPY examples/ /app/examples/
COPY public/look/ /app/public/look/
RUN uv sync --frozen --no-dev && ./scripts/fetch_models.sh

ENV MUJOCO_GL=egl REENACT_DATA_DIR=/data
VOLUME /data
EXPOSE 8000
# --no-sync: everything is installed above, so starting must not need the network.
CMD ["uv", "run", "--no-dev", "--no-sync", "uvicorn", "reenact.api:app", "--host", "0.0.0.0", "--port", "8000"]
