# Evidence — PRD-13

**PRD:** `prds/PRD-13-portfolio-and-release.md`
**Branch / commits:** `prd-13/release`, cut from `prd-12/security-obs` at `29722b0`, which includes PR #17's three PRD-12 CI fixes, still open. Commits: `a578401` (T2), `506fa84` (T5), `34636e0` (T2, T4), `c571160` (T6), `2791cf6` (T1), `b0ec31c` (T3), `dd68360` (fix), `f24f647` (T3, T7), `22129c9` (T1), `b3ebb92` (tracker), `9627a12` and `e9734dc` (fixes), `c88c1b8` (media), `c9143e7` (evidence), `2d6f9a2` (link check). Close-out: PR #19 (`3af28d9` CodeQL upload and test-deadlock fixes, `443ed6b` dated Trivy exception for CVE-2026-91094), merged as `32f6b66`, which is tagged `v1.0.0`.
**Reviewer:** the developer (repository owner): confirmed in chat on 2026-12-16 that the evidence was reviewed, and approved the tag and release.
**Date:** 2026-12-11 (UTC); closed 2026-12-16
**Outcome:** pass. All seven tasks are done: `v1.0.0` is tagged on `32f6b66` and published as a GitHub Release with the SBOMs, the walkthrough and `SHA256SUMS` (T7). AC-1 to AC-4 are checked below. Still open, and the developer's own: the timed 10-minute dry run.

**Environment and test types.**
- Reference machine: Apple M4 (10 cores), 16 GiB, macOS 27.2.1, OrbStack (Docker 29.8.2, VM with 10 CPUs and 7.8 GiB), Node 26.13.1.
- **Live:** every `make demo` run, the media and the walkthrough used the real Compose stack (API, PostgreSQL, RabbitMQ, the Playwright worker on three engines, the demo shop, and the obs profile). Nothing in PRD-13 is mocked.
- **No new dependency** in the workspace or the API. Three tools run from images pinned by digest (`docs/VERSIONS.md` §1.9): lychee 0.24.2, Syft 1.57.2, Redocly CLI 2.90.0. The GIF uses Pillow 13.0.0, already pinned in `bench/requirements.txt`.

## Acceptance criteria with evidence

