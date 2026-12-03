-- PRD-09 FR-4 / FR-5 (contracts §3): the cloud sessions an attempt ran on. The worker records the
-- ids under its lease (T4); the metadata client fills status_raw, dashboard_url and fetched_at
-- (T5). Ids are BrowserStack's 40-hex hashed ids, and the only link kept is the dashboard page:
-- public_url carries an auth token and is never stored.

CREATE TABLE external_sessions (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  attempt_id          uuid NOT NULL REFERENCES attempts (id),
  provider            text NOT NULL CHECK (provider IN ('BROWSERSTACK')),
  external_build_id   text NOT NULL CHECK (external_build_id ~ '^[0-9a-f]{40}$'),
  external_session_id text NOT NULL CHECK (external_session_id ~ '^[0-9a-f]{40}$'),
  status_raw          text NULL CHECK (char_length(status_raw) BETWEEN 1 AND 40),
  dashboard_url       text NULL CHECK (dashboard_url ~ '^https://automate\.browserstack\.com/[A-Za-z0-9/._-]{1,200}$'),
  fetched_at          timestamptz NULL,
  created_at          timestamptz NOT NULL DEFAULT now(),
  version             int NOT NULL DEFAULT 1,
  UNIQUE (attempt_id, external_session_id)
);

-- The daily budget guard (N45) counts cloud attempts claimed since midnight UTC.
CREATE INDEX attempts_claimed_at ON attempts (claimed_at);
