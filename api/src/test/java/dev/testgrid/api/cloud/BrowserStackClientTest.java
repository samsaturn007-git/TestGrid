package dev.testgrid.api.cloud;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import dev.testgrid.api.cloud.BrowserStackException.Kind;
import dev.testgrid.api.domain.ErrorClass;
import dev.testgrid.api.support.BrowserStackMock;
import dev.testgrid.api.support.BrowserStackMock.Scenario;
import java.net.http.HttpClient;
import java.time.Duration;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.atomic.AtomicLong;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

/**
 * PRD-09 FR-5, FR-7, AC-2 for the API's client, against the loopback mock (same fixtures as the
 * worker's contract tests). Sleeps are recorded, not waited; the clock is fake. No BrowserStack.
 */
class BrowserStackClientTest {

  private static final String USER = "test-only-user";
  private static final String KEY = "test-only-access-key-0123456789";
  private static final String SESSION = "5e551001" + "0".repeat(32);
  private static final String BUILD = "b0".repeat(20);
  private static BrowserStackMock mock;

  private final List<Long> sleeps = new ArrayList<>();
  private final AtomicLong nanos = new AtomicLong();

  @BeforeAll
  static void startMock() {
    mock = new BrowserStackMock(USER, KEY);
  }

  @AfterAll
  static void stopMock() {
    mock.close();
  }

  @BeforeEach
  void resetMock() {
    mock.reset();
  }

  private BrowserStackClient client(String key, Duration timeout) {
    return new BrowserStackClient(
        mock.url(),
        USER,
        key,
        HttpClient.newBuilder().followRedirects(HttpClient.Redirect.NEVER).build(),
        timeout,
        5,
        4,
        nanos::get,
        ms -> {
          sleeps.add(ms);
          nanos.addAndGet(ms * 1_000_000);
        },
        () -> 0.5,
        () -> 1_000_000L);
  }

  private BrowserStackClient client() {
    return client(KEY, Duration.ofSeconds(10));
  }

  @Test
  void readsASessionAndDropsThePublicUrl() throws Exception {
    var session = client().session(SESSION);
    assertThat(session.sessionId()).isEqualTo(SESSION);
    assertThat(session.buildId()).isEqualTo(BUILD);
    assertThat(session.status()).isEqualTo("done");
    assertThat(session.dashboardUrl())
        .isEqualTo("https://automate.browserstack.com/builds/" + BUILD + "/sessions/" + SESSION);
    assertThat(session.toString()).doesNotContain("auth_token").doesNotContain("FAKE-PUBLIC");
    var request = mock.requests().getFirst();
    assertThat(request.method()).isEqualTo("GET");
    assertThat(request.path()).isEqualTo("/automate/sessions/" + SESSION + ".json");
    assertThat(request.path()).doesNotContain(KEY).doesNotContain(USER);
    assertThat(sleeps).isEmpty();
  }

  @Test
  void readsABuild() throws Exception {
    mock.buildName("testgrid-abc");
    var build = client().build(BUILD);
    assertThat(build.buildId()).isEqualTo(BUILD);
    assertThat(build.name()).isEqualTo("testgrid-abc");
    assertThat(build.status()).isEqualTo("done");
  }

  @Test
  void wrongCredentialsAreConfigAndNeverRetried() {
    assertThatThrownBy(
            () -> client("wrong-access-key-0000000000", Duration.ofSeconds(10)).session(SESSION))
        .isInstanceOfSatisfying(
            BrowserStackException.class,
            e -> {
              assertThat(e.kind()).isEqualTo(Kind.AUTH);
              assertThat(e.errorClass()).isEqualTo(ErrorClass.CONFIG);
              assertThat(e.getMessage()).doesNotContain("wrong-access-key");
            });
    assertThat(mock.requests()).hasSize(1);
  }

  @Test
  void forbiddenIsConfigAndNeverRetried() {
    mock.scenario(Scenario.FORBIDDEN, 0);
    assertThatThrownBy(() -> client().session(SESSION))
        .isInstanceOfSatisfying(
            BrowserStackException.class,
            e -> {
              assertThat(e.kind()).isEqualTo(Kind.FORBIDDEN);
              assertThat(e.errorClass()).isEqualTo(ErrorClass.CONFIG);
            });
    assertThat(mock.requests()).hasSize(1);
  }

  @Test
  void a429WaitsOutRetryAfterThenSucceeds() throws Exception {
    mock.scenario(Scenario.RATE_LIMITED, 2);
    assertThat(client().session(SESSION).status()).isEqualTo("done");
    assertThat(mock.requests()).hasSize(3);
    assertThat(sleeps).containsExactly(1000L, 1000L);
  }

  @Test
  void a429WithoutRetryAfterBacksOff() throws Exception {
    mock.scenario(Scenario.RATE_LIMITED_NO_HEADER, 2);
    assertThat(client().session(SESSION).status()).isEqualTo("done");
    // 1 s then 2 s; random() = 0.5 means no jitter.
    assertThat(sleeps).containsExactly(1000L, 2000L);
  }

