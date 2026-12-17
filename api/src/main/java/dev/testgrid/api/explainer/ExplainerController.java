package dev.testgrid.api.explainer;

import dev.testgrid.api.problem.ProblemBody;
import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.media.Content;
import io.swagger.v3.oas.annotations.media.Schema;
import io.swagger.v3.oas.annotations.responses.ApiResponse;
import io.swagger.v3.oas.annotations.tags.Tag;
import jakarta.servlet.http.HttpServletResponse;
import jakarta.validation.Valid;
import java.util.UUID;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;

/** Contracts §4 explainer endpoints (PRD-15, ADR-009). */
@RestController
@RequestMapping(path = "/api/v1")
@Tag(name = "explainer")
public class ExplainerController {

  private static final String PROBLEM = MediaType.APPLICATION_PROBLEM_JSON_VALUE;
  private static final String JSON = MediaType.APPLICATION_JSON_VALUE;

  private final ExplainerService explainer;

  public ExplainerController(ExplainerService explainer) {
    this.explainer = explainer;
  }

  @GetMapping(path = "/projects/{projectId}/explainer", produces = JSON)
  @Operation(
      operationId = "getExplainerSettings",
      summary = "Whether the AI explainer is enabled for a project, available, and its caps")
  @ApiResponse(responseCode = "200", description = "The settings")
  @ApiResponse(
      responseCode = "404",
      description = "not-found",
      content = @Content(mediaType = PROBLEM, schema = @Schema(implementation = ProblemBody.class)))
  public ExplainerSettingsView settings(@PathVariable UUID projectId) {
    return explainer.settings(projectId);
  }

  @PutMapping(path = "/projects/{projectId}/explainer", consumes = JSON, produces = JSON)
  @Operation(
      operationId = "updateExplainerSettings",
      summary = "Turn the AI explainer on or off for a project, with a reason",
      description =
          "admin scope. Off by default. Audited (EXPLAINER_SETTINGS_CHANGED); repeating the"
              + " current value changes nothing.")
  @ApiResponse(responseCode = "200", description = "The settings after the change")
  @ApiResponse(
      responseCode = "400",
      description = "validation-failed",
      content = @Content(mediaType = PROBLEM, schema = @Schema(implementation = ProblemBody.class)))
  @ApiResponse(
      responseCode = "404",
      description = "not-found",
      content = @Content(mediaType = PROBLEM, schema = @Schema(implementation = ProblemBody.class)))
  public ExplainerSettingsView update(
      @PathVariable UUID projectId, @Valid @RequestBody ExplainerSettingsRequest request) {
    return explainer.update(projectId, request);
  }

  @PostMapping(path = "/failure-groups/{id}/explanations", produces = JSON)
  @ResponseStatus(HttpStatus.CREATED)
  @Operation(
      operationId = "explainFailureGroup",
      summary = "Ask for an AI suggestion about a failure group",
      description =
          "runs:write. Sends redacted, bounded evidence (never screenshots or traces) to the"
              + " configured explainer and stores its answer: ACCEPTED when it passes the schema and"
              + " cites only sources that were sent, DISCARDED (no text kept) otherwise, FAILED when"
              + " no answer came. Never changes the group's category, a run or a quality"
              + " evaluation.")
  @ApiResponse(responseCode = "201", description = "The stored explanation")
  @ApiResponse(
      responseCode = "404",
      description = "not-found",
      content = @Content(mediaType = PROBLEM, schema = @Schema(implementation = ProblemBody.class)))
  @ApiResponse(
      responseCode = "409",
      description = "explainer-disabled: off for this project, or no provider on this server",
      content = @Content(mediaType = PROBLEM, schema = @Schema(implementation = ProblemBody.class)))
  @ApiResponse(
      responseCode = "429",
      description = "rate-limited: a daily request or cost cap is reached; see Retry-After",
      content = @Content(mediaType = PROBLEM, schema = @Schema(implementation = ProblemBody.class)))
  public FailureExplanationView explain(@PathVariable UUID id, HttpServletResponse response) {
    try {
      return explainer.explain(id);
    } catch (ExplainerService.CapReached e) {
      response.setHeader(HttpHeaders.RETRY_AFTER, Long.toString(e.retryAfterSeconds));
      throw e;
    }
  }

  @GetMapping(path = "/failure-groups/{id}/explanations", produces = JSON)
  @Operation(
      operationId = "listFailureExplanations",
      summary = "A failure group's explanations, newest first (at most 20)")
  @ApiResponse(responseCode = "200", description = "The explanations")
  @ApiResponse(
      responseCode = "404",
      description = "not-found",
      content = @Content(mediaType = PROBLEM, schema = @Schema(implementation = ProblemBody.class)))
  public ExplanationList list(@PathVariable UUID id) {
    return explainer.list(id);
  }

  @PutMapping(path = "/explanations/{id}/feedback", consumes = JSON, produces = JSON)
  @Operation(
      operationId = "rateExplanation",
      summary = "Thumbs up or down on an accepted explanation",
      description = "runs:write. One vote per caller; a new vote replaces it.")
  @ApiResponse(responseCode = "200", description = "The explanation with its feedback")
  @ApiResponse(
      responseCode = "400",
      description = "validation-failed (also: the explanation was not ACCEPTED)",
      content = @Content(mediaType = PROBLEM, schema = @Schema(implementation = ProblemBody.class)))
  @ApiResponse(
      responseCode = "404",
      description = "not-found",
      content = @Content(mediaType = PROBLEM, schema = @Schema(implementation = ProblemBody.class)))
  public FailureExplanationView feedback(
      @PathVariable UUID id, @Valid @RequestBody FeedbackRequest request) {
    return explainer.feedback(id, request);
  }
}