| Criterion | Pass? | Test ID(s) | Proof (file, test and observable behaviour) |
|---|---|---|---|
| AC-1 | Yes, on a clean clone on the reference machine. The developer's own timed dry run is still to do. | REL-001 | **Clean clone, fresh Compose project:** `git clone` of `2d6f9a2` into a new folder; no `.env`, no `node_modules`, `COMPOSE_PROJECT_NAME=testgrid-release` with 0 volumes, then `make demo PROFILE=obs`. **4 of 4 scenarios matched, every check ✓, exit 0, 151 s of scenarios, 176 s wall clock.** On this fresh history every history-dependent label came out as designed: the failure group `PRODUCT_SUSPECTED` by R5 (0.74), compare `NEW_FAILURE` on 3 engines, case health `FLAKY` (`PPKKK`) with a quarantine suggestion. The worker kill: attempt 1 `ABANDONED`/`LEASE_EXPIRED` (kept), attempt 2 claimed 31 s after `SIGKILL`, run `PASSED`. The worker still served `chromium,firefox,webkit` afterwards. Log: [`raw/prd-13/clean-clone-demo.txt`](raw/prd-13/clean-clone-demo.txt). Docker's image cache was warm; CI builds the stack from scratch (`make up`, amd64) in 2 min 03 s (run [48620167818](https://github.com/samsaturn007-git/TestGrid/actions/runs/48620167818), step "make up"). So a cold reviewer needs about 2 min for images plus about 3 min for the demo, plus download time. |
| AC-2 | Yes | — | **Links:** `make link-check` (lychee 0.24.2, offline, read-only container, `--include-fragments`) over README, SECURITY, CONTRIBUTING and every Markdown file under `docs/` except the chaos iteration logs: **275 OK, 0 errors**. `ONLINE=1` adds external links: 397 OK, 1 error, which is the `v1.0.0` release page that exists once the release is published (output below). **Media secrets:** every screenshot, the GIF frames and four walkthrough frames were viewed by eye. They show run ids, worker names, timings and fake shop data, and no token, password or key. The dashboard never renders the UI token (it sits in a `<meta>` tag), and every value in `.env` is a fake local one. gitleaks found nothing in the new docs, media or scripts; its 7 findings are in pre-existing files that CI's history scan covers with `.gitleaksignore`. |
| AC-3 | Yes | — | [`FEATURE_MATRIX.md`](../FEATURE_MATRIX.md) was written row by row against each PRD's evidence. **BrowserStack** is "Partial": credentials, tunnel and budget guard were seen live, but no test reached a remote browser (PRD-09 AC-3), and the README, matrix, one-pager, resume and release notes all say so. **WebKit ≠ Safari.** **Single node and single project** (`CallerScope`). **Exactly-once external execution** is listed as not guaranteed (RUNBOOK §1). **Image signing:** not built. **AI and visual regression:** not built (PRD-14, PRD-15). Accessibility claims were checked against the code, and two drafts were corrected: announcements are not throttled, and only one keyboard path is tested end to end ([`ACCESSIBILITY.md`](../ACCESSIBILITY.md)). |
| AC-4 | Yes | — | Every number in [`README.md`](../../README.md), [`interview/RESUME.md`](../interview/RESUME.md), [`release/v1.0.0.md`](../release/v1.0.0.md) and the one-pager comes from a committed file, mapped in [`EVIDENCE_INDEX.md`](../EVIDENCE_INDEX.md) "Headline numbers": the chaos scoreboard (100/100, recovery medians), `failure-eval.md` (104 and 107 of 108), `RESULTS.md` (120.0 → 41.0 s, −41.5 %, −3 to −8 %, +48 to +279 %, 675 outcomes, 130 executions) and `LOAD_BASELINE.md` (6.5 ms, 2.2 ms, 3,001 requests). Each resume bullet names its source under it. One README miscount (3 first-sight misses instead of 4) was found and fixed before commit. |

## Tasks completed

| Task | Commit(s) | Notes |
|---|---|---|
| T1 | `2791cf6`, `22129c9` | Reviewer-first README: value line, GIF, what it demonstrates, quick start, a Mermaid architecture diagram, an ADR summary, the correctness proof, benchmarks with negative results, test health, security model, limitations, screenshots. Only the CI badge: there is no LICENSE file, so no licence badge. The planning README moved to `docs/PROJECT_KIT.md`. |
| T2 | `a578401`, `dd68360`, `34636e0` | `make demo` (`scripts/demo.ts`): four scenarios, hard checks vs reported-only labels, URLs, and `caffeinate` on macOS. `docs/EVIDENCE_INDEX.md`. |
| T3 | `b0ec31c`, `f24f647`, media commit | `scripts/media-shots.mjs` (15 stills plus GIF frames), `bench/make-gif.py`, `scripts/record-walkthrough.mjs`: a silent, captioned walkthrough (3:13) attached to the release, not committed. `scripts/release-assets.sh` writes the SBOMs and `SHA256SUMS`. |
| T4 | `34636e0` | The raw data was already committed by PRD-07, PRD-10, PRD-11 and PRD-12. T4 links every CSV, scoreboard, plot, JSON and CI run from the index. |
| T5 | `506fa84` | `docs/api/index.html` (Redoc, self-contained, no external scripts; `make api-docs`), `docs/OPERATIONS.md` §5 troubleshooting, `docs/ACCESSIBILITY.md`. |
| T6 | `c571160` | `docs/FEATURE_MATRIX.md`, `docs/interview/ONE_PAGER.md`, `QA.md` (all 16 questions, each linked to code and evidence), `RESUME.md` (4 + 1 bullets with sources). |
| T7 | `f24f647`, `3af28d9`, `443ed6b`, this file | REL-001 from a clean clone (AC-1). `make link-check`. `scripts/release-assets.sh` (SBOMs and `SHA256SUMS`) and `docs/release/v1.0.0.md`. **Tag and release (2026-12-16):** PR #19 first made main's CI pass (CodeQL database upload, a test `TRUNCATE` deadlock with the metrics poller, the new dpkg CVE). Then `v1.0.0` (annotated) on the merge commit `32f6b66`, and the [GitHub Release](https://github.com/samsaturn007-git/TestGrid/releases/tag/v1.0.0) with the assets rebuilt from that commit; a download of every asset checks against `SHA256SUMS`. |

## Changed files

- `README.md`: rewritten for reviewers. `docs/PROJECT_KIT.md`: the previous README, kept.
- `Makefile`: `demo`, `api-docs`, `link-check`.
- `scripts/demo.ts`: the four scenarios. `scripts/media-shots.mjs`, `scripts/record-walkthrough.mjs`, `bench/make-gif.py`: media.
- `scripts/link-check.sh`, `scripts/release-assets.sh`: AC-2 and FR-8.
- `docs/EVIDENCE_INDEX.md`, `docs/FEATURE_MATRIX.md`, `docs/ACCESSIBILITY.md`, `docs/OPERATIONS.md` (§5), `docs/interview/*`, `docs/release/v1.0.0.md`, `docs/api/index.html`, `docs/media/*`, `docs/VERSIONS.md` (§1.9).
- `docs/evidence/PRD-13.md` (this file), `docs/evidence/raw/prd-13/`, `progress.json`, `PROGRESS.md`.

## Actual executed commands and outputs

```text
$ git clone <this repo> testgrid-release && cd testgrid-release        # commit 2d6f9a2, no .env, no node_modules
$ COMPOSE_PROJECT_NAME=testgrid-release make demo PROFILE=obs
…
all services healthy in 24s
[1/4] pass … [2/4] product defect … [3/4] flaky … [4/4] worker kill
      attempt 2 claimed 31 s after the kill
PASS  pass             (run PASSED; 6 of 6 cases PASSED on chromium, firefox, webkit)
PASS  product defect   (cart-total FAILED/ASSERTION on 3 engines, the other 5 passed on each;
                        failure group PRODUCT_SUSPECTED by R5 (confidence 0.74);
                        compare: NEW_FAILURE on 3 engines)
PASS  flaky            (seeds 9, 12, 15 each FLAKY after 1 retry; case health FLAKY (PPKKK);
                        quarantine suggested on chromium)
PASS  worker kill      (attempt 1 ABANDONED/LEASE_EXPIRED, kept; attempt 2 PASSED; run PASSED)
4 of 4 scenarios matched in 151 s
# exit 0, wall clock 176 s
$ docker compose exec -T worker printenv TESTGRID_WORKER_ENGINES   (after the kill)
chromium,firefox,webkit

$ make demo        # on the developer's long-lived dev database, before and after the fix below
4 of 4 scenarios matched in 131 s      exit 0, with two "!" lines:
  ! failure group AUTOMATION_FLAKE by R4 (confidence 0.4); PRODUCT_SUSPECTED on a fresh history
  ! compare category FLAKY_IN_HEAD; NEW_FAILURE on a fresh history

$ make link-check                         # offline, the gate
🔍 425 Total 🔗 241 Unique ✅ 275 OK 🚫 0 Errors 👻 150 Excluded
$ make link-check ONLINE=1                # external links too
🔍 425 Total 🔗 241 Unique ✅ 397 OK 🚫 1 Error 👻 27 Excluded
$ make link-check ONLINE=1                # 2026-12-16, on 32f6b66 after the release, from a clean worktree
🔍 432 Total 🔗 244 Unique ✅ 404 OK 🚫 1 Error 👻 27 Excluded
[ERROR] docs/evidence/raw/prd-09-live (EVIDENCE_INDEX.md:36): the four PRD-09 attempt logs end in .log, which
        .gitignore excludes, so a clean clone lacks them (the release page now resolves)

$ git tag -a v1.0.0 32f6b66 && git push origin v1.0.0
$ bash scripts/release-assets.sh v1.0.0  # in a worktree of 32f6b66, images built from it
$ gh release create v1.0.0 --verify-tag --notes-file <docs/release/v1.0.0.md, links made absolute> <7 assets>
https://github.com/samsaturn007-git/TestGrid/releases/tag/v1.0.0
$ gh release download v1.0.0 && shasum -a 256 -c SHA256SUMS      6 × OK, identical to the local SHA256SUMS
[404] https://github.com/samsaturn007-git/TestGrid/releases/tag/v1.0.0   (exists once the release is published)
  (the first online run also failed 16 #artboard anchors on the private claude.ai design canvas, which
   renders client-side behind sign-in; link-check.sh now skips that URL and says why)

$ bash scripts/release-assets.sh v1.0.0   # Syft 1.57.2, no network, read-only, no Docker socket
testgrid-v1.0.0-source.spdx.json      911 packages   1.8 MB
testgrid-v1.0.0-api.spdx.json         251 packages   4.5 MB   (testgrid/api:dev sha256:5db8f7b8…)
testgrid-v1.0.0-worker.spdx.json      553 packages    16 MB   (testgrid/worker:dev sha256:d889cb41…)
testgrid-v1.0.0-web.spdx.json          72 packages   1.0 MB   (testgrid/web:dev sha256:211b6fc9…)
testgrid-v1.0.0-demo-shop.spdx.json   159 packages   3.5 MB   (testgrid/demo-shop:dev sha256:74405141…)
testgrid-walkthrough.webm                             17 MB   (3:13, 1280×720, silent with captions)
$ shasum -a 256 -c SHA256SUMS             6 × OK
  (images built from the clean clone; the image sources have not changed since. Re-run the script
   on the tagged commit before uploading, so the source SBOM is the tag's tree.)

$ pnpm format:check                       All matched files use Prettier code style!
$ pnpm exec eslint scripts && pnpm exec tsc -p scripts/tsconfig.json     clean, exit 0
$ bash tools/vocab_check.sh               vocab_check OK
$ python3 tools/progress.py lint          lint OK: tracker matches PRD files
$ bash scripts/workflow-audit.sh          workflow-audit OK
```

## Negative / failure tests

- **The demo on a reused database.** Two earlier days of alternating runs on the dev database label cart-total `FLAKY`. `make demo` still passed: statuses, error classes, compare base and head statuses, and recovery are hard checks. The category and the compare label are printed as `!` (reported only), with the reason. `OPERATIONS.md` §5 explains it.
- **A real Firefox flake during the demo.** `browse-catalog` on Firefox failed once ("Target page, context or browser closed") and passed on its retry. The first version of the script counted that as a failure. Now a `FLAKY` case beside the planted defect is reported, not failed, because `FLAKY` exists to show exactly that.
- **A bug found by the media run (`dd68360`).** After the kill, `docker compose up -d --wait worker` recreated the container from `.env`, which serves Chromium only, so the next three-engine run had Firefox and WebKit targets nobody could claim. REL-001 hadn't caught it, because the kill is the last scenario. The fix is `docker compose start worker`; the clean-clone run now prints the worker's engines after the kill.
- **The Mac sleeping mid-demo.** The first run timed out after its run had finished, because the Mac slept during the poll. `make demo` now holds `caffeinate -i`, like `make chaos`.
- **A walkthrough caption that contradicted the screen.** The first recording's live checkout-smoke run gave cart-total a fifth result, so the compare page said `FLAKY_IN_HEAD` while the caption said `NEW_FAILURE`. The live run now uses `catalog-regression`, and the compare and failure-group captions are built from the API's answer.

## Security and threat check

- **Input restrictions:** unchanged. `make demo` uses only the public API with manifest suite keys and fixture modes.
- **Secrets:** no new secret anywhere. Scripts read the admin token from `.env` (fake value) and send it only in a header, never in a URL or the output. The media show no token (AC-2). The walkthrough's GitHub segment is the public Actions page, viewed signed out.
- **New attack surface:** none in the product. The three tools run with `--network none` (lychee offline, Syft, Redocly), `--read-only`, `--cap-drop ALL` and `no-new-privileges` where they allow it, and none gets the Docker socket (Syft reads `docker save` archives).
- **The Redoc page** is static and self-contained: inline scripts, no CDN, and its only outbound link is Redocly's credit.

## Skipped or mocked tests

- **A separate machine:** not available. REL-001 ran from a clean clone with a fresh Compose project on the reference machine, and CI's compose job is the clean-machine build.
- **Narration:** the walkthrough is silent with captions; recording a voice-over is up to the developer.
- **The online link check** has one error: `docs/evidence/raw/prd-09-live/`, whose `.log` files `.gitignore` keeps out of the repository (PRD-09). Whether to publish those logs, with the username removed, is the developer's decision.

## Screenshots / demo / raw data links

- GIF: [`docs/media/demo.gif`](../media/demo.gif) (about 33 s, 0.5 MB, built from a live three-engine `PRODUCT_DEFECT` run on a fresh database).
- Stills: [`docs/media/`](../media/): run detail, failure drawer, compare, failure group, quality gate, dashboard, runs list, quarantines, case history, worker-kill timeline, workers, benchmarks, chaos scoreboard, Jaeger trace, Grafana.
- Walkthrough: `dist/release/v1.0.0/testgrid-walkthrough.webm`, a release asset (not committed).
- REL-001 log: [`raw/prd-13/clean-clone-demo.txt`](raw/prd-13/clean-clone-demo.txt).

## Known limitations and deferred improvements

- No LICENSE file yet, so there is no licence badge, and reuse terms are unstated. Choosing a licence is the developer's decision.
- `main`'s CI on `32f6b66` is not green yet. The Ubuntu security mirror (`Mirror sync in progress`, 404s) and Maven Central (Spring Boot parent POM unresolvable) failed several jobs on 2026-12-16; they passed on PR #19's re-run. CodeQL, which completes on `main` since PR #19, blocks on four results in code from earlier PRDs that pull-request scans (changed lines only) never showed: two `java/tainted-arithmetic` (`limit + 1` on a value validated to 1–100), `js/regex-injection` in a developer screenshot script, and `js/clear-text-logging` of the demo shop's host and port. None is exploitable; they need a fix or a dated exception in a follow-up.
- Media are from one machine in dark mode, at 1280 px wide.
- The walkthrough shows `make demo`'s worker kill rather than a live D7 freeze, plus D7's row on the scoreboard. The playbook asks for a live freeze; running D7 takes about 75 s and needs the chaos runner.

## Explain-back review (developer's own words)

To be answered by the developer, not by Claude:

1. The three most important engineering decisions in this PRD, and why. (Hint: what `make demo` treats as a hard check and what it only reports; why every number points to a committed file; why the walkthrough's captions are built from the API.)
2. What happens if `make demo` fails halfway through, for example if the worker never comes back after the kill? What state is the stack left in?
3. What would you change for a production release? (Signing, a published image registry, multi-arch builds, a release workflow.)
