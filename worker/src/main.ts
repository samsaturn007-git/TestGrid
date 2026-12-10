import path from 'node:path';
import amqp from 'amqplib';
import { WorkerApiClient } from './api-client.ts';
import { loadConfig } from './config.ts';
import { runConsumer } from './consumer.ts';
import { createLogger } from './logger.ts';
import { DEFAULT_WORKER_ROOT, loadManifest, loadProfiles } from './manifest.ts';
import { BrowserStackExecutor } from './browserstack/executor.ts';
import { BrowserStackRestClient } from './browserstack/rest-client.ts';
import { LocalPlaywrightExecutor } from './local-executor.ts';
import { NoopExecutor } from './noop-executor.ts';
import type { Executor } from './executor.ts';
import { secretsFromEnv } from './redact.ts';
import { WorkerRegistration } from './registration.ts';
import { initTelemetry, shutdownTelemetry } from './telemetry.ts';
import { handleDelivery } from './worker.ts';
import type { FaultPoint } from './worker.ts';

const config = loadConfig(process.env);
// FR-5: the service token, the broker password and every *_TOKEN/_KEY/_SECRET/_PASSWORD value
// (the AC-4 canary included) are masked in logs, error text and the uploaded log tail.
const secrets = [...new Set([config.token, config.amqp.password, ...secretsFromEnv(process.env)])];
const log = createLogger(secrets, { workerId: config.workerId });
// PRD-12 FR-5: spans are exported only in the obs profile (OTEL_EXPORTER_OTLP_ENDPOINT set).
const tracing = initTelemetry({
  env: process.env,
  serviceName: 'testgrid-worker',
  attributes: { 'service.instance.id': config.workerId },
});
const suites = loadManifest();
const profiles = loadProfiles();
log.info(
  {
    suites: suites.map((s) => `${s.suite.suiteKey}@${s.revision}`),
    api: config.apiUrl,
    broker: `${config.amqp.hostname}:${config.amqp.port}`,
    engines: config.engines,
    tracing,
    testMode: config.testMode,
    cloud: config.cloud ? { profiles: profiles.map((p) => p.profileKey) } : false,
    slots: config.slots,
  },
  'manifest loaded',
);

const api = new WorkerApiClient(config.apiUrl, config.token);
const stopping = new AbortController();
const registration = new WorkerRegistration({
  api,
  log,
  registration: {
    name: config.workerId,
    version: config.version,
    // A cloud-only worker serves the engines its profiles drive.
    ...(config.cloud && config.engines.length === 0
      ? {
          executor: 'BROWSERSTACK' as const,
          engines: [...new Set(profiles.map((p) => p.engine))],
        }
      : { engines: config.engines }),
    slots: config.slots,
  },
  stopping: stopping.signal,
});
let signals = 0;
for (const sig of ['SIGTERM', 'SIGINT'] as const) {
  process.on(sig, () => {
    signals++;
    log.info(
      { signal: sig },
      signals === 1 ? 'stopping after the current attempts' : 'stopping now',
    );
    // A second signal skips the grace period.
    if (signals > 1) process.exit(1);
    // FR-7: DRAINING in the registry while the current attempts finish.
    void registration.drain();
    stopping.abort();
  });
}

const attemptDeps = {
  suites,
  workerRoot: DEFAULT_WORKER_ROOT,
  configPath: path.join(DEFAULT_WORKER_ROOT, 'playwright.config.ts'),
  baseUrl: config.baseUrl,
  secrets,
  parentEnv: process.env,
  canary: config.canary,
  browserLaunchFault: config.browserLaunchFault,
};
// PRD-09 FR-2: the local executor always; the BrowserStack one only on a cloud worker.
// PRD-12 FR-7: in noop test mode (local profile only) no browser runs at all.
const executors: Executor[] = [
  config.testMode === 'noop' ? new NoopExecutor() : new LocalPlaywrightExecutor(attemptDeps),
];
if (config.cloud) {
  executors.push(
    new BrowserStackExecutor({
      attemptDeps,
      profiles,
      credentials: config.browserstack,
      api,
      rest: config.browserstack ? new BrowserStackRestClient(config.browserstack) : null,
      log,
    }),
  );
  if (!config.browserstack) {
    log.warn('cloud worker without BrowserStack credentials: every cloud target will be refused');
  }
}

const deps = {
  api,
  log,
  workerId: config.workerId,
  executors,
  attemptDeps: {
    suites,
    workerRoot: DEFAULT_WORKER_ROOT,
    configPath: path.join(DEFAULT_WORKER_ROOT, 'playwright.config.ts'),
    baseUrl: config.baseUrl,
    secrets,
    parentEnv: process.env,
    canary: config.canary,
    browserLaunchFault: config.browserLaunchFault,
  },
  shutdownGraceMs: config.shutdownGraceMs,
  stopping: stopping.signal,
  fault: (point: FaultPoint) => {
    if (point !== config.fault) return;
    // A kill -9 at this exact point: no completion, no ack, no drain, no clean close.
    log.warn({ fault: point }, 'TG_FAULT fired: killing the worker process');
    process.kill(process.pid, 'SIGKILL');
  },
};
if (config.fault) log.warn({ fault: config.fault }, 'TG_FAULT armed');
if (config.browserLaunchFault) {
  log.warn({ fault: 'browser_launch' }, 'TG_FAULT armed: every browser launch will fail');
}
if (config.canary) log.warn('canary drill: the canary secret is put into every test page');

// FR-7: register before taking any message.
if (await registration.start()) {
  await runConsumer({
    // Object form: the password never has to be URL-encoded into a string that could be logged.
    connect: () =>
      amqp.connect(
        { protocol: 'amqp', ...config.amqp, heartbeat: 15 },
        { clientProperties: { connection_name: config.workerId } },
      ),
    engines: config.engines,
    cloud: config.cloud,
    slots: config.slots,
    log,
    stopping: stopping.signal,
    handle: (body, traceparent) => handleDelivery(deps, body, traceparent),
    reconnectMaxMs: config.reconnectMaxMs,
  });
}
registration.stop();
await shutdownTelemetry();
log.info('worker exited cleanly');
