package dev.testgrid.api.explainer;

import java.util.List;

/** {@code GET /api/v1/failure-groups/{id}/explanations}: newest first, at most 20. */
public record ExplanationList(List<FailureExplanationView> items) {}
