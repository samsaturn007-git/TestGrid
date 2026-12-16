import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { pino } from 'pino';
import { ApiError } from '../src/api-client.ts';
import type { Completion } from '../src/attempt.ts';
import { mapReport, parseReport } from '../src/report.ts';
import type { SnapshotCapture } from '../src/report.ts';
import { uploadSnapshots } from '../src/snapshots.ts';

// PRD-14: screenshots named by captureSnapshot are found in the report and uploaded under the
// lease for every attempt with results; nothing about them changes the result.

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
const BROWSER = '149.0.7795.2';

function report(attachments: { name: string; contentType: string; path?: string }[][]): string {
  return JSON.stringify({
    suites: [
      {
        specs: [
          {
            title: 'catalog page matches its approved screenshot',
            file: 'visual-smoke.spec.ts',
            tags: ['visual-catalog'],
            tests: [
              {
                projectName: 'chromium',
                status: 'expected',
                results: attachments.map((a, retry) => ({
                  status: 'passed',
                  duration: 900,
                  retry,
                  attachments: a,
                  startTime: '2026-12-16T10:00:00.000Z',
                })),
              },
            ],
          },
        ],
      },
    ],
    errors: [],
    stats: { expected: 1, unexpected: 0, flaky: 0, skipped: 0 },
  });
}

const shot = (name: string, file = `/out/${name}.png`) => ({
  name: `tg-snapshot:${name}:1280x720:${BROWSER}`,
  contentType: 'image/png',
  path: file,
});

function snapshotsOf(text: string): SnapshotCapture[] {
  return mapReport(parseReport(text), 'chromium', ['visual-catalog'], '/repo/worker').snapshots;
}

describe('snapshots in the Playwright report', () => {
  it('reads name, viewport and browser version from the attachment name', () => {
    assert.deepEqual(snapshotsOf(report([[shot('catalog')]])), [
      {
        caseKey: 'visual-catalog',
        name: 'catalog',
        viewport: '1280x720',
        browserVersion: BROWSER,
        path: '/out/catalog.png',
      },
    ]);
  });

  it("uses the last try's shots only", () => {
    const shots = snapshotsOf(
      report([[shot('catalog', '/out/try0.png')], [shot('catalog', '/out/try1.png')]]),
    );
    assert.deepEqual(
      shots.map((s) => s.path),
      ['/out/try1.png'],
    );
  });

  it('ignores names that do not parse, other types and Playwright failure screenshots', () => {
    const shots = snapshotsOf(
      report([
        [
          { name: 'screenshot', contentType: 'image/png', path: '/out/a.png' },
          { name: 'tg-snapshot:Catalog:1280x720:1', contentType: 'image/png', path: '/out/b.png' },
          { name: 'tg-snapshot:../x:1280x720:1', contentType: 'image/png', path: '/out/c.png' },
          { name: 'tg-snapshot:catalog:1280x720:1', contentType: 'image/jpeg', path: '/out/d.png' },
          { name: 'tg-snapshot:catalog:wide:1', contentType: 'image/png', path: '/out/e.png' },
          { name: 'tg-snapshot:catalog:1280x720:1;rm', contentType: 'image/png', path: '/out/f' },
          { name: 'tg-snapshot:catalog:1280x720:1', contentType: 'image/png' },
        ],
      ]),
    );
    assert.deepEqual(shots, []);
  });
});

const passed: Completion = {
  status: 'COMPLETED_WITH_RESULTS',
  caseResults: [
    {
      caseKey: 'visual-catalog',
      status: 'PASSED',
      durationMs: 900,
      retryCount: 0,
      errorClass: null,
      errorMessage: null,
      errorFrames: [],
      startOffsetMs: 0,
    },
  ],
  workerError: null,
};

interface Sent {
  caseKey: string;
  name: string;
  viewport: string;
  browserVersion: string;
  bytes: number;
}

