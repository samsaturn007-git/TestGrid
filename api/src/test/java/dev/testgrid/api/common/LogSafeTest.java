package dev.testgrid.api.common;

import static org.assertj.core.api.Assertions.assertThat;

import org.junit.jupiter.api.Test;

/** PRD-12: request-derived values can't forge or flood a log line (CodeQL java/log-injection). */
class LogSafeTest {

  @Test
  void lineBreaksAndControlCharactersCannotStartANewLogEntry() {
    assertThat(LogSafe.value("/api/v1/runs\n2026-12-10 INFO forged entry\r"))
        .isEqualTo("/api/v1/runs_2026-12-10 INFO forged entry_")
        .doesNotContain("\n", "\r");
    assertThat(LogSafe.value("case\u0000key\u001b[31m")).isEqualTo("casekey[31m");
  }

  @Test
  void longValuesAreCutAndNullStaysNull() {
    assertThat(LogSafe.value("x".repeat(500))).hasSize(LogSafe.MAX + 1).endsWith("…");
    assertThat(LogSafe.value(null)).isNull();
    assertThat(LogSafe.value("/api/v1/runs/123")).isEqualTo("/api/v1/runs/123");
  }
}
