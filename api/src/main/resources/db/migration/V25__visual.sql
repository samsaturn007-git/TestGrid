-- PRD-14 (contracts §3, ADR-008): screenshot baselines, comparisons and the approval step.
--
-- A comparison is one snapshot a worker captured under its lease, compared on upload with the
-- baseline active for its key at that moment. Its facts never change; only the review may be
-- written, once, from UNREVIEWED. Approving creates the next baseline version for the key and
-- deactivates the previous one, which is kept. Bytes live in the artifact store under
-- server-generated keys; these tables are what the orphan sweeper checks them against.

CREATE TABLE visual_comparisons (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id       uuid NOT NULL REFERENCES projects (id),
  run_id           uuid NOT NULL REFERENCES runs (id),
  target_id        uuid NOT NULL REFERENCES run_targets (id),
  attempt_id       uuid NOT NULL REFERENCES attempts (id),
  suite_key        text NOT NULL CHECK (suite_key ~ '^[a-z0-9]+(-[a-z0-9]+)*$' AND char_length(suite_key) <= 64),
  case_key         text NOT NULL CHECK (case_key ~ '^[a-z0-9]+(-[a-z0-9]+)*$' AND char_length(case_key) <= 64),
  snapshot_name    text NOT NULL CHECK (snapshot_name ~ '^[a-z0-9]+(-[a-z0-9]+)*$' AND char_length(snapshot_name) <= 64),
  engine           text NOT NULL CHECK (engine IN ('chromium', 'firefox', 'webkit')),
  viewport         text NOT NULL CHECK (viewport ~ '^[1-9][0-9]{1,3}x[1-9][0-9]{1,3}$'),
  -- The run's fixture mode, or NONE for a run without one (contracts §2.1 FixtureMode).
  fixture_mode     text NOT NULL CHECK (fixture_mode IN
                     ('NONE', 'PASS', 'PRODUCT_DEFECT', 'AUTOMATION_FLAKE', 'SELECTOR_DRIFT', 'TIMEOUT')),
  browser_version  text NOT NULL CHECK (browser_version ~ '^[0-9]+(\.[0-9]+){0,3}$'),
  baseline_id      uuid NULL,
  outcome          text NOT NULL CHECK (outcome IN ('MATCH', 'DIFF', 'NO_BASELINE', 'VERSION_MISMATCH')),
  width            int NOT NULL CHECK (width BETWEEN 1 AND 4096),
  height           int NOT NULL CHECK (height BETWEEN 1 AND 4096),
  -- Null when there is no baseline or the sizes differ: nothing was compared pixel by pixel.
  diff_pixels      int NULL CHECK (diff_pixels >= 0 AND diff_pixels <= width * height),
  size_mismatch    boolean NOT NULL DEFAULT false,
  -- The thresholds in force for this comparison (FR-3), kept so it can be re-read later.
  pixel_threshold  numeric(4, 3) NOT NULL CHECK (pixel_threshold > 0 AND pixel_threshold <= 1),
  max_diff_ratio   numeric(7, 6) NOT NULL CHECK (max_diff_ratio >= 0 AND max_diff_ratio <= 1),
  -- The captured image, kept only when a reviewer may need it (anything but MATCH).
  current_key      text NULL UNIQUE,
  current_sha256   text NOT NULL CHECK (current_sha256 ~ '^[0-9a-f]{64}$'),
  current_bytes    int NOT NULL CHECK (current_bytes BETWEEN 1 AND 5242880),
  diff_key         text NULL UNIQUE,
  review           text NOT NULL CHECK (review IN ('NOT_NEEDED', 'UNREVIEWED', 'APPROVED', 'REJECTED')),
  reviewed_by      text NULL CHECK (reviewed_by ~ '^[A-Za-z0-9._@-]{1,64}$'),
  reviewed_at      timestamptz NULL,
  review_reason    text NULL CHECK (char_length(review_reason) BETWEEN 1 AND 500),
  approved_baseline_id uuid NULL,
  created_at       timestamptz NOT NULL DEFAULT now(),
  version          int NOT NULL DEFAULT 1,
  UNIQUE (attempt_id, case_key, snapshot_name),
  CHECK ((outcome = 'MATCH') = (review = 'NOT_NEEDED')),
  CHECK (outcome = 'MATCH' OR current_key IS NOT NULL),
  CHECK ((outcome = 'NO_BASELINE') = (baseline_id IS NULL)),
  CHECK (outcome = 'NO_BASELINE' OR size_mismatch OR diff_pixels IS NOT NULL),
  CHECK (NOT size_mismatch OR (diff_pixels IS NULL AND diff_key IS NULL)),
  CHECK ((review IN ('APPROVED', 'REJECTED'))
         = (reviewed_by IS NOT NULL AND reviewed_at IS NOT NULL AND review_reason IS NOT NULL)),
  CHECK ((review = 'APPROVED') = (approved_baseline_id IS NOT NULL))
);

CREATE INDEX visual_comparisons_run ON visual_comparisons (run_id);
CREATE INDEX visual_comparisons_recent ON visual_comparisons (project_id, created_at DESC, id DESC);

