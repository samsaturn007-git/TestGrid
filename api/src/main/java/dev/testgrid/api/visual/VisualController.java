package dev.testgrid.api.visual;

import dev.testgrid.api.problem.ApiProblemException;
import dev.testgrid.api.problem.FieldError;
import dev.testgrid.api.problem.ProblemBody;
import dev.testgrid.api.problem.ProblemType;
import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.Parameter;
import io.swagger.v3.oas.annotations.media.Content;
import io.swagger.v3.oas.annotations.media.Schema;
import io.swagger.v3.oas.annotations.responses.ApiResponse;
import io.swagger.v3.oas.annotations.tags.Tag;
import jakarta.validation.Valid;
import java.io.IOException;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.Set;
import java.util.UUID;
import org.springframework.core.io.InputStreamResource;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.util.MultiValueMap;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

/** Contracts §4 {@code /api/v1/visual} (PRD-14 FR-2, FR-4). */
@RestController
@RequestMapping("/api/v1/visual")
@Tag(name = "visual")
class VisualController {

  private static final String PROBLEM = "application/problem+json";
  private static final String CSP = "default-src 'none'; img-src 'self'; sandbox";
  private static final Set<String> LIST_PARAMS = Set.of("runId", "review", "limit");

  private final VisualReviewService visual;

  VisualController(VisualReviewService visual) {
    this.visual = visual;
  }

  @GetMapping(path = "/comparisons", produces = MediaType.APPLICATION_JSON_VALUE)
  @Operation(
      operationId = "listVisualComparisons",
      summary = "Screenshot comparisons, newest first",
      description =
          "Filters: runId, review (NOT_NEEDED, UNREVIEWED, APPROVED, REJECTED); limit 1-200, default"
              + " 50. An unknown or repeated parameter is 400. Items carry no audit history.")
  @ApiResponse(
      responseCode = "400",
      description = "validation-failed",
      content = @Content(mediaType = PROBLEM, schema = @Schema(implementation = ProblemBody.class)))
  @ApiResponse(
      responseCode = "200",
      description = "Comparisons, newest first",
      content =
          @Content(
              mediaType = MediaType.APPLICATION_JSON_VALUE,
              schema = @Schema(implementation = VisualViews.ComparisonList.class)))
  public VisualViews.ComparisonList list(
      @Parameter(description = "Only this run's comparisons") @RequestParam(required = false)
          String runId,
      @Parameter(description = "Only comparisons in this review state")
          @RequestParam(required = false)
          String review,
      @Parameter(description = "1-200, default 50") @RequestParam(required = false) String limit,
      @Parameter(hidden = true) @RequestParam MultiValueMap<String, String> all) {
    List<FieldError> errors = new ArrayList<>();
    all.forEach((name, values) -> {
      if (!LIST_PARAMS.contains(name)) {
        errors.add(new FieldError(name, "unknown query parameter"));
      } else if (values.size() > 1) {
        errors.add(new FieldError(name, "must appear once"));
      }
    });
    UUID run = null;
    if (runId != null && !runId.isEmpty()) {
      try {
        run = UUID.fromString(runId);
      } catch (IllegalArgumentException e) {
        errors.add(new FieldError("runId", "must be a UUID"));
      }
    }
    VisualReview state = null;
    if (review != null && !review.isEmpty()) {
      try {
        state = VisualReview.valueOf(review);
      } catch (IllegalArgumentException e) {
        errors.add(
            new FieldError("review", "must be NOT_NEEDED, UNREVIEWED, APPROVED or REJECTED"));
      }
    }
    int size = 50;
    if (limit != null && !limit.isEmpty()) {
      try {
        size = Integer.parseInt(limit);
      } catch (NumberFormatException e) {
        size = -1;
      }
      if (size < 1 || size > VisualReviewService.MAX_ITEMS) {
        errors.add(new FieldError("limit", "must be 1 … " + VisualReviewService.MAX_ITEMS));
      }
    }
    if (!errors.isEmpty()) {
      errors.sort((a, b) -> a.field().compareTo(b.field()));
      throw new ApiProblemException(
          ProblemType.VALIDATION_FAILED, "the comparison query is not valid", errors);
    }
    return visual.list(run, state, size);
  }

  @GetMapping(path = "/comparisons/{id}", produces = MediaType.APPLICATION_JSON_VALUE)
  @Operation(
      operationId = "getVisualComparison",
      summary = "One comparison with its baseline, thresholds, review and audit history")
  @ApiResponse(
      responseCode = "404",
      description = "not-found",
      content = @Content(mediaType = PROBLEM, schema = @Schema(implementation = ProblemBody.class)))
  @ApiResponse(
      responseCode = "200",
      description = "The comparison",
      content =
          @Content(
              mediaType = MediaType.APPLICATION_JSON_VALUE,
              schema = @Schema(implementation = VisualViews.ComparisonView.class)))
  public VisualViews.ComparisonView get(@PathVariable UUID id) {
    return visual.get(id);
  }

