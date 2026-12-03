-- PRD-09 FR-5 / AC-3: a session is verified when BrowserStack confirms it belongs to the build the
-- worker recorded, and that build is the run's own (`testgrid-<runId>`). Only a verified session
-- keeps a dashboard link. fetched_at without status_raw means the metadata sync gave up on it.

ALTER TABLE external_sessions
  ADD COLUMN verified boolean NOT NULL DEFAULT false,
  ADD CONSTRAINT external_sessions_verified_fetched
    CHECK (NOT verified OR (status_raw IS NOT NULL AND fetched_at IS NOT NULL)),
  ADD CONSTRAINT external_sessions_link_verified
    CHECK (dashboard_url IS NULL OR verified);

-- The sync's pending scan: newest-first is not needed, only the unfetched and still-running rows.
CREATE INDEX external_sessions_pending ON external_sessions (created_at)
  WHERE fetched_at IS NULL OR status_raw = 'running';
