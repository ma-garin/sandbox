"""自己照合（quality/collect_lib.py）の試験。記録がないこと・古いことを、合格や成立に数えないことを確かめる。"""

from __future__ import annotations

import importlib.util
import json
from pathlib import Path
from typing import Any

import pytest

from assurance import analyze, load_catalog, scan_source

from .test_golden_add import GOLDEN

QUALITY = Path(__file__).resolve().parent.parent / "quality"


def _load() -> Any:
    spec = importlib.util.spec_from_file_location("collect_lib", QUALITY / "collect_lib.py")
    assert spec
    assert spec.loader
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


lib = _load()
BUG = {"id": "D1", "title": "x", "severity": "High", "status": "closed"}
TABLE = {"D1": {"tests": [{"file": "a.py", "name": "test_a"}, {"file": "b.py", "name": "test_b[1]"}]}}
NAMES = ("pinned", "vulnerabilities", "licenses", "sbom")
SUPPLY = {"version": "V2", "at": "2026-12-29", "checks": {k: {"state": "pass"} for k in NAMES}}
SECRETS = {"version": "V2", "at": "2026-12-29", "files": 3, "state": "pass", "findings": []}


def test_n9_unknown_is_not_counted_as_pass() -> None:
    assert [lib.worst(s) for s in (["pass", "unknown"], ["pass", "skipped"], ["unknown", "fail"], [], ["pass"])] == [
        "unknown", "skipped", "fail", "unknown", "pass"]


@pytest.mark.parametrize(("cases", "want"), [
    ([("a.py", "test_a[x]", "pass"), ("a.py", "test_a[y]", "pass"), ("b.py", "test_b[1]", "pass")], ["pass"]),
    ([("a.py", "test_a[x]", "pass"), ("a.py", "test_a[y]", "fail"), ("b.py", "test_b[1]", "pass")], ["fail"]),
    ([("a.py", "test_a", "pass"), ("b.py", "test_b[2]", "pass")], []),
    ([("c.py", "test_a", "pass"), ("a.py", "test_ab", "pass"), ("b.py", "test_b[1]", "pass")], []),
    ([], []),
])
def test_n9_result_comes_from_the_run(cases: list[tuple[str, str, str]], want: list[str]) -> None:
    linked, results = lib.link_defects([BUG], TABLE, cases, {"version": "V2"})
    assert [r["status"] for r in results] == want
    assert linked[0]["testId"] == "RT-D1"


def test_n9_every_major_defect_has_a_repeating_test() -> None:
    defects = json.loads((QUALITY / "evidence.json").read_text(encoding="utf-8"))["defects"]
    table = json.loads((QUALITY / "defect-tests.json").read_text(encoding="utf-8"))["defects"]
    assert lib.unmapped(defects, table) == []
    assert lib.unmapped([BUG], {}) == ["D1"]


@pytest.mark.parametrize(("supply", "secrets", "want"), [
    (SUPPLY, SECRETS, "ok"), ({}, SECRETS, None), (SUPPLY, {}, None), ({**SUPPLY, "version": "V1"}, SECRETS, None),
    (SUPPLY, {**SECRETS, "version": "V1"}, None), ({**SUPPLY, "checks": {}}, SECRETS, None),
    ({**SUPPLY, "checks": {**SUPPLY["checks"], "sbom": {"state": "unknown"}}}, SECRETS, None),  # type: ignore[dict-item]
    (SUPPLY, {**SECRETS, "state": "fail"}, "ng"),
])
def test_n9_supply_gate_needs_both_records(supply: dict[str, Any], secrets: dict[str, Any], want: str | None) -> None:
    assert lib.supply_gate(supply, secrets, "V2").get("G2-6", {}).get("state") == want


def test_n9_rollback_needs_a_different_previous_version() -> None:
    good = {"version": "V2", "previous": {"version": "V1"}, "passed": True}
    assert lib.rollback_record(good, "V2") == {"rollbackTested": True, "rollbackVersion": "V2"}
    assert lib.rollback_record({**good, "passed": False}, "V2")["rollbackTested"] is False
    changes: list[dict[str, Any]] = [{"version": "V1"}, {"previous": {"version": "V2"}}, {"passed": None}, {"previous": None}]
    for bad in ({}, *({**good, **c} for c in changes)):
        assert lib.rollback_record(bad, "V2") == {}


@pytest.mark.parametrize(("code", "out", "err", "parts", "want"), [
    (0, "問題なし（3行）\n", "", 3, ["pass"] * 4),
    (1, "脆弱性: x\n", "", 3, ["pass", "fail", "pass", "pass"]),
    (1, "ライセンス: x\n", "", 3, ["pass", "pass", "fail", "pass"]),
    (1, "", "Traceback\nURLError: 403\n", 0, ["unknown"] * 4),
    (1, "", "ValueError: 版とハッシュを固定していない行がある: x", 0, ["fail", "unknown", "unknown", "unknown"]),
    (1, "なにか\n", "", 3, ["unknown"] * 4),
])
def test_n9_unfinished_supply_check_is_unknown(code: int, out: str, err: str, parts: int, want: list[str]) -> None:
    checks = lib.supply_checks(code, out, err, parts)
    assert [checks[k]["state"] for k in NAMES] == want


def test_n9_three_conditions_hold_only_with_records() -> None:
    base = GOLDEN["base"]
    release = {k: v for k, v in base["release"].items() if k not in ("rollbackTested", "rollbackVersion")}
    gates = {k: v for k, v in base["gates"].items() if k != "G2-6"}
    bare = {**base, "release": release, "gates": gates, "defects": [*base["defects"], BUG]}

    def states(p: dict[str, Any]) -> list[str]:
        found = {c["id"]: c["state"] for c in analyze(p, load_catalog())["release"]["checklist"]}
        return [found[k] for k in ("RL-4", "RL-7", "RL-10")]

    assert states(bare) == ["unknown"] * 3
    row = {k: v for k, v in base["testResults"][0].items() if k not in ("testId", "status")}
    table = {"D1": {"tests": [{"file": "a.py", "name": "t"}]}}
    linked, results = lib.link_defects(bare["defects"], table, [("a.py", "t", "pass")], row)
    back = lib.rollback_record({"version": "V2", "previous": {"version": "V1"}, "passed": True}, "V2")
    full = {**bare, "defects": linked, "testResults": [*base["testResults"], *results], "release": {**release, **back},
            "gates": {**gates, **lib.supply_gate(SUPPLY, SECRETS, "V2")}, **lib.source_findings(SECRETS, "V2")}
    assert states(full) == ["ok"] * 3


def test_n9_scan_finds_secrets() -> None:
    planted = ["AK" + "IA" + "A" * 16, "pass" + 'word = "' + "k9" * 6 + '"', "k = 1"]
    found = [scan_source([{"path": "x", "text": t}])["findings"] for t in planted]
    assert [[f["ruleId"] for f in x] for x in found] == [["SC-01"], ["SC-02"], []]
