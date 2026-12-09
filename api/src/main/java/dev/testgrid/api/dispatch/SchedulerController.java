package dev.testgrid.api.dispatch;

import dev.testgrid.api.problem.ProblemBody;
import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.media.Content;
import io.swagger.v3.oas.annotations.media.Schema;
import io.swagger.v3.oas.annotations.responses.ApiResponse;
import io.swagger.v3.oas.annotations.tags.Tag;
import jakarta.validation.Valid;
import org.springframework.http.MediaType;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

/** Contracts §4 {@code GET} / {@code PUT /scheduler} (PRD-11 FR-2, CONFLICT_REGISTER N54). */
@RestController
@RequestMapping(path = "/api/v1")
@Tag(name = "scheduler")
public class SchedulerController {

  private static final String PROBLEM = MediaType.APPLICATION_PROBLEM_JSON_VALUE;

  private final SchedulerService scheduler;

  public SchedulerController(SchedulerService scheduler) {
    this.scheduler = scheduler;
  }

  @GetMapping(path = "/scheduler", produces = MediaType.APPLICATION_JSON_VALUE)
  @Operation(
      operationId = "getScheduler",
      summary = "The scheduling policy, aging weight and global session cap in force")
  @ApiResponse(
      responseCode = "200",
      description = "The settings",
      content =
          @Content(
              mediaType = MediaType.APPLICATION_JSON_VALUE,
              schema = @Schema(implementation = SchedulerView.class)))
  public SchedulerView get() {
    return scheduler.get();
  }

  @PutMapping(
      path = "/scheduler",
      consumes = MediaType.APPLICATION_JSON_VALUE,
      produces = MediaType.APPLICATION_JSON_VALUE)
  @Operation(
      operationId = "putScheduler",
      summary = "Change the policy, aging weight and cap (local profile only)",
      description =
          "Applies from the next dispatch tick. LPT_AGING needs agingWeight above 0. Audited as"
              + " SCHEDULER_CHANGED with the reason; sending the settings already in force changes"
              + " nothing. 403 outside TESTGRID_PROFILE=local, and for any API token, until"
              + " PRD-12.")
  @ApiResponse(
      responseCode = "200",
      description = "The settings now in force",
      content =
          @Content(
              mediaType = MediaType.APPLICATION_JSON_VALUE,
              schema = @Schema(implementation = SchedulerView.class)))
  @ApiResponse(
      responseCode = "400",
      description = "validation-failed",
      content = @Content(mediaType = PROBLEM, schema = @Schema(implementation = ProblemBody.class)))
  @ApiResponse(
      responseCode = "403",
      description = "forbidden",
      content = @Content(mediaType = PROBLEM, schema = @Schema(implementation = ProblemBody.class)))
  public SchedulerView put(@Valid @RequestBody SchedulerUpdateRequest request) {
    return scheduler.update(request);
  }
}
