import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Check } from './drill.ts';
import type { InvariantResult } from './validate.ts';

// PRD-10 FR-4, FR-5: what one chaos campaign produced, and where it is written:
// docs/evidence/chaos/<date>/ with scoreboard.md, results.json and, per iteration, the log lines
// that mention the drill's runs, the runs' event timeline and the invariant results. The report id
// is the folder name, `YYYY-MM-DD` or `YYYY-MM-DD-N` (N47: the API serves only names of that shape).

export const REPORT_ID = /^\d{4}-\d{2}-\d{2}(-\d{1,3})?$/;

export interface Iteration {
  drill: string;
  iteration: number;
  ok: boolean;
  checks: Check[];
  /** Invariants before the drill (after the reset) and after its teardown. */
  before: InvariantResult[];
  after: InvariantResult[];
  runs: string[];
  recoveryMs: (number | null)[];
  error: string | null;
  seconds: number;
  startedAt: string;
}

export interface DrillSummary {
  drill: string;
  iterations: number;
  passed: number;
  /** Invariants that failed after at least one iteration, with how many times. */
  violations: Record<string, number>;
  recoveryMs: { median: number | null; max: number | null };
  /** The same invariant outcome on every repeat (AC-4). */
  consistent: boolean;
  failures: { iteration: number; cause: string }[];
}

export function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2
    ? (sorted[mid] as number)
    : Math.round(((sorted[mid - 1] as number) + (sorted[mid] as number)) / 2);
}

/** Why an iteration failed, in one line: the phase error, else the first failed check or invariant. */
export function causeOf(it: Iteration): string {
  if (it.error) return it.error;
  const check = it.checks.find((c) => !c.ok);
  if (check) return `${check.name}: ${check.detail}`;
  const inv = it.after.find((i) => !i.ok);
  if (inv) return `${inv.invariant} ${inv.title}: ${JSON.stringify(inv.violatingRows[0] ?? {})}`;
  return 'no checks ran';
}

export function summarize(results: Iteration[]): DrillSummary[] {
  const drills = [...new Set(results.map((r) => r.drill))];
  return drills.map((drill) => {
    const rs = results.filter((r) => r.drill === drill);
    const violations: Record<string, number> = {};
    for (const r of rs)
      for (const i of r.after)
        if (!i.ok) violations[i.invariant] = (violations[i.invariant] ?? 0) + 1;
    const outcomes = new Set(rs.map((r) => r.after.map((i) => `${i.invariant}:${i.ok}`).join(',')));
    const times = rs.flatMap((r) => r.recoveryMs).filter((m): m is number => m !== null);
    return {
      drill,
      iterations: rs.length,
      passed: rs.filter((r) => r.ok).length,
      violations,
      recoveryMs: { median: median(times), max: times.length ? Math.max(...times) : null },
      consistent: outcomes.size <= 1,
      failures: rs.filter((r) => !r.ok).map((r) => ({ iteration: r.iteration, cause: causeOf(r) })),
    };
  });
}

const seconds = (ms: number | null) => (ms === null ? '–' : `${(ms / 1000).toFixed(1)} s`);

export function scoreboardMarkdown(input: {
  id: string;
  command: string;
  environment: Record<string, string>;
  summaries: DrillSummary[];
  startedAt: string;
  finishedAt: string;
}): string {
  const lines = [
    `# Chaos scoreboard ${input.id}`,
    '',
    `Command: \`${input.command}\`  `,
    `From ${input.startedAt} to ${input.finishedAt} (UTC).`,
    '',
    '| Drill | Passed | Invariants after (I1–I9) | Same result every repeat | Recovery median | Recovery max |',
    '|---|---|---|---|---|---|',
    ...input.summaries.map((s) => {
      const inv = Object.keys(s.violations).length
        ? Object.entries(s.violations)
            .map(([k, n]) => `${k} failed ×${n}`)
            .join(', ')
        : 'all held';
      return `| \`${s.drill}\` | ${s.passed}/${s.iterations} | ${inv} | ${s.consistent ? 'yes' : '**no**'} | ${seconds(s.recoveryMs.median)} | ${seconds(s.recoveryMs.max)} |`;
    }),
    '',
    'Recovery runs from the `FAULT_INJECTED` marker to the run finishing, both on the database clock.',
    '',
  ];
  const failures = input.summaries.flatMap((s) =>
    s.failures.map((f) => `- \`${s.drill}\` #${f.iteration}: ${f.cause}`),
  );
  lines.push('## Failures', '', ...(failures.length ? failures : ['None.']), '');
  lines.push(
    '## Environment',
    '',
    '| | |',
    '|---|---|',
    ...Object.entries(input.environment).map(
      ([k, v]) => `| ${k} | ${v.replace(/\\/g, '\\\\').replace(/\|/g, '\\|')} |`,
    ),
    '',
    'Raw data: `results.json`, and per iteration `iterations/<drill>/<n>/` with `log.txt`, `timeline.json` and `invariants.json`.',
    '',
  );
  return lines.join('\n');
}

function run(cmd: string, args: string[]): string {
  const res = spawnSync(cmd, args, { encoding: 'utf8', timeout: 20_000 });
  return (res.stdout ?? '').trim() || '–';
}

/** FR-5: the machine and versions the numbers came from. Nothing secret: no env values, no tokens. */
export function environment(root: string): Record<string, string> {
  const cpu =
    process.platform === 'darwin'
      ? run('sysctl', ['-n', 'machdep.cpu.brand_string'])
      : (os.cpus()[0]?.model ?? '–');
  return {
    CPU: `${cpu}, ${os.cpus().length} cores`,
    RAM: `${Math.round(os.totalmem() / 2 ** 30)} GiB`,
    OS: `${os.type()} ${os.release()} (${process.arch})`,
    Node: process.version,
    Docker: run('docker', [
      'version',
      '--format',
      '{{.Server.Version}} ({{.Server.Os}}/{{.Server.Arch}})',
    ]),
    'Docker engine': run('docker', [
      'info',
      '--format',
      '{{.Name}}: {{.NCPU}} CPUs, {{.MemTotal}} bytes',
    ]),
    // Changed tracked files are named, so a number is never credited to a commit that didn't
    // produce it. Untracked files (local tool settings) and the report being written don't count.
    Commit:
      run('git', ['-C', root, 'rev-parse', '--short', 'HEAD']) +
      (run('git', [
        '-C',
        root,
        'status',
        '--porcelain',
        '--untracked-files=no',
        '--',
        '.',
        ':!docs/evidence/chaos',
      ]) === '–'
        ? ''
        : ' (with uncommitted changes)'),
    Timings:
      'lease 30 s, heartbeat 10 s, reaper 5 s, backoff 2 s × 2ⁿ⁻¹ ±20 % (max 60 s), max attempts 3',
  };
}

/** `docs/evidence/chaos/<date>`, or `<date>-2`, `-3`… when that day already has a report. */
export function reportDir(base: string, date: string): { id: string; dir: string } {
  for (let n = 1; n < 1000; n++) {
    const id = n === 1 ? date : `${date}-${n}`;
    const dir = path.join(base, id);
    if (!existsSync(dir)) return { id, dir };
  }
  throw new Error(`too many reports for ${date}`);
}

export function writeJson(file: string, value: unknown): void {
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify(value, null, 2) + '\n');
}

export function writeText(file: string, text: string): void {
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, text.endsWith('\n') ? text : text + '\n');
}
