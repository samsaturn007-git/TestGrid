-- PRD-15 (contracts §3, ADR-009): the opt-in failure explainer.
--
-- An explanation is a suggestion about one failure group, kept beside the deterministic label and
-- never in place of it: no other table references these, and nothing here is read by the
-- classifier, the run aggregate or the quality gate (AI-001). Rows are immutable once written:
-- what was sent and what came back stay as they were, for review and evaluation.

-- FR-1: consent per project. No row, or enabled = false, means off: the default.
CREATE TABLE explainer_settings (
  project_id   uuid PRIMARY KEY REFERENCES projects (id),
  enabled      boolean NOT NULL DEFAULT false,
  updated_by   text NULL CHECK (updated_by ~ '^[A-Za-z0-9._@-]{1,64}$'),
  updated_at   timestamptz NULL,
  version      int NOT NULL DEFAULT 0,
  created_at   timestamptz NOT NULL DEFAULT now(),
  CHECK ((updated_by IS NULL) = (updated_at IS NULL))
);

-- FR-4: the daily caps, per project and UTC day on the database clock. A request reserves one
-- request and its worst-case cost with a conditional upsert before the provider is called, and
-- settles to the measured cost afterwards, so concurrent requests can't overrun a cap.
CREATE TABLE explainer_usage (
  project_id      uuid NOT NULL REFERENCES projects (id),
  day             date NOT NULL,
  requests        int NOT NULL CHECK (requests >= 0),
  cost_micro_usd  bigint NOT NULL CHECK (cost_micro_usd >= 0),
  created_at      timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (project_id, day)
);

CREATE TABLE failure_explanations (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id         uuid NOT NULL REFERENCES projects (id),
  failure_group_id   uuid NOT NULL REFERENCES failure_fingerprints (id),
  provider           text NOT NULL CHECK (provider IN ('MOCK', 'ANTHROPIC')),
  model              text NOT NULL CHECK (model ~ '^[a-z0-9][a-z0-9.-]{0,63}$'),
  prompt_version     text NOT NULL CHECK (prompt_version ~ '^ex_v[0-9]{1,3}$'),
  outcome            text NOT NULL CHECK (outcome IN ('ACCEPTED', 'DISCARDED', 'FAILED')),
  -- Why a response was discarded or no response came back. The discarded text is never stored.
  outcome_reason     text NULL CHECK (char_length(outcome_reason) BETWEEN 1 AND 300),
  -- FR-2: exactly the evidence sent, already redacted and bounded.
  evidence           jsonb NOT NULL,
  evidence_bytes     int NOT NULL CHECK (evidence_bytes BETWEEN 1 AND 16384),
  evidence_sha256    text NOT NULL CHECK (evidence_sha256 ~ '^[0-9a-f]{64}$'),
  summary            text NULL CHECK (char_length(summary) BETWEEN 1 AND 600),
  suspected_category text NULL CHECK (suspected_category IN
    ('PRODUCT_SUSPECTED', 'TEST_BROKEN', 'AUTOMATION_FLAKE', 'TIMEOUT', 'ENVIRONMENT', 'UNKNOWN')),
  confidence         numeric(3, 2) NULL CHECK (confidence BETWEEN 0 AND 1),
  uncertainty        text NULL CHECK (char_length(uncertainty) BETWEEN 1 AND 300),
  citations          text[] NULL CHECK (cardinality(citations) BETWEEN 1 AND 8),
  input_tokens       int NULL CHECK (input_tokens >= 0),
  output_tokens      int NULL CHECK (output_tokens >= 0),
  cost_micro_usd     bigint NOT NULL DEFAULT 0 CHECK (cost_micro_usd >= 0),
  latency_ms         int NOT NULL CHECK (latency_ms >= 0),
  requested_by       text NOT NULL CHECK (requested_by ~ '^[A-Za-z0-9._@-]{1,64}$'),
  created_at         timestamptz NOT NULL DEFAULT now(),
  -- An accepted explanation has every field of the response schema; any other has none of them.
  CHECK ((outcome = 'ACCEPTED') = (summary IS NOT NULL AND suspected_category IS NOT NULL
         AND confidence IS NOT NULL AND uncertainty IS NOT NULL AND citations IS NOT NULL)),
  CHECK (outcome = 'ACCEPTED' OR (summary IS NULL AND suspected_category IS NULL
         AND confidence IS NULL AND uncertainty IS NULL AND citations IS NULL)),
  CHECK ((outcome = 'ACCEPTED') = (outcome_reason IS NULL))
);

CREATE INDEX failure_explanations_group
  ON failure_explanations (failure_group_id, created_at DESC, id DESC);

CREATE FUNCTION failure_explanations_immutable() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'failure_explanations rows are immutable (% rejected)', TG_OP
    USING ERRCODE = 'restrict_violation';
END;
$$;

CREATE TRIGGER failure_explanations_no_change
  BEFORE UPDATE OR DELETE ON failure_explanations
  FOR EACH ROW EXECUTE FUNCTION failure_explanations_immutable();

-- FR-5: thumbs up or down, one current vote per caller and explanation (a new vote replaces it).
CREATE TABLE explanation_feedback (
  explanation_id  uuid NOT NULL REFERENCES failure_explanations (id),
  actor           text NOT NULL CHECK (actor ~ '^[A-Za-z0-9._@-]{1,64}$'),
  helpful         boolean NOT NULL,
  updated_at      timestamptz NOT NULL DEFAULT now(),
  created_at      timestamptz NOT NULL DEFAULT now(),
  version         int NOT NULL DEFAULT 0,
  PRIMARY KEY (explanation_id, actor)
);
