package dev.testgrid.api.visual;

import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Size;

/** Body of {@code POST /api/v1/visual/comparisons/{id}/approve} and {@code /reject} (FR-4). */
public record VisualReviewRequest(@NotBlank @Size(max = 500) String reason) {}
