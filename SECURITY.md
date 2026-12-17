# Security policy

TestGrid is a portfolio project that runs on a developer's machine. It makes no production or multi-tenant security claims (PRD-12, out of scope).

## Reporting a problem

Open a GitHub issue **without** exploit details, or use GitHub's private vulnerability reporting on this repository. Never paste a token, password or `.env` into an issue.

## What the scans enforce (PRD-12 FR-4, SEC-003)

`.github/workflows/security.yml` runs on every pull request, on `main`, and weekly. Locally, the same checks are `bash scripts/security-scan.sh` and `pnpm audit --audit-level high`.

| Scan | What | Fails on |
|---|---|---|
| gitleaks 8.30.1 | the whole git history | any finding not in `.gitleaksignore` (reviewed fake values only) |
| Trivy 0.77.0 `fs` | `pnpm-lock.yaml`, `worker/cloud-sdk/package-lock.json`, `bench/requirements.txt`, Dockerfiles (misconfiguration), secrets | HIGH or CRITICAL |
| Trivy 0.77.0 `image` | `api`, `web`, `worker`, `demo-shop`, `worker-cloud`: OS packages, npm packages, and every jar inside the API's `app.jar` | HIGH or CRITICAL |
| `pnpm audit` | the workspace's npm dependencies | high or critical |
| CodeQL 4.39.6 (`security-extended`) | Java and TypeScript | a result with `security-severity` ≥ 7.0 or level `error` (`scripts/codeql-gate.py`) |

The Maven audit is the Trivy scan of the API image, not OWASP dependency-check. The image holds exactly the jars that ship. dependency-check needs an NVD API key, which would be a repository secret that this project's CI doesn't use (CONFLICT_REGISTER N66). The scanners run from images pinned by digest (`docs/VERSIONS.md`).

## Exceptions

An exception must name the finding, explain why it doesn't apply here or can't be fixed yet, and carry an expiry date. For Trivy, `expired_at` in `.trivyignore.yaml` is enforced: on that date the finding fails the scan again. For CodeQL, the same applies through `EXCEPTIONS` in `scripts/codeql-gate.py`.

Before adding an exception, fix what can be fixed. On 2026-12-10 the scans led to these fixes:
- nginx 1.30.6 → 1.31.7;
- OS package upgrades in every image, with Node held at its pin;
- npm removed from the `worker` and `demo-shop` runtime images;
- `amqp-client` 5.30.0 → 5.38.0;
- pnpm overrides `cross-spawn@7` → 7.1.2;
- npm overrides `basic-ftp` → 6.2.6 in `worker/cloud-sdk`;
- an explicit non-root `USER` in the web image.

| Added | Expires | Finding | Where | Why it is excepted |
|---|---|---|---|---|
| 2026-12-10 | 2027-03-10 | CVE-2023-45853 (CRITICAL, zlib) | `demo-shop` (Debian 12 `zlib1g`) | The flaw is in minizip, which `zlib1g` doesn't ship and the Node server never loads. Debian marks it `will_not_fix`. |
| 2026-12-10 | 2027-03-10 | CVE-2025-69720 (ncurses) | `demo-shop` | A terminal library; the container has no TTY. No Debian fix yet. |
| 2026-12-10 | 2027-03-10 | CVE-2026-16742 (systemd-homed) | `demo-shop` (`libsystemd0`, `libudev1`) | A local privilege escalation through systemd-homed, which isn't present. The container is non-root with no capabilities. The fix is deferred by Debian. |
| 2026-12-10 | 2027-03-10 | CVE-2026-41992 (gzip) | `demo-shop` | The gzip binary is never run. The fix is deferred by Debian. |
| 2026-12-10 | 2027-03-10 | CVE-2026-54369 (libacl) | `demo-shop` | Needs a privileged process applying ACLs; there is none. The fix is deferred by Debian. |
| 2026-12-10 | 2027-03-10 | CVE-2026-9538 (perl Archive::Tar) | `demo-shop` | Perl is never run. The fix is deferred by Debian. |
| 2026-12-16 | 2027-03-16 | CVE-2026-91094 (dpkg, quilt symlink traversal) | `demo-shop` (Debian 12 `dpkg` 1.21.23) | The flaw is in `dpkg-source` unpacking a source package's quilt patches. The container never unpacks source packages or installs anything at run time; it runs the Node server as the non-root `node` user with no capabilities. The fix is deferred by Debian. Published after the 2026-12-10 review; found by PR #19's scan. |
| 2026-12-17 | 2026-12-24 | [CVE-2026-150246](https://ubuntu.com/security/CVE-2026-150246) | Ubuntu 24.04 `login` and `passwd` in API, worker and worker-cloud | [Trivy reported](https://github.com/samsaturn007-git/TestGrid/actions/runs/49897004599/job/154115239363) the exact version Ubuntu lists as fixed, `1:4.13+dfsg1-4ubuntu3.4`. The shared image build checks both versions with `dpkg --compare-versions` and fails on older packages. Remove this exception when the scanner catches up. |
| 2026-12-10 | 2027-03-10 | CVE-2025-3887 (gstreamer plugins-bad, H.266) | `worker`, `worker-cloud` (Playwright's Ubuntu 24.04 image) | WebKit plays media only from the owned demo-shop, which has no video; the worker reaches nothing else (internal network, ADR-003). No Ubuntu fix yet. |
| 2026-12-10 | 2027-03-10 | 22 CVEs in `tar` 7.5.22, 2 in `brace-expansion` 5.0.9, 4 in `undici` 6.28.0 | `worker-cloud` only: npm's own bundled copies under `/usr/lib/node_modules/npm` | The BrowserStack SDK runs `npx playwright` to start the installed Playwright, which extracts no archives and fetches nothing. The newest npm (12.2.3) still bundles the affected `tar`. The local `worker` and `demo-shop` images ship without npm. |

**CodeQL exceptions** (`scripts/codeql-gate.py`):

| Added | Expires | Finding | Where | Why it is excepted |
|---|---|---|---|---|
| 2026-12-10 | 2027-03-10 | `java/spring-disabled-csrf-protection` | `api/.../auth/SecurityConfig.java` | Deliberate (ADR-007). Every `/api/v1` caller sends a bearer token in a header, and the API sets and reads no cookies. A cross-site form or image therefore carries no credential, and a cross-origin `fetch` with a header needs a CORS preflight that only the dashboard's origin passes. If cookies are ever introduced, this exception and ADR-007 must go. |

CodeQL's first run (PR #16) also reported log injection in seven places, fixed with `LogSafe`. It reported three incomplete escapes, two check-then-read races in the worker, and a file read per request in the demo-shop's page fallback, all fixed.

Low and medium findings are reported but don't fail CI. `pnpm audit` shows one low (`minimatch`, via eslint, dev only).
