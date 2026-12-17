package dev.testgrid.api.explainer;

import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Size;

/** Body of {@code PUT /api/v1/projects/{projectId}/explainer} (PRD-15 FR-1). */
public record ExplainerSettingsRequest(
    @NotNull Boolean enabled, @NotBlank @Size(max = 500) String reason) {}
