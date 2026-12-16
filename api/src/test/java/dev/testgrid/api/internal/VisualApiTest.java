package dev.testgrid.api.internal;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.jayway.jsonpath.JsonPath;
import dev.testgrid.api.artifact.ArtifactRepository;
import dev.testgrid.api.support.TestTokens;
import dev.testgrid.api.visual.VisualImages;
import java.awt.Color;
import java.awt.Graphics2D;
import java.awt.image.BufferedImage;
import java.io.ByteArrayInputStream;
import java.net.URI;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;

/**
 * PRD-14 through the real API on both ports (VIS-001 to VIS-005): a worker uploads snapshots under
 * its lease, the API compares them with the active baseline, and a reviewer with baseline:write
 * approves or rejects with a reason. Images are synthetic PNGs drawn here.
 */
class VisualApiTest extends WorkerApiTestBase {

  static final String CASE = "browse-catalog";
  static final String VIEWPORT = "1280x720";
  static final String BROWSER = "149.0.7795.2";

  @Autowired ArtifactRepository artifacts;

  String reviewer;
  String reader;

  @BeforeEach
  void tokens() {
    jdbc.sql("DELETE FROM api_tokens WHERE kind = 'PERSONAL'").update();
    reviewer = newToken("vis-reviewer", "[\"runs:read\",\"baseline:write\"]");
    reader = newToken("vis-reader", "[\"runs:read\",\"runs:write\",\"policy:write\"]");
  }

  // ---- images --------------------------------------------------------------------------------

  static byte[] page(Color button, int buttonWidth) {
    BufferedImage image = new BufferedImage(320, 200, BufferedImage.TYPE_INT_ARGB);
    Graphics2D g = image.createGraphics();
    g.setColor(new Color(0xF6, 0xF4, 0xF0));
    g.fillRect(0, 0, 320, 200);
    g.setColor(new Color(0x1D, 0x27, 0x33));
    g.fillRect(40, 60, 200, 10);
    g.setColor(button);
    g.fillRect(40, 120, buttonWidth, 40);
    g.dispose();
    return VisualImages.encodePng(image);
  }

  static byte[] baselinePage() {
    return page(new Color(0x1F, 0x5F, 0xA8), 120);
  }

  static byte[] orangeButton() {
    return page(new Color(0xC2, 0x41, 0x0C), 120);
  }

  // ---- helpers -------------------------------------------------------------------------------

  Claim running() {
    createRun("checkout-smoke", "PASS", "chromium");
    Claim claim = claim("chromium");
    assertThat(start(claim).statusCode()).isEqualTo(200);
    return claim;
  }

  HttpResponse<String> snapshot(Claim claim, String name, String browser, byte[] png) {
    return snapshot(
        claim.attemptId(),
        claim.token(),
        "caseKey="
            + CASE
            + "&name="
            + name
            + "&viewport="
            + VIEWPORT
            + "&browserVersion="
            + browser,
        png);
  }

  HttpResponse<String> snapshot(String attemptId, String lease, String query, byte[] png) {
    var builder =
        HttpRequest.newBuilder(
                URI.create(
                    "http://127.0.0.1:"
                        + internalPort()
                        + "/internal/v1/attempts/"
                        + attemptId
                        + "/snapshots?"
                        + query))
            .header("Authorization", "Bearer " + TOKEN)
            .header("Content-Type", "multipart/form-data; boundary=" + ArtifactUploadTest.BOUNDARY)
            .POST(HttpRequest.BodyPublishers.ofByteArray(ArtifactUploadTest.multipart(png)));
    if (lease != null) {
      builder.header("X-TestGrid-Lease-Token", lease);
    }
    try {
      return http.send(builder.build(), HttpResponse.BodyHandlers.ofString());
    } catch (Exception e) {
      throw new IllegalStateException(e);
    }
  }

  /** A fresh attempt that captures {@code png} once; returns the comparison's JSON. */
  String capture(String name, String browser, byte[] png) {
    Claim claim = running();
    var response = snapshot(claim, name, browser, png);
    assertThat(response.statusCode()).as(response.body()).isEqualTo(201);
    var done =
        complete(
            claim, "k-" + UUID.randomUUID(), "COMPLETED_WITH_RESULTS", checkoutResults(Map.of()));
    assertThat(done.statusCode()).as(done.body()).isEqualTo(200);
    return response.body();
  }

