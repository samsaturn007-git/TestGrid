package dev.testgrid.api.chaos;

import dev.testgrid.api.problem.ProblemBody;
import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.media.Content;
import io.swagger.v3.oas.annotations.media.Schema;
import io.swagger.v3.oas.annotations.responses.ApiResponse;
import io.swagger.v3.oas.annotations.tags.Tag;
import org.springframework.http.MediaType;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

/**
 * PRD-10 FR-6 (contracts §4, N47): the chaos runner's reports, read-only. {@code 404} unless chaos
 * is enabled (local profile and {@code TESTGRID_CHAOS=enabled}), as if the endpoints didn't exist.
 */
@RestController
@RequestMapping(path = "/api/v1/chaos", produces = MediaType.APPLICATION_JSON_VALUE)
@Tag(name = "chaos")
public class ChaosReportController {

  private static final String PROBLEM = "application/problem+json";

  private final ChaosGate gate;
  private final ChaosReportStore reports;

  public ChaosReportController(ChaosGate gate, ChaosReportStore reports) {
    this.gate = gate;
    this.reports = reports;
  }

  @GetMapping("/reports")
  @Operation(
      operationId = "listChaosReports",
      summary = "Chaos drill reports, newest first (local profile with chaos enabled)")
  @ApiResponse(responseCode = "200", description = "The reports")
  @ApiResponse(
      responseCode = "404",
      description = "not-found (chaos is not enabled)",
      content = @Content(mediaType = PROBLEM, schema = @Schema(implementation = ProblemBody.class)))
  public ChaosReportView.ReportList list() {
    gate.requireEnabled();
    return new ChaosReportView.ReportList(reports.list());
  }

  @GetMapping("/reports/{id}")
  @Operation(
      operationId = "getChaosReport",
      summary = "One chaos report: scoreboard, environment and every iteration")
  @ApiResponse(responseCode = "200", description = "The report")
  @ApiResponse(
      responseCode = "404",
      description = "not-found",
      content = @Content(mediaType = PROBLEM, schema = @Schema(implementation = ProblemBody.class)))
  public ChaosReportView.Report get(@PathVariable String id) {
    gate.requireEnabled();
    return reports.get(id);
  }
}
