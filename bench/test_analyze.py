"""Unit tests for bench/analyze.py's statistics (standard library only: `make test-analyze`)."""

import csv
import json
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

import analyze  # noqa: E402

FIELDS = (
    "trial_id,experiment,strategy,sharding_mode,shards,random_seed,workload_mix,suite_revision,"
    "worker_cap,engine,data_label,browser_state,host_cpu,host_ram,os,docker_version,"
    "playwright_version,queued_at,finished_at,makespan_ms,median_queue_wait_ms,p95_queue_wait_ms,"
    "worker_utilization,failures,notes"
).split(",")


def row(trial, strategy, makespan, wait=100, exp="A", mix="heavy-tailed", cap=2):
    r = {f: "" for f in FIELDS}
    r.update(
        trial_id=trial,
        experiment=exp,
        strategy=strategy,
        workload_mix=mix,
        worker_cap=str(cap),
        data_label="synthetic",
        browser_state="warm",
        makespan_ms=str(makespan),
        median_queue_wait_ms=str(wait),
        p95_queue_wait_ms=str(wait * 2),
        worker_utilization="0.9",
        failures="0",
    )
    return r


class Statistics(unittest.TestCase):
    def test_quantiles_match_numpy_default(self):
        xs = [1, 2, 3, 4, 10]
        self.assertEqual(analyze.median(xs), 3)
        self.assertEqual(analyze.iqr(xs), (2, 4))
        self.assertAlmostEqual(analyze.quantile(xs, 0.95), 8.8)
        self.assertEqual(analyze.quantile([7], 0.95), 7)
        with self.assertRaises(ValueError):
            analyze.quantile([], 0.5)

    def test_sign_test(self):
        # 5 of 5 faster: p = 2 / 32. The smallest p five pairs can give.
        self.assertEqual(analyze.sign_test([-1, -2, -3, -4, -5]), (5, 0, 0.0625))
        neg, pos, p = analyze.sign_test([-1, 1, -1, 1])
        self.assertEqual((neg, pos, p), (2, 2, 1.0))
        # Ties are dropped.
        self.assertEqual(analyze.sign_test([0, 0, -1])[:2], (1, 0))
        self.assertEqual(analyze.sign_test([]), (0, 0, 1.0))


class Files(unittest.TestCase):
    def setUp(self):
        self.dir = Path(tempfile.mkdtemp())

    def write_runs(self, rows):
        with (self.dir / "runs.csv").open("w", newline="") as f:
            w = csv.DictWriter(f, FIELDS)
            w.writeheader()
            w.writerows(rows)
        return analyze.load_runs(self.dir / "runs.csv")

    def test_paired_differences_only_where_both_ran(self):
        rows = self.write_runs(
            [
                row("t1", "FIFO", 40_000),
                row("t1", "LPT_AGING", 38_000),
                row("t2", "FIFO", 41_000),
                row("t2", "LPT_AGING", 42_000),
                row("t3", "FIFO", 39_000),
            ]
        )
        (p,) = analyze.paired(rows, "FIFO", "LPT_AGING", "makespan")
        self.assertEqual(p.diffs, [-2000, 1000])
        (p,) = analyze.with_pct([p], rows)
        self.assertAlmostEqual(p.pct, 100 * -500 / 40_000)
        self.assertEqual(len(analyze.neutral_or_worse([p])), 1)

    def test_case_mismatches(self):
        with (self.dir / "cases.csv").open("w") as f:
            f.write("trial_id,strategy,run_index,case_key,status\n")
            f.write("t1,FIFO,0,a,PASSED\nt1,LPT_AGING,0,a,PASSED\n")
            f.write("t1,FIFO,1,b,PASSED\nt1,LPT_AGING,1,b,FAILED\n")
            f.write("t2,FIFO,0,a,PASSED\n")
        compared, mismatched, examples = analyze.case_mismatches(self.dir / "cases.csv")
        self.assertEqual((compared, mismatched, len(examples)), (2, 1, 1))

    def test_invariant_violations(self):
        ok = {"invariant": "I1", "ok": True}
        bad = {"invariant": "I3", "ok": False}
        (self.dir / "invariants.jsonl").write_text(
            json.dumps({"results": [ok]}) + "\n" + json.dumps({"results": [ok, bad]}) + "\n"
        )
        self.assertEqual(analyze.invariant_violations(self.dir / "invariants.jsonl"), (2, 1))

    def test_the_doc_keeps_hand_written_text_outside_the_markers(self):
        doc = self.dir / "RESULTS.md"
        doc.write_text(f"# Title\n\nMethod by hand.\n\n{analyze.START}\nold\n{analyze.END}\n\nVerdict by hand.\n")
        analyze.write_doc(doc, f"{analyze.START}\nnew\n{analyze.END}\n")
        text = doc.read_text()
        self.assertIn("Method by hand.", text)
        self.assertIn("Verdict by hand.", text)
        self.assertIn("new", text)
        self.assertNotIn("old", text)


if __name__ == "__main__":
    unittest.main()
