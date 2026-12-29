"""解決した重大な不具合（quality/evidence.json の Critical・High）の再現試験。

1件の不具合に1つの試験を置き、試験名の角括弧に不具合の番号を入れる。件名と入力は n_j_cases.json にある。
どの試験も、修正前の版で落ちることを quality/defect_check.py で確かめ、結果を quality/defect-tests.json に残す。
"""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any

import pytest

from assurance import analyze, load_catalog

from .test_golden_add import GOLDEN, patch

SHIP, HOLD = "出荷可の勧告", "出荷保留の勧告"
CASES: list[dict[str, Any]] = json.loads((Path(__file__).parent / "n_j_cases.json").read_text(encoding="utf-8"))
CATALOG = load_catalog()


def dig(value: Any, path: list[str]) -> Any:
    """「a.0.b」の順にたどる。「-1」は最後の行、「*」は全行を表す。"""
    if not path or value is None:
        return value
    head, rest = path[0], path[1:]
    if isinstance(value, list):
        return [dig(x, rest) for x in value] if head == "*" else dig(value[int(head)], rest)
    return dig(value.get(head), rest)


def judge(ops: list[list[Any]]) -> dict[str, Any]:
    result: dict[str, Any] = analyze(patch(GOLDEN["base"], ops), CATALOG)
    return result


def check(c: dict[str, Any]) -> None:
    r = judge(c["ops"])
    at = c.get("text") or json.dumps(c["ops"], ensure_ascii=False)[:200]
    got: str = r["release"]["recommendation"]
    if c.get("rec") == "ship":
        assert got == SHIP, at
    if c.get("rec") == "hold" or c.get("denial"):
        assert got.startswith(HOLD), at
    if c.get("denial"):
        kinds = [f["status"] for f in r["findings"] if f["ruleId"] == "TA-30"]
        assert kinds, at
        assert "候補" not in kinds, at
    if "rule" in c:
        rule, target = c["rule"]
        assert any(f["ruleId"] == rule and target in (None, f["target"]) for f in r["findings"]), f"{rule} {at}"
    if "gate" in c:
        gate, state = c["gate"]
        assert [x["state"] for g in r["gates"]["gates"] for x in g["conditions"] if x["id"] == gate] == [state], at
    if "path" in c:
        value = dig(r, c["path"].split("."))
        if c["op"] == "eq":
            assert value == c["value"], at
        elif c["op"] == "ne":
            assert value != c["value"], at
        else:
            assert (c["value"] in (value or [])) == (c["op"] == "has"), f"{c['path']} {at}"


def test_base_case_ships() -> None:
    assert judge([])["release"]["recommendation"] == SHIP


@pytest.mark.parametrize("case", CASES, ids=[c["id"] for c in CASES])
def test_reproduces(case: dict[str, Any]) -> None:
    for c in case["checks"]:
        check(c)