  HttpResponse<String> call(String method, String path, String body, String token) {
    var builder =
        HttpRequest.newBuilder(URI.create("http://127.0.0.1:" + publicPort + path))
            .header("Content-Type", "application/json")
            .method(
                method,
                body == null
                    ? HttpRequest.BodyPublishers.noBody()
                    : HttpRequest.BodyPublishers.ofString(body));
    if (token != null) {
      builder.header("Authorization", "Bearer " + token);
    }
    try {
      return http.send(builder.build(), HttpResponse.BodyHandlers.ofString());
    } catch (Exception e) {
      throw new IllegalStateException(e);
    }
  }

  HttpResponse<String> review(String id, String verb, String reason, String token) {
    return call(
        "POST",
        "/api/v1/visual/comparisons/" + id + "/" + verb,
        "{\"reason\":\"" + reason + "\"}",
        token);
  }

  String approved(String id) {
    var response = review(id, "approve", "looks right", reviewer);
    assertThat(response.statusCode()).as(response.body()).isEqualTo(200);
    return response.body();
  }

  byte[] image(String path) {
    try {
      var response =
          http.send(
              HttpRequest.newBuilder(URI.create("http://127.0.0.1:" + publicPort + path))
                  .header("Authorization", "Bearer " + reviewer)
                  .build(),
              HttpResponse.BodyHandlers.ofByteArray());
      assertThat(response.statusCode()).isEqualTo(200);
      assertThat(response.headers().firstValue("Content-Type")).contains("image/png");
      assertThat(response.headers().firstValue("X-Content-Type-Options")).contains("nosniff");
      return response.body();
    } catch (Exception e) {
      throw new IllegalStateException(e);
    }
  }

  String newToken(String name, String scopes) {
    var created =
        post(
            publicPort,
            "/api/v1/tokens",
            "{\"name\":\"" + name + "\",\"scopes\":" + scopes + ",\"expiresInDays\":7}",
            null);
    assertThat(created.statusCode()).as(created.body()).isEqualTo(201);
    return JsonPath.read(created.body(), "$.secret");
  }

  static String id(String json) {
    return JsonPath.read(json, "$.id");
  }

  // ---- tests ---------------------------------------------------------------------------------

  @Test
  void vis002FirstCaptureWaitsForAnApprovalThatCreatesVersionOne() {
    String first = capture("catalog", BROWSER, baselinePage());
    assertThat((String) JsonPath.read(first, "$.outcome")).isEqualTo("NO_BASELINE");
    assertThat((String) JsonPath.read(first, "$.review")).isEqualTo("UNREVIEWED");

    String view = approved(id(first));
    assertThat((String) JsonPath.read(view, "$.review")).isEqualTo("APPROVED");
    assertThat((String) JsonPath.read(view, "$.reviewedBy")).isEqualTo("vis-reviewer");
    assertThat((String) JsonPath.read(view, "$.reviewReason")).isEqualTo("looks right");
    String baselineId = JsonPath.read(view, "$.approvedBaselineId");
    assertThat((String) JsonPath.read(view, "$.audit[0].action"))
        .isEqualTo("VISUAL_BASELINE_APPROVED");
    assertThat((String) JsonPath.read(view, "$.audit[0].actor")).isEqualTo("vis-reviewer");
    assertThat((Integer) JsonPath.read(view, "$.audit[0].metadata.toVersion")).isEqualTo(1);

    String baseline = call("GET", "/api/v1/visual/baselines/" + baselineId, null, reader).body();
    assertThat((Integer) JsonPath.read(baseline, "$.baseline.baselineVersion")).isEqualTo(1);
    assertThat((Boolean) JsonPath.read(baseline, "$.baseline.active")).isTrue();
    assertThat((String) JsonPath.read(baseline, "$.baseline.key.fixtureMode")).isEqualTo("PASS");
    assertThat((String) JsonPath.read(baseline, "$.baseline.browserVersion")).isEqualTo(BROWSER);

    // Approving again changes nothing and writes no second audit row.
    String again = approved(id(first));
    assertThat((List<?>) JsonPath.read(again, "$.audit")).hasSize(1);
  }

  @Test
  void vis005ApprovalNeedsBaselineWriteAndAReason() {
    String first = capture("catalog", BROWSER, baselinePage());
    var anonymous = review(id(first), "approve", "ok", null);
    assertThat(anonymous.statusCode()).isEqualTo(401);
    var withoutScope = review(id(first), "approve", "ok", reader);
    assertThat(withoutScope.statusCode()).isEqualTo(403);
    assertThat(withoutScope.body()).contains("baseline:write");
    var reject = review(id(first), "reject", "no", reader);
    assertThat(reject.statusCode()).isEqualTo(403);
    var blank = review(id(first), "approve", "   ", reviewer);
    assertThat(blank.statusCode()).isEqualTo(400);
    // The admin token holds every scope; the dashboard's ui token is given baseline:write.
    assertThat(review(id(first), "approve", "first baseline", TestTokens.ADMIN).statusCode())
        .isEqualTo(200);
    String view = call("GET", "/api/v1/visual/comparisons/" + id(first), null, reader).body();
    assertThat((String) JsonPath.read(view, "$.review")).isEqualTo("APPROVED");
    assertThat((String) JsonPath.read(view, "$.reviewedBy")).isEqualTo("admin");
  }

