# Architecture Decision Records

Each ADR records one decision, the options that were rejected and why, and what the decision does **not** claim. Format: [`ADR_TEMPLATE.md`](ADR_TEMPLATE.md). Write a new ADR whenever ARCHITECTURE §12 says so; never edit an accepted ADR's decision — supersede it with a new one.

| ADR | Title | Status | Date | Verified by |
|---|---|---|---|---|
| [ADR-001](ADR-001-stack.md) | Stack: Spring Boot API, Node Playwright worker, PostgreSQL as canonical state | Accepted | 2026-11-19 | PRD-01 builds, PRD-02 Testcontainers suite |
| [ADR-002](ADR-002-phased-delivery.md) | Phased delivery: single polling worker first, then RabbitMQ with a transactional outbox | Accepted | 2026-11-19 | E2E-001 (PRD-03), Q-001…Q-009 (PRD-04) |
| [ADR-003](ADR-003-safe-execution-boundary.md) | Safe execution boundary: manifest-only suites, no client URLs or code | Accepted | 2026-11-19 | API-003 (PRD-02), SEC-001/002 (PRD-12) |
| [ADR-004](ADR-004-dispatch-ownership.md) | Dispatch and scheduling ownership: the DB dispatcher decides, the broker transports | Accepted | 2026-11-19 | Q-001, Q-002 (PRD-04), SCHED-001 (PRD-11) |
| [ADR-005](ADR-005-artifact-storage.md) | Artifact storage and retrieval: server-keyed store behind an interface, uploads under the lease, signed links | Accepted | 2026-11-23 | ART-001…003, SEC-002 seed (PRD-06) |
| [ADR-006](ADR-006-executors-and-cloud-targets.md) | Executors and cloud targets: the profile is the identity, the engine a launch detail; opt-in BrowserStack, SDK isolated | Accepted | 2026-12-01 | CLOUD-001, CLOUD-002 (PRD-09) |
| [ADR-007](ADR-007-api-authentication.md) | API authentication: bearer tokens with scopes, no cookies, no CSRF tokens | Accepted | 2026-12-10 | SEC-001 (PRD-12), CodeQL exception (PR #16) |
| [ADR-008](ADR-008-visual-regression.md) | Visual regression: the API compares captures with Playwright's colour metric, baselines are versioned rows, approval is a scoped and audited write | Accepted | 2026-12-16 | VIS-001…006 (PRD-14) |
| [ADR-009](ADR-009-failure-explainer.md) | Failure explainer: a cited, schema-checked suggestion that nothing reads to decide; mock by default, Anthropic's SDK opt-in | Proposed | 2026-12-17 | AI-001…005 (PRD-15) |

**Status values:** `Proposed` → `Accepted` → `Superseded by ADR-NNN`.
