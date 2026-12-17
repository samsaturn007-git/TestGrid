// PRD-15 FR-6 (T5), live: the configured explainer against the PRD-07 labelled dataset.
//
// Reads the labels a fresh `node scripts/eval-failures.ts --out <dir>` wrote (<dir>/failure-eval.csv:
// group_id → scenario, expected category, the rule's final category), turns the explainer on for
// the local project (admin token, with a reason; audited), asks it once about every labelled group
// through the public API, and scores each answer:
//   - outcome (ACCEPTED / DISCARDED / FAILED) and the evidence size;
//   - agreement of suspectedCategory with the scenario's label and with the rule's final label;
//   - unsupported terms: case-key-like names, engines, error classes and numbers in the summary
//     that none of the cited sources contain (the same check as ClaimCheck.java).
// Writes <dir>/explainer-eval.csv and explainer-eval.md.
//
// Usage (stack up, after eval-failures):
//   node scripts/eval-explainer.ts --labels docs/evidence/data/prd-15
// With the default mock provider this measures the pipeline, not a language model, and says so.

import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { spawnSync } from 'node:child_process';
import type { components } from '../packages/contracts/src/api.ts';
import { adminAuth } from './admin-token.ts';

type Schemas = components['schemas'];
type Explanation = Schemas['FailureExplanation'];
type Settings = Schemas['ExplainerSettings'];
type Source = Schemas['ExplanationSource'];

const ROOT = path.join(import.meta.dirname, '..');
const API = process.env.API_URL ?? 'http://127.0.0.1:8080';
const PROJECT = '00000000-0000-4000-8000-000000000001';

const { values: args } = parseArgs({
  options: { labels: { type: 'string', default: 'docs/evidence/data/prd-15' } },
});
const DIR = path.resolve(ROOT, args.labels);

