package dev.testgrid.api.explainer;

import dev.testgrid.api.common.ApiNullable;
import io.swagger.v3.oas.annotations.media.Schema;
import java.math.BigDecimal;
import java.time.Instant;
import java.util.UUID;

/**
 * {@code GET /api/v1/projects/{projectId}/explainer} (PRD-15 FR-1, FR-4). {@code enabled} is the
 * project's consent; {@code available} is whether this server has a provider. Explanations need
 * both. The caps and today's use are on the database clock (UTC day).
 */
@Schema(name = "ExplainerSettings")
public record ExplainerSettingsView(
    UUID projectId,
    boolean enabled,
    boolean available,
    @ApiNullable ExplainerProvider provider,
    @ApiNullable String model,
    @ApiNullable String unavailableReason,
    int maxEvidenceBytes,
    int dailyRequestCap,
    BigDecimal dailyCostCapUsd,
    int requestsToday,
    BigDecimal estimatedCostTodayUsd,
    int version,
    @ApiNullable String updatedBy,
    @ApiNullable Instant updatedAt) {}
