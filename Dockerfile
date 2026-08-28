# Shakedown — telemetry bridge and static host for the phone client.
#
# Two stages because the client is a Svelte app and the server is Python: node
# builds the bundle, then the runtime image carries only Python plus the built
# assets. No audio libraries in either stage — synthesis happens on the phone.

FROM node:22-bookworm-slim AS client-build
WORKDIR /build
COPY client/package*.json ./
RUN npm ci
COPY client/ ./
RUN npm run build

FROM python:3.12-slim-bookworm
# git so the plugin manager can install and update source plugins.
RUN apt-get update && apt-get install -y --no-install-recommends git \
  && rm -rf /var/lib/apt/lists/*
# uid 1001 to avoid colliding with the base image's default user.
RUN useradd --create-home --uid 1001 shakedown
WORKDIR /app

# The package, installed properly (pip resolves the dependencies from
# pyproject), with the built client placed where the package serves it from.
COPY pyproject.toml README.md LICENSE ./
COPY shakedown/ ./shakedown/
COPY --from=client-build /build/dist ./shakedown/static/
RUN pip install --no-cache-dir .

# Settings, tuning profiles, plugins and recordings all live under /data —
# mount a volume there or they die with the container.
ENV SHAKEDOWN_DATA_DIR=/data
RUN mkdir -p /data && chown -R shakedown:shakedown /data /app
USER shakedown

# 8091 serves the UI and the WebSocket; 33740/udp is where GT7 sends telemetry.
# With network_mode: host there is no port mapping and the healthcheck must aim
# at the real port — one aimed wrong marks the container unhealthy forever
# while the app works fine.
EXPOSE 8091 33740/udp

# python -c rather than curl: this base image has neither curl nor wget.
HEALTHCHECK --interval=60s --timeout=10s --start-period=20s --retries=3 \
  CMD ["python", "-c", "import urllib.request; urllib.request.urlopen('http://127.0.0.1:8091/health', timeout=5)"]

CMD ["shakedown", "serve", "--port", "8091"]
