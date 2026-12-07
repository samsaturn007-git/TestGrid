package dev.testgrid.api.dispatch;

import dev.testgrid.api.domain.SchedulerPolicy;
import jakarta.validation.constraints.DecimalMax;
import jakarta.validation.constraints.DecimalMin;
import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Size;

/**
 * Body of {@code PUT /api/v1/scheduler} (PRD-11 FR-2, CONFLICT_REGISTER N54). Every field is
 * required: the policy and the cap decide who waits, so like a quality-policy change it needs a
 * reason and is audited.
 */
public record SchedulerUpdateRequest(
    @NotNull SchedulerPolicy policy,
    @NotNull @DecimalMin("0") @DecimalMax("1000") Double agingWeight,
    @NotNull @Min(1) @Max(64) Integer globalMaxSessions,
    @NotBlank @Size(max = 500) String reason) {}
