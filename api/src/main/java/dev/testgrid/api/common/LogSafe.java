package dev.testgrid.api.common;

/**
 * PRD-12 (CodeQL java/log-injection): a request-derived value made safe for a log line. Line breaks
 * become {@code _}, other control characters are dropped, and the result is cut to 200 characters,
 * so a crafted path or key can't forge or flood a log entry. The logs are JSON (logstash encoder)
 * as well, which escapes what is left.
 */
public final class LogSafe {

  static final int MAX = 200;

  private LogSafe() {}

  public static String value(Object raw) {
    if (raw == null) {
      return null;
    }
    String text = raw.toString().replace('\n', '_').replace('\r', '_');
    text = text.replaceAll("\\p{Cntrl}", "");
    return text.length() > MAX ? text.substring(0, MAX) + "…" : text;
  }
}
