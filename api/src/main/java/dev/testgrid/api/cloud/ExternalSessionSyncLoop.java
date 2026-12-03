package dev.testgrid.api.cloud;

import java.util.concurrent.atomic.AtomicBoolean;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.context.SmartLifecycle;
import org.springframework.stereotype.Component;

/**
 * Runs {@link ExternalSessionSync} every {@code testgrid.browserstack.sync.interval-ms}, on one
 * daemon thread, and only on a deployment where BrowserStack is available: without credentials no
 * thread starts and nothing is called.
 */
@Component
@ConditionalOnProperty(
    prefix = "testgrid.browserstack.sync",
    name = "loop-enabled",
    havingValue = "true",
    matchIfMissing = true)
public class ExternalSessionSyncLoop implements SmartLifecycle {

  private static final Logger log = LoggerFactory.getLogger(ExternalSessionSyncLoop.class);

  private final ExternalSessionSync sync;
  private final BrowserStackSyncProperties properties;
  private final AtomicBoolean running = new AtomicBoolean();
  private Thread thread;

  public ExternalSessionSyncLoop(ExternalSessionSync sync, BrowserStackSyncProperties properties) {
    this.sync = sync;
    this.properties = properties;
  }

  @Override
  public synchronized void start() {
    if (!sync.enabled()) {
      return;
    }
    if (running.compareAndSet(false, true)) {
      thread = Thread.ofPlatform().daemon().name("tg-cloud-sync").start(this::loop);
      log.info("external session sync started intervalMs={}", properties.intervalMs());
    }
  }

  @Override
  public synchronized void stop() {
    if (running.compareAndSet(true, false)) {
      thread.interrupt();
      try {
        thread.join(5000);
      } catch (InterruptedException e) {
        Thread.currentThread().interrupt();
      }
    }
  }

  @Override
  public boolean isRunning() {
    return running.get();
  }

  private void loop() {
    while (running.get()) {
      try {
        Thread.sleep(properties.intervalMs());
        sync.syncOnce();
      } catch (InterruptedException e) {
        Thread.currentThread().interrupt();
        return;
      } catch (RuntimeException e) {
        log.warn("external session sync failed; retrying next interval: {}", e.toString());
      }
    }
  }
}
