package dev.testgrid.api.cloud;

import dev.testgrid.api.domain.ErrorClass;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Component;

/**
 * PRD-09 FR-5, AC-3: reads the sessions the cloud worker recorded from BrowserStack and stores what
 * it says. A session is <em>verified</em> when BrowserStack places it in the recorded build and
 * that build is named {@code testgrid-<runId>} (the name the worker gave it); only then is its
 * dashboard link kept. Nothing here changes a target's status (FR-6, {@link CloudStatusMapping}).
 */
@Component
public class ExternalSessionSync {

  private static final Logger log = LoggerFactory.getLogger(ExternalSessionSync.class);

  /** What one pass did. */
  public record Pass(int read, int verified, int gaveUp, String stoppedBecause) {}

  private final CloudAvailability availability;
  private final BrowserStackSyncProperties properties;
  private final ExternalSessionRepository sessions;
  private BrowserStackClient client;

  public ExternalSessionSync(
      CloudAvailability availability,
      BrowserStackSyncProperties properties,
      ExternalSessionRepository sessions) {
    this.availability = availability;
    this.properties = properties;
    this.sessions = sessions;
  }

  public boolean enabled() {
    return availability.browserstack().available();
  }

  private synchronized BrowserStackClient client() {
    if (client == null) {
      BrowserStackProperties settings = availability.settings();
      client =
          new BrowserStackClient(properties.apiUrl(), settings.username(), settings.accessKey());
    }
    return client;
  }

  /**
   * One pass over up to {@code batchSize} due sessions. A CONFIG or NETWORK failure ends the pass
   * (the next interval tries again, so wrong credentials cost one call per interval); an unknown
   * session or a nonsense answer is given up on.
   */
  public Pass syncOnce() throws InterruptedException {
    if (!enabled()) {
      return new Pass(0, 0, 0, "not available");
    }
    List<ExternalSessionRepository.Pending> due = sessions.pending(properties.batchSize());
    Map<String, BrowserStackClient.RemoteBuild> builds = new HashMap<>();
    int read = 0;
    int verified = 0;
    int gaveUp = 0;
    for (ExternalSessionRepository.Pending pending : due) {
      try {
        BrowserStackClient.RemoteSession session = client().session(pending.sessionId());
        boolean sameBuild = pending.buildId().equals(session.buildId());
        BrowserStackClient.RemoteBuild build = null;
        if (sameBuild) {
          build = builds.get(pending.buildId());
          if (build == null) {
            build = client().build(pending.buildId());
            builds.put(pending.buildId(), build);
          }
        }
        boolean ok = sameBuild && ("testgrid-" + pending.runId()).equals(build.name());
        sessions.update(pending.id(), session.status(), ok, session.dashboardUrl());
        read++;
        if (ok) {
          verified++;
        } else {
          log.warn(
              "external session {} not verified: BrowserStack places it in build {}, expected {}"
                  + " named testgrid-{}",
              pending.sessionId(),
              session.buildId(),
              pending.buildId(),
              pending.runId());
        }
      } catch (BrowserStackException e) {
        if (!e.transientFailure() && e.errorClass() != ErrorClass.CONFIG) {
          sessions.giveUp(pending.id());
          gaveUp++;
          log.warn(
              "external session {} given up: {} ({})",
              pending.sessionId(),
              e.getMessage(),
              e.errorClass());
          continue;
        }
        log.warn(
            "external session sync stopped for this interval: {} ({})",
            e.getMessage(),
            e.errorClass());
        return new Pass(read, verified, gaveUp, e.errorClass().name());
      }
    }
    if (!due.isEmpty()) {
      log.info("external session sync read={} verified={} gaveUp={}", read, verified, gaveUp);
    }
    return new Pass(read, verified, gaveUp, null);
  }
}
