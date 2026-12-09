package dev.testgrid.api.run;

import dev.testgrid.api.common.ApiNullable;
import dev.testgrid.api.domain.Engine;
import dev.testgrid.api.domain.Executor;
import dev.testgrid.api.domain.PredictionSource;
import dev.testgrid.api.domain.RunStatus;
import dev.testgrid.api.domain.TargetStatus;
import dev.testgrid.api.domain.Trigger;
import io.swagger.v3.oas.annotations.media.Schema;
import java.time.Instant;
import java.util.List;
import java.util.UUID;

/**
 * A run as the public API shows it. Never a database row type (PRD-02 risk: no leaked entities).
 * {@code status} is computed from the targets with {@link dev.testgrid.api.domain.RunAggregate}.
 * {@code parentRunId} is the run this one reruns (trigger RERUN); {@code rerunIds} are the runs
 * that rerun this one, oldest first (PRD-05 FR-6).
 */
public record RunResponse(
    UUID id,
    UUID projectId,
    UUID suiteId,
    String suiteKey,
    String suiteRevision,
    RunStatus status,
    Trigger trigger,
    String idempotencyKey,
    @ApiNullable CreateRunRequest.Fixture fixture,
    CreateRunRequest.Sharding sharding,
    @ApiNullable CreateRunRequest.Source source,
    Instant queuedAt,
    @ApiNullable Instant startedAt,
    @ApiNullable Instant finishedAt,
    @ApiNullable Instant cancelRequestedAt,
    @ApiNullable UUID parentRunId,
    List<UUID> rerunIds,
    List<Target> targets,
    Links links) {

  @Schema(name = "RunTarget")
  public record Target(
      UUID id,
      String targetKey,
      Executor executor,
      Engine engine,
      @ApiNullable String profileKey,
      TargetStatus status,
      int attemptCount,
      int maxAttempts,
      Instant queuedAt,
      @ApiNullable Instant finishedAt,
      @ApiNullable AttemptSummary latestAttempt,
      // PRD-11 FR-1: the predicted duration and where it came from (N57); null on runs created
      // before PRD-11.
      @ApiNullable Integer predictedMs,
      @ApiNullable PredictionSource predictionSource,
      // PRD-11 FR-3: which shard of its engine this target is (0-based) and of how many.
      int shardIndex,
      int shardCount,
      // PRD-11 FR-3/FR-4: the cases this target runs, sorted; null when it runs every case of
      // the suite revision.
      @ApiNullable List<String> caseKeys) {}

  /** {@code suite} is null in list rows, which don't load it. */
  @Schema(name = "RunLinks")
  public record Links(String self, @ApiNullable String suite) {}

  public static String selfLink(UUID runId) {
    return "/api/v1/runs/" + runId;
  }

  public static String suiteLink(UUID suiteId) {
    return "/api/v1/suites/" + suiteId;
  }
}
