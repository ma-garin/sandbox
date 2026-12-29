"""golden-3.json の全件を検査する。当て方と検査の内容はブラウザ版の test/golden-3.test.mjs と同じ。"""

from __future__ import annotations

import copy
import json
from typing import Any

import pytest

from assurance import engine
from assurance.engine import analyze
from assurance.project_io import DATA_DIR, load_catalog

CATALOG = load_catalog()
GOLDEN = json.loads((DATA_DIR / "golden-add.json").read_text(encoding="utf-8"))
CASES = json.loads((DATA_DIR / "golden-3.json").read_text(encoding="utf-8"))["cases"]
# 関数を直接呼ぶ例の名前は、ブラウザ版の名前と対応させる
FUNCTIONS = {"prepareCases": "prepare_cases", "diagnoseLevel": "diagnose_level", "levelsOf": "levels_of"}


def patch(base: dict[str, Any], ops: list[list[Any]]) -> dict[str, Any]:
    """set・del・add を基準の案件へ順に当てる。添字は元の案件での位置を指すため、削除は大きい番号から書く。"""
    p = copy.deepcopy(base)
    for op, path, *rest in ops:
        value = copy.deepcopy(rest[0]) if rest else None
        keys: list[Any] = [int(k) if k.isdigit() else k for k in path.split(".")]
        o: Any = p
        for i, k in enumerate(keys[:-1]):
            if (k >= len(o)) if isinstance(o, list) else (o.get(k) is None):
                child: Any = [] if isinstance(keys[i + 1], int) else {}
                if isinstance(o, list):
                    o.extend([None] * (k - len(o)) + [child])
                else:
                    o[k] = child
            o = o[k]
        last = keys[-1]
        if op == "set":
            if isinstance(o, list) and last >= len(o):
                o.extend([None] * (last - len(o) + 1))
            o[last] = value
        elif op == "del":
            if isinstance(o, list):
                del o[last]
            else:
                o.pop(last, None)
        elif isinstance(o, list):
            o[last].append(value)
        else:
            if o.get(last) is None:
                o[last] = []
            o[last].append(value)
    return p


def pick(obj: Any, path: str) -> Any:
    for key in path.split("."):
        if isinstance(obj, list):
            obj = obj[int(key)] if key.isdigit() and int(key) < len(obj) else len(obj) if key == "length" else None
        else:
            obj = obj.get(key) if isinstance(obj, dict) else None
    return obj


def call_function(case: dict[str, Any]) -> None:
    value = getattr(engine, FUNCTIONS[case["fn"]])(*copy.deepcopy(case["args"]))
    want = case["expect"]["value"]
    if case["fn"] == "prepareCases":
        assert [k["id"] for k in value] == want
        return
    assert {k: value.get(k) for k in want} == want


def test_cases_are_unique_and_have_expectations() -> None:
    assert len({c["id"] for c in CASES}) == len(CASES)
    assert [c["id"] for c in CASES if not c["expect"]] == []


@pytest.mark.parametrize("case", CASES, ids=[f"{c['testId']}-{c['id']}" for c in CASES])
def test_golden_3(case: dict[str, Any]) -> None:
    if "fn" in case:
        call_function(case)
        return
    result = analyze(patch(GOLDEN["base"], case["patch"]), CATALOG)
    x = case["expect"]
    got: dict[str, Any] = {}
    want: dict[str, Any] = {}
    cond = {k["id"]: k["state"] for g in result["gates"]["gates"] for k in g["conditions"]}
    rl = {k["id"]: k["state"] for k in result["release"]["checklist"]}

    def find(key: list[Any]) -> list[dict[str, Any]]:
        rule, target, severity = [*key, None, None][:3]
        return [f for f in result["findings"] if f["ruleId"] == rule and (target is None or f["target"] == target)
                and (severity is None or f["severity"] == severity)]

    if x.get("rec"):
        want["rec"], got["rec"] = x["rec"], result["release"]["recommendation"]
    for k, v in x.get("gates", {}).items():
        want[k], got[k] = v, cond.get(k)
    for k, v in x.get("rl", {}).items():
        want[k], got[k] = v, rl.get(k)
    for k, v in x.get("val", {}).items():
        want[k], got[k] = v, pick(result, k)
    for k in x.get("has", []):
        want[f"有 {k}"], got[f"有 {k}"] = True, len(find(k)) > 0
    for k in x.get("none", []):
        want[f"無 {k}"], got[f"無 {k}"] = 0, len(find(k))
    for word, table in ((True, x.get("evidence", {})), (False, x.get("absent", {}))):
        for k, words in table.items():
            evidence = " ".join(f["evidence"] for f in find(k.split("|")))
            for w in words:
                want[f"{k} {w}"], got[f"{k} {w}"] = word, w in evidence
    assert got == want
