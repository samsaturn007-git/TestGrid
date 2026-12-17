package dev.testgrid.api.problem;

import java.net.URI;
import org.springframework.http.HttpStatus;

/** Contracts §6. Only the types the API can produce so far; later PRDs add theirs. */
public enum ProblemType {
  VALIDATION_FAILED("validation-failed", HttpStatus.BAD_REQUEST, "Request validation failed"),
  UNKNOWN_SUITE("unknown-suite", HttpStatus.UNPROCESSABLE_CONTENT, "Unknown suite"),
  ENGINE_NOT_ALLOWED("engine-not-allowed", HttpStatus.UNPROCESSABLE_CONTENT, "Engine not allowed"),
  FIXTURE_NOT_ALLOWED(
      "fixture-not-allowed", HttpStatus.UNPROCESSABLE_CONTENT, "Fixture mode not allowed"),
  IDEMPOTENCY_CONFLICT(
      "idempotency-conflict", HttpStatus.CONFLICT, "Idempotency key reused with a different body"),
  NOT_FOUND("not-found", HttpStatus.NOT_FOUND, "Not found"),
  UNAUTHORIZED("unauthorized", HttpStatus.UNAUTHORIZED, "Missing or invalid credentials"),
  FORBIDDEN("forbidden", HttpStatus.FORBIDDEN, "Forbidden"),
  ATTEMPT_NOT_ACTIVE("attempt-not-active", HttpStatus.CONFLICT, "Attempt is not active"),
  LEASE_EXPIRED("lease-expired", HttpStatus.GONE, "Lease expired or replaced"),
  STALE_DISPATCH("stale-dispatch", HttpStatus.CONFLICT, "Dispatch message is stale"),
  CAPACITY_EXHAUSTED(
      "capacity-exhausted", HttpStatus.TOO_MANY_REQUESTS, "Global session cap reached"),
  INVALID_COMPLETION(
      "invalid-completion",
      HttpStatus.UNPROCESSABLE_CONTENT,
      "Completion does not match the claim"),
  RATE_LIMITED("rate-limited", HttpStatus.TOO_MANY_REQUESTS, "Too many requests"),
  INVALID_RERUN("invalid-rerun", HttpStatus.UNPROCESSABLE_CONTENT, "Run cannot be rerun as asked"),
  EXECUTOR_UNAVAILABLE(
      "executor-unavailable",
      HttpStatus.UNPROCESSABLE_CONTENT,
      "Executor not available on this deployment"),
  TOKEN_CONFLICT("token-conflict", HttpStatus.CONFLICT, "Token name taken or not changeable here"),
  QUARANTINE_CONFLICT(
      "quarantine-conflict",
      HttpStatus.CONFLICT,
      "Case already quarantined, or the quarantine cap is reached"),
  BASELINE_CONFLICT(
      "baseline-conflict",
      HttpStatus.CONFLICT,
      "Comparison already reviewed, or its baseline is no longer the active one"),
  EXPLAINER_DISABLED(
      "explainer-disabled",
      HttpStatus.CONFLICT,
      "The explainer is not enabled for this project or not available on this server"),
  INCOMPARABLE_RUNS(
      "incomparable-runs", HttpStatus.UNPROCESSABLE_CONTENT, "Runs of different suites"),
  ARTIFACT_EXPIRED("artifact-expired", HttpStatus.GONE, "Artifact expired"),
  ARTIFACT_TOO_LARGE("artifact-too-large", HttpStatus.CONTENT_TOO_LARGE, "Artifact too large"),
  UNSUPPORTED_MEDIA_TYPE(
      "unsupported-media-type", HttpStatus.UNSUPPORTED_MEDIA_TYPE, "Unsupported media type");

  private static final String BASE = "https://testgrid.local/problems/";

  private final String slug;
  private final HttpStatus status;
  private final String title;

  ProblemType(String slug, HttpStatus status, String title) {
    this.slug = slug;
    this.status = status;
    this.title = title;
  }

  public URI uri() {
    return URI.create(BASE + slug);
  }

  public HttpStatus status() {
    return status;
  }

  public String title() {
    return title;
  }
}
