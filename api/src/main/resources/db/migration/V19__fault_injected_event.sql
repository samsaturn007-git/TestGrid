-- PRD-10 FR-6 (CONFLICT_REGISTER N48): the chaos runner marks each injected fault on the run's own
-- event log, so the timeline and the event stream show it like any other event. Only the type
-- list changes; the table stays append-only.

ALTER TABLE run_events DROP CONSTRAINT run_events_type_check;
ALTER TABLE run_events ADD CONSTRAINT run_events_type_check CHECK (type IN (
  'RUN_CREATED', 'RUN_CANCEL_REQUESTED', 'RUN_FINISHED',
  'TARGET_DISPATCHED', 'TARGET_CLAIMED', 'TARGET_STARTED', 'TARGET_RETRY_SCHEDULED', 'TARGET_FINISHED',
  'ATTEMPT_ABANDONED', 'CASE_FINISHED', 'ARTIFACT_AVAILABLE', 'QUALITY_EVALUATED',
  'FAULT_INJECTED'));
