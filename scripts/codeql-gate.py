#!/usr/bin/env python3
"""PRD-12 FR-4: fail on CodeQL results that are errors or high/critical security findings.

CodeQL runs with `upload: never` (the workflow token is read-only), so nothing gates on GitHub's
code-scanning alerts; this reads the SARIF files instead. A result fails when its rule's
`security-severity` is 7.0 or more (high, critical) or its level is `error`. Exceptions go in
SECURITY.md and here, by rule id and file, with a date after which they stop applying.

Usage: scripts/codeql-gate.py <directory with *.sarif>
"""

import datetime
import json
import pathlib
import sys

# (rule id, file path, expires YYYY-MM-DD, reason). Keep in step with SECURITY.md.
EXCEPTIONS: list[tuple[str, str, str, str]] = [
    (
        "java/spring-disabled-csrf-protection",
        "api/src/main/java/dev/testgrid/api/auth/SecurityConfig.java",
        "2027-03-10",
        "Deliberate (ADR-007): the API is bearer-token only and sets and reads no cookies, so a "
        "cross-site request carries no credential; CSRF tokens would protect nothing.",
    ),
]


def excepted(rule: str, path: str) -> bool:
    today = datetime.date.today().isoformat()
    return any(r == rule and p == path and today <= until for r, p, until, _ in EXCEPTIONS)


def main() -> int:
    if len(sys.argv) != 2:
        print(__doc__)
        return 2
    files = sorted(pathlib.Path(sys.argv[1]).glob("*.sarif"))
    if not files:
        print(f"no SARIF files in {sys.argv[1]}")
        return 1
    failures = 0
    total = 0
    for sarif in files:
        doc = json.loads(sarif.read_text())
        for run in doc.get("runs", []):
            rules = {}
            for component in [run["tool"]["driver"], *run["tool"].get("extensions", [])]:
                for rule in component.get("rules", []):
                    rules[rule["id"]] = rule
            for result in run.get("results", []):
                total += 1
                rule_id = result.get("ruleId", "?")
                rule = rules.get(rule_id, {})
                severity = float(rule.get("properties", {}).get("security-severity", 0) or 0)
                level = result.get("level") or rule.get("defaultConfiguration", {}).get("level", "warning")
                loc = result.get("locations", [{}])[0].get("physicalLocation", {})
                path = loc.get("artifactLocation", {}).get("uri", "?")
                line = loc.get("region", {}).get("startLine", "?")
                blocking = severity >= 7.0 or level == "error"
                mark = "FAIL" if blocking and not excepted(rule_id, path) else "info"
                if mark == "FAIL":
                    failures += 1
                print(f"{mark} {rule_id} severity={severity} level={level} {path}:{line}: "
                      f"{result.get('message', {}).get('text', '')[:160]}")
    print(f"codeql-gate: {total} result(s), {failures} blocking")
    return 1 if failures else 0


if __name__ == "__main__":
    sys.exit(main())
