// PRD-12 FR-1: the local check scripts act as the operator and send the admin token, from the
// environment or the repository's .env. Never logged, never put in a URL.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

export function adminToken(): string {
  if (process.env.TESTGRID_ADMIN_TOKEN) return process.env.TESTGRID_ADMIN_TOKEN;
  let env = '';
  try {
    env = readFileSync(path.join(ROOT, '.env'), 'utf8');
  } catch {
    // No .env: fall through to the error below.
  }
  const line = env.split('\n').findLast((l) => l.startsWith('TESTGRID_ADMIN_TOKEN='));
  const token = line?.slice('TESTGRID_ADMIN_TOKEN='.length).trim();
  if (!token) throw new Error('set TESTGRID_ADMIN_TOKEN in .env (copy .env.example)');
  return token;
}

export function adminAuth(): Record<string, string> {
  return { Authorization: `Bearer ${adminToken()}` };
}
