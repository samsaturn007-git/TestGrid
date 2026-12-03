# BrowserStack REST fixtures (PRD-09 FR-7)

Response bodies shaped exactly like BrowserStack's documented examples (read 2026-12-01 and
2026-12-03, `docs/integrations/browserstack.md` §4): lists are arrays of `{"automation_build": …}`
or `{"automation_session": …}`, one build is `{"build": {"automation_build": …, "sessions": […]}}`,
one session is `{"automation_session": …}`, and the plan is flat. Every value is fake: identifiers,
names and URLs were made up for TestGrid, and `public_url` carries a fake `auth_token` so tests can
prove the client never keeps it. The 401 and 404 bodies are the documented ones; 403, 429 and 5xx
bodies are not documented, so the mock sends minimal ones.

Shared by the worker's contract tests and (T5) the API's metadata-client tests.
