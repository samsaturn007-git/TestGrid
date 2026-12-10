package dev.testgrid.api.auth;

import dev.testgrid.api.problem.ProblemType;
import io.github.bucket4j.Bucket;
import io.github.bucket4j.ConsumptionProbe;
import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import java.io.IOException;
import java.time.Duration;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.TimeUnit;
import java.util.regex.Pattern;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.http.HttpHeaders;
import org.springframework.web.filter.OncePerRequestFilter;

/**
 * PRD-12 FR-2: per-token token buckets (bucket4j) on run creation and on quarantine changes. Runs
 * after authorization, so only a request that would otherwise be served spends a token; an
 * exhausted bucket is {@code 429 rate-limited} with {@code Retry-After} in whole seconds.
 *
 * <p>Buckets live in this process, one per (token, limit): two API replicas would each allow the
 * full rate. The map holds at most two buckets per token row, so it is bounded by the tokens an
 * admin created.
 */
public class RateLimitFilter extends OncePerRequestFilter {

  enum Limit {
    RUNS,
    QUARANTINES
  }

  private static final Logger log = LoggerFactory.getLogger(RateLimitFilter.class);
  private static final Pattern RUN_CREATES =
      Pattern.compile("/api/v1/(projects/[^/]+/runs|runs/[^/]+/rerun)");
  private static final Pattern QUARANTINE_WRITES =
      Pattern.compile("/api/v1/(projects/[^/]+/quarantines|quarantines/[^/]+)");

  private final RateLimitProperties properties;
  private final ProblemWriter problems;
  private final Map<String, Bucket> buckets = new ConcurrentHashMap<>();

  public RateLimitFilter(RateLimitProperties properties, ProblemWriter problems) {
    this.properties = properties;
    this.problems = problems;
  }

  static Optional<Limit> limitFor(String method, String path) {
    if (method.equals("POST") && RUN_CREATES.matcher(path).matches()) {
      return Optional.of(Limit.RUNS);
    }
    if ((method.equals("POST") || method.equals("DELETE"))
        && QUARANTINE_WRITES.matcher(path).matches()) {
      return Optional.of(Limit.QUARANTINES);
    }
    return Optional.empty();
  }

  private int perMinute(Limit limit) {
    return limit == Limit.RUNS ? properties.runsPerMinute() : properties.quarantinesPerMinute();
  }

  @Override
  protected void doFilterInternal(
      HttpServletRequest request, HttpServletResponse response, FilterChain chain)
      throws ServletException, IOException {
    Optional<Limit> limit = limitFor(request.getMethod(), request.getRequestURI());
    Optional<ApiPrincipal> principal = ApiPrincipal.current();
    if (limit.isEmpty() || principal.isEmpty() || perMinute(limit.get()) == 0) {
      chain.doFilter(request, response);
      return;
    }
    Bucket bucket = bucket(principal.get().tokenId(), limit.get());
    ConsumptionProbe probe = bucket.tryConsumeAndReturnRemaining(1);
    if (probe.isConsumed()) {
      chain.doFilter(request, response);
      return;
    }
    long seconds = Math.max(1, TimeUnit.NANOSECONDS.toSeconds(probe.getNanosToWaitForRefill()) + 1);
    log.warn(
        "rate limit {} reached for token {}; retry in {} s",
        limit.get(),
        principal.get().name(),
        seconds);
    response.setHeader(HttpHeaders.RETRY_AFTER, Long.toString(seconds));
    problems.write(
        request,
        response,
        ProblemType.RATE_LIMITED,
        "at most "
            + perMinute(limit.get())
            + " requests a minute here; retry in "
            + seconds
            + " s");
  }

  private Bucket bucket(UUID tokenId, Limit limit) {
    int rate = perMinute(limit);
    // Greedy refill: one token every (60 / rate) s rather than all of them at the minute mark, so a
    // client that waits Retry-After gets in instead of meeting a burst of others.
    return buckets.computeIfAbsent(
        tokenId + ":" + limit,
        k ->
            Bucket.builder()
                .addLimit(l -> l.capacity(rate).refillGreedy(rate, Duration.ofMinutes(1)))
                .build());
  }
}
