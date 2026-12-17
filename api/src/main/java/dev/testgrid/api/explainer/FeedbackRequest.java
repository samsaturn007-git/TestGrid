package dev.testgrid.api.explainer;

import jakarta.validation.constraints.NotNull;

/** Body of {@code PUT /api/v1/explanations/{id}/feedback} (PRD-15 FR-5): thumbs up or down. */
public record FeedbackRequest(@NotNull Boolean helpful) {}
