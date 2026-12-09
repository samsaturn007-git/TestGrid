-- PRD-11 FR-3 / FR-4: sharding and case assignment (contracts §3, ARCHITECTURE §7).

-- A case's place in its suite revision's manifest list, which is also Playwright's test order for
-- the suite's spec file (checked against Playwright in the worker tests). PLAYWRIGHT_NATIVE
-- reproduces Playwright's --shard split from it. NULL only for revisions seeded before V22 that
-- the current manifest no longer describes; the seeder fills in the rest at startup.
ALTER TABLE test_cases ADD COLUMN position integer NULL CHECK (position >= 0);
CREATE UNIQUE INDEX test_cases_suite_position ON test_cases (suite_id, position)
  WHERE position IS NOT NULL;

-- Which cases a target runs, when not every case of its suite revision: a shard of a sharded run,
-- or a FAILED_CASES rerun. A target without rows runs them all. Written once, with the target.
CREATE TABLE target_case_assignments (
  target_id uuid NOT NULL REFERENCES run_targets (id),
  case_key  text NOT NULL CHECK (case_key ~ '^[a-z0-9]+(-[a-z0-9]+)*$' AND length(case_key) <= 64),
  PRIMARY KEY (target_id, case_key)
);

CREATE FUNCTION target_case_assignments_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'target_case_assignments rows are written once (% rejected)', TG_OP
    USING ERRCODE = 'restrict_violation';
END;
$$;

CREATE TRIGGER target_case_assignments_guarded
  BEFORE UPDATE OR DELETE ON target_case_assignments
  FOR EACH ROW EXECUTE FUNCTION target_case_assignments_guard();

-- PRD-11 caps shards at 4 per engine (V1 allowed up to 16 while only NONE existed).
ALTER TABLE runs ADD CONSTRAINT runs_shard_count_prd11 CHECK (shard_count BETWEEN 1 AND 4);
ALTER TABLE run_targets ADD CONSTRAINT run_targets_shard_count_prd11
  CHECK (shard_count BETWEEN 1 AND 4);