  @Test
  void aRetryAfterLongerThan60SecondsIsNotWaitedOut() {
    mock.scenario(Scenario.RATE_LIMITED_LONG, 0);
    assertThatThrownBy(() -> client().session(SESSION))
        .isInstanceOfSatisfying(
            BrowserStackException.class,
            e -> {
              assertThat(e.kind()).isEqualTo(Kind.RATE_LIMITED);
              assertThat(e.transientFailure()).isTrue();
            });
    assertThat(mock.requests()).hasSize(1);
    assertThat(sleeps).isEmpty();
  }

  @Test
  void rateLimitedFourTimesGivesUp() {
    mock.scenario(Scenario.RATE_LIMITED, 10);
    assertThatThrownBy(() -> client().session(SESSION))
        .isInstanceOfSatisfying(
            BrowserStackException.class, e -> assertThat(e.kind()).isEqualTo(Kind.RATE_LIMITED));
    assertThat(mock.requests()).hasSize(BrowserStackClient.MAX_ATTEMPTS);
  }

  @Test
  void serverErrorsAreRetriedWithBackoff() throws Exception {
    mock.scenario(Scenario.SERVER_ERROR, 2);
    assertThat(client().session(SESSION).status()).isEqualTo("done");
    assertThat(sleeps).containsExactly(1000L, 2000L);
    mock.reset();
    mock.scenario(Scenario.SERVER_ERROR, 10);
    sleeps.clear();
    assertThatThrownBy(() -> client().session(SESSION))
        .isInstanceOfSatisfying(
            BrowserStackException.class,
            e -> {
              assertThat(e.kind()).isEqualTo(Kind.UNAVAILABLE);
              assertThat(e.errorClass()).isEqualTo(ErrorClass.NETWORK);
            });
    assertThat(mock.requests()).hasSize(4);
    assertThat(sleeps).containsExactly(1000L, 2000L, 4000L);
  }

  @Test
  void aSlowAnswerTimesOut() {
    mock.scenario(Scenario.SLOW, 0);
    assertThatThrownBy(() -> client(KEY, Duration.ofMillis(200)).session(SESSION))
        .isInstanceOfSatisfying(
            BrowserStackException.class,
            e -> {
              assertThat(e.kind()).isEqualTo(Kind.TIMEOUT);
              assertThat(e.getMessage()).contains("within 200 ms");
            });
    assertThat(mock.requests()).hasSize(4);
  }

  @Test
  void anUnknownSessionIsNotFoundAndNotRetried() {
    mock.scenario(Scenario.NOT_FOUND, 0);
    assertThatThrownBy(() -> client().session(SESSION))
        .isInstanceOfSatisfying(
            BrowserStackException.class,
            e -> {
              assertThat(e.kind()).isEqualTo(Kind.NOT_FOUND);
              assertThat(e.transientFailure()).isFalse();
            });
    assertThat(mock.requests()).hasSize(1);
  }

  @Test
  void idsAreCheckedBeforeTheyEnterAPath() {
    for (String bad : List.of("../plan", SESSION.toUpperCase(), SESSION + "0", "")) {
      assertThatThrownBy(() -> client().session(bad))
          .as(bad)
          .isInstanceOfSatisfying(
              BrowserStackException.class, e -> assertThat(e.kind()).isEqualTo(Kind.BAD_RESPONSE));
    }
    assertThat(mock.requests()).isEmpty();
  }

  @Test
  void aTimeoutAbove10SecondsIsRefused() {
    assertThatThrownBy(() -> client(KEY, Duration.ofSeconds(11)))
        .isInstanceOf(IllegalArgumentException.class);
  }

  @Test
  void retryAfterIsSecondsOrAnHttpDate() {
    BrowserStackClient client = client();
    assertThat(client.retryAfterMillis("3")).isEqualTo(3000L);
    assertThat(client.retryAfterMillis(null)).isNull();
    assertThat(client.retryAfterMillis("soon")).isNull();
    // The fake clock is 1,000,000 ms after the epoch; this date is 5 s later.
    assertThat(client.retryAfterMillis("Thu, 01 Jan 1970 00:16:45 GMT")).isEqualTo(5000L);
  }

  @Test
  void theTokenBucketAllowsABurstThenPacesCalls() throws Exception {
    AtomicLong clock = new AtomicLong();
    List<Long> waits = new ArrayList<>();
    TokenBucket bucket =
        new TokenBucket(
            5,
            4,
            clock::get,
            ms -> {
              waits.add(ms);
              clock.addAndGet(ms * 1_000_000);
            });
    for (int i = 0; i < 5; i++) {
      bucket.take();
    }
    assertThat(waits).isEmpty();
    bucket.take();
    assertThat(waits).containsExactly(250L);
  }
}
