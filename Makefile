# TestGrid root commands (PRD-01 FR-2). Written for GNU Make 3.81 (macOS default).
SHELL := /bin/bash
.SHELLFLAGS := -eu -o pipefail -c
.DEFAULT_GOAL := help

# The repo needs JDK 21; on the reference Mac the default `java` is 26 (CLAUDE.md §3).
# Use Homebrew's openjdk@21 when it exists; elsewhere (CI, Linux) keep JAVA_HOME as set.
BREW_JDK21 := /opt/homebrew/opt/openjdk@21/libexec/openjdk.jdk/Contents/Home
ifneq ($(wildcard $(BREW_JDK21)),)
export JAVA_HOME := $(BREW_JDK21)
endif

COMPOSE := docker compose -f infra/compose/compose.yaml --env-file .env
# PRD-12 FR-5: `make up PROFILE=obs` adds the collector, Jaeger, Prometheus and Grafana, turns on
# the API's Java agent and points the worker's SDK at the collector. Plain `make up` traces nothing.
PROFILE ?=
ifeq ($(PROFILE),obs)
UP_PROFILES := --profile obs
export TESTGRID_OBS := true
export TESTGRID_OTLP_ENDPOINT := http://otel-collector:4318
endif
MVNW := cd api && ./mvnw -B -q
FIXTURE_MODE ?= PASS
FIXTURE_SEED ?= 42
# The spec support reads the worker → Playwright names (PRD-03 FR-5, CONFLICT_REGISTER N8).
export TG_FIXTURE_MODE := $(FIXTURE_MODE)
export TG_FIXTURE_SEED := $(FIXTURE_SEED)

.PHONY: demo visual-drill api-docs link-check hardening-check bench bench-setup bench-analyze test-analyze bench-quick bench-workload bench-workload-check chaos chaos-all chaos-selftest help env install up down reset logs ps check format lint typecheck test test-node test-api contracts contracts-check restart-check smoke fixture-checks modes e2e dashboard-e2e kill-check crash-check eval-failures eval-explainer stuck-runs dlq dlq-replay sigterm-check scan-canary doctor health clean

help: ## List the available commands
	@awk 'BEGIN {FS = ":.*## "} /^[a-z-]+:.*## / {printf "  \033[36m%-15s\033[0m %s\n", $$1, $$2}' $(MAKEFILE_LIST)

env:
	@test -f .env || { cp .env.example .env; echo "created .env from .env.example (fake local values)"; }
	@bash scripts/env-sync.sh

install: ## Install Node dependencies from the lockfile
	pnpm install --frozen-lockfile

up: env ## Build and start the stack and wait until healthy (PROFILE=obs adds tracing, metrics and dashboards)
	@start=$$(date +%s); \
	$(COMPOSE) $(UP_PROFILES) up -d --build --wait --wait-timeout 180; \
	echo "all services healthy in $$(( $$(date +%s) - start ))s"
	@bash scripts/health.sh

down: ## Stop the environment, obs and cloud services included (keeps the database volume)
	$(COMPOSE) --profile obs --profile cloud down --remove-orphans

reset: env ## Stop, delete volumes and start again from a clean state
	$(COMPOSE) --profile obs --profile cloud down --volumes --remove-orphans
	@$(MAKE) --no-print-directory up

logs: ## Follow service logs
	$(COMPOSE) logs -f --tail=200

ps: ## Show service status and health
	$(COMPOSE) ps

check: ## Format check, lint and typecheck (TypeScript and Java)
	pnpm format:check
	pnpm lint
	pnpm typecheck
	pnpm exec tsc -p scripts/tsconfig.json
	$(MVNW) spotless:check compile

format: ## Apply Prettier and Spotless formatting
	pnpm format
	$(MVNW) spotless:apply

test: test-node test-api test-analyze ## Unit and integration tests (no Docker needed)

test-node:
	pnpm test

test-api:
	$(MVNW) verify

contracts: ## Regenerate api/openapi.yaml (springdoc) and packages/contracts/src/api.ts (needs Docker)
	$(MVNW) test -Dtest=OpenApiSpecTest -Dtestgrid.openapi.write=true -Dsurefire.failIfNoSpecifiedTests=false
	pnpm --filter @testgrid/contracts generate