async function call<T>(method: string, url: string, body?: unknown): Promise<T> {
  const response = await fetch(API + url, {
    method,
    headers: {
      ...adminAuth(),
      Accept: 'application/json',
      ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const text = await response.text();
  if (!response.ok) throw new Error(`${method} ${url}: ${response.status} ${text}`);
  return JSON.parse(text) as T;
}

interface Label {
  scenario: string;
  expected: string;
  rule: string;
}

/** One CSV line, RFC 4180 quoting (eval-failures quotes fields with commas or quotes). */
function fields(line: string): string[] {
  const out: string[] = [];
  let cur = '';
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i]!;
    if (quoted) {
      if (c === '"' && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else if (c === '"') {
        quoted = false;
      } else {
        cur += c;
      }
    } else if (c === '"') {
      quoted = true;
    } else if (c === ',') {
      out.push(cur);
      cur = '';
    } else {
      cur += c;
    }
  }
  out.push(cur);
  return out;
}

function labels(): Map<string, Label> {
  const [header, ...lines] = readFileSync(path.join(DIR, 'failure-eval.csv'), 'utf8')
    .trim()
    .split('\n');
  const cols = fields(header!);
  const at = (name: string) => cols.indexOf(name);
  const out = new Map<string, Label>();
  for (const line of lines) {
    const f = fields(line);
    const group = f[at('group_id')];
    if (!group) continue;
    out.set(group, {
      scenario: f[at('scenario')]!,
      expected: f[at('expected')]!,
      rule: f[at('final_category')]!,
    });
  }
  return out;
}

const TERMS =
  /\b(?:[a-z0-9]+(?:-[a-z0-9]+)+|chromium|firefox|webkit|[A-Z]{2,}(?:_[A-Z]+)+|\d+(?:\.\d+)?)\b/g;
const FREE = new Set(['AUTOMATION_FLAKE', 'TEST_BROKEN', 'PRODUCT_SUSPECTED']);

function unsupported(summary: string, cited: Source[]): string[] {
  const corpus = cited
    .map((s) =>
      [s.text, s.caseKey, s.suiteKey, s.engine, s.status, s.attemptNo, JSON.stringify(s.facts)]
        .filter((v) => v !== null && v !== undefined)
        .join('\n'),
    )
    .join('\n');
  return [...new Set(summary.match(TERMS) ?? [])].filter(
    (t) => !FREE.has(t) && !corpus.includes(t),
  );
}

async function main() {
  const byGroup = labels();
  let settings = await call<Settings>('GET', `/api/v1/projects/${PROJECT}/explainer`);
  if (!settings.available) throw new Error(`explainer unavailable: ${settings.unavailableReason}`);
  if (!settings.enabled) {
    settings = await call<Settings>('PUT', `/api/v1/projects/${PROJECT}/explainer`, {
      enabled: true,
      reason: 'PRD-15 T5 live evaluation (scripts/eval-explainer.ts)',
    });
  }
  console.log(`explainer ${settings.provider} ${settings.model}, ${byGroup.size} labelled groups`);

  const rows: string[][] = [];
  for (const [group, label] of byGroup) {
    const e = await call<Explanation>('POST', `/api/v1/failure-groups/${group}/explanations`);
    const bad = e.outcome === 'ACCEPTED' ? unsupported(e.summary ?? '', e.citations) : [];
    rows.push([
      group,
      label.scenario,
      label.expected,
      label.rule,
      e.outcome,
      e.suspectedCategory ?? '',
      String(e.suspectedCategory === label.expected),
      String(e.suspectedCategory === label.rule),
      e.citations.map((c) => c.id).join(' '),
      String(e.evidence.bytes),
      e.evidence.sources.map((s) => s.id).join(' '),
      bad.join(' '),
      e.outcomeReason ?? '',
      e.id,
    ]);
    console.log(
      `${label.scenario.padEnd(17)} ${e.outcome.padEnd(9)} ${(e.suspectedCategory ?? '-').padEnd(18)} expected ${label.expected}`,
    );
  }

  const header = [
    'group_id',
    'scenario',
    'expected',
    'rule_final',
    'outcome',
    'suggested',
    'agrees_label',
    'agrees_rule',
    'citations',
    'evidence_bytes',
    'sources_sent',
    'unsupported_terms',
    'outcome_reason',
    'explanation_id',
  ];
  writeFileSync(
    path.join(DIR, 'explainer-eval.csv'),
    [header, ...rows].map((r) => r.join(',')).join('\n') + '\n',
  );

  const count = (pred: (r: string[]) => boolean) => rows.filter(pred).length;
  const accepted = count((r) => r[4] === 'ACCEPTED');
  const commit = spawnSync('git', ['rev-parse', '--short', 'HEAD'], {
    encoding: 'utf8',
  }).stdout.trim();
  const md = [
    '# PRD-15 live explainer evaluation (FR-6)',
    '',
    `Generated by \`node scripts/eval-explainer.ts --labels ${args.labels}\` against ${API} on ${new Date().toISOString()} at commit \`${commit}\`. Provider **${settings.provider}**, model \`${settings.model}\`, prompt \`ex_v1\`. Labels: \`failure-eval.csv\` in the same folder, written by a fresh \`eval-failures.ts\` run on this stack (real Playwright runs).`,
    '',
    settings.provider === 'MOCK'
      ? '**The provider is the offline mock: a keyword heuristic. These numbers measure the pipeline (evidence, schema, citations) on real failures, not a language model.**'
      : '**A live language model.** Each answer is one sample; this is not a benchmark.',
    '',
    `Groups: ${rows.length}. Accepted: ${accepted}. Discarded: ${count((r) => r[4] === 'DISCARDED')}. Failed: ${count((r) => r[4] === 'FAILED')}.`,
    `Agreement with the scenario label: ${count((r) => r[6] === 'true')} of ${rows.length}. With the rule's final label: ${count((r) => r[7] === 'true')} of ${rows.length}.`,
    `Answers with unsupported terms: ${count((r) => r[11] !== '')}. Largest evidence sent: ${Math.max(...rows.map((r) => Number(r[9])))} bytes (cap ${settings.maxEvidenceBytes}).`,
    '',
    '| Scenario | Expected | Rule (final) | Outcome | Suggested | Cited | Evidence bytes | Unsupported terms |',
    '|---|---|---|---|---|---|---:|---|',
    ...rows.map(
      (r) =>
        `| ${r[1]} | ${r[2]} | ${r[3]} | ${r[4]}${r[12] ? ` (${r[12]})` : ''} | ${r[5] || '-'} | ${r[8] || '-'} | ${r[9]} | ${r[11] || 'none'} |`,
    ),
    '',
  ].join('\n');
  writeFileSync(path.join(DIR, 'explainer-eval.md'), md);
  console.log(`wrote ${path.join(args.labels, 'explainer-eval.csv')} and explainer-eval.md`);
}

await main();
