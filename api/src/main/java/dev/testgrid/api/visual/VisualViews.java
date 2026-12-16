package dev.testgrid.api.visual;

import dev.testgrid.api.audit.AuditRepository;
import dev.testgrid.api.common.ApiNullable;
import dev.testgrid.api.domain.Engine;
import io.swagger.v3.oas.annotations.media.Schema;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.UUID;

/** Response shapes of {@code /api/v1/visual} (contracts §4, PRD-14). */
public final class VisualViews {

  private VisualViews() {}

  /** The baseline key (FR-2). {@code fixtureMode} is {@code NONE} for a run without one. */
  @Schema(name = "VisualKey")
  public record KeyView(
      String suiteKey,
      String caseKey,
      String snapshotName,
      Engine engine,
      String viewport,
      String fixtureMode) {

    static KeyView of(VisualRepository.Key key) {
      return new KeyView(
          key.suiteKey(),
          key.caseKey(),
          key.snapshotName(),
          key.engine(),
          key.viewport(),
          key.fixtureMode());
    }
  }

  /** Which of the three panes have an image to show. */
  @Schema(name = "VisualImages")
  public record Images(boolean baseline, boolean current, boolean diff) {}

  @Schema(name = "VisualBaseline")
  public record BaselineView(
      UUID id,
      KeyView key,
      int baselineVersion,
      boolean active,
      int width,
      int height,
      String browserVersion,
      String sha256,
      int byteSize,
      UUID sourceComparisonId,
      String approvedBy,
      String reason,
      Instant createdAt) {

    static BaselineView of(VisualRepository.Baseline b) {
      return new BaselineView(
          b.id(),
          KeyView.of(b.key()),
          b.baselineVersion(),
          b.active(),
          b.width(),
          b.height(),
          b.browserVersion(),
          b.sha256(),
          b.byteSize(),
          b.sourceComparisonId(),
          b.approvedBy(),
          b.reason(),
          b.createdAt());
    }
  }

  @Schema(name = "VisualBaselineDetail")
  public record BaselineDetail(BaselineView baseline, List<BaselineView> versions) {}

  @Schema(name = "VisualBaselineList")
  public record BaselineList(List<BaselineView> items) {}

  /**
   * One comparison. {@code diffRatio} is {@code diffPixels ÷ (width × height)}, or null when no
   * pixel was compared. {@code stale} is true for a {@code UNREVIEWED} comparison whose key now has
   * a different active baseline than the one it was compared with: approving it is {@code 409}.
   */
  @Schema(name = "VisualComparison")
  public record ComparisonView(
      UUID id,
      UUID runId,
      UUID targetId,
      UUID attemptId,
      KeyView key,
      String browserVersion,
      VisualOutcome outcome,
      VisualReview review,
      boolean stale,
      int width,
      int height,
      @ApiNullable Integer diffPixels,
      long totalPixels,
      @ApiNullable Double diffRatio,
      boolean sizeMismatch,
      double pixelThreshold,
      double maxDiffRatio,
      @ApiNullable BaselineView baseline,
      @ApiNullable UUID activeBaselineId,
      Images images,
      @ApiNullable String reviewedBy,
      @ApiNullable Instant reviewedAt,
      @ApiNullable String reviewReason,
      @ApiNullable UUID approvedBaselineId,
      Instant createdAt,
      List<AuditView> audit) {}

  @Schema(name = "VisualComparisonList")
  public record ComparisonList(List<ComparisonView> items) {}

  @Schema(name = "VisualAuditEntry")
  public record AuditView(
      UUID id, String actor, String action, Instant occurredAt, Map<String, Object> metadata) {

    static AuditView of(AuditRepository.AuditEntry e) {
      return new AuditView(e.id(), e.actor(), e.action(), e.occurredAt(), e.metadata());
    }
  }
}
