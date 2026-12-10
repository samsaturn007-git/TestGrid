package dev.testgrid.api.internal;

import static org.assertj.core.api.Assertions.assertThat;

import dev.testgrid.api.metrics.TestgridMetrics;
import io.micrometer.core.instrument.MeterRegistry;
import java.util.Map;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;

/**
 * PRD-12 FR-5 (OBS-002 seed): the TestGrid metrics follow the database. A claimed and completed
 * attempt shows up as one queue-wait sample, one attempt-duration sample and one PASSED attempt;
 * the gauges show the session in use and the cap while it runs. The poll is called directly here;
 * in the running API a background thread calls it every 5 s.
 */
class MetricsApiTest extends WorkerApiTestBase {

  @Autowired TestgridMetrics metrics;
  @Autowired MeterRegistry registry;

  private double gauge(String name) {
    return registry.get(name).gauge().value();
  }

  private double passed() {
    var counter = registry.find("testgrid.attempts").tag("status", "PASSED").counter();
    return counter == null ? 0 : counter.count();
  }

  @Test
  void obs002ClaimsFinishesAndGaugesComeFromTheDatabase() {
    metrics.poll(); // sets the watermark: earlier attempts are not replayed
    long waits = registry.get("testgrid.queue.wait").timer().count();
    long durations = registry.get("testgrid.attempt.duration").timer().count();
    double passedBefore = passed();

    createRun("checkout-smoke", null, "chromium");
    Claim claim = claim("chromium");
    assertThat(start(claim).statusCode()).isEqualTo(200);
    metrics.poll();
    assertThat(registry.get("testgrid.queue.wait").timer().count()).isEqualTo(waits + 1);
    assertThat(gauge("testgrid.active.sessions")).isEqualTo(1.0);
    assertThat(gauge("testgrid.session.cap")).isGreaterThanOrEqualTo(1.0);
    assertThat(gauge("testgrid.outbox.unpublished")).isGreaterThanOrEqualTo(0.0);
    assertThat(gauge("testgrid.sse.clients")).isZero();

    var done = complete(claim, "k", "COMPLETED_WITH_RESULTS", checkoutResults(Map.of()));
    assertThat(done.statusCode()).as(done.body()).isEqualTo(200);
    metrics.poll();
    assertThat(registry.get("testgrid.attempt.duration").timer().count()).isEqualTo(durations + 1);
    assertThat(passed()).isEqualTo(passedBefore + 1);
    assertThat(gauge("testgrid.active.sessions")).isZero();

    // A second poll with nothing new observes nothing twice.
    metrics.poll();
    assertThat(registry.get("testgrid.attempt.duration").timer().count()).isEqualTo(durations + 1);
  }
}
