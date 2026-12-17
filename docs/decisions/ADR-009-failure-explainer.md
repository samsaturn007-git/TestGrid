# ADR-009: Failure explainer: a cited, schema-checked suggestion that nothing reads to decide

**Date:** 2026-12-17 | **Status:** Proposed (PRD-15; accepted at the developer's sign-off)

## Context

PRD-15 is optional. It adds an AI summary of a failure group that must cite its evidence, can be turned off, runs offline with a mock, has a capped cost, and can never change a status, category or gate outcome. PRD-07's deterministic classifier stays the ground truth.

These constraints come from the rest of TestGrid:

- Failure text comes from the system under test. Error messages and logs can hold secrets that Playwright echoed, and they are attacker-influenced input, so prompt injection must be assumed.
- The database is the source of truth. Labels change only through the audited override (PRD-07 FR-3); the gate reads only test evidence (PRD-08).
- No paid resources and no third-party data flow without an explicit opt-in (AGENTS rule 10, ADR-006's pattern for BrowserStack).
- Versions are verified, not remembered.

## Options considered

- **A. Call the provider's HTTP API by hand (`java.net.http`).** This needs no new dependency, but we would own the request and response shapes, retries, error mapping and every API change. Anthropic's guidance for a Java project is its official SDK.
- **B. Anthropic's official Java SDK (`com.anthropic:anthropic-java` 3.24.0) behind an `Explainer` interface.** Typed request building, structured output (`output_config.format`), typed errors and refusal fallbacks. It adds OkHttp, Kotlin's stdlib and a Jackson 2 runtime beside Jackson 3, all resolved through the Boot BOM.
- **C. Run the explainer in the worker or the web app.** The evidence, the redactor, the caps and the audit live in the API. Running it anywhere else would copy the data out first.

## Decision

**Option B, inside the API**, in its own package (`dev.testgrid.api.explainer`), as a leaf that no other code imports.

- **Interface** (`Explainer`): `MockExplainer` and `AnthropicExplainer`. `testgrid.explainer.provider` is `mock` (the default: offline and deterministic), `anthropic` or `off`. With `anthropic` and no `ANTHROPIC_API_KEY`, the explainer is *unavailable*: startup still succeeds and nothing else changes (AC-1).
- **Consent** (FR-1): the project row in `explainer_settings` is off by default. Turning it on or off needs the `admin` scope and a reason, and writes an `EXPLAINER_SETTINGS_CHANGED` audit row. The dashboard's settings page says what is sent, what is never sent, where it goes and the caps.
- **Evidence** (FR-2, FR-3): `EvidencePack` builds JSON from source ids: `G1` (normalised message and counted facts), `O1…O5` (one failure per case, engine and status, its message cut to 1,000 characters) and `L1…L2` (the last 40 lines of up to two logs). Each text goes through the PRD-06 `Redactor` again. The serialised JSON is at most `max-evidence-bytes` (8,192). The byte count is exact: the pack is re-serialised after each source, and the last source that doesn't fit is cut down to fit or dropped. Screenshots and traces are never read, and their ids are not sent. **The rule's label and explanation are not sent**, so the suggestion is a second opinion and agreement with the rule means something. The exact JSON sent and its sha256 are stored with the answer.
- **Prompt** (`ex_v1`): instructions go in the system prompt, the evidence in the user turn between `<evidence>` tags, labelled as untrusted data. That is only the first layer against prompt injection. The other layers don't depend on the model obeying.
- **Response** (FR-3): exactly `summary` (1–600), `suspectedCategory` (a `FailureCategory`), `citations` (1–8 distinct source ids, **each one sent**), `confidence` (0–1) and `uncertainty` (1–300). PRD-15 names the first four; `uncertainty` is the user story's "uncertainty note". The provider is asked for this JSON schema, and `ExplanationValidator` checks every answer, the mock's included. An answer with an unknown field, a citation that wasn't sent, a link (`scheme://`, `www.`, markdown or HTML link) or a control character is `DISCARDED`. Its text is never stored or shown; only our own reason is (AC-4). Accepted text is redacted again.
- **Never decides** (AC-3, AI-001): explanations live in `failure_explanations`, an immutable table that nothing else reads. No other table references it, and the explainer writes only its own four tables plus one audit row for consent. `ExplainerIsolationTest` checks this at the source level, and the API tests check it at the data level: they compare digests of every core table, and the quality evaluations, before and after a well-formed answer that disagrees with the rule. The only way to change a category is still the human override, with a reason.
- **Cost** (FR-4): a daily request cap (20) and cost cap ($1.00) per project and UTC day, on the database clock. Before the call, one conditional upsert on `explainer_usage` reserves the request's worst case: every prompt byte as a token, the full output allowance, and twice that when a refusal fallback could run it again. Afterwards the reservation is settled to the measured cost. Costs are estimated at ceiling prices ($5 / $25 per million tokens; Claude Opus 5.5 lists at $4 / $20), so a fallback model isn't under-counted. A cap reached is `429 rate-limited` with `Retry-After` until the next UTC day. Each call has a timeout (30 s), at most 2,048 output tokens, effort `low` and **no retries**.
- **Provider settings**: model `claude-opus-5-5` (configurable), structured output, and server-side refusal fallbacks on (`fallbacks: "default"`). A refusal that still ends the turn, a cut-off answer, a timeout or an HTTP error is `FAILED`. Only our own wording and the HTTP status are kept, never the provider's text. The SDK client is built with the key passed explicitly and a fixed base URL; it never calls `fromEnv()`, so CLI profiles and other host credentials are never picked up. The loopback test confirms the configured key is the credential sent (as `Authorization: Bearer`).

## Consequences

- With the default `mock` provider, the feature works fully offline. Its agreement with the PRD-07 labels measures the pipeline (evidence, schema, citations), **not** a language model. No live model run is recorded until someone opts in with their own key and budget.
- A well-formed but wrong suggestion is still possible: the citation check proves the answer points at real evidence, not that it reads it correctly. The UI therefore puts the notice on every answer, keeps the deterministic label beside it, and links every citation to the failure, log lines and artifacts it names.
- Selecting `anthropic` sends redacted test failure text to a third party. The redactor is pattern-based (headers, bearer tokens, JWTs, opaque strings of 40+ characters, this process's own secrets) and can miss a secret in an unusual shape; ANTHROPIC is for projects whose test output may leave the network.
- The SDK adds roughly 10 MB of dependencies (OkHttp, Okio, Kotlin stdlib and reflect, Jackson 2 runtime modules, victools JSON schema). The Trivy and dependency-audit gates cover them like the rest.
- Not claimed: novelty (BrowserStack and others ship AI failure analysis), root-cause accuracy, or any judgement beyond a cited suggestion.
