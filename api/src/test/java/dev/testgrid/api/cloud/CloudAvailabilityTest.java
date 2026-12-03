package dev.testgrid.api.cloud;

import static org.assertj.core.api.Assertions.assertThat;

import org.junit.jupiter.api.Test;

/** PRD-09 AC-1, FR-9 (CONFLICT_REGISTER N41, N42): availability says why, never a credential. */
class CloudAvailabilityTest {

  private static final String KEY = "test-only-access-key-0123456789";

  private static CloudAvailability.Availability of(boolean enabled, String user, String key) {
    return new CloudAvailability(new BrowserStackProperties(enabled, user, key)).browserstack();
  }

  @Test
  void cloud001NotEnabledIsUnavailableWithTheSettingToChange() {
    var a = of(false, "someone", KEY);
    assertThat(a.available()).isFalse();
    assertThat(a.reason()).contains("TESTGRID_BROWSERSTACK_ENABLED").doesNotContain(KEY);
  }

  @Test
  void enabledWithoutBothCredentialsIsUnavailable() {
    for (String[] creds : new String[][] {{"", KEY}, {"someone", ""}, {" ", " "}}) {
      var a = of(true, creds[0], creds[1]);
      assertThat(a.available()).isFalse();
      assertThat(a.reason()).contains("BROWSERSTACK_USERNAME and BROWSERSTACK_ACCESS_KEY");
    }
  }

  @Test
  void enabledWithBothCredentialsIsAvailable() {
    var a = of(true, "someone", KEY);
    assertThat(a.available()).isTrue();
    assertThat(a.reason()).isNull();
  }

  @Test
  void budgetsAreBounded() {
    org.assertj.core.api.Assertions.assertThatThrownBy(
            () -> new BrowserStackProperties(true, "u", KEY, 0, 4))
        .hasMessageContaining("BROWSERSTACK_MAX_SESSIONS_PER_RUN");
    org.assertj.core.api.Assertions.assertThatThrownBy(
            () -> new BrowserStackProperties(true, "u", KEY, 2, -1))
        .hasMessageContaining("BROWSERSTACK_MAX_SESSIONS_PER_DAY");
  }

  @Test
  void toStringNeverShowsACredential() {
    String text = new BrowserStackProperties(true, "someone", KEY).toString();
    assertThat(text).doesNotContain(KEY).doesNotContain("someone").contains("<set>");
  }
}
