package dev.testgrid.api.auth;

import java.util.Optional;
import java.util.regex.Pattern;

/**
 * PRD-12 FR-1: the one table of which scope each {@code /api/v1} endpoint needs. Empty means the
 * endpoint carries its own proof instead of a token: only the artifact content link, whose HMAC
 * signature is checked before any lookup (PRD-06 FR-4).
 *
 * <p>A path no rule names needs {@code admin}, so a new endpoint is closed until it is listed here.
 */
public final class ApiAccessPolicy {

  private static final Pattern CONTENT = Pattern.compile("/api/v1/artifacts/[^/]+/content");
  private static final Pattern QUALITY_READS =
      Pattern.compile("/api/v1/(runs/[^/]+/quality|projects/[^/]+/(quality-policy|quarantines))");
  private static final Pattern RUN_WRITES =
      Pattern.compile("/api/v1/(projects/[^/]+/runs|runs/[^/]+/(cancel|rerun))");
  private static final Pattern ARTIFACT_LINK = Pattern.compile("/api/v1/artifacts/[^/]+/links");
  private static final Pattern QUARANTINE_CREATE =
      Pattern.compile("/api/v1/projects/[^/]+/quarantines");
  private static final Pattern QUARANTINE_REVOKE = Pattern.compile("/api/v1/quarantines/[^/]+");
  private static final Pattern POLICY_PUT =
      Pattern.compile("/api/v1/projects/[^/]+/quality-policy");
  private static final Pattern OVERRIDE_PUT =
      Pattern.compile("/api/v1/failure-groups/[^/]+/override");
  private static final Pattern VISUAL_REVIEW =
      Pattern.compile("/api/v1/visual/comparisons/[^/]+/(approve|reject)");
  private static final Pattern EXPLAIN =
      Pattern.compile("/api/v1/failure-groups/[^/]+/explanations");
  private static final Pattern EXPLANATION_FEEDBACK =
      Pattern.compile("/api/v1/explanations/[^/]+/feedback");
  private static final Pattern TOKENS = Pattern.compile("/api/v1/tokens(/[^/]+)?");

  private ApiAccessPolicy() {}

  public static Optional<ApiScope> requiredScope(String method, String path) {
    switch (method) {
      case "GET", "HEAD" -> {
        if (CONTENT.matcher(path).matches()) {
          return Optional.empty();
        }
        if (TOKENS.matcher(path).matches()) {
          return Optional.of(ApiScope.ADMIN);
        }
        return Optional.of(
            QUALITY_READS.matcher(path).matches() ? ApiScope.QUALITY_READ : ApiScope.RUNS_READ);
      }
      case "POST" -> {
        if (RUN_WRITES.matcher(path).matches()) {
          return Optional.of(ApiScope.RUNS_WRITE);
        }
        // A signed link is a read: it only lets the holder download what they could already see.
        if (ARTIFACT_LINK.matcher(path).matches()) {
          return Optional.of(ApiScope.RUNS_READ);
        }
        if (QUARANTINE_CREATE.matcher(path).matches()) {
          return Optional.of(ApiScope.QUARANTINE_WRITE);
        }
        // PRD-14 FR-4: a decision on a screenshot changes what every later run is compared with.
        if (VISUAL_REVIEW.matcher(path).matches()) {
          return Optional.of(ApiScope.BASELINE_WRITE);
        }
        // PRD-15: an explanation is a write that may spend the project's provider budget. It
        // changes no label, run or gate, so it needs no more than starting a run does.
        if (EXPLAIN.matcher(path).matches()) {
          return Optional.of(ApiScope.RUNS_WRITE);
        }
      }
      case "PUT" -> {
        // An override changes how a failure is judged, which can change the gate's input.
        if (POLICY_PUT.matcher(path).matches() || OVERRIDE_PUT.matcher(path).matches()) {
          return Optional.of(ApiScope.POLICY_WRITE);
        }
        if (EXPLANATION_FEEDBACK.matcher(path).matches()) {
          return Optional.of(ApiScope.RUNS_WRITE);
        }
      }
      case "DELETE" -> {
        if (QUARANTINE_REVOKE.matcher(path).matches()) {
          return Optional.of(ApiScope.QUARANTINE_WRITE);
        }
      }
      default -> {}
    }
    // PUT /scheduler, PUT /projects/{id}/explainer (consent to send data out, PRD-15 FR-1),
    // POST/DELETE /tokens and anything not listed above.
    return Optional.of(ApiScope.ADMIN);
  }
}