CREATE TABLE visual_baselines (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id       uuid NOT NULL REFERENCES projects (id),
  suite_key        text NOT NULL,
  case_key         text NOT NULL,
  snapshot_name    text NOT NULL,
  engine           text NOT NULL,
  viewport         text NOT NULL,
  fixture_mode     text NOT NULL,
  baseline_version int NOT NULL CHECK (baseline_version >= 1),
  storage_key      text NOT NULL UNIQUE,
  sha256           text NOT NULL CHECK (sha256 ~ '^[0-9a-f]{64}$'),
  byte_size        int NOT NULL CHECK (byte_size BETWEEN 1 AND 5242880),
  width            int NOT NULL CHECK (width BETWEEN 1 AND 4096),
  height           int NOT NULL CHECK (height BETWEEN 1 AND 4096),
  browser_version  text NOT NULL,
  source_comparison_id uuid NOT NULL UNIQUE REFERENCES visual_comparisons (id),
  approved_by      text NOT NULL CHECK (approved_by ~ '^[A-Za-z0-9._@-]{1,64}$'),
  reason           text NOT NULL CHECK (char_length(reason) BETWEEN 1 AND 500),
  active           boolean NOT NULL,
  created_at       timestamptz NOT NULL DEFAULT now(),
  version          int NOT NULL DEFAULT 1,
  UNIQUE (project_id, suite_key, case_key, snapshot_name, engine, viewport, fixture_mode,
          baseline_version)
);

-- At most one active version per key: the one a new comparison is made against.
CREATE UNIQUE INDEX visual_baselines_active
  ON visual_baselines (project_id, suite_key, case_key, snapshot_name, engine, viewport, fixture_mode)
  WHERE active;

ALTER TABLE visual_comparisons
  ADD CONSTRAINT visual_comparisons_baseline FOREIGN KEY (baseline_id) REFERENCES visual_baselines (id),
  ADD CONSTRAINT visual_comparisons_approved FOREIGN KEY (approved_baseline_id) REFERENCES visual_baselines (id);

CREATE FUNCTION visual_comparisons_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'visual_comparisons rows are never deleted' USING ERRCODE = 'restrict_violation';
  END IF;
  IF NEW.id <> OLD.id OR NEW.project_id <> OLD.project_id OR NEW.run_id <> OLD.run_id
     OR NEW.target_id <> OLD.target_id OR NEW.attempt_id <> OLD.attempt_id
     OR NEW.suite_key <> OLD.suite_key OR NEW.case_key <> OLD.case_key
     OR NEW.snapshot_name <> OLD.snapshot_name OR NEW.engine <> OLD.engine
     OR NEW.viewport <> OLD.viewport OR NEW.fixture_mode <> OLD.fixture_mode
     OR NEW.browser_version <> OLD.browser_version
     OR NEW.baseline_id IS DISTINCT FROM OLD.baseline_id OR NEW.outcome <> OLD.outcome
     OR NEW.width <> OLD.width OR NEW.height <> OLD.height
     OR NEW.diff_pixels IS DISTINCT FROM OLD.diff_pixels OR NEW.size_mismatch <> OLD.size_mismatch
     OR NEW.pixel_threshold <> OLD.pixel_threshold OR NEW.max_diff_ratio <> OLD.max_diff_ratio
     OR NEW.current_key IS DISTINCT FROM OLD.current_key
     OR NEW.current_sha256 <> OLD.current_sha256 OR NEW.current_bytes <> OLD.current_bytes
     OR NEW.diff_key IS DISTINCT FROM OLD.diff_key OR NEW.created_at <> OLD.created_at THEN
    RAISE EXCEPTION 'visual comparison % is immutable except for its review', OLD.id
      USING ERRCODE = 'restrict_violation';
  END IF;
  IF OLD.review <> 'UNREVIEWED'
     AND (NEW.review, NEW.reviewed_by, NEW.reviewed_at, NEW.review_reason, NEW.approved_baseline_id)
         IS DISTINCT FROM
         (OLD.review, OLD.reviewed_by, OLD.reviewed_at, OLD.review_reason, OLD.approved_baseline_id) THEN
    RAISE EXCEPTION 'visual comparison % was already reviewed', OLD.id
      USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER visual_comparisons_immutable
  BEFORE UPDATE OR DELETE ON visual_comparisons
  FOR EACH ROW EXECUTE FUNCTION visual_comparisons_guard();

CREATE FUNCTION visual_baselines_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'visual_baselines rows are never deleted' USING ERRCODE = 'restrict_violation';
  END IF;
  IF (to_jsonb(NEW) - 'active' - 'version') <> (to_jsonb(OLD) - 'active' - 'version')
     OR (NEW.active AND NOT OLD.active) THEN
    RAISE EXCEPTION 'visual baseline % is immutable; active may only go true -> false', OLD.id
      USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER visual_baselines_immutable
  BEFORE UPDATE OR DELETE ON visual_baselines
  FOR EACH ROW EXECUTE FUNCTION visual_baselines_guard();

-- FR-4: approving or rejecting a screenshot needs its own scope.
ALTER TABLE api_tokens DROP CONSTRAINT api_tokens_scopes_check;
ALTER TABLE api_tokens ADD CONSTRAINT api_tokens_scopes_check CHECK (
  cardinality(scopes) >= 1
  AND scopes <@ ARRAY['runs:write', 'runs:read', 'quality:read', 'quarantine:write',
                      'policy:write', 'baseline:write', 'admin']::text[]);
