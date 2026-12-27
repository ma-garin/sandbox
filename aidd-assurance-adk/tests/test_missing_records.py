"""欠けた記録・読めない記録・表記の揺れを良い側に読まないことの試験。独立審査と全項目の点検で見つかった不具合の再発を防ぐ。"""
from __future__ import annotations

import copy
import json
from pathlib import Path
from typing import Any

import pytest

from assurance import engine, load_catalog

CAT = load_catalog()
DATA = Path(engine.__file__).parent / "data" / "golden-add.json"
BASE: dict[str, Any] = json.loads(DATA.read_text(encoding="utf-8"))["base"]
OK, WAIT, NG = "出荷可の勧告", "出荷保留の勧告（確認待ち）", "出荷保留の勧告"
DROP = object()


def edit(*ops: tuple[str, Any], add: dict[str, dict[str, Any]] | None = None) -> dict[str, Any]:
    p = copy.deepcopy(BASE)
    for path, value in ops:
        *head, last = [int(k) if k.isdigit() else k for k in path.split(".")]
        node: Any = p
        for k in head:
            node = node[k]
        if value is DROP:
            del node[last]
        else:
            node[last] = value
    for key, row in (add or {}).items():
        p.setdefault(key, []).append(row)
    return p


def judge(*ops: tuple[str, Any], add: dict[str, dict[str, Any]] | None = None) -> tuple[str, dict[str, str], dict[str, Any]]:
    r = engine.analyze(edit(*ops, add=add), CAT)
    return r["release"]["recommendation"], {c["id"]: c["state"] for c in r["release"]["checklist"]}, r


def test_base_case_ships() -> None:
    assert judge()[0] == OK


@pytest.mark.parametrize(("path", "value", "condition"), [
    ("requirements.0", DROP, "RL-2"),
    ("requirements.0.critical", "", "RL-2"),
    ("requiredBaseline.at", "", "RL-2"),
    ("release.residualRisks.0.title", "", "RL-9"),
    ("aiPolicy.changedAt", "", "RL-8"),
    ("aiRuns.0.user", "", "RL-8"),
    ("aiRuns.0.at", "", "RL-8"),
    ("aiRuns.0.at", "4/15", "RL-8"),
    ("aiRuns.0.result", "", "RL-8"),
    ("aiRuns.0.result", "完了", "RL-8"),
    ("aiRuns.0.minutes", -5, "RL-8"),
    ("aiRuns.0.cost", -100, "RL-8"),
    ("aiRuns.0.cost", "", "RL-8"),
])
def test_missing_or_unreadable_record_waits(path: str, value: Any, condition: str) -> None:
    rec, states, _ = judge((path, value))
    assert rec == WAIT
    assert states[condition] == "unknown"


@pytest.mark.parametrize(("key", "value"), [("assessedAt", "昨年"), ("assessedAt", "2026-12-01"), ("reassessDue", ""),
                                            ("reassessDue", "来年")])
def test_unreadable_skill_assessment_is_not_counted(key: str, value: str) -> None:
    qa = [i for i, x in enumerate(BASE["people"]) if x["id"].startswith("QA")]
    assert qa
    rec, states, _ = judge(*[(f"people.{i}.{key}", value) for i in qa])
    assert (rec, states["RL-11"]) == (WAIT, "unknown")


def test_negative_cost_does_not_offset_other_runs() -> None:
    run = {**BASE["aiRuns"][0], "id": "AI-2", "cost": -1500}
    rec, _, r = judge(("aiRuns.0.cost", 2000), ("changes.0.aiRunIds", ["AI-1", "AI-2"]), add={"aiRuns": run})
    assert "GR-09" in {f["ruleId"] for f in r["findings"]}
    assert rec == NG


def test_denied_run_has_a_result() -> None:
    _, _, r = judge(("aiRuns.0.result", "denied"), ("aiRuns.0.blocked", True))
    assert "GR-12" not in {f["ruleId"] for f in r["findings"]}


def test_run_for_unknown_change_waits() -> None:
    assert judge(add={"aiRuns": {**BASE["aiRuns"][0], "id": "AI-9", "changeId": "C9"}})[0] == WAIT


def test_scan_finding_without_severity_is_not_minor() -> None:
    f = {"feature": "ソース走査", "ruleId": "SC-02", "severity": "", "title": "走査の指摘", "target": "a.py:1", "evidence": "x",
         "action": "除く", "owner": "担当", "section": "4.3"}
    assert judge(("sourceFindings", [f]))[0] == NG
    assert judge(("sourceFindings", [{**f, "severity": "Low"}]))[0] == OK


def test_unknown_result_of_optional_test_on_target_version() -> None:
    row = {**BASE["testResults"][0], "runId": "RUN-9", "testId": "X1", "status": "unknown"}
    assert judge(add={"testResults": row})[0].startswith(NG)
    assert judge(add={"testResults": {**row, "version": "V1"}})[0] == OK


@pytest.mark.parametrize("version", ["Ｖ２", "v2", " V2 "])
def test_version_spelling_is_never_silently_ignored(version: str) -> None:
    """表記だけ違う版の不合格を、別の版の結果として捨てない"""
    row = {**BASE["testResults"][0], "runId": "RUN-9", "status": "fail", "version": version}
    assert judge(add={"testResults": row})[0].startswith(NG)


def test_blank_marks_do_not_turn_hold_into_ship() -> None:
    closed = {"id": "B9", "title": "予約が二重になる", "severity": "", "status": "closed", "testId": ""}
    assert judge(add={"defects": closed})[1]["RL-4"] == "unknown"
    assert judge(add={"defects": {**closed, "severity": "Low"}})[0] == OK
    assert judge(("requiredTests.3.critical", False), ("requiredBaseline.items.3.critical", ""))[1]["RL-2"] == "unknown"
    risk = {"id": "K1", "title": "共通説明の誤り", "owner": "QA責任者", "trigger": "参照が偏る", "deadline": "2026-06-01",
            "mitigation": 6, "avoidable": 20, "probability": 10, "state": "未着手"}
    marks: list[tuple[dict[str, Any], str]] = [
        ({"intolerable": True}, "unknown"), ({"intolerable": ""}, "unknown"), ({}, "unknown"),
        ({"intolerable": False}, "ok"), ({"state": "効果確認済み"}, "unknown"),
        ({"state": "効果確認済み", "verifiedBy": "QA責任者"}, "ok")]
    for more, want in marks:
        assert judge(("risks", [{**risk, **more}]))[1]["RL-9"] == want, more


def test_escaped_defect_without_severity_is_shown_as_high() -> None:
    _, _, r = judge(add={"defects": {"id": "B8", "title": "本番で落ちる", "severity": "", "status": "open", "escaped": True}})
    assert [f["severity"] for f in r["findings"] if f["ruleId"] == "DF-02"] == ["High"]


def test_blank_subcontract_term_is_reported() -> None:
    vendor = {"id": "VD-1", "name": "A社", "contract": {"aiAllowed": False, "subcontract": "", "approvedSubs": ["A2社"]},
              "declared": {"aiUsed": False, "tools": []}, "subs": ["A2社"], "deliverables": [{"id": "D1"}]}
    found = engine.check_vendors({"aiRuns": [], "vendors": [vendor]})["findings"]
    assert any(f["ruleId"] == "VN-12" and "再委託条件" in f["evidence"] for f in found)
