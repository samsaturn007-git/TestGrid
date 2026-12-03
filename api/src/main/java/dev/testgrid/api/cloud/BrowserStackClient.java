package dev.testgrid.api.cloud;

import com.fasterxml.jackson.annotation.JsonProperty;
import dev.testgrid.api.cloud.BrowserStackException.Kind;
import java.io.IOException;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.net.http.HttpTimeoutException;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.time.ZonedDateTime;
import java.time.format.DateTimeFormatter;
import java.time.format.DateTimeParseException;
import java.util.Base64;
import java.util.concurrent.ThreadLocalRandom;
import java.util.function.DoubleSupplier;
import java.util.function.LongSupplier;
import java.util.regex.Pattern;
import tools.jackson.core.JacksonException;
import tools.jackson.databind.DeserializationFeature;
import tools.jackson.databind.json.JsonMapper;

/**
 * PRD-09 FR-5: BrowserStack Automate's REST API as the API reads it (one session, one build). Paths
 * and shapes are the documented ones (docs/integrations/browserstack.md §4); the rules match the
 * worker's client (§7):
 *
 * <ul>
 *   <li>credentials only in the Authorization header, never a URL, a message or a log line;
 *   <li>ids must be 40 lowercase hex before they enter a path;
 *   <li>a token bucket, 10 s per request, no redirects;
 *   <li>up to 4 attempts for 429 (Retry-After when sent, refused above 60 s; otherwise 1, 2, 4 s
 *       ±20 %), 5xx, network errors and timeouts; 401 and 403 are CONFIG and never retried;
 *   <li>{@code public_url} (it carries an auth token) is never read; {@code browser_url} is kept
 *       only on {@code https://automate.browserstack.com/}.
 * </ul>
 */
public class BrowserStackClient {

  public static final String DEFAULT_BASE_URL = "https://api.browserstack.com";
  static final Duration TIMEOUT = Duration.ofSeconds(10);
  static final int MAX_ATTEMPTS = 4;
  static final long MAX_RETRY_AFTER_MS = 60_000;
  static final int MAX_BODY_CHARS = 1_000_000;
  static final Pattern HEX40 = Pattern.compile("^[0-9a-f]{40}$");
  // The same rule as the external_sessions.dashboard_url CHECK (V17).
  static final Pattern DASHBOARD_URL =
      Pattern.compile("^https://automate\\.browserstack\\.com/[A-Za-z0-9/._-]{1,200}$");

  @FunctionalInterface
  public interface Sleeper {
    void sleep(long millis) throws InterruptedException;
  }

  /** One session as TestGrid keeps it: BrowserStack's status as sent, and the dashboard link. */
  public record RemoteSession(
      String sessionId, String buildId, String status, String dashboardUrl) {}

  public record RemoteBuild(String buildId, String name, String status) {}

  // Only the fields read; everything else (public_url included) is ignored while parsing.
  record SessionEnvelope(@JsonProperty("automation_session") RawSession session) {}

  record RawSession(
      @JsonProperty("hashed_id") String hashedId,
      String status,
      @JsonProperty("build_hashed_id") String buildHashedId,
      @JsonProperty("browser_url") String browserUrl) {}

  record BuildEnvelope(BuildBody build) {}

  record BuildBody(@JsonProperty("automation_build") RawBuild automationBuild) {}

  record RawBuild(@JsonProperty("hashed_id") String hashedId, String name, String status) {}

  private static final JsonMapper JSON =
      JsonMapper.builder().disable(DeserializationFeature.FAIL_ON_UNKNOWN_PROPERTIES).build();

  private final URI base;
  private final Duration timeout;
  private final String authorization;
  private final HttpClient http;
  private final TokenBucket bucket;
  private final Sleeper sleeper;
  private final DoubleSupplier random;
  private final LongSupplier clockMillis;

  public BrowserStackClient(String baseUrl, String username, String accessKey) {
    this(
        baseUrl,
        username,
        accessKey,
        HttpClient.newBuilder()
            .connectTimeout(TIMEOUT)
            .followRedirects(HttpClient.Redirect.NEVER)
            .build(),
        TIMEOUT,
        5,
        4,
        System::nanoTime,
        Thread::sleep,
        () -> ThreadLocalRandom.current().nextDouble(),
        System::currentTimeMillis);
  }

  BrowserStackClient(
      String baseUrl,
      String username,
      String accessKey,
      HttpClient http,
      Duration timeout,
      int burst,
      double perSecond,
      LongSupplier nanoTime,
      Sleeper sleeper,
      DoubleSupplier random,
      LongSupplier clockMillis) {
    if (username == null || username.isBlank() || accessKey == null || accessKey.isBlank()) {
      throw new BrowserStackException(
          Kind.AUTH, "BrowserStack username and access key are required", null);
    }
    if (timeout.compareTo(TIMEOUT) > 0) {
      throw new IllegalArgumentException("a BrowserStack request may wait at most 10 s (FR-5)");
    }
    this.base = URI.create(baseUrl.replaceAll("/+$", ""));
    this.timeout = timeout;
    this.authorization =
        "Basic "
            + Base64.getEncoder()
                .encodeToString((username + ":" + accessKey).getBytes(StandardCharsets.UTF_8));
    this.http = http;
    this.bucket = new TokenBucket(burst, perSecond, nanoTime, sleeper);
    this.sleeper = sleeper;
    this.random = random;
    this.clockMillis = clockMillis;
  }

