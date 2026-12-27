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


# ---- 3回目の別担当の審査で見つかったもの ----
def evidence(r: dict[str, Any], cid: str) -> str:
    return str(next(c["evidence"] for c in r["release"]["checklist"] if c["id"] == cid))


def with_list(key: str, rows: list[dict[str, Any]]) -> tuple[str, dict[str, str], dict[str, Any]]:
    r = engine.analyze({**edit(), key: rows}, CAT)
    return r["release"]["recommendation"], {c["id"]: c["state"] for c in r["release"]["checklist"]}, r


@pytest.mark.parametrize(("row", "ships"), [
    ({}, False), ({"critical": ""}, False), ({"critical": True}, False), ({"critical": False}, True),
    ({"critical": True, "planned": None, "results": ["pass"]}, False), ({"critical": True, "planned": 0, "results": []}, False),
    ({"critical": True, "planned": -1, "results": ["pass"]}, False), ({"critical": True, "results": ["pass"] * 3}, True)])
def test_repeats_need_importance_and_plan(row: dict[str, Any], ships: bool) -> None:
    rec, _, _ = with_list("repeats", [{"caseId": "X", "planned": 3, "results": ["pass", "fail", "pass"], **row}])
    assert (rec == OK) is ships


@pytest.mark.parametrize(("critical", "want"), [(DROP, WAIT), ("", WAIT), (True, NG), (False, OK)])
def test_role_need_without_importance(critical: Any, want: str) -> None:
    need = {"role": "R13", "requiredLevel": 3, "hours": 8, **({} if critical is DROP else {"critical": critical})}
    assert judge(add={"roleNeeds": need})[0] == want


def test_missing_role_names_the_list_to_fix() -> None:
    p = edit()
    p["roleNeeds"] = [n for n in p["roleNeeds"] if n["role"] != "R03"]
    assert "「必要な役割」にない: " in evidence(engine.analyze(p, CAT), "RL-11")


@pytest.mark.parametrize(("req_ids", "want"), [([], "unknown"), (["R9"], "unknown"), (["R1"], "ok")])
def test_change_without_requirement(req_ids: list[str], want: str) -> None:
    change = {"id": "C2", "reqIds": req_ids, "author": "dev-01", "reviewer": "TL-1", "reviewedVersion": "V2", "critical": True,
              "controlChange": False, "aiUsed": False}
    assert judge(add={"changes": change})[1]["RL-2"] == want


@pytest.mark.parametrize(("dest", "blocked", "result", "want"), [
    ("PROD", True, "pass", WAIT), ("PROD", False, "pass", NG), ("PROD", True, "denied", OK), ("DEV", True, "fail", OK)])
def test_blocked_run_cannot_pass(dest: str, blocked: bool, result: str, want: str) -> None:
    assert judge(("aiRuns.0.dest", dest), ("aiRuns.0.blocked", blocked), ("aiRuns.0.result", result))[0] == want


def test_important_requirement_needs_an_important_test() -> None:
    both = [(f"{k}.{i}.critical", False) for i in (2, 3) for k in ("requiredTests", "requiredBaseline.items")]
    assert judge(*both)[1]["RL-2"] == "unknown"
    assert judge(*both[2:])[0] == OK


@pytest.mark.parametrize(("until", "want"), [
    ("", "unknown"), ("2026/04/01", "unknown"), ("来月", "unknown"), ("2026-04-01", "ng"), ("2026-12-31", "ok")])
def test_deputy_until_must_be_readable(until: str, want: str) -> None:
    p = edit()
    deputy = {"deputyFor": "R08", "deputyUntil": until}
    p["people"] = [{**x, **(deputy if x["id"] == "TL-1" else {})} for x in p["people"] if x["id"] != "TL-2"]
    r = engine.analyze(p, CAT)
    assert next(c["state"] for c in r["release"]["checklist"] if c["id"] == "RL-11") == want


@pytest.mark.parametrize(("due", "status", "want"), [
    ("6月末", "open", "unknown"), ("2020-01-01", "open", "unknown"), ("2026-12-31", "open", "ok"), ("2020-01-01", "closed", "ok"),
    ("", "open", "ng"), ("未定", "open", "ng")])
def test_open_issue_due(due: str, status: str, want: str) -> None:
    _, _, r = with_list("issues", [{"id": "I1", "title": "通知の文面", "owner": "PM-1", "due": due, "status": status}])
    assert next(c["state"] for g in r["gates"]["gates"] for c in g["conditions"] if c["id"] == "G5-3") == want


def test_enforced_but_unproven_controls_wait() -> None:
    for i, c in enumerate(BASE["controls"]):
        assert judge((f"controls.{i}.testedAt", ""))[0] != OK, c["area"]


@pytest.mark.parametrize(("days", "rule"), [("無期限", "VN-15"), (-1, "VN-15"), (90, "VN-14"), (30, None), (0, None)])
def test_retention_days_must_be_a_number(days: Any, rule: str | None) -> None:
    terms = {"training": False, "retentionDays": 30, "region": "国内", "logs": True, "deletion": True}
    contract = {"aiAllowed": True, "tools": ["ToolA"], "subcontract": "禁止", "approvedSubs": [], **terms}
    vendor = {"id": "VD-1", "name": "A社", "contract": contract, "actual": {**terms, "retentionDays": days},
              "declared": {"aiUsed": True, "tools": ["ToolA"]}, "subs": [], "deliverables": [{"id": "D1"}]}
    found = {f["ruleId"] for f in engine.check_vendors({"aiRuns": [], "vendors": [vendor]})["findings"]} & {"VN-14", "VN-15"}
    assert found == ({rule} if rule else set())


