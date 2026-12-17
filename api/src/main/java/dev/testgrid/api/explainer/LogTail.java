package dev.testgrid.api.explainer;

import dev.testgrid.api.common.Redactor;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;

/**
 * The last lines of an attempt's log (PRD-15 FR-2): at most {@link #MAX_LINES} non-blank lines,
 * each cut to {@link #MAX_LINE} characters, redacted again here though the worker redacted the log
 * when it uploaded it (PRD-06). {@code firstLine}/{@code lastLine} are 1-based line numbers in the
 * file, so a citation can point a reader at them. O(n) in the log's bytes, which are ≤ 1 MiB.
 */
public record LogTail(UUID artifactId, int firstLine, int lastLine, String text) {

  static final int MAX_LINES = 40;
  static final int MAX_LINE = 300;

  public static LogTail of(UUID artifactId, byte[] bytes) {
    String[] lines = new String(bytes, StandardCharsets.UTF_8).split("\r?\n", -1);
    int last = lines.length;
    while (last > 0 && lines[last - 1].isBlank()) {
      last--;
    }
    List<String> kept = new ArrayList<>();
    int first = last;
    for (int i = last - 1; i >= 0 && kept.size() < MAX_LINES; i--) {
      if (!lines[i].isBlank()) {
        String line = lines[i].strip();
        kept.addFirst(line.length() <= MAX_LINE ? line : line.substring(0, MAX_LINE - 1) + "…");
        first = i;
      }
    }
    String text = Redactor.redact(String.join("\n", kept));
    return new LogTail(artifactId, kept.isEmpty() ? 0 : first + 1, last, text);
  }

  boolean isEmpty() {
    return text == null || text.isBlank();
  }
}