function context(sent: Sent[], fail?: (n: number) => Error | null) {
  const lines: Record<string, unknown>[] = [];
  const log = pino(
    { level: 'info' },
    { write: (l: string) => void lines.push(JSON.parse(l) as Record<string, unknown>) },
  );
  let n = 0;
  return {
    lines,
    ctx: {
      attemptId: 'a-1',
      leaseToken: 'lease',
      traceId: 't'.repeat(32),
      log,
      api: {
        uploadSnapshot: async (
          _id: string,
          _token: string,
          s: {
            caseKey: string;
            name: string;
            viewport: string;
            browserVersion: string;
            file: Blob;
          },
        ) => {
          await Promise.resolve();
          const err = fail?.(n++);
          if (err) throw err;
          sent.push({
            caseKey: s.caseKey,
            name: s.name,
            viewport: s.viewport,
            browserVersion: s.browserVersion,
            bytes: s.file.size,
          });
          return {
            id: '00000000-0000-4000-8000-000000000001',
            outcome: 'MATCH' as const,
            review: 'NOT_NEEDED',
            diffPixels: 0,
            totalPixels: 921600,
          };
        },
      },
    },
  };
}

describe('uploadSnapshots', () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(path.join(tmpdir(), 'tg-snapshots-'));
    mkdirSync(path.join(dir, 'out'));
    writeFileSync(path.join(dir, 'out', 'catalog.png'), PNG);
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  const capture = (file: string, name = 'catalog'): SnapshotCapture => ({
    caseKey: 'visual-catalog',
    name,
    viewport: '1280x720',
    browserVersion: BROWSER,
    path: file,
  });

  it('uploads every shot of a passing attempt and logs the outcome', async () => {
    const sent: Sent[] = [];
    const { ctx, lines } = context(sent);
    const out = path.join(dir, 'out');
    const summary = await uploadSnapshots(
      ctx,
      out,
      [capture(path.join(out, 'catalog.png'))],
      passed,
    );
    assert.deepEqual(summary, { compared: 1, skipped: 0, failed: 0 });
    assert.deepEqual(sent, [
      {
        caseKey: 'visual-catalog',
        name: 'catalog',
        viewport: '1280x720',
        browserVersion: BROWSER,
        bytes: PNG.length,
      },
    ]);
    assert.ok(lines.some((l) => l.msg === 'snapshot compared' && l.outcome === 'MATCH'));
  });

  it('sends nothing for an attempt without results', async () => {
    const sent: Sent[] = [];
    const { ctx } = context(sent);
    const infra: Completion = { status: 'INFRA_ERROR', caseResults: [], workerError: null };
    const out = path.join(dir, 'out');
    const summary = await uploadSnapshots(
      ctx,
      out,
      [capture(path.join(out, 'catalog.png'))],
      infra,
    );
    assert.deepEqual(summary, { compared: 0, skipped: 0, failed: 0 });
    assert.equal(sent.length, 0);
  });

  it('skips files outside the output directory and links', async () => {
    writeFileSync(path.join(dir, 'outside.png'), PNG);
    symlinkSync(path.join(dir, 'outside.png'), path.join(dir, 'out', 'link.png'));
    writeFileSync(path.join(dir, 'out', 'empty.png'), Buffer.alloc(0));
    const sent: Sent[] = [];
    const { ctx } = context(sent);
    const out = path.join(dir, 'out');
    const summary = await uploadSnapshots(
      ctx,
      out,
      [
        capture(path.join(dir, 'outside.png'), 'a'),
        capture(path.join(out, 'link.png'), 'b'),
        capture(path.join(out, 'missing.png'), 'c'),
        capture(path.join(out, 'empty.png'), 'd'),
      ],
      passed,
    );
    assert.deepEqual(summary, { compared: 0, skipped: 4, failed: 0 });
    assert.equal(sent.length, 0);
  });

  it('a failed upload is a warning; a lost lease stops the rest', async () => {
    const sent: Sent[] = [];
    const { ctx, lines } = context(sent, (n) =>
      n === 0 ? new Error('socket hang up') : new ApiError(410, 'lease-expired', 'gone'),
    );
    const out = path.join(dir, 'out');
    const file = path.join(out, 'catalog.png');
    const summary = await uploadSnapshots(
      ctx,
      out,
      [capture(file, 'one'), capture(file, 'two'), capture(file, 'three')],
      passed,
    );
    assert.deepEqual(summary, { compared: 0, skipped: 0, failed: 2 });
    assert.ok(lines.some((l) => l.msg === 'snapshot upload failed; the result is unaffected'));
  });
});
