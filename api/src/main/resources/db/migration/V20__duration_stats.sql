-- PRD-11 FR-1 (contracts §3): per (suite revision, case, engine), the p50 and p90 of the last k
-- PASSED durations, recomputed in the completion transaction that adds one. A target's prediction
-- is stored when it is created, with the weakest source it used (N57).

CREATE TABLE duration_stats (
  suite_revision text    NOT NULL CHECK (suite_revision ~ '^[0-9a-f]{12}$'),
  case_key       text    NOT NULL CHECK (case_key ~ '^[a-z0-9]+(-[a-z0-9]+)*$' AND length(case_key) <= 64),
  engine         text    NOT NULL CHECK (engine IN ('chromium', 'firefox', 'webkit')),
  sample_count   integer NOT NULL CHECK (sample_count BETWEEN 1 AND 100),
  p50_ms         integer NOT NULL CHECK (p50_ms >= 0),
  p90_ms         integer NOT NULL,
  updated_at     timestamptz NOT NULL DEFAULT now(),
  created_at     timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (suite_revision, case_key, engine),
  CHECK (p90_ms >= p50_ms)
);

ALTER TABLE run_targets
  ADD COLUMN predicted_source text NULL
    CHECK (predicted_source IN ('HISTORY', 'MANIFEST', 'SUITE_MEDIAN', 'DEFAULT')),
  ADD CONSTRAINT run_targets_prediction_pair
    CHECK ((predicted_ms IS NULL) = (predicted_source IS NULL));

-- The rollup reads one case's newest PASSED results.
CREATE INDEX case_results_passed_by_case ON case_results (case_key, created_at DESC)
  WHERE status = 'PASSED';
