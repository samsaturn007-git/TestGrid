# syntax=docker/dockerfile:1
# Build context: repository root (needs the workspace lockfile and the manifest schema).
# Browsers come from the Playwright image whose tag equals the npm pin (docs/VERSIONS.md:
# "the Playwright npm version and Docker image tag must be identical").
FROM node:26.13.1-bookworm-slim AS deps
ENV COREPACK_ENABLE_DOWNLOAD_PROMPT=0
RUN npm install -g corepack@0.36.0 && corepack enable pnpm
WORKDIR /repo
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY worker/package.json worker/
RUN --mount=type=cache,id=pnpm-store,target=/root/.local/share/pnpm/store \
    pnpm install --frozen-lockfile --prod --filter worker

FROM mcr.microsoft.com/playwright:v1.65.1-noble AS worker-base
# This image already ships Node v26.13.1, the repo's pin (checked 2026-11-20 with
# `node --version` in the image); the worker runs its TypeScript with Node's type stripping.
# PRD-12 T3: OS security updates published after the base image was built (Trivy; SECURITY.md).
# nodejs is held: an upgrade would move Node off the repo's pin (it went to 26.15.0 on 2026-12-10).
RUN apt-mark hold nodejs && apt-get update && apt-get upgrade -y --no-install-recommends \
 && rm -rf /var/lib/apt/lists/*
ENV NODE_ENV=production \
    PLAYWRIGHT_BROWSERS_PATH=/ms-playwright
WORKDIR /app
COPY --from=deps /repo/node_modules ./node_modules
COPY --from=deps /repo/worker/node_modules ./worker/node_modules
COPY packages/contracts/schema packages/contracts/schema
COPY worker/package.json worker/playwright.config.ts worker/
COPY worker/manifest worker/manifest
COPY worker/suites worker/suites
COPY worker/src worker/src
WORKDIR /app/worker
# Non-root: the Playwright image's own unprivileged user.
USER pwuser
CMD ["node", "src/main.ts"]

# The local worker starts Playwright with node directly (run-playwright.ts), so it ships without
# npm and npx, whose bundled tar and undici were its open findings (PRD-12 T3; SECURITY.md).
FROM worker-base AS worker
USER root
RUN rm -rf /usr/lib/node_modules/npm /usr/bin/npm /usr/bin/npx
USER pwuser

# PRD-09 (CONFLICT_REGISTER N44): the BrowserStack SDK, for the opt-in worker-cloud target
# only. Its own npm package and lockfile (worker/cloud-sdk), outside the pnpm workspace; neither
# it nor browserstack-local has an install script, and --ignore-scripts keeps it that way.
FROM node:26.13.1-bookworm-slim AS cloud-sdk
WORKDIR /sdk
COPY worker/cloud-sdk/package.json worker/cloud-sdk/package-lock.json ./
RUN --mount=type=cache,id=npm-cache,target=/root/.npm \
    npm ci --ignore-scripts --omit=dev --no-audit --no-fund

# The cloud worker keeps npx: the BrowserStack SDK starts Playwright with `npx playwright`
# (SECURITY.md exception for npm's bundled packages).
FROM worker-base AS worker-cloud
COPY worker/cloud-sdk/package.json cloud-sdk/
COPY --from=cloud-sdk /sdk/node_modules cloud-sdk/node_modules

# The default target stays the local worker, so a plain `docker build` never touches the SDK.
FROM worker
