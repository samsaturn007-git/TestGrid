package dev.testgrid.api.internal;

import static org.assertj.core.api.Assertions.assertThat;

import com.jayway.jsonpath.JsonPath;
import dev.testgrid.api.project.LocalProject;
import java.util.List;
import java.util.UUID;
import org.junit.jupiter.api.Test;

/**
 * PRD-09 AC-1 / CLOUD-001 and FR-3 through the real API: without BrowserStack configured the
 * profiles are listed but disabled, a BROWSERSTACK target is 422 with the reason, and the request
 * shape is checked against the manifest allowlist. LOCAL runs are unchanged.
 */
class CloudTargetApiTest extends WorkerApiTestBase {

  private static final String RUNS = "/api/v1/projects/" + LocalProject.ID + "/runs";

  private static String run(String targets) {
    return "{\"suiteKey\":\"checkout-smoke\",\"targets\":"
        + targets
        + ",\"trigger\":\"MANUAL\",\"idempotencyKey\":\""
        + UUID.randomUUID()
        + "\"}";
  }

  @Test
  void cloud001CapabilitiesListTheProfilesDisabledWithTheReason() {
    String body = get(publicPort, "/api/v1/capabilities").body();
    assertThat((Boolean) JsonPath.read(body, "$.browserstack.available")).isFalse();
    assertThat((String) JsonPath.read(body, "$.browserstack.reason"))
        .contains("TESTGRID_BROWSERSTACK_ENABLED");
    assertThat((List<String>) JsonPath.read(body, "$.browserstack.profiles[*].profileKey"))
        .containsExactly("bs-win11-chrome-latest", "bs-mac-safari-latest");
    assertThat((List<String>) JsonPath.read(body, "$.browserstack.profiles[*].engine"))
        .containsExactly("chromium", "webkit");
    assertThat((List<Object>) JsonPath.read(body, "$.browserstack.profiles[*].browserVersion"))
        .containsExactly("latest", null);
    assertThat(body).doesNotContainIgnoringCase("accessKey").doesNotContainIgnoringCase("username");
  }

  @Test
  void cloud001ABrowserStackTargetIs422WithTheReasonAndCreatesNothing() {
    for (String targets :
        List.of(
            "[{\"executor\":\"BROWSERSTACK\",\"profileKey\":\"bs-win11-chrome-latest\"}]",
            "[{\"executor\":\"LOCAL\",\"engine\":\"chromium\"},"
                + "{\"executor\":\"BROWSERSTACK\",\"profileKey\":\"bs-mac-safari-latest\"}]")) {
      var response = post(publicPort, RUNS, run(targets), null);
      assertThat(response.statusCode()).as(response.body()).isEqualTo(422);
      assertThat(response.body())
          .contains("executor-unavailable")
          .contains("TESTGRID_BROWSERSTACK_ENABLED");
    }
    assertThat(count("SELECT count(*) FROM runs")).isZero();
  }

  @Test
  void targetsAreCheckedAgainstTheManifestAllowlist() {
    for (String[] bad :
        new String[][] {
          {"[{\"executor\":\"BROWSERSTACK\",\"profileKey\":\"bs-win10-ie-11\"}]", "profileKey"},
          {"[{\"executor\":\"BROWSERSTACK\"}]", "profileKey"},
          {
            "[{\"executor\":\"BROWSERSTACK\",\"profileKey\":\"bs-win11-chrome-latest\","
                + "\"engine\":\"chromium\"}]",
            "engine"
          },
          {"[{\"executor\":\"LOCAL\"}]", "engine"},
          {
            "[{\"executor\":\"LOCAL\",\"engine\":\"chromium\",\"profileKey\":\"bs-win11-chrome-latest\"}]",
            "profileKey"
          },
          {"[{\"executor\":\"BROWSERSTACK\",\"profileKey\":\"wss://cdp.example\"}]", "profileKey"},
          {
            "[{\"executor\":\"BROWSERSTACK\",\"profileKey\":\"bs-win11-chrome-latest\","
                + "\"capabilities\":{\"os\":\"Windows\"}}]",
            ""
          }
        }) {
      var response = post(publicPort, RUNS, run(bad[0]), null);
      assertThat(response.statusCode()).as(bad[0] + " -> " + response.body()).isEqualTo(400);
      assertThat(response.body()).contains("validation-failed").contains(bad[1]);
    }
    assertThat(count("SELECT count(*) FROM runs")).isZero();
  }

  @Test
  void aDuplicateCloudTargetIsReportedEvenNextToAnotherError() {
    String targets =
        "[{\"executor\":\"BROWSERSTACK\",\"profileKey\":\"bs-win11-chrome-latest\"},"
            + "{\"executor\":\"BROWSERSTACK\",\"profileKey\":\"bs-win11-chrome-latest\"},"
            + "{\"executor\":\"LOCAL\"}]";
    var response = post(publicPort, RUNS, run(targets), null);
    assertThat(response.statusCode()).as(response.body()).isEqualTo(400);
    assertThat((List<String>) JsonPath.read(response.body(), "$.errors[*].field"))
        .contains("targets[1]", "targets[2].engine");
  }

  @Test
  void aLocalRunIsUnchangedAndItsClaimSaysLocal() {
    String runId = createRun("checkout-smoke", "PASS", "chromium");
    String targetKey =
        JsonPath.read(get(publicPort, "/api/v1/runs/" + runId).body(), "$.targets[0].targetKey");
    assertThat(targetKey).isEqualTo("local:chromium:0");
    Claim claim = claim("chromium");
    assertThat((String) JsonPath.read(claim.body(), "$.executor")).isEqualTo("LOCAL");
    assertThat((Object) JsonPath.read(claim.body(), "$.profileKey")).isNull();
    assertThat((String) JsonPath.read(claim.body(), "$.engine")).isEqualTo("chromium");
  }
}