contracts-check: contracts ## Fail if the committed contract files differ from the code (PRD-02 FR-9)
	@bash scripts/contracts-check.sh

restart-check: ## Create a run, restart the api container, check it reads back unchanged (PRD-02 AC-1)
	@bash scripts/restart-check.sh

smoke: ## Health checks plus every registered suite on Chromium (FIXTURE_MODE=PASS by default)
	@bash scripts/health.sh
	pnpm --filter worker exec playwright test --project=chromium

fixture-checks: ## Browser-level fixture isolation check (AC-3)
	pnpm --filter worker exec playwright test --project=fixture-checks

modes: ## Run every fixture mode 3 times after a reset and compare results (AC-2)
	bash scripts/mode-matrix.sh

e2e: ## Submit runs through the API and check the worker's real results (PRD-03; ENGINES=chromium)
	node scripts/e2e.mjs $(or $(ENGINES),chromium)

dashboard-e2e: env ## Dashboard Playwright E2E and real-browser axe; the worker serves all engines (PRD-05 T7)
	TESTGRID_WORKER_ENGINES=chromium,firefox,webkit $(MAKE) up
	pnpm --filter web e2e

visual-drill: ## PRD-14: baseline, REPEATS matching runs, then a restyled shop shows a diff (AC-1, AC-2)
	@bash scripts/visual-drill.sh

kill-check: ## kill -9 the worker mid-run; attempt 1 ABANDONED and kept, attempt 2 runs within the bound (PRD-04 AC-4)
	@bash scripts/kill-check.sh

crash-check: ## Real worker with TG_FAULT after_complete_before_ack and after_claim (PRD-04 AC-3, AC-4)
	@bash scripts/crash-check.sh

# PRD-10 T3: a Mac that idle-sleeps mid-drill freezes the Docker VM and fails the drill for a
# reason that has nothing to do with TestGrid (seen live on 2026-12-04). On macOS the chaos runner
# holds an idle-sleep assertion for as long as it runs; elsewhere it runs as is.
KEEP_AWAKE := $(shell command -v caffeinate >/dev/null 2>&1 && echo caffeinate -i)

chaos: env ## PRD-10 chaos drills on the local stack (DRILL=d01, d01,d02 or all; REPEAT=10); needs TESTGRID_PROFILE=local
	TESTGRID_CHAOS=enabled $(COMPOSE) up -d --build --wait --wait-timeout 180
	$(KEEP_AWAKE) node chaos/src/main.ts --drill $(or $(DRILL),all) --repeat $(or $(REPEAT),10)

chaos-selftest: ## PRD-10 T4: plant one violation per invariant in a throwaway copy of the database; every check must catch its own
	node chaos/src/selftest.ts

chaos-all: ## Every chaos drill REPEAT times (default 10): PRD-10 T6
	$(MAKE) chaos DRILL=all REPEAT=$(or $(REPEAT),10)

bench-setup: ## PRD-11 FR-7: the analysis venv (bench/.venv) with the pinned matplotlib, wheels only
	python3 -m venv bench/.venv
	bench/.venv/bin/pip install --quiet --disable-pip-version-check --only-binary=:all: -r bench/requirements.txt

bench-analyze: ## PRD-11 FR-7: tables and plots from RESULTS_DIR (default: the newest bench/results/*), plus COLD_DIR if given
	bench/.venv/bin/python bench/analyze.py $(RESULTS_DIR) $(if $(COLD_DIR),--cold $(COLD_DIR))

test-analyze: ## PRD-11: bench/analyze.py's statistics (standard library only)
	python3 -m unittest bench/test_analyze.py

bench-workload: ## PRD-11 FR-5: regenerate the synthetic suites and workload from SEED (default 42); rebuild the stack after
	node bench/src/workload.ts --seed $(or $(SEED),42)

bench-workload-check: ## PRD-11 N55: the committed synthetic files regenerate byte for byte from SEED (default 42)
	node bench/src/workload.ts --seed $(or $(SEED),42) --check

bench: env ## PRD-11 FR-6: every experiment, 5 matched trials per cell, on the local stack (hours; BENCH_ARGS for more); needs TESTGRID_PROFILE=local
	$(COMPOSE) up -d --build --wait --wait-timeout 180
	$(KEEP_AWAKE) node bench/src/run.ts --seed $(or $(SEED),42) $(BENCH_ARGS)