  @Test
  void vis003TheSameFixtureMatchesItsBaselineFiveTimesInARow() {
    approved(id(capture("catalog", BROWSER, baselinePage())));
    for (int run = 0; run < 5; run++) {
      String match = capture("catalog", BROWSER, baselinePage());
      assertThat((String) JsonPath.read(match, "$.outcome")).as("run %d", run).isEqualTo("MATCH");
      assertThat((String) JsonPath.read(match, "$.review")).isEqualTo("NOT_NEEDED");
      assertThat((Integer) JsonPath.read(match, "$.diffPixels")).isZero();
    }
    // A match keeps no image of its own: only the baseline's bytes are stored.
    assertThat(
            jdbc.sql(
                    "SELECT count(*) FROM visual_comparisons WHERE outcome = 'MATCH'"
                        + " AND current_key IS NULL AND diff_key IS NULL")
                .query(Integer.class)
                .single())
        .isEqualTo(5);
  }

  @Test
  void vis001AButtonColourChangeFailsWithAVisibleDiff() throws Exception {
    String first = capture("catalog", BROWSER, baselinePage());
    approved(id(first));

    String diff = capture("catalog", BROWSER, orangeButton());
    assertThat((String) JsonPath.read(diff, "$.outcome")).isEqualTo("DIFF");
    assertThat((Integer) JsonPath.read(diff, "$.diffPixels")).isEqualTo(120 * 40);
    String id = id(diff);

    String view = call("GET", "/api/v1/visual/comparisons/" + id, null, reader).body();
    assertThat((Boolean) JsonPath.read(view, "$.images.baseline")).isTrue();
    assertThat((Boolean) JsonPath.read(view, "$.images.current")).isTrue();
    assertThat((Boolean) JsonPath.read(view, "$.images.diff")).isTrue();
    assertThat((Double) JsonPath.read(view, "$.pixelThreshold")).isEqualTo(0.2);
    assertThat((Double) JsonPath.read(view, "$.maxDiffRatio")).isEqualTo(0.001);
    assertThat((Double) JsonPath.read(view, "$.diffRatio")).isEqualTo(4800 / 64000.0);

    BufferedImage diffImage =
        VisualImages.decodePng(
            new ByteArrayInputStream(image("/api/v1/visual/comparisons/" + id + "/images/diff")));
    assertThat(diffImage.getRGB(50, 130)).isEqualTo(0xFFFF0000);
    assertThat(image("/api/v1/visual/comparisons/" + id + "/images/current"))
        .isEqualTo(orangeButton());
    assertThat(image("/api/v1/visual/comparisons/" + id + "/images/baseline"))
        .isEqualTo(baselinePage());
    assertThat(
            call("GET", "/api/v1/visual/comparisons/" + id + "/images/other", null, reader)
                .statusCode())
        .isEqualTo(404);
  }

  @Test
  void vis002ApprovingAChangeAddsAVersionAndKeepsTheOldOne() {
    String v1 =
        JsonPath.read(
            approved(id(capture("catalog", BROWSER, baselinePage()))), "$.approvedBaselineId");
    String change = capture("catalog", BROWSER, orangeButton());
    String v2 = JsonPath.read(approved(id(change)), "$.approvedBaselineId");

    String detail = call("GET", "/api/v1/visual/baselines/" + v2, null, reader).body();
    assertThat((List<Integer>) JsonPath.read(detail, "$.versions[*].baselineVersion"))
        .containsExactly(2, 1);
    assertThat((List<Boolean>) JsonPath.read(detail, "$.versions[*].active"))
        .containsExactly(true, false);
    assertThat(image("/api/v1/visual/baselines/" + v1 + "/image")).isEqualTo(baselinePage());
    assertThat(image("/api/v1/visual/baselines/" + v2 + "/image")).isEqualTo(orangeButton());

    // The new look is now the reference: capturing it again matches.
    assertThat((String) JsonPath.read(capture("catalog", BROWSER, orangeButton()), "$.outcome"))
        .isEqualTo("MATCH");
    String list = call("GET", "/api/v1/visual/baselines", null, reader).body();
    assertThat((List<String>) JsonPath.read(list, "$.items[*].id")).containsExactly(v2);
  }

