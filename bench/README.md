# bench: the PRD-11 benchmark

The benchmark asks whether duration-aware scheduling and sharding help on this stack. It also shows where they don't. Everything here is synthetic unless it says `observed`. A local benchmark says nothing about cloud scale.

## The workload (`src/workload.ts`, FR-5, CONFLICT_REGISTER N55)

`make bench-workload SEED=42` writes three things:

- **The synthetic suites** in `worker/manifest/suites.json`, replacing only the `synthetic-*` entries:
  - `synthetic-s`, `synthetic-m`, `synthetic-l` and `synthetic-xl` each have one case of one duration class (S 1 s, M 4 s, L 12 s, XL 30 s).
  - `synthetic-duration` has 15 cases: 6 S, 4 M, 3 L and 2 XL, in a seeded order.
- **Their specs** in `worker/suites/synthetic/`. Each case only opens the demo shop's `/__fixture/slow?class=<class>`, which answers after the class's duration.
- **Experiment A's mixtures** in `bench/workloads/seed-<S>.json`: the class of each of the 12 runs queued in a trial.
  - uniform: 3 of each class;
  - heavy-tailed: 7 S, 3 M, 1 L, 1 XL;
  - all-equal: 12 M, the adverse case, where LPT has nothing to reorder.

  Class counts are fixed and the seed picks only the order (N62).

Details:
- Each case's `expectedDurationMs` is its class duration and its `durationClass` is the class, so with no history the prediction is the manifest's.
- The suites set `playwrightWorkers: 1` (N62), so a dispatcher slot is one browser running one test.
- The files are committed. `make bench-workload-check` (and `bench/test/workload.test.ts`) proves they regenerate byte for byte from the seed.
- After regenerating with another seed, rebuild the stack (`make up`) so the API and the workers load the new suites.

## The runner (`src/run.ts`, FR-6)

`make bench SEED=42` runs every experiment with 5 matched trials per cell (hours, N59). `make bench-quick` runs one trial of cap 2 heavy-tailed and the 3-shard cells, to check the runner in about 10 minutes. More options go through `BENCH_ARGS`, for example `BENCH_ARGS="--experiment A --caps 2 --mixtures heavy-tailed --trials 5"`:

| Option | Default | |
|---|---|---|
| `--experiment` | `A,B,observed` | `A` (ordering), `B` (sharding), `observed` (sharding on the real `catalog-regression`), or `all` |
| `--trials` | 5 | Matched trials per cell |
| `--caps` | `1,2,3` | Experiment A's `global_max_sessions` |
| `--mixtures` | all three | Experiment A's mixtures |
| `--aging-weight` | 0.5 | LPT_AGING's `w`. Nothing arriving more than `P_MAX / w` (60 s for XL) after a target overtakes it (ARCHITECTURE §3) |
| `--browser-state` | `warm` | `cold` restarts the worker containers before every execution |
| `--out` | `bench/results/<date>` | Output directory |

**Experiment A (ordering): FIFO vs LPT_AGING at each cap and mixture.**
- `cap` gate runs (`synthetic-m`) take every slot first. The 12 measured runs are queued while the gates hold them, so each policy chooses from the whole queue, not from whatever arrived first.
- The gates count toward utilization, not toward the measured runs.

**Experiment B (sharding).** `synthetic-duration` at cap 3, one run per execution:
- `NONE`;
- `PLAYWRIGHT_NATIVE` at 2 and 3 shards;
- `DURATION_BALANCED` at 2 and 3 shards.

**Observed.** `NONE`, `PLAYWRIGHT_NATIVE-3` and `DURATION_BALANCED-3` on `catalog-regression`, labelled `observed`. That suite keeps Playwright's default workers, and the CSV notes say so.

**How the trials are matched:**
- Each cell starts with the same warm-up (one `synthetic-s` run).
- Every trial runs each strategy once, forward on odd trials and reversed on even ones.
- The seed and the workload don't change.
- Before each execution the runner waits until nothing is queued or running.
- It sets the policy and cap with `PUT /scheduler`, which is audited, and restores the original settings at the end.

**Measured**, from the database's own timestamps (ARCHITECTURE §11):
- makespan = last finish − first queued;
- queue wait = first claim − queued, per target, as median and p95;
- utilization = slot-time in use ÷ (cap × makespan);
- failures = measured targets that didn't pass.

**Invariants.** The validator checks I1–I9 (`chaos/src/validate.ts`) around every execution (AC-2). A violation is written to the row's notes and makes the runner exit 1.

**Output** in `bench/results/<date>/`:
- `runs.csv` has the fields in `docs/SYSTEM_TEST_MATRIX.md`.
- `cases.csv` has each case's outcome per execution (SCHED-001: the same outcomes under every strategy).
- `invariants.jsonl` holds the validator's results.
- `environment.json` holds the machine, the versions and the options.

**Needs:**
- `TESTGRID_PROFILE=local` in `.env`;
- the stack up with the current suites (the targets rebuild it);
- room for 3 single-slot workers. The runner scales `worker` with Compose.

## The analysis (`analyze.py`, FR-7)

`make bench-setup` creates `bench/.venv` with the pinned matplotlib (`requirements.txt`). Then `make bench-analyze RESULTS_DIR=bench/results/<id> COLD_DIR=<cold re-run>` writes the generated part of [`docs/benchmarks/RESULTS.md`](../docs/benchmarks/RESULTS.md) (between its markers) and the box plots in `docs/benchmarks/img/`. `make test-analyze` tests the statistics, using only the standard library.

## Where it is neutral or worse (from the 2026-12-09 run; details in RESULTS.md)

- **LPT_AGING makes the typical wait longer.** With mixed durations, the median queue wait rose 11–48 s (+48 % to +279 %) and the p95 wait rose 6–11 s in every pair. That buys a 3–8 % shorter makespan at caps 2 and 3. `FIFO` stays the default.
- **No effect from ordering at cap 1** (the total work is fixed) **or on the all-equal mixture** (nothing to reorder).
- **Balanced sharding gains nothing on `catalog-regression`.** Against Playwright's own split it was 0.1 s faster in median, 3 trials faster and 2 slower.
- **Aging isn't exercised.** All runs are queued at once, so LPT_AGING orders like plain longest-first. The aging bound is covered by the property tests, not by the benchmark.
