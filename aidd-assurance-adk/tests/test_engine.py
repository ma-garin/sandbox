"""欠測・空入力・型の揺れで、例外にならず合格にもならないことを確かめる。"""

from __future__ import annotations

import copy
import json
from typing import Any

import pytest

from assurance import (
    analyze,
    audit_tests,
    load_catalog,
    load_project,
    load_samples,
    portfolio,
    scan_source,
)

CATALOG = load_catalog()
SAMPLES = {p["project"]["id"]: p for p in load_samples()}
SECTIONS = sorted({k for p in SAMPLES.values() for k in p} - {"schema"})


def assert_not_passed(result: dict[str, Any]) -> None:
    assert result["release"]["recommendation"] != "出荷可の勧告"
    json.dumps(result, allow_nan=False)


@pytest.mark.parametrize("project", [{}, {"project": None}, {"project": {}, "requirements": [], "testResults": []}])
def test_empty_input_is_not_passed(project: dict[str, Any]) -> None:
    result = analyze(project, CATALOG)
    assert_not_passed(result)
    assert result["audit"]["verdict"] == "受入保留の勧告"
    assert result["audit"]["summary"]["sufficiency"] is None
    assert result["diagnosis"]["fit"] == "未診断"


@pytest.mark.parametrize("junk", [None, "", "abc", "12", 0, -1, [], {}, [None], True])
@pytest.mark.parametrize("section", SECTIONS)
def test_broken_section_does_not_raise(section: str, junk: Any) -> None:
    project = {**copy.deepcopy(SAMPLES["PJ-LIB2"]), section: junk}
    json.dumps(analyze(project, CATALOG), allow_nan=False)


@pytest.mark.parametrize("section", ["requirements", "requiredTests", "testResults", "release", "gates"])
def test_missing_section_is_not_passed(section: str) -> None:
    project = {k: v for k, v in SAMPLES["PJ-LIB2"].items() if k != section}
    assert_not_passed(analyze(project, CATALOG))


@pytest.mark.parametrize("status", [None, "", "PASS", "ok", "成功", 1, True, ["pass"], {"value": "pass"}])
def test_unknown_status_is_not_passed(status: Any) -> None:
    project = {"project": {"candidateVersion": "V1"}, "requiredTests": [{"testId": "T01"}],
               "testResults": [{"testId": "T01", "version": "V1", "status": status}]}
    result = audit_tests(project)
    assert result["summary"]["valid"] == 0
    assert result["verdict"] == "受入保留の勧告"
    assert result["rows"][0]["status"] == "unknown"


def test_null_rows_are_not_passed() -> None:
    project = {"project": {"candidateVersion": "V1"}, "requiredTests": [None], "testResults": [None]}
    result = audit_tests(project)
    assert result["verdict"] == "受入保留の勧告"
    assert result["summary"]["valid"] == 0


def test_string_numbers_do_not_raise() -> None:
    project = copy.deepcopy(SAMPLES["PJ-LIB"])
    project["capacity"] = {"hoursPerWeek": "18", "hoursPerItem": "1.5", "inflowPerWeek": "16", "backlog": "8"}
    project["budget"] = {"limit": "3000", "actual": "1598", "committed": "x", "remaining": None}
    project["metrics"] = {"queueOpening": "5", "queue": [{"label": "月", "newReq": "5", "judged": "3"}]}
    assert_not_passed(analyze(project, CATALOG))


def test_input_is_not_modified() -> None:
    for project in SAMPLES.values():
        before = json.dumps(project, ensure_ascii=False)
        analyze(project, CATALOG)
        assert json.dumps(project, ensure_ascii=False) == before


def test_sample_recommendations() -> None:
    results = {pid: analyze(p, CATALOG)["release"]["recommendation"] for pid, p in SAMPLES.items()}
    assert results["PJ-LIB"].startswith("出荷保留")
    assert results["PJ-LIB2"] == "出荷可の勧告"


def test_portfolio_and_scan_source() -> None:
    assert portfolio(list(SAMPLES.values()), CATALOG)["total"] == len(SAMPLES)
    result = scan_source([{"path": "tests/test_a.py", "text": "def test_a():\n    run()\n"}, {"path": None}])
    assert [f["ruleId"] for f in result["findings"]] == ["SC-07"]


@pytest.mark.parametrize(("body", "message"), [("{", "JSON"), ("[]", "オブジェクト"), ('{"schema":"x"}', "schema"),
                                               ('{"schema":"aidd-assurance/1"}', "project")])
def test_load_project_rejects_bad_file(tmp_path: Any, body: str, message: str) -> None:
    path = tmp_path / "bad.json"
    path.write_text(body, encoding="utf-8")
    with pytest.raises(ValueError, match=message):
        load_project(path)


def test_blank_values_never_improve_the_verdict() -> None:
    """空欄を良い側の判定に使わない。独立検証で見つかった不具合の再発を防ぐ。"""
    project = copy.deepcopy(SAMPLES["PJ-LIB2"])
    assert analyze(project, CATALOG)["release"]["recommendation"] == "出荷可の勧告"
    project["mutation"] = {"criticalSurvived": ["認可の条件を外す"]}
    assert_not_passed(analyze(project, CATALOG))