  @Test
  void vis002ACaptureComparedWithAReplacedBaselineCannotBeApproved() {
    approved(id(capture("catalog", BROWSER, baselinePage())));
    String a = id(capture("catalog", BROWSER, orangeButton()));
    String b = id(capture("catalog", BROWSER, page(Color.GREEN, 120)));
    approved(a);

    String staleView = call("GET", "/api/v1/visual/comparisons/" + b, null, reader).body();
    assertThat((Boolean) JsonPath.read(staleView, "$.stale")).isTrue();
    var stale = review(b, "approve", "also fine", reviewer);
    assertThat(stale.statusCode()).as(stale.body()).isEqualTo(409);
    assertThat(stale.body()).contains("baseline-conflict");

    var rejected = review(b, "reject", "green was a mistake", reviewer);
    assertThat(rejected.statusCode()).isEqualTo(200);
    assertThat((String) JsonPath.read(rejected.body(), "$.review")).isEqualTo("REJECTED");
    assertThat((String) JsonPath.read(rejected.body(), "$.audit[0].action"))
        .isEqualTo("VISUAL_COMPARISON_REJECTED");
    assertThat(review(b, "reject", "again", reviewer).statusCode()).isEqualTo(200);
    assertThat(review(b, "approve", "changed my mind", reviewer).statusCode()).isEqualTo(409);
    assertThat(review(a, "reject", "too late", reviewer).statusCode()).isEqualTo(409);
  }

  @Test
  void vis006ABaselineFromAnotherBrowserVersionIsAVersionMismatch() {
    approved(id(capture("catalog", BROWSER, baselinePage())));
    String other = capture("catalog", "150.0.7810.0", baselinePage());
    assertThat((String) JsonPath.read(other, "$.outcome")).isEqualTo("VERSION_MISMATCH");
    assertThat((Integer) JsonPath.read(other, "$.diffPixels")).isZero();
    assertThat((String) JsonPath.read(other, "$.review")).isEqualTo("UNREVIEWED");
    // Approving it makes the new browser's capture the reference.
    String view = approved(id(other));
    String baseline =
        call(
                "GET",
                "/api/v1/visual/baselines/" + JsonPath.read(view, "$.approvedBaselineId"),
                null,
                reader)
            .body();
    assertThat((String) JsonPath.read(baseline, "$.baseline.browserVersion"))
        .isEqualTo("150.0.7810.0");
  }

  @Test
  void aSizeChangeIsADiffWithoutAPixelCount() {
    approved(id(capture("catalog", BROWSER, baselinePage())));
    BufferedImage taller = new BufferedImage(320, 260, BufferedImage.TYPE_INT_ARGB);
    String diff = capture("catalog", BROWSER, VisualImages.encodePng(taller));
    assertThat((String) JsonPath.read(diff, "$.outcome")).isEqualTo("DIFF");
    assertThat((Object) JsonPath.read(diff, "$.diffPixels")).isNull();
  }

  /** Random pixels barely compress: a real page screenshot is often well over 64 KB. */
  static byte[] noisyPage(long seed) {
    BufferedImage image = new BufferedImage(320, 200, BufferedImage.TYPE_INT_ARGB);
    java.util.Random random = new java.util.Random(seed);
    for (int y = 0; y < 200; y++) {
      for (int x = 0; x < 320; x++) {
        image.setRGB(x, y, 0xFF000000 | random.nextInt(0x1000000));
      }
    }
    return VisualImages.encodePng(image);
  }

  @Test
  void aSnapshotLargerThanTheJsonBodyCapIsAccepted() {
    // Regression: the 64 KB request cap for JSON bodies first refused every snapshot over 64 KB
    // (the live drill's catalog shot, 72 KB). Uploads stream with their own 5 MB limit.
    byte[] large = noisyPage(1);
    assertThat(large.length).isGreaterThan(64 * 1024);
    String first = capture("catalog", BROWSER, large);
    approved(id(first));
    assertThat((String) JsonPath.read(capture("catalog", BROWSER, noisyPage(1)), "$.outcome"))
        .isEqualTo("MATCH");
  }

  @Test
  void aRetriedUploadReturnsTheSameComparison() {
    Claim claim = running();
    var first = snapshot(claim, "catalog", BROWSER, baselinePage());
    var again = snapshot(claim, "catalog", BROWSER, baselinePage());
    assertThat(first.statusCode()).isEqualTo(201);
    assertThat(again.statusCode()).isEqualTo(200);
    assertThat(id(again.body())).isEqualTo(id(first.body()));
  }

