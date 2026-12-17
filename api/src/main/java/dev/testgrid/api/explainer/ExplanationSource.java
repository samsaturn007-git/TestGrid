package dev.testgrid.api.explainer;

import dev.testgrid.api.common.ApiNullable;
import dev.testgrid.api.domain.Engine;
import io.swagger.v3.oas.annotations.media.Schema;
import java.util.UUID;

/**
 * One piece of evidence sent to the explainer, under a short id the response must cite (PRD-15
 * FR-3). Every text is redacted and cut before it gets here (FR-2). Fields that don't apply to the
 * kind are null; to the model they are left out.
 */
@Schema(name = "ExplanationSource")
public record ExplanationSource(
    String id,
    ExplanationSourceKind kind,
    @ApiNullable UUID runId,
    @ApiNullable UUID attemptId,
    @ApiNullable UUID artifactId,
    @ApiNullable Engine engine,
    @ApiNullable String suiteKey,
    @ApiNullable String caseKey,
    @ApiNullable String status,
    @ApiNullable Integer attemptNo,
    @ApiNullable Integer firstLine,
    @ApiNullable Integer lastLine,
    String text,
    @ApiNullable ExplanationFacts facts) {

  ExplanationSource withText(String shorter) {
    return new ExplanationSource(
        id,
        kind,
        runId,
        attemptId,
        artifactId,
        engine,
        suiteKey,
        caseKey,
        status,
        attemptNo,
        firstLine,
        lastLine,
        shorter,
        facts);
  }
}
