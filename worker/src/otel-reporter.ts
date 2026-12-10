import { SpanKind, SpanStatusCode, trace } from '@opentelemetry/api';
import type { Reporter, TestCase, TestResult } from '@playwright/test/reporter';
import { contextFrom, initTelemetry, shutdownTelemetry } from './telemetry.ts';

// PRD-12 FR-5: one `playwright.case` span per test result, children of the worker's
// `playwright.run` span, whose traceparent arrives in TRACEPARENT (W3C's environment-variable
// convention). Loaded by the worker as a second reporter (`--reporter=json,<this file>`) only when
// telemetry is on; Playwright runs reporters in its main process, which exports the spans itself.
//
// Attributes: the case tag (its key in the manifest), title, project (the engine), status, retry
// and duration. Never the error text, stdout or attachments: those can hold page content.

const TAG = /(^|\s)(@[a-z0-9]+(?:-[a-z0-9]+)*)(?=\s|$)/;

export default class OtelReporter implements Reporter {
  #enabled = false;

  onBegin(): void {
    this.#enabled = initTelemetry({ env: process.env, serviceName: 'testgrid-playwright' });
  }

  onTestEnd(test: TestCase, result: TestResult): void {
    if (!this.#enabled) return;
    const tracer = trace.getTracer('testgrid-playwright');
    const tag = test.tags.find((t) => TAG.test(` ${t} `)) ?? TAG.exec(test.title)?.[2] ?? '';
    const span = tracer.startSpan(
      'playwright.case',
      {
        kind: SpanKind.INTERNAL,
        startTime: result.startTime,
        attributes: {
          'testgrid.case.tag': tag,
          'testgrid.case.title': test.title.slice(0, 200),
          'testgrid.case.status': result.status,
          'testgrid.case.retry': result.retry,
          'testgrid.case.duration_ms': result.duration,
          'testgrid.engine': test.parent.project()?.name ?? '',
        },
      },
      contextFrom(process.env.TRACEPARENT),
    );
    if (result.status !== 'passed' && result.status !== 'skipped') {
      span.setStatus({ code: SpanStatusCode.ERROR, message: result.status });
    }
    span.end(new Date(result.startTime.getTime() + result.duration));
  }

  async onEnd(): Promise<void> {
    if (this.#enabled) await shutdownTelemetry();
  }

  printsToStdio(): boolean {
    return false;
  }
}
