package dev.testgrid.api.explainer;

import dev.testgrid.api.common.ApiNullable;
import dev.testgrid.api.domain.FailureCategory;
import io.swagger.v3.oas.annotations.media.Schema;
import java.math.BigDecimal;
import java.time.Instant;
import java.util.List;
import java.util.UUID;

/**
 * One explainer answer (contracts §4, PRD-15 FR-3, FR-5). Only an {@code ACCEPTED} answer has text,
 * and every one of its {@code citations} is a source of {@code evidence}, which is exactly what was
 * sent. {@code notice} is the label every client must show with the text.
 */
@Schema(name = "FailureExplanation")
public record FailureExplanationView(
    UUID id,
    UUID failureGroupId,
    String notice,
    ExplainerProvider provider,
    String model,
    String promptVersion,
    ExplanationOutcome outcome,
    @ApiNullable String outcomeReason,
    @ApiNullable String summary,
    @ApiNullable FailureCategory suspectedCategory,
    @ApiNullable BigDecimal confidence,
    @ApiNullable String uncertainty,
    List<ExplanationSource> citations,
    SentEvidence evidence,
    Usage usage,
    Feedback feedback,
    String requestedBy,
    Instant createdAt) {

  public static final String NOTICE = "AI-generated suggestion — verify with evidence";

  @Schema(name = "ExplanationEvidence")
  public record SentEvidence(int bytes, String sha256, List<ExplanationSource> sources) {}

  @Schema(name = "ExplanationUsage")
  public record Usage(
      @ApiNullable Integer inputTokens,
      @ApiNullable Integer outputTokens,
      BigDecimal estimatedCostUsd,
      int latencyMs) {}

  @Schema(name = "ExplanationFeedback")
  public record Feedback(int helpful, int unhelpful, @ApiNullable Boolean mine) {}
}