  /** {@code GET /automate/sessions/{id}.json}. */
  public RemoteSession session(String sessionId) throws InterruptedException {
    String body = get("/automate/sessions/" + hex(sessionId) + ".json");
    RawSession raw = parse(body, SessionEnvelope.class).session();
    if (raw == null
        || raw.hashedId() == null
        || !HEX40.matcher(raw.hashedId()).matches()
        || raw.status() == null
        || raw.status().isEmpty()
        || raw.status().length() > 40
        || (raw.buildHashedId() != null && !HEX40.matcher(raw.buildHashedId()).matches())) {
      throw badShape();
    }
    String url = raw.browserUrl();
    return new RemoteSession(
        raw.hashedId(),
        raw.buildHashedId(),
        raw.status(),
        url != null && DASHBOARD_URL.matcher(url).matches() ? url : null);
  }

  /** {@code GET /automate/builds/{id}.json}: the build's name and status (its sessions unread). */
  public RemoteBuild build(String buildId) throws InterruptedException {
    String body = get("/automate/builds/" + hex(buildId) + ".json");
    BuildBody build = parse(body, BuildEnvelope.class).build();
    RawBuild raw = build == null ? null : build.automationBuild();
    if (raw == null
        || raw.hashedId() == null
        || !HEX40.matcher(raw.hashedId()).matches()
        || raw.name() == null
        || raw.name().length() > 255) {
      throw badShape();
    }
    return new RemoteBuild(raw.hashedId(), raw.name(), raw.status());
  }

  private static <T> T parse(String body, Class<T> type) {
    try {
      T value = JSON.readValue(body, type);
      if (value == null) {
        throw badShape();
      }
      return value;
    } catch (JacksonException e) {
      throw badShape();
    }
  }

  private static BrowserStackException badShape() {
    return new BrowserStackException(
        Kind.BAD_RESPONSE, "BrowserStack answered with an unexpected shape", null);
  }

  private String get(String path) throws InterruptedException {
    BrowserStackException last = null;
    for (int attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
      bucket.take();
      HttpRequest request =
          HttpRequest.newBuilder(URI.create(base + path))
              .timeout(timeout)
              .header("Authorization", authorization)
              .header("Accept", "application/json")
              .GET()
              .build();
      HttpResponse<String> response;
      try {
        response = http.send(request, HttpResponse.BodyHandlers.ofString(StandardCharsets.UTF_8));
      } catch (HttpTimeoutException e) {
        last =
            new BrowserStackException(
                Kind.TIMEOUT,
                "BrowserStack did not answer GET " + path + " within " + timeout.toMillis() + " ms",
                null);
        backoff(attempt);
        continue;
      } catch (IOException e) {
        last =
            new BrowserStackException(
                Kind.UNAVAILABLE, "BrowserStack could not be reached for GET " + path, null);
        backoff(attempt);
        continue;
      }
      int status = response.statusCode();
      if (status == 401) {
        throw new BrowserStackException(
            Kind.AUTH, "BrowserStack refused the username or access key (401)", status);
      }
      if (status == 403) {
        throw new BrowserStackException(
            Kind.FORBIDDEN, "BrowserStack refused access for these credentials (403)", status);
      }
      if (status == 404) {
        throw new BrowserStackException(
            Kind.NOT_FOUND, "BrowserStack has no " + path + " (404)", status);
      }
      if (status == 429) {
        Long wait = retryAfterMillis(response.headers().firstValue("Retry-After").orElse(null));
        last = new BrowserStackException(Kind.RATE_LIMITED, "BrowserStack rate limit (429)", 429);
        if (wait != null && wait > MAX_RETRY_AFTER_MS) {
          throw last;
        }
        if (attempt < MAX_ATTEMPTS) {
          if (wait == null) {
            backoff(attempt);
          } else {
            sleeper.sleep(wait);
          }
        }
        continue;
      }
      if (status >= 500) {
        last =
            new BrowserStackException(Kind.UNAVAILABLE, "BrowserStack answered " + status, status);
        backoff(attempt);
        continue;
      }
      if (status < 200 || status >= 300) {
        throw new BrowserStackException(
            Kind.BAD_RESPONSE, "BrowserStack answered " + status, status);
      }
      String body = response.body();
      if (body == null || body.length() > MAX_BODY_CHARS) {
        throw badShape();
      }
      return body;
    }
    throw last;
  }

  /** Retry-After as delta seconds or an HTTP date; null when absent or unreadable. */
  Long retryAfterMillis(String header) {
    if (header == null) {
      return null;
    }
    String value = header.trim();
    if (value.matches("^[0-9]{1,6}$")) {
      return Long.parseLong(value) * 1000;
    }
    try {
      long at =
          ZonedDateTime.parse(value, DateTimeFormatter.RFC_1123_DATE_TIME)
              .toInstant()
              .toEpochMilli();
      return Math.max(0, at - clockMillis.getAsLong());
    } catch (DateTimeParseException e) {
      return null;
    }
  }

  private void backoff(int attempt) throws InterruptedException {
    if (attempt >= MAX_ATTEMPTS) {
      return;
    }
    long base = 1000L << (attempt - 1);
    sleeper.sleep(Math.round(base * (1 + 0.2 * (2 * random.getAsDouble() - 1))));
  }

  private static String hex(String id) {
    if (id == null || !HEX40.matcher(id).matches()) {
      throw new BrowserStackException(
          Kind.BAD_RESPONSE, "not a BrowserStack build or session id", null);
    }
    return id;
  }
}
