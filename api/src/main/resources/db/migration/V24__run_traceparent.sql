-- PRD-12 FR-5 (ARCHITECTURE §8): the W3C traceparent of the request that created the run, so the
-- dispatcher's span continues that trace across the database (HTTP → outbox → AMQP → worker).
-- NULL for runs created before V24; the dispatcher then starts a new trace, as before.
ALTER TABLE runs ADD COLUMN traceparent text NULL
  CHECK (traceparent IS NULL OR traceparent ~ '^00-[0-9a-f]{32}-[0-9a-f]{16}-[0-9a-f]{2}$');
