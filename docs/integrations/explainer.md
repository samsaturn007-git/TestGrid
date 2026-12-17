# Failure explainer (optional, PRD-15): privacy and threat review, and how to use it

The explainer adds an **AI-generated suggestion** about one failure group. The suggestion cites the evidence it used. It is off by default. It never changes a test status, a failure category or a quality gate. Design decisions are in [ADR-009](../decisions/ADR-009-failure-explainer.md); endpoints and tables are in contracts §3, §4 and §6.

## 1. What leaves the server

| Provider (`TESTGRID_EXPLAINER_PROVIDER`) | Where the evidence goes |
|---|---|
| `mock` (default) | Nowhere. A deterministic keyword heuristic inside the API. |
| `anthropic` | Anthropic's Messages API (`https://api.anthropic.com`), model `TESTGRID_EXPLAINER_MODEL` (default `claude-opus-5-5`), authenticated with `ANTHROPIC_API_KEY` from the environment. |
| `off` | Nowhere; the feature is unavailable. |

**Sent** for one request, after redaction, as JSON of at most 8,192 bytes:

- `G1`: the group's normalised message (≤ 600 characters) and its counted facts: error class, occurrences, attempts, runs, engines, retry passes, statuses seen, and cases that case health labels flaky.
- `O1…O5`: up to five failures (one per case, engine and status, newest first): run id, attempt id, suite, case, engine, status, attempt number and the error message (≤ 1,000 characters).
- `L1…L2`: the last 40 non-blank lines (each ≤ 300 characters) of up to two attempt logs, with their line numbers and the log artifact's id.

**Never sent:**

- Screenshots, traces or any artifact bytes other than log text, and the ids of screenshots and traces.
- The rule's category, rule id or explanation.
- Other groups, run history, environment values, tokens or keys.

**Redaction** is the PRD-06 `Redactor`, applied again to every text: `Authorization` / `Cookie` headers, bearer tokens, JWTs, opaque strings of 40 or more characters, and the API process's own secret-named environment values (`*_TOKEN`, `*_KEY`, `*_SECRET`, `*_PASSWORD`, which include `ANTHROPIC_API_KEY`). Logs were already redacted by the worker on upload. Accepted answers are redacted once more before they are stored.

**Kept:** each request's exact evidence JSON and its sha256, the outcome, the accepted text, token counts, the estimated cost, the latency and who asked, in `failure_explanations`. The rows are immutable and there is no retention job yet, like visual comparisons. A discarded answer's text is never kept.

## 2. Threat review

| Threat | Path | Mitigation | Test |
|---|---|---|---|
| Secret leaves the network | A Playwright message or log echoes a header, token or key | Two redaction passes; size caps; no artifact bytes other than log tails; the key itself is masked like any secret-named variable | `EvidencePackTest`, `LogTailTest`, `ExplainerProviderApiTest.ac2…` (captures the real outgoing request) |
| Prompt injection | A log line or message tells the model to ignore its instructions, cite something, link a "fix" or flip the category | Evidence labelled as untrusted data; strict schema; citations must be sent ids; links refused; unknown fields refused; **nothing reads the answer to decide** | `ExplainerEvaluationTest` (injection fixture, four hostile replies), `ExplanationValidatorTest`, `ExplainerProviderApiTest.ai001…` |
| AI text changes an outcome | An answer feeds the category, run status or gate | Leaf package; own immutable table; no foreign key or reader elsewhere; the override stays the only way to relabel | `ExplainerIsolationTest`, both API tests' AI-001 table digests (AI-001) |
| Phishing through the UI | A suggestion with a link or markup | Links discarded server-side; React renders text, never HTML | `ExplanationValidatorTest.linksAreRefusedWhereverTheyAppear` |
| Runaway cost | Repeated clicks, a loop, a slow provider | Daily request and cost caps reserved atomically before the call; timeout; no retries; max output tokens; `runs:write` to ask | `ExplainerApiTest.fr4…`, `ExplainerProviderApiTest.provider…` |
| Silent opt-in | Data sent without the owner's decision | Off per project by default; `admin` scope plus a reason; audited; settings page lists what is sent | `ExplainerApiTest.ac1…`, `fr1…` |
| Host credentials picked up | The SDK finds a CLI login or another credential on the host | Client built with the configured key only (no `fromEnv()`); without a key there is no client | `ExplainerConfigTest`, loopback check that the configured key is the credential sent |
| Overclaiming | Reports present mock agreement as model accuracy | Evaluation labels the mock as a heuristic; no live-model numbers without a recorded live run | `docs/evidence/PRD-15.md` |

Residual risks:

- The redactor is pattern-based and can miss a secret in an unusual shape.
- A well-formed, cited answer can still be wrong.
- With `anthropic`, the provider's own data retention applies.

## 3. Using it

```bash
# Local, offline: the default provider is mock. Turn it on for the local project (admin token from .env):
curl -sS -X PUT http://127.0.0.1:8080/api/v1/projects/00000000-0000-4000-8000-000000000001/explainer \
  -H "Authorization: Bearer $TESTGRID_ADMIN_TOKEN" -H 'Content-Type: application/json' \
  -d '{"enabled":true,"reason":"try the explainer"}'
```

Then open a failure group in the dashboard and click **Explain (AI suggestion)**. To use Claude, set `TESTGRID_EXPLAINER_PROVIDER=anthropic` and `ANTHROPIC_API_KEY` in your shell or `.env` (never commit it), adjust `TESTGRID_EXPLAINER_DAILY_REQUESTS` and `TESTGRID_EXPLAINER_DAILY_COST_USD` if needed, and run `make up`. The API container reaches the internet through the `edge` network, as the BrowserStack metadata sync does.
