package dev.testgrid.api.cloud;

import java.util.function.LongSupplier;

/**
 * At most {@code capacity} calls at once, refilled at {@code refillPerSecond} (PRD-09 FR-5).
 * BrowserStack publishes 1600 requests per 5 minutes per user (5.3 a second); the default, 4 a
 * second, stays under it with the worker's own client running too.
 */
final class TokenBucket {

  private final double capacity;
  private final double refillPerSecond;
  private final LongSupplier nanoTime;
  private final BrowserStackClient.Sleeper sleeper;
  private double tokens;
  private long last;

  TokenBucket(
      int capacity,
      double refillPerSecond,
      LongSupplier nanoTime,
      BrowserStackClient.Sleeper sleeper) {
    if (capacity < 1 || refillPerSecond <= 0) {
      throw new IllegalArgumentException("a token bucket needs capacity >= 1 and a positive rate");
    }
    this.capacity = capacity;
    this.refillPerSecond = refillPerSecond;
    this.nanoTime = nanoTime;
    this.sleeper = sleeper;
    this.tokens = capacity;
    this.last = nanoTime.getAsLong();
  }

  synchronized void take() throws InterruptedException {
    while (true) {
      long now = nanoTime.getAsLong();
      tokens = Math.min(capacity, tokens + (now - last) / 1e9 * refillPerSecond);
      last = now;
      if (tokens >= 1) {
        tokens -= 1;
        return;
      }
      sleeper.sleep((long) Math.ceil((1 - tokens) / refillPerSecond * 1000));
    }
  }
}
