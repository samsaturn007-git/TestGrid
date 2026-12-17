package dev.testgrid.api.explainer;

import static org.assertj.core.api.Assertions.assertThat;

import java.nio.charset.StandardCharsets;
import java.util.UUID;
import java.util.stream.Collectors;
import java.util.stream.IntStream;
import org.junit.jupiter.api.Test;

class LogTailTest {

  private static final UUID ID = UUID.fromString("00000000-0000-4000-8000-0000000000aa");

  @Test
  void keepsTheLastFortyNonBlankLinesWithTheirLineNumbers() {
    String log =
        IntStream.rangeClosed(1, 100).mapToObj(i -> "line " + i).collect(Collectors.joining("\n"))
            + "\n\n\n";
    LogTail tail = LogTail.of(ID, log.getBytes(StandardCharsets.UTF_8));
    assertThat(tail.firstLine()).isEqualTo(61);
    assertThat(tail.lastLine()).isEqualTo(100);
    assertThat(tail.text()).startsWith("line 61\n").endsWith("line 100");
    assertThat(tail.text().lines()).hasSize(LogTail.MAX_LINES);
  }

  @Test
  void cutsLongLinesAndRedactsCredentials() {
    String log =
        "word ".repeat(300)
            + "\nAuthorization: Bearer abcdefghijklmnop.qrstuvwxyz\ncookie: session=s3cr3t-value";
    LogTail tail = LogTail.of(ID, log.getBytes(StandardCharsets.UTF_8));
    assertThat(tail.text().lines().findFirst().orElseThrow()).hasSize(LogTail.MAX_LINE);
    assertThat(tail.text())
        .doesNotContain("abcdefghijklmnop")
        .doesNotContain("s3cr3t-value")
        .contains("[REDACTED]");
  }

  @Test
  void anEmptyLogHasNoTail() {
    assertThat(LogTail.of(ID, "\n \n".getBytes(StandardCharsets.UTF_8)).isEmpty()).isTrue();
  }
}
