package dev.testgrid.api.metrics;

import dev.testgrid.api.dispatch.Topology;
import dev.testgrid.api.events.RunEventStreams;
import io.micrometer.core.instrument.Counter;
import io.micrometer.core.instrument.Gauge;
import io.micrometer.core.instrument.MeterRegistry;
import io.micrometer.core.instrument.Timer;
import java.time.Duration;
import java.time.OffsetDateTime;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicReference;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.amqp.core.AmqpAdmin;
import org.springframework.amqp.core.QueueInformation;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.context.SmartLifecycle;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Component;

/**
 * PRD-12 FR-5 (ARCHITECTURE §8): the TestGrid metrics on {@code /actuator/prometheus} (management
 * port, never published). Everything is read from PostgreSQL, the source of truth, by one poller
 * every {@code testgrid.metrics.poll-interval} (5 s), so a scrape never touches the database and no
 * service code carries metric calls:
 *
 * <ul>
 *   <li>{@code testgrid_queue_wait_seconds}: per claimed attempt, claim time minus the time the
 *       target became waiting (queued for attempt 1, the previous attempt's end for a retry);
 *   <li>{@code testgrid_attempt_duration_seconds} and {@code testgrid_attempts_total{status}}: per
 *       finished attempt, from claim to finish;
 *   <li>{@code testgrid_reaper_reclaimed_total}: attempts the reaper abandoned (lease expired);
 *   <li>gauges: active sessions, the cap, dispatched-but-unclaimed targets, unpublished outbox rows
 *       and the oldest one's age, the dead-letter queue depth and open SSE streams.
 * </ul>
 *
 * Counters start at zero when the API starts; attempts that finished before are not replayed.
 */
@Component
public class TestgridMetrics implements SmartLifecycle {

  private static final Logger log = LoggerFactory.getLogger(TestgridMetrics.class);

  private final MeterRegistry registry;
  private final JdbcClient jdbc;
  private final ObjectProvider<AmqpAdmin> admin;
  private final MetricsProperties properties;
  private final Timer queueWait;
  private final Timer attemptDuration;
  private final Counter reclaimed;
  private final ConcurrentHashMap<String, Counter> attempts = new ConcurrentHashMap<>();
  private final AtomicReference<Snapshot> snapshot = new AtomicReference<>(Snapshot.EMPTY);
  private ScheduledExecutorService poller;
  private OffsetDateTime watermark;

  /** The latest gauge values; NaN until read (Prometheus shows no sample rather than a lie). */
  record Snapshot(
      double active,
      double cap,
      double dispatchedUnclaimed,
      double outboxUnpublished,
      double outboxOldestAgeSeconds,
      double dlqDepth) {
    static final Snapshot EMPTY =
        new Snapshot(Double.NaN, Double.NaN, Double.NaN, Double.NaN, Double.NaN, Double.NaN);
  }

  public TestgridMetrics(
      MeterRegistry registry,
      JdbcClient jdbc,
      ObjectProvider<AmqpAdmin> admin,
      RunEventStreams streams,
      MetricsProperties properties) {
    this.registry = registry;
    this.jdbc = jdbc;
    this.admin = admin;
    this.properties = properties;
    this.queueWait =
        Timer.builder("testgrid.queue.wait")
            .description("Time a target waited from queued (or its previous attempt) to claim")
            .publishPercentileHistogram()
            .minimumExpectedValue(Duration.ofMillis(50))
            .maximumExpectedValue(Duration.ofMinutes(30))
            .register(registry);
    this.attemptDuration =
        Timer.builder("testgrid.attempt.duration")
            .description("Attempt duration from claim to finish")
            .publishPercentileHistogram()
            .minimumExpectedValue(Duration.ofMillis(100))
            .maximumExpectedValue(Duration.ofMinutes(30))
            .register(registry);
    this.reclaimed =
        Counter.builder("testgrid.reaper.reclaimed")
            .description("Attempts the reaper abandoned because their lease expired")
            .register(registry);
    gauge("testgrid.active.sessions", "Attempts CLAIMED or RUNNING", s -> s.active());
    gauge("testgrid.session.cap", "global_max_sessions in force", s -> s.cap());
    gauge(
        "testgrid.dispatched.unclaimed",
        "Targets handed to the broker that no worker claimed yet",
        s -> s.dispatchedUnclaimed());
    gauge(
        "testgrid.outbox.unpublished", "Outbox rows not yet published", s -> s.outboxUnpublished());
    Gauge.builder("testgrid.outbox.oldest.age", snapshot, r -> r.get().outboxOldestAgeSeconds())
        .description("Age of the oldest unpublished outbox row")
        .baseUnit("seconds")
        .register(registry);
    gauge("testgrid.dlq.depth", "Messages in " + Topology.DEAD_QUEUE, s -> s.dlqDepth());
    Gauge.builder("testgrid.sse.clients", streams, RunEventStreams::openStreams)
        .description("Open run event streams")
        .register(registry);
  }