  @Test
  void uploadsAreCheckedBeforeAnythingIsStored() {
    Claim claim = running();
    String good = "caseKey=" + CASE + "&name=catalog&viewport=" + VIEWPORT + "&browserVersion=1.2";
    assertThat(snapshot(claim.attemptId(), null, good, baselinePage()).statusCode()).isEqualTo(400);
    assertThat(
            snapshot(claim.attemptId(), claim.token(), good + "&url=x", baselinePage())
                .statusCode())
        .isEqualTo(400);
    assertThat(
            snapshot(
                    claim.attemptId(),
                    claim.token(),
                    "caseKey=no-such-case&name=catalog&viewport=" + VIEWPORT + "&browserVersion=1",
                    baselinePage())
                .statusCode())
        .isEqualTo(400);
    assertThat(
            snapshot(
                    claim.attemptId(),
                    claim.token(),
                    "caseKey=" + CASE + "&name=../x&viewport=" + VIEWPORT + "&browserVersion=1",
                    baselinePage())
                .statusCode())
        .isEqualTo(400);
    var text =
        snapshot(claim.attemptId(), claim.token(), good, "hello".getBytes(StandardCharsets.UTF_8));
    assertThat(text.statusCode()).isEqualTo(415);
    var bomb =
        snapshot(
            claim.attemptId(),
            claim.token(),
            good,
            dev.testgrid.api.visual.VisualDiffTest.pngHeaderOnly(100_000, 100_000));
    assertThat(bomb.statusCode()).as(bomb.body()).isEqualTo(415);
    assertThat(snapshot(claim.attemptId(), "wrong-lease", good, baselinePage()).statusCode())
        .isIn(404, 409, 410);
    assertThat(jdbc.sql("SELECT count(*) FROM visual_comparisons").query(Integer.class).single())
        .isZero();
  }

  @Test
  void baselineBytesAreKnownToTheOrphanSweeperAndRowsAreImmutable() {
    String view = approved(id(capture("catalog", BROWSER, baselinePage())));
    String baselineId = JsonPath.read(view, "$.approvedBaselineId");
    String key =
        jdbc.sql("SELECT storage_key FROM visual_baselines WHERE id = :id")
            .param("id", UUID.fromString(baselineId))
            .query(String.class)
            .single();
    assertThat(artifacts.knownKeys(List.of(key))).containsExactly(key);

    assertThatThrownBy(() ->
            jdbc.sql("UPDATE visual_baselines SET reason = 'edited' WHERE id = :id")
                .param("id", UUID.fromString(baselineId))
                .update())
        .hasMessageContaining("immutable");
    assertThatThrownBy(() ->
            jdbc.sql("DELETE FROM visual_baselines WHERE id = :id")
                .param("id", UUID.fromString(baselineId))
                .update())
        .hasMessageContaining("never deleted");
    assertThatThrownBy(
            () -> jdbc.sql("UPDATE visual_comparisons SET reviewed_by = 'mallory'").update())
        .hasMessageContaining("already reviewed");
  }

  @Test
  void theListFiltersByRunAndReview() {
    String first = capture("catalog", BROWSER, baselinePage());
    String runId =
        jdbc.sql("SELECT run_id::text FROM visual_comparisons").query(String.class).single();
    var pending = call("GET", "/api/v1/visual/comparisons?review=UNREVIEWED", null, reader);
    assertThat((List<String>) JsonPath.read(pending.body(), "$.items[*].id"))
        .containsExactly(id(first));
    var byRun = call("GET", "/api/v1/visual/comparisons?runId=" + runId, null, reader);
    assertThat((List<String>) JsonPath.read(byRun.body(), "$.items[*].id"))
        .containsExactly(id(first));
    var otherRun =
        call("GET", "/api/v1/visual/comparisons?runId=" + UUID.randomUUID(), null, reader);
    assertThat((List<?>) JsonPath.read(otherRun.body(), "$.items")).isEmpty();
    assertThat(call("GET", "/api/v1/visual/comparisons?review=MAYBE", null, reader).statusCode())
        .isEqualTo(400);
    assertThat(call("GET", "/api/v1/visual/comparisons?limit=0", null, reader).statusCode())
        .isEqualTo(400);
    assertThat(call("GET", "/api/v1/visual/comparisons?colour=red", null, reader).statusCode())
        .isEqualTo(400);
    assertThat(call("GET", "/api/v1/visual/comparisons", null, null).statusCode()).isEqualTo(401);
  }
}