bench-quick: env ## PRD-11 T5: one trial of cap 2 heavy-tailed and the 3-shard cells, to check the runner (about 10 minutes)
	$(COMPOSE) up -d --build --wait --wait-timeout 180
	$(KEEP_AWAKE) node bench/src/run.ts --seed $(or $(SEED),42) --quick $(BENCH_ARGS)

demo: env ## PRD-13 FR-2: the reviewer path. Workers on all three engines, then pass, product defect, flaky and worker-kill scenarios, with the URLs to open (PROFILE=obs adds Jaeger and Grafana)
	@profile="$(PROFILE)"; \
	if [ -z "$$profile" ] && [ -n "$$($(COMPOSE) --profile obs ps -q --status running jaeger 2>/dev/null)" ]; then \
	  profile=obs; echo "demo: the obs profile is running; keeping it"; \
	fi; \
	TESTGRID_WORKER_ENGINES=chromium,firefox,webkit $(MAKE) --no-print-directory up PROFILE=$$profile
	$(KEEP_AWAKE) node scripts/demo.ts $(if $(ONLY),--only $(ONLY))

REDOCLY := redocly/cli@sha256:8c134ba0428d68b3573b9b7d2637902718988f700b62e5f4638cef5049bdf196

api-docs: ## PRD-13 FR-5: render api/openapi.yaml to docs/api/index.html (Redoc, pinned image, no network)
	docker run --rm --network none --user "$$(id -u):$$(id -g)" -e HOME=/tmp \
	  -v "$(CURDIR)/api/openapi.yaml:/spec/openapi.yaml:ro" -v "$(CURDIR)/docs/api:/out" \
	  $(REDOCLY) build-docs /spec/openapi.yaml -o /out/index.html

link-check: ## PRD-13 AC-2: every local link in the reviewer docs resolves (lychee, offline); ONLINE=1 adds external links
	@bash scripts/link-check.sh $(if $(ONLINE),--online)

eval-failures: ## Failure classifier vs labelled scenarios; needs a clean stack (make reset, then make up). PRD-07 FR-8
	node scripts/eval-failures.ts $(EVAL_ARGS)

eval-explainer: ## PRD-15 FR-6: the explainer vs a fresh eval-failures dataset (make reset, make up first; writes docs/evidence/data/prd-15)
	node scripts/eval-failures.ts --out docs/evidence/data/prd-15 $(EVAL_ARGS)
	node scripts/eval-explainer.ts --labels docs/evidence/data/prd-15

stuck-runs: ## Targets that should have moved but did not (I8; docs/RUNBOOK.md §3). Read-only
	@bash scripts/stuck-runs.sh

dlq: ## List the dead-letter queue with each target's database state (docs/RUNBOOK.md §4)
	@bash scripts/dlq.sh list

dlq-replay: ## Put every dead letter back on its engine queue; the claim fences stale ones
	@bash scripts/dlq.sh replay

sigterm-check: ## SIGTERM the worker mid-run; grace period, then INFRA_ERROR/WORKER_SHUTDOWN (PRD-03 FR-6)
	@bash scripts/sigterm-check.sh

scan-canary: env ## Canary secret in worker, API and page; scan everything stored or served for it (PRD-06 AC-4)
	@bash scripts/scan-canary.sh

gate-scenarios: ## PRD-08 T7: pass, fail, infra, bad token, bad suite, quarantined (needs make up and TESTGRID_TOKEN)
	@bash scripts/gate-scenarios.sh

hardening-check: ## docker inspect every running container: non-root, no caps, read-only, limits, rotated logs, no socket (PRD-12 AC-3)
	@bash scripts/hardening-check.sh

workflow-audit: ## Audit workflow permissions, triggers and action pins (PRD-08 AC-5)
	@bash scripts/workflow-audit.sh

doctor: ## Check the local toolchain against docs/VERSIONS.md
	@bash scripts/doctor.sh

health: ## curl every service health endpoint
	@bash scripts/health.sh

clean: ## Remove build output and test reports
	rm -rf demo-shop/dist web/dist worker/test-results worker/playwright-report api/target
