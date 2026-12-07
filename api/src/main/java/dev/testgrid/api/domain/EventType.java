package dev.testgrid.api.domain;

/** Contracts §5 event types. */
public enum EventType {
  RUN_CREATED,
  RUN_CANCEL_REQUESTED,
  RUN_FINISHED,
  TARGET_DISPATCHED,
  TARGET_CLAIMED,
  TARGET_STARTED,
  TARGET_RETRY_SCHEDULED,
  TARGET_FINISHED,
  ATTEMPT_ABANDONED,
  CASE_FINISHED,
  ARTIFACT_AVAILABLE,
  QUALITY_EVALUATED,
  // PRD-10 FR-6 (N48): written by the chaos runner through the internal markers endpoint.
  FAULT_INJECTED
}
