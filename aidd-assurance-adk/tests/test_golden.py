"""golden.json の全件を検査する。省略記法の展開はブラウザ版の test/golden-util.mjs と同じ。"""

from __future__ import annotations

import copy
import json
import re
from typing import Any

import pytest

from assurance import engine as E
from assurance.project_io import DATA_DIR, load_catalog

CATALOG = load_catalog()
CASES = json.loads((DATA_DIR / "golden.json").read_text(encoding="utf-8"))["cases"]
FUNCTIONS = {
    "auditTests": E.audit_tests,
    "checkGuardrails": E.check_guardrails,
    "computeMetrics": E.compute_metrics,
    "predictRisks": E.predict_risks,
    "wilson": E.wilson,
    "zeroFailureRuns": E.zero_failure_runs,
    "boundRate": E.bound_rate,
    "intakeLimit": E.intake_limit,
    "remainingBudget": E.remaining_budget,
}


def ids(spec: str) -> list[str]:
    body, _, excluded = spec.partition(" except ")
    m = re.fullmatch(r"T(\d+)-T(\d+)", body)
    if not body:
        out = []
    elif m:
        out = [f"T{n:02d}" for n in range(int(m[1]), int(m[2]) + 1)]
    else:
        out = [body]
    return [x for x in out if x != excluded]


def expand(g: dict[str, Any]) -> dict[str, Any]:
    p = copy.deepcopy(g)
    if "required" in g:
        basis = [k for k, n in g.get("basisCounts", {}).items() for _ in range(n)]
        p["requiredTests"] = [
            {"testId": t, "condition": "C", "reqId": "R", "title": t, **({"basis": basis[i]} if i < len(basis) else {})}
            for i, t in enumerate(ids(g["required"]))
        ]
        p["testResults"] = [
            {"runId": f"RUN-{n}", "testId": t, "version": row[1], "status": row[2],
             "condition": row[3] if len(row) > 3 else "C"}
            for n, row in enumerate(g["results"])
            for t in ids(row[0])
        ]
    r = g.get("repeatCounts")
    if r:
        kinds = [("allPass", lambda i: "pass"), ("allFail", lambda i: "fail"),
                 ("mixed", lambda i: "pass" if i else "fail")]
        p["repeats"] = [
            {"caseId": f"{k}{i}", "planned": r["runs"], "results": [f(j) for j in range(r["runs"])]}
            for k, f in kinds
            for i in range(r[k])
        ]
    if "controlCounts" in g:
        p["controlTests"] = [
            {"id": f"{kind}-{outcome}-{i}", "kind": kind, "outcome": outcome, "logged": outcome != "unknown"}
            for kind, counts in g["controlCounts"].items()
            for outcome, n in counts.items()
            for i in range(n)
        ]
    return p


def pick(obj: Any, path: str) -> Any:
    for key in path.split("."):
        if isinstance(obj, list):
            obj = obj[int(key)] if int(key) < len(obj) else None
        else:
            obj = obj.get(key) if isinstance(obj, dict) else None
    return obj


@pytest.mark.parametrize("case", CASES, ids=[c["id"] for c in CASES])
def test_golden(case: dict[str, Any]) -> None:
    fn = FUNCTIONS[case["fn"]]
    if "args" in case:
        result = fn(*case["args"])
    else:
        p = expand(case["project"])
        result = fn(p, CATALOG) if case["fn"] == "checkGuardrails" else fn(p)
    if "value" in case:
        assert result == case["value"]
    for key, value in case.get("expect", {}).items():
        assert pick(result, key) == value, key
    for test_id, state in case.get("states", {}).items():
        assert next(i for i in result["items"] if i["testId"] == test_id)["state"] == state, test_id
    for rule in case.get("rules", []):
        assert any(f["ruleId"] == rule for f in result["findings"]), rule
