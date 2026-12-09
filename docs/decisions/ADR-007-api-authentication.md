# ADR-007: API authentication: bearer tokens with scopes, no cookies, no CSRF tokens

**Date:** 2026-12-10 | **Status:** Proposed (PRD-12 T1; CONFLICT_REGISTER N63–N65, awaiting the developer's review)

## Context
Until PRD-12 the public API (`/api/v1`) was open apart from the CI token PRD-08 added for `trigger: CI` runs, and audit rows named the actor `local`. PRD-12 FR-1 asks for scoped personal tokens, separate filter chains for `/api` and `/internal`, a dashboard that authenticates with a token from the local environment, and an explicit decision on CSRF. The constraints:
- The dashboard is a static bundle behind nginx (ARCHITECTURE §2); it has no server-side session and no login page.
- `EventSource` cannot send an `Authorization` header.
- There is no user directory, and enterprise SSO is out of scope.
- The worker API already has its own service token on a port that is never published.

## Options considered
- **Session cookies with a login form.** Familiar for browsers, but needs a user store, password handling and CSRF tokens on every write, and the CLI and CI would still need bearer tokens: two mechanisms to secure instead of one.
- **Bearer tokens only, CSRF tokens anyway.** Adds a token round-trip that protects nothing: CSRF works only because a browser attaches cookies to a cross-site request automatically, and nothing here is attached automatically.
- **Bearer tokens only, no cookies, CSRF protection off (chosen).** One mechanism for the CLI, CI and the dashboard; the browser never holds an ambient credential.
- **Token in the query string for SSE.** Would let `EventSource` authenticate, but query strings end up in access logs and proxies; rejected in favour of a `fetch`-based stream reader.

## Decision
- Every `/api/v1` request carries `Authorization: Bearer <token>`. Tokens are stored only as sha256, looked up by hash, and checked for revocation and expiry on the database clock. A missing or bad token is `401`; a token without the endpoint's scope is `403`. The only anonymous call is a signed artifact-content link (ADR-005).
- Scopes: `runs:read`, `runs:write`, `quality:read`, `quarantine:write`, `policy:write`, `admin`; `admin` grants every scope. `ApiAccessPolicy` maps each method and path to exactly one scope, and anything it doesn't name needs `admin`, so a new endpoint is closed until someone decides otherwise.
- Three Spring Security filter chains: `/internal/**` (worker service token, constant-time compare), `/api/**` (bearer tokens, CORS, rate limits) and the rest (health and docs, open). All are stateless; HTTP Basic, form login, logout, the request cache and CSRF protection are disabled.
- Tokens from the environment (`ci`, `ui`, `admin`) are seeded at startup; personal tokens come from `POST /tokens` (admin only), start with `tgp_`, are shown once and must expire within 365 days.
- The dashboard reads the `ui` token from a `<meta>` tag nginx writes at container start, and reads the event stream with `fetch` so it can send the header.
- CORS answers only `TESTGRID_WEB_ORIGINS`, without credentials.

**Not claimed:** this is not user authentication. Anyone who can load the dashboard can read the `ui` token, so the dashboard is for a trusted network only; the `ui` token has no `admin` scope for that reason. There is no multi-tenant isolation and no SSO.

## Consequences
- CSRF does not apply: a cross-site form, image or script can't add an `Authorization` header, and a cross-origin `fetch` with one needs a CORS preflight that only the configured origins pass. If cookies are ever introduced, this ADR must be superseded and CSRF protection turned back on.
- Audit rows now name the token (`ci`, `ui`, `admin` or a personal token's name) instead of `local`.
- `PUT /scheduler` needs `admin` in any profile (N64), so the dashboard's scheduler form shows `403`.
- Rate limits are per token and in memory: a restart refills the buckets, and several API replicas would each keep their own (one replica today).
- Rollback: unsetting `TESTGRID_UI_TOKEN` and `TESTGRID_ADMIN_TOKEN` revokes those rows; there is no switch back to anonymous access.

## Verification
- SEC-001: `ApiTokenApiTest.sec001AnonymousCallsAre401EverywhereButTheSignedContentLink`, `EnvTokenSeederTest.sec001EveryEndpointNamesItsScope`, `adminGrantsEveryScopeAndNothingElseDoes`, `theUiTokenCannotManageTokensOrTheScheduler`.
- `SecurityApiTest`: personal token lifecycle, rate limits, CORS.
- Web: `src/api/auth.test.ts`, `src/api/eventStream.test.ts`; dashboard E2E against the live stack.
