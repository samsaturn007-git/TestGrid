package dev.testgrid.api.common;

import io.opentelemetry.api.GlobalOpenTelemetry;
import io.opentelemetry.api.common.Attributes;
import io.opentelemetry.api.trace.Span;
import io.opentelemetry.api.trace.SpanContext;
import io.opentelemetry.api.trace.SpanKind;
import io.opentelemetry.api.trace.StatusCode;
import io.opentelemetry.api.trace.propagation.W3CTraceContextPropagator;
import io.opentelemetry.context.Context;
import io.opentelemetry.context.Scope;
import io.opentelemetry.context.propagation.TextMapGetter;
import java.security.SecureRandom;
import java.util.HexFormat;
import java.util.List;
import java.util.function.Function;
import java.util.regex.Pattern;
import org.slf4j.MDC;

/**
 * PRD-12 FR-5 (ARCHITECTURE §8): the spans the OpenTelemetry Java agent can't infer, because the
 * trace crosses a database row. {@code POST /runs} stores its traceparent on the run; the
 * dispatcher's {@code dispatch} span continues it and stores its own on the outbox row; the
 * publisher's {@code amqp publish} span continues that and puts its own in the AMQP header.
 *
 * <p>With the agent present (the {@code obs} profile) {@link GlobalOpenTelemetry} is the agent's
 * SDK and these spans are exported. Without it the API is a no-op: nothing records, and the
 * propagated value keeps the parent's trace ID with a fresh span ID, exactly as before PRD-12, so
 * log lines still share one trace ID per run.
 *
 * <p>Attributes are ids, keys and enums only: never a token, a header or error text.
 */
public final class Tracing {

  private static final String SCOPE = "testgrid-api";
  private static final Pattern TRACE_ID = Pattern.compile("^(?!0{32})[0-9a-f]{32}$");
  private static final SecureRandom RANDOM = new SecureRandom();
  private static final TextMapGetter<String> GETTER =
      new TextMapGetter<>() {
        @Override
        public Iterable<String> keys(String carrier) {
          return List.of("traceparent");
        }

        @Override
        public String get(String carrier, String key) {
          return "traceparent".equals(key) ? carrier : null;
        }
      };

  private Tracing() {}

  /**
   * The traceparent to store for work started now: the current span (the agent's server span for an
   * HTTP request) when one is recording, else one in the request's correlation trace (MDC {@code
   * traceId}), else a new root.
   */
  public static String currentTraceparent() {
    Span current = Span.current();
    if (current.isRecording()) {
      return format(current.getSpanContext());
    }
    String traceId = MDC.get("traceId");
    if (traceId != null && TRACE_ID.matcher(traceId).matches()) {
      return "00-" + traceId + "-" + spanId() + "-01";
    }
    return Traceparent.newRoot();
  }

  /**
   * Runs {@code body} inside a span whose parent is {@code parentTraceparent} (null: a new trace).
   * The body gets the traceparent to propagate onwards: the new span's when it records; otherwise
   * the parent unchanged (a new root if there is none), so without the agent the stored and sent
   * values are exactly what PRD-04 stored and sent. An exception marks the span ERROR with the
   * exception's class name only, then propagates.
   */
  public static <T> T inSpan(
      String name,
      SpanKind kind,
      String parentTraceparent,
      Attributes attributes,
      Function<String, T> body) {
    Context parent =
        parentTraceparent == null
            ? Context.root()
            : W3CTraceContextPropagator.getInstance()
                .extract(Context.root(), parentTraceparent, GETTER);
    Span span =
        GlobalOpenTelemetry.getTracer(SCOPE)
            .spanBuilder(name)
            .setParent(parent)
            .setSpanKind(kind)
            .setAllAttributes(attributes)
            .startSpan();
    try (Scope ignored = span.makeCurrent()) {
      String onwards =
          span.isRecording()
              ? format(span.getSpanContext())
              : parentTraceparent == null ? Traceparent.newRoot() : parentTraceparent;
      return body.apply(onwards);
    } catch (RuntimeException e) {
      span.setStatus(StatusCode.ERROR, e.getClass().getSimpleName());
      throw e;
    } finally {
      span.end();
    }
  }

  /** A W3C traceparent for a span context. */
  public static String format(SpanContext context) {
    return "00-"
        + context.getTraceId()
        + "-"
        + context.getSpanId()
        + "-"
        + context.getTraceFlags().asHex();
  }

  private static String spanId() {
    byte[] bytes = new byte[8];
    do {
      RANDOM.nextBytes(bytes);
    } while (java.util.Arrays.equals(bytes, new byte[8]));
    return HexFormat.of().formatHex(bytes);
  }
}