  private void gauge(
      String name, String description, java.util.function.ToDoubleFunction<Snapshot> value) {
    Gauge.builder(name, snapshot, r -> value.applyAsDouble(r.get()))
        .description(description)
        .register(registry);
  }

  /** One pass: new claims and finishes since the last pass, then the gauges. */
  public synchronized void poll() {
    OffsetDateTime now = jdbc.sql("SELECT now()").query(OffsetDateTime.class).single();
    OffsetDateTime since = watermark;
    watermark = now;
    if (since != null) {
      observeClaims(since, now);
      observeFinishes(since, now);
    }
    snapshot.set(readGauges());
  }

  private void observeClaims(OffsetDateTime since, OffsetDateTime now) {
    jdbc.sql(
            """
            SELECT extract(epoch FROM a.claimed_at - coalesce(
                     (SELECT p.finished_at FROM attempts p
                       WHERE p.target_id = a.target_id AND p.attempt_no = a.attempt_no - 1),
                     t.queued_at)) * 1000 AS wait_ms
              FROM attempts a JOIN run_targets t ON t.id = a.target_id
             WHERE a.claimed_at > :since AND a.claimed_at <= :now
            """)
        .param("since", since)
        .param("now", now)
        .query((rs, i) -> rs.getDouble("wait_ms"))
        .list()
        .forEach(ms -> queueWait.record(Duration.ofMillis(Math.max(0, Math.round(ms)))));
  }

  private void observeFinishes(OffsetDateTime since, OffsetDateTime now) {
    jdbc.sql(
            """
            SELECT status, extract(epoch FROM finished_at - claimed_at) * 1000 AS ms
              FROM attempts
             WHERE finished_at > :since AND finished_at <= :now
            """)
        .param("since", since)
        .param("now", now)
        .query((rs, i) -> new Finished(rs.getString("status"), rs.getDouble("ms")))
        .list()
        .forEach(f -> {
          attemptDuration.record(Duration.ofMillis(Math.max(0, Math.round(f.ms()))));
          attempts
              .computeIfAbsent(
                  f.status(),
                  s ->
                      Counter.builder("testgrid.attempts")
                          .description("Finished attempts by status")
                          .tag("status", s)
                          .register(registry))
              .increment();
          if ("ABANDONED".equals(f.status())) {
            reclaimed.increment();
          }
        });
  }

  private record Finished(String status, double ms) {}

  private Snapshot readGauges() {
    Snapshot db =
        jdbc.sql(
                """
                SELECT (SELECT count(*) FROM attempts WHERE status IN ('CLAIMED', 'RUNNING')) AS active,
                       (SELECT global_max_sessions FROM scheduler_settings) AS cap,
                       (SELECT count(*) FROM run_targets
                         WHERE status = 'QUEUED' AND dispatched_at IS NOT NULL) AS dispatched,
                       (SELECT count(*) FROM outbox_events WHERE published_at IS NULL) AS unpublished,
                       (SELECT coalesce(extract(epoch FROM now() - min(created_at)), 0)
                          FROM outbox_events WHERE published_at IS NULL) AS oldest
                """)
            .query((rs, i) ->
                new Snapshot(
                    rs.getDouble("active"),
                    rs.getDouble("cap"),
                    rs.getDouble("dispatched"),
                    rs.getDouble("unpublished"),
                    rs.getDouble("oldest"),
                    Double.NaN))
            .single();
    return new Snapshot(
        db.active(),
        db.cap(),
        db.dispatchedUnclaimed(),
        db.outboxUnpublished(),
        db.outboxOldestAgeSeconds(),
        dlqDepth());
  }

  private double dlqDepth() {
    AmqpAdmin amqp = admin.getIfAvailable();
    if (amqp == null) {
      return Double.NaN;
    }
    try {
      QueueInformation info = amqp.getQueueInfo(Topology.DEAD_QUEUE);
      return info == null ? Double.NaN : info.getMessageCount();
    } catch (RuntimeException e) {
      return Double.NaN; // broker down: no sample, not a misleading zero
    }
  }

  @Override
  public synchronized void start() {
    if (poller != null) {
      return;
    }
    poller =
        Executors.newSingleThreadScheduledExecutor(r -> {
          Thread t = new Thread(r, "tg-metrics");
          t.setDaemon(true);
          return t;
        });
    long ms = properties.pollInterval().toMillis();
    poller.scheduleWithFixedDelay(
        () -> {
          try {
            poll();
          } catch (RuntimeException e) {
            log.warn("metrics poll failed: {}", e.getClass().getSimpleName());
          }
        },
        0,
        ms,
        TimeUnit.MILLISECONDS);
  }

  @Override
  public synchronized void stop() {
    if (poller != null) {
      poller.shutdownNow();
      poller = null;
    }
  }

  @Override
  public synchronized boolean isRunning() {
    return poller != null;
  }
}