  @GetMapping(path = "/comparisons/{id}/images/{image}", produces = MediaType.IMAGE_PNG_VALUE)
  @Operation(
      operationId = "getVisualComparisonImage",
      summary = "One pane's PNG: baseline, current or diff",
      description = "404 when the comparison has no such image (images says which exist).")
  @ApiResponse(
      responseCode = "200",
      description = "The PNG",
      content =
          @Content(
              mediaType = MediaType.IMAGE_PNG_VALUE,
              schema = @Schema(type = "string", format = "binary")))
  public ResponseEntity<InputStreamResource> image(
      @PathVariable UUID id, @PathVariable String image) throws IOException {
    VisualReviewService.Image pane;
    try {
      pane = VisualReviewService.Image.valueOf(image.toUpperCase(Locale.ROOT));
    } catch (IllegalArgumentException e) {
      throw new ApiProblemException(
          ProblemType.NOT_FOUND, "image must be baseline, current or diff");
    }
    return png(visual.imageKey(id, pane), pane.name().toLowerCase(Locale.ROOT) + "-" + id);
  }

  @GetMapping(path = "/baselines", produces = MediaType.APPLICATION_JSON_VALUE)
  @Operation(
      operationId = "listVisualBaselines",
      summary = "The active baseline of every key, at most 200")
  public VisualViews.BaselineList baselines() {
    return visual.baselines();
  }

  @GetMapping(path = "/baselines/{id}", produces = MediaType.APPLICATION_JSON_VALUE)
  @Operation(
      operationId = "getVisualBaseline",
      summary = "One baseline version with every version of its key, newest first")
  public VisualViews.BaselineDetail baseline(@PathVariable UUID id) {
    return visual.baseline(id);
  }

  @GetMapping(path = "/baselines/{id}/image", produces = MediaType.IMAGE_PNG_VALUE)
  @Operation(operationId = "getVisualBaselineImage", summary = "One baseline version's PNG")
  @ApiResponse(
      responseCode = "200",
      description = "The PNG",
      content =
          @Content(
              mediaType = MediaType.IMAGE_PNG_VALUE,
              schema = @Schema(type = "string", format = "binary")))
  public ResponseEntity<InputStreamResource> baselineImage(@PathVariable UUID id)
      throws IOException {
    return png(visual.baselineImageKey(id), "baseline-" + id);
  }

  @PostMapping(
      path = "/comparisons/{id}/approve",
      consumes = MediaType.APPLICATION_JSON_VALUE,
      produces = MediaType.APPLICATION_JSON_VALUE)
  @Operation(
      operationId = "approveVisualComparison",
      summary = "Make this capture the next baseline version for its key, with a reason",
      description =
          "Needs baseline:write. Writes VISUAL_BASELINE_APPROVED. Approving an approved comparison"
              + " changes nothing. 409 baseline-conflict when it matched, was rejected, or its key"
              + " has a different active baseline than the one it was compared with.")
  @ApiResponse(
      responseCode = "409",
      description = "baseline-conflict",
      content = @Content(mediaType = PROBLEM, schema = @Schema(implementation = ProblemBody.class)))
  @ApiResponse(
      responseCode = "200",
      description = "The approved comparison",
      content =
          @Content(
              mediaType = MediaType.APPLICATION_JSON_VALUE,
              schema = @Schema(implementation = VisualViews.ComparisonView.class)))
  public VisualViews.ComparisonView approve(
      @PathVariable UUID id, @Valid @RequestBody VisualReviewRequest request) {
    return visual.approve(id, request);
  }

  @PostMapping(
      path = "/comparisons/{id}/reject",
      consumes = MediaType.APPLICATION_JSON_VALUE,
      produces = MediaType.APPLICATION_JSON_VALUE)
  @Operation(
      operationId = "rejectVisualComparison",
      summary = "Reject a capture: the baseline stays as it is",
      description =
          "Needs baseline:write. Writes VISUAL_COMPARISON_REJECTED. Rejecting a rejected"
              + " comparison changes nothing; 409 baseline-conflict when it matched or was approved.")
  @ApiResponse(
      responseCode = "409",
      description = "baseline-conflict",
      content = @Content(mediaType = PROBLEM, schema = @Schema(implementation = ProblemBody.class)))
  @ApiResponse(
      responseCode = "200",
      description = "The rejected comparison",
      content =
          @Content(
              mediaType = MediaType.APPLICATION_JSON_VALUE,
              schema = @Schema(implementation = VisualViews.ComparisonView.class)))
  public VisualViews.ComparisonView reject(
      @PathVariable UUID id, @Valid @RequestBody VisualReviewRequest request) {
    return visual.reject(id, request);
  }

  /** Served like an artifact's bytes: no sniffing, no script, never cached (PRD-06 FR-4). */
  private ResponseEntity<InputStreamResource> png(String key, String name) throws IOException {
    return ResponseEntity.ok()
        .contentType(MediaType.IMAGE_PNG)
        .header(HttpHeaders.CONTENT_DISPOSITION, "inline; filename=\"" + name + ".png\"")
        .header("X-Content-Type-Options", "nosniff")
        .header("Content-Security-Policy", CSP)
        .header(HttpHeaders.CACHE_CONTROL, "private, no-store")
        .header("Cross-Origin-Resource-Policy", "same-origin")
        .header("Referrer-Policy", "no-referrer")
        .body(new InputStreamResource(visual.open(key)));
  }
}
