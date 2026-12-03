package dev.testgrid.api.run;

import dev.testgrid.api.common.ApiNullable;
import dev.testgrid.api.domain.Executor;
import dev.testgrid.api.domain.TargetStatus;
import io.swagger.v3.oas.annotations.media.Schema;
import java.time.Instant;
import java.util.List;
import java.util.UUID;

/**
 * {@code GET /runs/{runId}/external-sessions} (PRD-09 FR-5, FR-6, FR-8): the cloud sessions each
 * attempt ran on, ordered by target key, attempt and recording time.
 */
public record RunExternalSessions(UUID runId, List<Session> sessions) {

  @Schema(name = "ExternalSession")
  public record Session(
      UUID id,
      UUID targetId,
      String targetKey,
      @ApiNullable String profileKey,
      UUID attemptId,
      int attemptNo,
      Executor provider,
      String buildId,
      String sessionId,
      // BrowserStack's own status as last read; null until the metadata sync has read it.
      @ApiNullable String remoteStatus,
      // FR-6 (contracts §2.5): what the session means for the target; never from remoteStatus
      // alone.
      TargetStatus status,
      // AC-3: BrowserStack confirmed the session is in this run's build (testgrid-<runId>).
      boolean verified,
      // Only for a verified session, and only on https://automate.browserstack.com/.
      @ApiNullable String dashboardUrl,
      @ApiNullable Instant fetchedAt) {}
}
