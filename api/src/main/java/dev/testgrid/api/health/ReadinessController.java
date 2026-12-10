package dev.testgrid.api.health;

import dev.testgrid.api.artifact.ArtifactStore;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.amqp.rabbit.connection.Connection;
import org.springframework.amqp.rabbit.connection.ConnectionFactory;
import org.springframework.http.ResponseEntity;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RestController;

/**
 * Readiness (PRD-10 D9, CONFLICT_REGISTER N53; PRD-12 FR-6 adds the store): can this API serve
 * right now? {@code 200} when the database and the broker answer and the artifact store is
 * writable, each within 2 s, else {@code 503} naming which is down. {@code /healthz} stays liveness
 * only, so a database restart never makes Docker restart the API.
 */
@RestController
public class ReadinessController {

  private static final Logger log = LoggerFactory.getLogger(ReadinessController.class);
  static final long CHECK_TIMEOUT_MS = 2000;

  // A blocked check (a pool waiting for a dead database) times out here, not in the request.
  private final ExecutorService checks = Executors.newVirtualThreadPerTaskExecutor();
  private final JdbcClient jdbc;
  private final ConnectionFactory broker;
  private final ArtifactStore store;

  public ReadinessController(JdbcClient jdbc, ConnectionFactory broker, ArtifactStore store) {
    this.jdbc = jdbc;
    this.broker = broker;
    this.store = store;
  }

  @GetMapping("/readyz")
  public ResponseEntity<Map<String, String>> ready() {
    String database = check("database", () -> jdbc.sql("SELECT 1").query(Integer.class).single());
    String rabbit =
        check(
            "broker",
            () -> {
              try (Connection connection = broker.createConnection()) {
                if (!connection.isOpen()) {
                  throw new IllegalStateException("connection closed");
                }
              }
            });
    String artifacts =
        check(
            "artifact store",
            () -> {
              try {
                store.checkWritable();
              } catch (java.io.IOException e) {
                throw new java.io.UncheckedIOException(e);
              }
            });
    boolean up = "UP".equals(database) && "UP".equals(rabbit) && "UP".equals(artifacts);
    Map<String, String> body = new LinkedHashMap<>();
    body.put("status", up ? "UP" : "DOWN");
    body.put("database", database);
    body.put("broker", rabbit);
    body.put("artifactStore", artifacts);
    return ResponseEntity.status(up ? 200 : 503).body(body);
  }

  private String check(String name, Runnable probe) {
    try {
      CompletableFuture.runAsync(probe, checks).get(CHECK_TIMEOUT_MS, TimeUnit.MILLISECONDS);
      return "UP";
    } catch (InterruptedException e) {
      Thread.currentThread().interrupt();
      return "DOWN";
    } catch (Exception e) {
      log.warn("readiness: {} is down: {}", name, e.toString());
      return "DOWN";
    }
  }
}
