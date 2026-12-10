-- PRD-12 FR-1 (contracts §3 api_tokens): personal tokens and the scopes PRD-12 adds. ENV rows are
-- written at startup from the environment (ci, ui, admin); PERSONAL rows by POST /tokens, and
-- must expire. created_by is the name of the token that created the row (NULL for ENV rows).

ALTER TABLE api_tokens DROP CONSTRAINT api_tokens_scopes_check;
ALTER TABLE api_tokens ADD CONSTRAINT api_tokens_scopes_check CHECK (
  cardinality(scopes) >= 1
  AND scopes <@ ARRAY['runs:write', 'runs:read', 'quality:read', 'quarantine:write',
                      'policy:write', 'admin']::text[]);

ALTER TABLE api_tokens
  ADD COLUMN kind text NOT NULL DEFAULT 'ENV' CHECK (kind IN ('ENV', 'PERSONAL')),
  ADD COLUMN created_by text NULL CHECK (created_by IS NULL OR length(created_by) BETWEEN 1 AND 64);

ALTER TABLE api_tokens ADD CONSTRAINT api_tokens_personal_expiry
  CHECK (kind = 'ENV' OR (expires_at IS NOT NULL AND created_by IS NOT NULL));
