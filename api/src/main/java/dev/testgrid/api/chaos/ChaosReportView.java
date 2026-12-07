package dev.testgrid.api.chaos;

import dev.testgrid.api.common.ApiNullable;
import io.swagger.v3.oas.annotations.media.Schema;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.UUID;

/**
 * PRD-10 FR-6 (N47): a chaos campaign as the dashboard reads it, mapped from the runner's {@code
 * results.json}. Violating rows and raw logs stay on disk; only counts and causes are served.
 */
public final class ChaosReportView {

  private ChaosReportView() {}

  @Schema(name = "ChaosReportSummary")
  public record Summary(
      String id,
      String command,
      Instant startedAt,
      Instant finishedAt,
      int drills,
      int iterations,
      int passed) {}

  @Schema(name = "ChaosReportList")
  public record ReportList(List<Summary> items) {}

  @Schema(name = "ChaosReport")
  public record Report(
      String id,
      String command,
      Instant startedAt,
      Instant finishedAt,
      Map<String, String> environment,
      List<Drill> drills,
      List<Iteration> iterations) {}

  @Schema(name = "ChaosDrillSummary")
  public record Drill(
      String drill,
      int iterations,
      int passed,
      // Invariant id → how many iterations it failed after.
      Map<String, Integer> violations,
      @ApiNullable Long recoveryMedianMs,
      @ApiNullable Long recoveryMaxMs,
      boolean consistent,
      List<Failure> failures) {}

  @Schema(name = "ChaosFailure")
  public record Failure(int iteration, String cause) {}

  @Schema(name = "ChaosIteration")
  public record Iteration(
      String drill,
      int iteration,
      boolean ok,
      int seconds,
      List<RunRecovery> runs,
      @ApiNullable String error,
      List<Check> checks,
      List<Invariant> invariants) {}

  /** A drill run and its time to recovery: null when it never finished or was never marked. */
  @Schema(name = "ChaosRunRecovery")
  public record RunRecovery(UUID runId, @ApiNullable Long recoveryMs) {}

  @Schema(name = "ChaosCheck")
  public record Check(String name, boolean ok, String detail) {}

  @Schema(name = "ChaosInvariant")
  public record Invariant(String invariant, String title, boolean ok, int violations) {}
}