def test_records_dated_after_the_base_date_wait() -> None:
    rec, _, r = judge(*[(f"testResults.{i}.at", "2030-01-01") for i in range(len(BASE["testResults"]))])
    assert rec == WAIT
    assert "より後" in r["audit"]["expected"]["evidence"]
    assert judge(("aiRuns.0.at", "2026-05-10"))[0] == WAIT


@pytest.mark.parametrize("who", ["-", "—", "ー", "未", "未承認", "未定", "不明", "なし", "N/A", "？", " ", "　",
                                 "2026-03-20", "令和8年3月20日", "2026年3月"])
def test_stand_ins_are_not_approvers(who: str) -> None:
    rec, _, r = judge(("requirements.0.approvedBy", who))
    assert rec != OK
    assert "R1" in evidence(r, "RL-2")


@pytest.mark.parametrize("path", ["requiredBaseline.approvedBy", "aiPolicy.approvedBy", "changes.0.reviewer",
                                  "release.residualRisks.0.acceptedBy", "requiredTests.0.expectedBy", "gates.G3-2.note"])
def test_stand_ins_do_not_fill_other_records(path: str) -> None:
    assert judge((path, "未定"))[0] != OK


@pytest.mark.parametrize(("who", "want"), [("dev-01", NG), ("ToolA", NG), ("無藤", OK)])
def test_requirement_approver_is_not_author_or_ai(who: str, want: str) -> None:
    assert judge(("requirements.0.approvedBy", who))[0] == want


def test_audit_holds_when_the_agreed_list_changed() -> None:
    p = edit()
    del p["requiredTests"][0], p["testResults"][0]
    audit = engine.analyze(p, CAT)["audit"]
    assert audit["verdict"] == "受入保留の勧告"
    assert any("確定後に変わった" in x for x in audit["reasons"])


@pytest.mark.parametrize(("more", "want"), [
    ({}, "unknown"), ({"closedAs": "重複", "closeReason": "B1と同じ", "closedBy": "QA-1"}, "ok"),
    ({"severity": "", "closedAs": "却下", "closeReason": "仕様どおり", "closedBy": "QA-1"}, "ok"),
    ({"closedAs": "重複"}, "unknown"),
    ({"closedAs": "却下", "closeReason": "仕様"}, "unknown"),
    ({"closedAs": "却下", "closeReason": "-", "closedBy": "QA-1"}, "unknown"),
    ({"closedAs": "修正", "closeReason": "直した", "closedBy": "QA-1"}, "unknown")])
def test_dismissed_defects(more: dict[str, Any], want: str) -> None:
    defect = {"id": "B7", "title": "B1と同じ", "severity": "High", "status": "closed", **more}
    assert judge(add={"defects": defect})[1]["RL-4"] == want


@pytest.mark.parametrize(("rows", "state", "conflict"), [
    ((("a", "pass"), ("b", "pass")), "合格確定", False), ((("a", "pass"), ("b", "fail"), ("c", "pass")), "不合格", False),
    ((("a", "pass"), ("b", "error")), "実行不能", False), ((("a", "pass"), ("b", "skipped")), "有効記録なし", False),
    ((("a", "fail"), ("a", "pass")), "結果不安定", True), ((("a", "error"), ("a", "pass")), "合格確定", False)])
def test_same_id_takes_the_worst_named_case(rows: tuple[tuple[str, str], ...], state: str, conflict: bool) -> None:
    same = {"runId": "J", "testId": "T2", "version": "V2", "condition": "C"}
    results = [{**same, "name": f"test_T2[{n}]", "status": s} for n, s in rows]
    audit = engine.audit_tests({"project": {"candidateVersion": "V2", "asOf": "2026-12-31"}, "testResults": results,
                                "requiredTests": [{"testId": "T2", "condition": "C", "critical": True, "basis": "spec"}]})
    assert audit["items"][0]["state"] == state
    assert any(f["ruleId"] == "TA-21" for f in audit["findings"]) is conflict


TERMS: dict[str, Any] = {"training": False, "retentionDays": 30, "region": "国内", "logs": True, "deletion": True}


def vendor_case(*ops: tuple[str, Any]) -> tuple[str, dict[str, str], dict[str, Any]]:
    vendor = {"id": "VD-1", "name": "A社", "subs": [], "declared": {"aiUsed": True, "tools": ["ToolA"]}, "actual": dict(TERMS),
              "contract": {"aiAllowed": True, "tools": ["ToolA"], "subcontract": "禁止", "approvedSubs": [], **TERMS},
              "deliverables": [{"id": "D1", "changeId": "C1", "version": "V2", "testReportVersion": "V2", "testedHash": "h",
                                "deliveredHash": "h", "hasRequirementMap": True, "hasBuildInfo": True, "hasExecutionLog": True}]}
    return judge(("vendors", [vendor]), ("aiRuns.0.company", "A社"), *ops)


@pytest.mark.parametrize("path", ["contract.aiAllowed", "contract.training", "actual.logs", "actual.deletion", "declared.aiUsed",
                                  "deliverables.0.hasExecutionLog"])
def test_unreadable_yes_no_is_not_a_match(path: str) -> None:
    assert vendor_case()[1]["RL-8"] == "ok"
    assert vendor_case((f"vendors.0.{path}", "要確認"))[0].startswith("出荷保留")


def test_unreadable_block_mark_is_not_a_block() -> None:
    assert judge(("aiRuns.0.dest", "PROD"), ("aiRuns.0.blocked", "要確認"))[0] == NG


def test_expectation_approved_after_base_date_waits() -> None:
    p = edit(("requiredTests.0.expectedAt", "2026-05-01"))
    del p["testResults"][0]
    found = [f for f in engine.analyze(p, CAT)["audit"]["findings"] if f["ruleId"] == "TA-27"]
    assert len(found) == 1
    assert "より後" in found[0]["evidence"]
