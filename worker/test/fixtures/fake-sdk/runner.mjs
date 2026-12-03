// Test double for the BrowserStack SDK CLI (PRD-09 T4), launched as `node runner.mjs playwright
// test …` the way the cloud executor launches `browserstack-node-sdk playwright test …`. It records
// what it was given (argv, the browserstack.yml it found in cwd, which credentials were present),
// writes one session line as the spec support would, then replays a recorded Playwright report.
import {
  appendFileSync,
  copyFileSync,
  existsSync,
  lstatSync,
  readFileSync,
  writeFileSync,
} from 'node:fs';
import path from 'node:path';

const out = process.env.PLAYWRIGHT_JSON_OUTPUT_FILE;
const yml = path.join(process.cwd(), 'browserstack.yml');
writeFileSync(
  process.env.TG_FAKE_SDK_OUT || out + '.sdk.json',
  JSON.stringify({
    argv: process.argv.slice(2),
    yml: existsSync(yml) ? readFileSync(yml, 'utf8') : null,
    username: process.env.BROWSERSTACK_USERNAME ?? null,
    hasAccessKey: Boolean(process.env.BROWSERSTACK_ACCESS_KEY),
    sessionsFile: process.env.TG_BROWSERSTACK_SESSIONS_FILE ?? null,
    cwd: process.cwd(),
    npmOffline: process.env.npm_config_offline ?? null,
    nodeModulesLinked: existsSync(path.join(process.cwd(), 'node_modules', '@playwright', 'test')),
    suitesCopied:
      existsSync(path.join(process.cwd(), 'suites', 'checkout-smoke.spec.ts')) &&
      !lstatSync(path.join(process.cwd(), 'suites')).isSymbolicLink(),
    // PRD-09 T7: the real SDK writes beside the config it is given; record what is there.
    configDirFiles: (() => {
      const arg = process.argv.find((a) => a.startsWith('--config='));
      if (!arg) return null;
      const config = arg.slice('--config='.length);
      return {
        dir: path.dirname(config),
        wrapper: existsSync(config) ? readFileSync(config, 'utf8') : null,
        packageJson: existsSync(path.join(path.dirname(config), 'package.json')),
      };
    })(),
  }),
);
if (process.env.TG_BROWSERSTACK_SESSIONS_FILE) {
  const line = JSON.stringify({
    hashed_id: '5e551001' + '0'.repeat(32),
    build_hashed_id: 'b0'.repeat(20),
  });
  // Twice, as two tests of one session would: the executor records it once.
  appendFileSync(process.env.TG_BROWSERSTACK_SESSIONS_FILE, line + '\n' + line + '\n{"partial":');
}
const mode = process.env.TG_FIXTURE_MODE.toLowerCase().replace('_', '-');
copyFileSync(
  path.join(import.meta.dirname, '..', 'playwright-1.65.1', `checkout-smoke-chromium-${mode}.json`),
  out,
);
process.exit(mode === 'pass' ? 0 : 1);
