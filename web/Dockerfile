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
COPY web/ web/
RUN pnpm --filter web build

FROM nginxinc/nginx-unprivileged:1.30.6-alpine3.24
# PRD-12: a template; the image's entrypoint renders it into /etc/nginx/conf.d with the token.
COPY web/nginx.conf.template /etc/nginx/templates/default.conf.template
COPY --from=build /repo/web/dist /usr/share/nginx/html
EXPOSE 8080
