package dev.testgrid.api.cloud;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.util.List;
import org.junit.jupiter.api.Test;

/** PRD-09 FR-5 settings: where the sync may call, how often, and that it is off without creds. */
class ExternalSessionSyncSettingsTest {

  private static BrowserStackSyncProperties props(String url) {
    return new BrowserStackSyncProperties(true, 15000, 20, url);
  }

  @Test
  void theApiUrlIsBrowserStackOrALoopbackMockOnly() {
    assertThat(props("https://api.browserstack.com").apiUrl())
        .isEqualTo(BrowserStackClient.DEFAULT_BASE_URL);
    assertThat(props("http://127.0.0.1:8099").apiUrl()).isEqualTo("http://127.0.0.1:8099");
    for (String bad :
        List.of(
            "http://api.browserstack.com",
            "https://api.browserstack.com.evil.test",
            "https://example.com",
            "http://localhost:8099",
            "http://127.0.0.1:8099/path",
            "http://10.0.0.1:80")) {
      assertThatThrownBy(() -> props(bad)).as(bad).isInstanceOf(IllegalArgumentException.class);
    }
  }

  @Test
  void intervalAndBatchAreBounded() {
    assertThatThrownBy(() ->
            new BrowserStackSyncProperties(true, 999, 20, BrowserStackClient.DEFAULT_BASE_URL))
        .isInstanceOf(IllegalArgumentException.class);
    assertThatThrownBy(() ->
            new BrowserStackSyncProperties(true, 15000, 0, BrowserStackClient.DEFAULT_BASE_URL))
        .isInstanceOf(IllegalArgumentException.class);
    assertThatThrownBy(() ->
            new BrowserStackSyncProperties(true, 15000, 101, BrowserStackClient.DEFAULT_BASE_URL))
        .isInstanceOf(IllegalArgumentException.class);
  }

  @Test
  void withoutCredentialsNoThreadStartsAndAPassCallsNothing() throws Exception {
    var availability = new CloudAvailability(new BrowserStackProperties(true, "", ""));
    // The repository is never touched when unavailable, so null proves it.
    var sync =
        new ExternalSessionSync(availability, props(BrowserStackClient.DEFAULT_BASE_URL), null);
    assertThat(sync.enabled()).isFalse();
    assertThat(sync.syncOnce().stoppedBecause()).isEqualTo("not available");
    var loop = new ExternalSessionSyncLoop(sync, props(BrowserStackClient.DEFAULT_BASE_URL));
    loop.start();
    assertThat(loop.isRunning()).isFalse();
  }
}