@pytest.mark.parametrize("key", ["actual", "committed", "remaining"])
def test_blank_cost_makes_the_forecast_unknown(key: str) -> None:
    project = copy.deepcopy(SAMPLES["PJ-LIB"])
    project["budget"][key] = None
    risks = analyze(project, CATALOG)["risks"]
    assert risks["budget"]["eac"] is None
    assert risks["budget"]["over"] is None
    assert "RP-10" in {f["ruleId"] for f in risks["findings"]}


@pytest.mark.parametrize("key", ["inflowPerWeek", "backlog"])
def test_blank_capacity_is_unknown_not_low(key: str) -> None:
    project = copy.deepcopy(SAMPLES["PJ-LIB2"])
    assert analyze(project, CATALOG)["risks"]["levels"]["検証能力"] == "低"
    project["capacity"][key] = None
    assert analyze(project, CATALOG)["risks"]["levels"]["検証能力"] == "不明"


def test_unknown_answer_is_not_ready_to_start() -> None:
    core = [q for q in CATALOG["diagnosis"]["questions"] if q.get("core")]
    good = {q["id"]: q["good"] for q in core}
    project = copy.deepcopy(SAMPLES["PJ-LIB2"])

    def fit(answers: dict[str, str]) -> Any:
        project["diagnosis"] = {"mode": "core", "answers": answers}
        return analyze(project, CATALOG)["diagnosis"]["fit"]

    assert fit(good) == "着手可"
    assert [q["id"] for q in core if fit({**good, q["id"]: "unknown"}) == "着手可"] == []


def test_blank_required_hours_is_not_fulfilled() -> None:
    project = copy.deepcopy(SAMPLES["PJ-LIB2"])
    for need in project["roleNeeds"]:
        need["hours"] = None
    assert {r["state"] for r in analyze(project, CATALOG)["skills"]["roles"]} == {"時間未確認"}


# ---- 独立審査で見つかった、記録がないことを良い側に読む不具合 ----
def _each(key: str, **values: Any) -> Any:
    return lambda p: p.update({key: [{**row, **values} for row in p[key]]})


def _first(key: str, **values: Any) -> Any:
    return lambda p: p.update({key: [{**row, **values} if i == 0 else row for i, row in enumerate(p[key])]})


def _set(key: str, value: Any) -> Any:
    return lambda p: p.update({key: value})


def _inner(key: str, **values: Any) -> Any:
    return lambda p: p.update({key: {**p[key], **values}})


BLANK = {
    "変更の作成者が空欄": _each("changes", author=""),
    "制御の変更の有無が空欄": _each("changes", controlChange=None),
    "変更に書かれた実行IDが実行記録にない": _set("aiRuns", []),
    "実行記録の操作・送信先・情報区分が空欄": _first("aiRuns", op="", dest="", dataClass=""),
    "統制の記録がない": _set("controls", []),
    "遮断試験の記録がない": _set("controlTests", []),
    "契約と顧客承認が不成立": _inner("gates", **{"G0-1": {"state": "ng", "note": "未承認"}}),
    "要求の版と承認者が空欄": _each("requirements", version="", approvedBy=""),
    "期待値の根拠がない重要な必須試験": _first("requiredTests", basis=None),
    "協力会社の申告が空": _each("vendors", declared={}),
    "協力会社の納入物が0件": _each("vendors", deliverables=[]),
    "許可する送信先の一覧が未登録": _inner("aiPolicy", allowedDest=None),
    "実行記録の会社が空欄": _each("aiRuns", company=""),
    "上限があるのに実行時間の記録がない": _each("aiRuns", minutes=None),
    "遮断試験の区分が空欄": _first("controlTests", kind=""),
    "遮断の記録の有無が空欄": _each("controlTests", logged=None),
    "残留リスクの受容が期限切れ": _inner("release", residualRisks=[
        {"id": "RR", "title": "x", "acceptedBy": "PM", "due": "2020-01-01"}]),
}


@pytest.mark.parametrize("name", list(BLANK))
def test_missing_record_is_never_releasable(name: str) -> None:
    project = copy.deepcopy(SAMPLES["PJ-LIB2"])
    assert analyze(project, CATALOG)["release"]["recommendation"] == "出荷可の勧告"
    BLANK[name](project)
    assert analyze(project, CATALOG)["release"]["recommendation"].startswith("出荷保留の勧告")


@pytest.mark.parametrize(("blank", "verdict"), [({}, "受入保留の勧告"), ({"testId": ""}, "受入保留の勧告"),
                                                ({"version": ""}, "受入保留の勧告"), ({"status": ""}, "受入保留の勧告"),
                                                ({"version": "前の版"}, "受入可の勧告")])
def test_unreadable_failure_is_not_hidden_by_a_rerun(blank: dict[str, str], verdict: str) -> None:
    project = copy.deepcopy(SAMPLES["PJ-LIB2"])
    passed = next(r for r in project["testResults"] if r["status"] == "pass")
    project["testResults"].append({**passed, "runId": "RERUN", "status": "fail", **blank})
    assert analyze(project, CATALOG)["audit"]["verdict"] == verdict
