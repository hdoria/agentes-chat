# agentes.chat image: API, WebSocket, workers and the web app in one Bun process.
# Self-hosting runs it with docker-compose.yml; agentes.chat Cloud runs the same image.

# The fonts live files use (ADR 0220): downloaded from the commits scripts/fonts/fonts.lock.json pins, each file
# checked against its SHA-256, then instanced and converted. Cached until the lock or the script changes.
FROM --platform=$BUILDPLATFORM python:3.13-slim AS fonts-build
RUN pip install --no-cache-dir --root-user-action=ignore "fonttools[woff]==4.60.1"
COPY scripts/fonts /fonts-src
RUN python -I /fonts-src/build.py /fonts-src/fonts.lock.json /fonts

# The built files alone. CI keeps this stage as an image of its own and gives it here (`fonts` in ci.yml), so its
# builds download no font until the lock, the script or these two stages change.
FROM scratch AS fonts
COPY --from=fonts-build /fonts /fonts

# What an earlier build compiled of the web app. Empty, so an image is compiled whole or from the builder's own cache; CI's
# boot check gives its own folder here (`compiled` in ci.yml), with REACT_COMPILER_CACHE.
FROM scratch AS compiled

# What the packages are installed from, alone: the installs below run again only when one of these files changes, not on
# every commit.
FROM --platform=$BUILDPLATFORM oven/bun:1.4.4 AS manifests
WORKDIR /src
COPY . .
RUN mkdir /manifests && cp --parents -r package.json bun.lock bunfig.toml patches apps/*/package.json packages/*/package.json /manifests

# The web app and the runner, built on the building machine's own processor: their files are the same for every platform.
# Emulated (an amd64 image built on an ARM machine), the React Compiler alone took 11 of the build's 17 minutes.
FROM --platform=$BUILDPLATFORM oven/bun:1.4.4 AS build
WORKDIR /app
COPY --from=manifests /manifests .
RUN bun install --frozen-lockfile
COPY . .
# The React Compiler takes most of the web build: its output stays on the machine that builds, outside the image, and the
# next build there compiles only the files that changed (apps/web/vite-compile-cache.ts).
ARG REACT_COMPILER_CACHE=/tmp/react-compiler
RUN --mount=type=cache,target=/tmp/react-compiler \
    --mount=type=bind,from=compiled,target=/compiled,rw \
    REACT_COMPILER_CACHE=$REACT_COMPILER_CACHE bun run --filter '@agenteschat/web' build \
 && bun build apps/server/runner/main.ts --target=node --banner '#!/usr/bin/env node' --outfile apps/web/dist/runner/agentes-runner.mjs

# Everything that doesn't change with each commit, for CI to keep between builds.
FROM oven/bun:1.4.4 AS base
WORKDIR /app
# The wiki sync worker uses Git's smart HTTP transport for connected repositories.
RUN apt-get update && apt-get install -y --no-install-recommends git && rm -rf /var/lib/apt/lists/*
# A named volume mounted on an empty image directory takes its owner: FILES_DIR in docker-compose.yml.
RUN install -d -o bun -g bun /data/files /data/speech
COPY --from=fonts /fonts /app/fonts

FROM base
# The build tools (Vite, drizzle-kit and the native binaries they bring) stay in the build stage, and the download
# cache goes. This install runs on the image's own platform, for its native packages.
COPY --from=manifests /manifests .
RUN bun install --frozen-lockfile --production && bun pm cache rm
COPY . .
COPY --from=build /app/apps/web/dist apps/web/dist
# The root filesystem can be read-only: the server writes only to /tmp and FILES_DIR, and the
# base image already turns off Bun's transpiler cache (BUN_RUNTIME_TRANSPILER_CACHE_PATH=0).
ENV NODE_ENV=production \
    WEB_DIR=/app/apps/web/dist \
    FONTS_DIR=/app/fonts \
    PORT=3000
USER bun
EXPOSE 3000
HEALTHCHECK --interval=15s --timeout=5s --start-period=120s \
  CMD ["bun", "-e", "fetch('http://127.0.0.1:' + (process.env.PORT || 3000) + '/api/health').then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))"]
# ENTRYPOINT, not CMD, so `docker compose run --rm agentes migrate` reaches main.ts as argv. An
# absolute path: `docker run -w /work … setup` runs it from the directory being set up.
ENTRYPOINT ["bun", "/app/apps/server/src/main.ts"]
