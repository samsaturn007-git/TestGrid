import {
  context,
  propagation,
  ROOT_CONTEXT,
  SpanKind,
  SpanStatusCode,
  trace,
  type Attributes,
  type Context,
  type Span,
} from '@opentelemetry/api';
import { AsyncLocalStorageContextManager } from '@opentelemetry/context-async-hooks';
import { W3CTraceContextPropagator } from '@opentelemetry/core';
import { OTLPTraceExporter } from '@opentelemetry/exporter-trace-otlp-http';
import { resourceFromAttributes } from '@opentelemetry/resources';
import {
  BatchSpanProcessor,
  ParentBasedSampler,
  AlwaysOnSampler,
  SimpleSpanProcessor,
  TracerProvider,
  type SpanExporter,
} from '@opentelemetry/sdk-trace';

// PRD-12 FR-5 (ARCHITECTURE §8): the worker's part of one trace,
//   amqp consume → attempt.execute → playwright.run → playwright.case (in the child, otel-reporter)
// continuing the traceparent the API put on the AMQP message. Off unless OTEL_EXPORTER_OTLP_ENDPOINT
// is set (the `obs` profile): then every span here is a no-op, and the worker behaves exactly as
// before, threading the message's trace ID through its logs and API calls.
//
// Span attributes are ids, keys and enums only (never tokens, URLs with credentials, cookies or
// error text), so there is nothing to redact; scripts/span-redaction-check.sh proves it on Jaeger.

const TRACER = 'testgrid-worker';
const w3c = new W3CTraceContextPropagator();
let provider: TracerProvider | null = null;

export interface TelemetryOptions {
  env: NodeJS.ProcessEnv;
  serviceName: string;
  attributes?: Attributes;
  /** Tests only: export synchronously to this exporter instead of OTLP, without an endpoint. */
  exporter?: SpanExporter;
}

/** True when spans are exported; call {@link initTelemetry} first. */
export function telemetryEnabled(): boolean {
  return provider !== null;
}

/**
 * Registers the SDK globally when an OTLP endpoint is configured. The exporter reads the standard
 * OTEL_EXPORTER_OTLP_* variables itself. Idempotent; returns whether telemetry is on.
 */
export function initTelemetry(options: TelemetryOptions): boolean {
  if (provider) return true;
  const endpoint = options.env.OTEL_EXPORTER_OTLP_ENDPOINT ?? '';
  if (!options.exporter && (!endpoint || options.env.OTEL_SDK_DISABLED === 'true')) return false;
  provider = new TracerProvider({
    resource: resourceFromAttributes({
      'service.name': options.serviceName,
      ...options.attributes,
    }),
    // Follow the API's sampling decision; a root span here (no parent) is always sampled.
    sampler: new ParentBasedSampler({ root: new AlwaysOnSampler() }),
    spanProcessors: [
      options.exporter
        ? new SimpleSpanProcessor({ exporter: options.exporter })
        : new BatchSpanProcessor({ exporter: new OTLPTraceExporter(), scheduledDelayMillis: 1000 }),
    ],
  });
  trace.setGlobalTracerProvider(provider);
  context.setGlobalContextManager(new AsyncLocalStorageContextManager().enable());
  propagation.setGlobalPropagator(w3c);
  return true;
}

/** Flushes and stops the exporter (worker shutdown, end of the Playwright run). */
export async function shutdownTelemetry(): Promise<void> {
  const p = provider;
  provider = null;
  if (!p) return;
  await p.shutdown().catch(() => undefined);
  // Unregister, so the API is back to no-ops and a later initTelemetry can register again.
  trace.disable();
  context.disable();
  propagation.disable();
}

/** The context a W3C traceparent header describes, or the root context if it is missing or bad. */
export function contextFrom(traceparent: unknown): Context {
  if (typeof traceparent !== 'string') return ROOT_CONTEXT;
  const carrier: Record<string, string> = { traceparent };
  return w3c.extract(ROOT_CONTEXT, carrier, {
    get: (_c: unknown, key: string) => carrier[key],
    keys: () => Object.keys(carrier),
  });
}

/**
 * The traceparent of the active span, for an outgoing call or a child process; undefined when no
 * span is recording (telemetry off), so callers keep their own fallback.
 */
export function activeTraceparent(): string | undefined {
  const span = trace.getActiveSpan();
  if (!span || !span.isRecording()) return undefined;
  const carrier: Record<string, string> = {};
  w3c.inject(context.active(), carrier, {
    set: (_c: unknown, key: string, value: string) => {
      carrier[key] = value;
    },
  });
  return carrier.traceparent;
}

/**
 * Runs fn inside a span that ends when fn settles. A thrown error marks the span ERROR with the
 * error's class name only (its message may hold suite output), then rethrows.
 */
export async function inSpan<T>(
  name: string,
  options: { kind?: SpanKind; attributes?: Attributes; parent?: Context },
  fn: (span: Span) => Promise<T>,
): Promise<T> {
  const tracer = trace.getTracer(TRACER);
  const parent = options.parent ?? context.active();
  return tracer.startActiveSpan(
    name,
    {
      kind: options.kind ?? SpanKind.INTERNAL,
      ...(options.attributes ? { attributes: options.attributes } : {}),
    },
    parent,
    async (span) => {
      try {
        return await fn(span);
      } catch (e) {
        span.setStatus({
          code: SpanStatusCode.ERROR,
          message: e instanceof Error ? e.name : 'error',
        });
        throw e;
      } finally {
        span.end();
      }
    },
  );
}

/** Adds attributes to the active span, if one is recording. */
export function annotate(attributes: Attributes): void {
  trace.getActiveSpan()?.setAttributes(attributes);
}

export { SpanKind, SpanStatusCode };
