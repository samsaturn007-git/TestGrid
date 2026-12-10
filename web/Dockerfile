# syntax=docker/dockerfile:1
# Build context: repository root (needs the workspace lockfile).
FROM node:26.13.1-bookworm-slim AS build
ENV COREPACK_ENABLE_DOWNLOAD_PROMPT=0
RUN npm install -g corepack@0.36.0 && corepack enable pnpm
WORKDIR /repo
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY web/package.json web/
COPY packages/contracts/package.json packages/contracts/
RUN --mount=type=cache,id=pnpm-store,target=/root/.local/share/pnpm/store \
    pnpm install --frozen-lockfile --filter web...
COPY tsconfig.base.json ./
# The Signal tokens and the generated API types are read from their one source (PRD-05 FR-1).
COPY docs/design/tokens.css docs/design/tokens.json docs/design/
COPY packages/contracts/ packages/contracts/
# PRD-11 FR-8: the benchmark page is computed from the committed raw CSV.
COPY bench/results/2026-12-09/runs.csv bench/results/2026-12-09/
# PRD-12 FR-8: the demo's recording. The client imports it only inside the build-time demo check,
# so this dashboard build resolves it and leaves it out of the bundle.
COPY demo-data/ demo-data/
COPY web/ web/
RUN pnpm --filter web build

# PRD-12 T3: nginx 1.31 mainline; 1.30.6 had critical CVEs and no fixed 1.30 image existed on
# 2026-12-10. The OS packages are upgraded at build time (Trivy; SECURITY.md).
FROM nginxinc/nginx-unprivileged:1.31.7-alpine3.24
USER root
RUN apk upgrade --no-cache
# PRD-12: a template; the image's entrypoint renders it into /etc/nginx/conf.d with the token.
COPY web/nginx.conf.template /etc/nginx/templates/default.conf.template
COPY --from=build /repo/web/dist /usr/share/nginx/html
EXPOSE 8080
# The base image already runs as nginx (uid 101); stated here so scanners and readers see it.
USER 101
