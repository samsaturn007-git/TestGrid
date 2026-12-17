package dev.testgrid.api.explainer;

import io.swagger.v3.oas.annotations.media.Schema;
import java.util.List;

/**
 * The counted facts of a failure group as the explainer sees them (source {@code G1}): PRD-07's
 * facts without the rule's label, so a suggestion is a second opinion and not an echo.
 */
@Schema(name = "ExplanationFacts")
public record ExplanationFacts(
    String errorClass,
    int occurrences,
    int attempts,
    int runs,
    int engines,
    int passedOnRetry,
    List<String> statusesSeen,
    List<String> casesLabelledFlaky) {}
