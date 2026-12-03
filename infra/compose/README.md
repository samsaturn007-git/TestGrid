# infra/compose

Docker Compose for the local environment. `compose.yaml` holds the PRD-01 `default` services (postgres, api, web, demo-shop). Profiles `queue`, `obs`, `s3` and `chaos` join in later PRDs (ARCHITECTURE §9). Run it through the root `Makefile` (`make up`, `make down`, `make reset`, `make logs`).

## `cloud` profile (PRD-09, opt-in)

`worker-cloud` starts only with `docker compose --profile cloud` and is the only image with the BrowserStack SDK (CONFLICT_REGISTER N44). It is also the only service on `cloud-egress`, the one network with outbound internet; it reaches BrowserStack from there, and the demo shop through the BrowserStack Local tunnel. Nothing starts it by default, CI never builds it, and a cloud run needs `TESTGRID_BROWSERSTACK_ENABLED=true` and both credentials exported in your shell (never in `.env`). See `docs/integrations/browserstack.md` §8.
