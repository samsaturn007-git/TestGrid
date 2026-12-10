package dev.testgrid.api.dispatch;

import static org.assertj.core.api.Assertions.assertThat;

import dev.testgrid.api.domain.Engine;
import io.opentelemetry.api.GlobalOpenTelemetry;
import io.opentelemetry.api.trace.Span;
import io.opentelemetry.api.trace.SpanKind;
import io.opentelemetry.context.Scope;
import io.opentelemetry.sdk.OpenTelemetrySdk;
import io.opentelemetry.sdk.testing.exporter.InMemorySpanExporter;
import io.opentelemetry.sdk.trace.SdkTracerProvider;
import io.opentelemetry.sdk.trace.data.SpanData;
import io.opentelemetry.sdk.trace.export.SimpleSpanProcessor;
import java.util.List;
import java.util.UUID;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;
import org.slf4j.MDC;
import org.springframework.amqp.core.Message;
import org.springframework.amqp.rabbit.core.RabbitTemplate;
import org.springframework.beans.factory.annotation.Autowired;

/**
 * PRD-12 FR-5 (OBS-001 seed): one trace from the request that creates a run, across the database
 * (runs.traceparent, outbox_events.traceparent) to the AMQP header the worker continues. Without
 * the agent nothing records and the trace ID still carries through, as before PRD-12; with an SDK
 * (here in memory, the agent in the obs profile) the spans chain request → dispatch → amqp publish.
 */
class TraceContinuityTest extends DispatchTestBase {

  private static final String TRACE = "4bf92f3577b34da6a3ce929d0e0e4736";

  @Autowired RabbitTemplate rabbit;

  @AfterEach
  void resetGlobal() {
    MDC.remove("traceId");
    GlobalOpenTelemetry.resetForTest();
  }

  private String runTraceparent(UUID runId) {
    return jdbc.sql("SELECT traceparent FROM runs WHERE id = :id")
        .param("id", runId)
        .query(String.class)
        .single();
  }

  private String outboxTraceparent(UUID runId) {
    return jdbc.sql(
            "SELECT o.traceparent FROM outbox_events o JOIN run_targets t ON t.id = o.aggregate_id"
                + " WHERE t.run_id = :id")
        .param("id", runId)
        .query(String.class)
        .single();
  }

  private String publishedTraceparent() {
    Message message = rabbit.receive("tg.targets.chromium", 5_000);
    assertThat(message).as("the dispatch message").isNotNull();
    return (String) message.getMessageProperties().getHeaders().get("traceparent");
  }

  private static String traceId(String traceparent) {
    return traceparent.split("-")[1];
  }

  private static String spanId(String traceparent) {
    return traceparent.split("-")[2];
  }

  @Test
  void withoutAnAgentTheRunsTraceIdStillReachesTheOutboxAndTheMessage() {
    GlobalOpenTelemetry.resetForTest();
    MDC.put("traceId", TRACE); // what RequestCorrelationFilter sets for a request
    UUID runId = createRun(Engine.CHROMIUM);
    MDC.remove("traceId");

    String run = runTraceparent(runId);
    assertThat(run).matches("^00-" + TRACE + "-[0-9a-f]{16}-01$");

    dispatcher.dispatchOnce();
    // Nothing records, so the run's traceparent passes through unchanged (PRD-04 behaviour,
    // with the run's trace instead of a new root per dispatch).
    String outbox = outboxTraceparent(runId);
    assertThat(outbox).isEqualTo(run);

    publisher.publishBatch();
    assertThat(publishedTraceparent()).isEqualTo(outbox);
  }

  @Test
  void withAnSdkTheSpansChainRequestDispatchPublish() {
    InMemorySpanExporter exporter = InMemorySpanExporter.create();
    GlobalOpenTelemetry.resetForTest();
    GlobalOpenTelemetry.set(
        OpenTelemetrySdk.builder()
            .setTracerProvider(
                SdkTracerProvider.builder()
                    .addSpanProcessor(SimpleSpanProcessor.create(exporter))
                    .build())
            .build());

    // Stands in for the agent's server span around POST /runs.
    Span request =
        GlobalOpenTelemetry.getTracer("test")
            .spanBuilder("POST /api/v1/projects/{projectId}/runs")
            .setSpanKind(SpanKind.SERVER)
            .startSpan();
    UUID runId;
    try (Scope ignored = request.makeCurrent()) {
      runId = createRun(Engine.CHROMIUM);
    } finally {
      request.end();
    }
    String requestTrace = request.getSpanContext().getTraceId();
    // The flags byte is the SDK's (sampled, plus W3C level 2's random-trace-id bit); ids matter.
    assertThat(traceId(runTraceparent(runId))).isEqualTo(requestTrace);
    assertThat(spanId(runTraceparent(runId))).isEqualTo(request.getSpanContext().getSpanId());

    dispatcher.dispatchOnce();
    publisher.publishBatch();
    String header = publishedTraceparent();

    List<SpanData> spans = exporter.getFinishedSpanItems();
    SpanData dispatch =
        spans.stream().filter(s -> s.getName().equals("dispatch")).findFirst().get();
    SpanData publish =
        spans.stream().filter(s -> s.getName().equals("amqp publish")).findFirst().get();
    assertThat(dispatch.getTraceId()).isEqualTo(requestTrace);
    assertThat(dispatch.getParentSpanId()).isEqualTo(request.getSpanContext().getSpanId());
    assertThat(publish.getTraceId()).isEqualTo(requestTrace);
    assertThat(publish.getParentSpanId()).isEqualTo(dispatch.getSpanId());
    assertThat(publish.getKind()).isEqualTo(SpanKind.PRODUCER);
    assertThat(outboxTraceparent(runId)).contains(dispatch.getSpanId());
    assertThat(traceId(header)).isEqualTo(requestTrace);
    assertThat(spanId(header)).isEqualTo(publish.getSpanId());
    assertThat(dispatch.getAttributes().asMap().toString())
        .contains(runId.toString())
        .doesNotContainIgnoringCase("token")
        .doesNotContainIgnoringCase("password");
  }
}
