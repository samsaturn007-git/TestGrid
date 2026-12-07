package dev.testgrid.api.meta;

import dev.testgrid.api.chaos.ChaosGate;
import dev.testgrid.api.cloud.CloudAvailability;
import dev.testgrid.api.common.ApiNullable;
import dev.testgrid.api.config.TestgridProperties;
import dev.testgrid.api.domain.Engine;
import dev.testgrid.api.manifest.CapabilityProfiles;
import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.media.Schema;
import io.swagger.v3.oas.annotations.responses.ApiResponse;
import io.swagger.v3.oas.annotations.tags.Tag;
import java.util.List;
import org.springframework.http.MediaType;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

/**
 * What this deployment accepts, so the dashboard can hide or disable controls the API would refuse
 * (PRD-05 FR-2: fixture mode in the local profile only; PRD-09 FR-8: the cloud profiles). It
 * answers booleans and reasons rather than settings, so it says no more about the deployment than
 * the UI needs, and never a credential.
 */
@RestController
@RequestMapping(path = "/api/v1", produces = MediaType.APPLICATION_JSON_VALUE)
@Tag(name = "meta")
public class CapabilitiesController {

  /**
   * {@code fixturesAllowed} is true exactly when {@code TESTGRID_PROFILE=local}. {@code
   * browserstack} lists the manifest's profiles whether or not they can run, so the dialog can show
   * them disabled with the reason. {@code chaos} (PRD-10 FR-6) says whether the chaos reports are
   * served, so the dashboard shows its Chaos page only where it works.
   */
  public record Capabilities(boolean fixturesAllowed, Cloud browserstack, boolean chaos) {}

  @Schema(name = "CloudCapability")
  public record Cloud(boolean available, @ApiNullable String reason, List<Profile> profiles) {}

  @Schema(name = "CapabilityProfile")
  public record Profile(
      String profileKey,
      String displayName,
      String os,
      String osVersion,
      String browserName,
      @ApiNullable String browserVersion,
      Engine engine) {}

  private final TestgridProperties properties;
  private final CloudAvailability cloud;
  private final CapabilityProfiles profiles;
  private final ChaosGate chaos;

  public CapabilitiesController(
      TestgridProperties properties,
      CloudAvailability cloud,
      CapabilityProfiles profiles,
      ChaosGate chaos) {
    this.properties = properties;
    this.cloud = cloud;
    this.profiles = profiles;
    this.chaos = chaos;
  }

  @GetMapping("/capabilities")
  @Operation(operationId = "getCapabilities", summary = "What this deployment accepts")
  @ApiResponse(responseCode = "200", description = "Capabilities")
  public Capabilities capabilities() {
    CloudAvailability.Availability browserstack = cloud.browserstack();
    return new Capabilities(
        properties.isLocal(),
        new Cloud(
            browserstack.available(),
            browserstack.reason(),
            profiles.all().stream()
                .map(p ->
                    new Profile(
                        p.profileKey(),
                        p.displayName(),
                        p.os(),
                        p.osVersion(),
                        p.browserName(),
                        p.browserVersion(),
                        Engine.fromWireName(p.engine())))
                .toList()),
        chaos.enabled());
  }
}
