"""読み取れない要求文、空の一覧、しきい値、AI固有の品質。案件と期待値はブラウザ版の試験 n-b-rules と同じ。"""

from __future__ import annotations

import copy
import json
from pathlib import Path
from typing import Any

import pytest

from assurance import analyze, load_catalog
from assurance.project_io import load_project

ROOT = Path(__file__).resolve().parents[1]
BASE = json.loads((ROOT / "assurance/data/golden-add.json").read_text(encoding="utf-8"))["base"]
CAT = load_catalog()
ME = {"by": "佐藤", "at": "2026-04-01"}
TARGET = {"model": "m", "modelVersion": "1", "promptVersion": "p1", "datasetVersion": "d1"}
METRICS = [{"kind": "accuracy", "value": 95, "limit": 90}, {"kind": "hallucination", "value": 1, "limit": 2},
           {"kind": "bias", "value": 1, "limit": 2}]
EV: dict[str, Any] = {"id": "E1", **TARGET, "evaluator": "佐藤", "evaluatedAt": "2026-04-01", "metrics": METRICS}
NONE = {"none": True, **ME, "version": BASE["project"]["candidateVersion"]}


def run(**more: Any) -> dict[str, Any]:
    result: dict[str, Any] = analyze({**copy.deepcopy(BASE), **more}, CAT)
    return result


def rule(r: dict[str, Any], rule_id: str) -> list[dict[str, Any]]:
    return [f for f in r["findings"] if f["ruleId"] == rule_id]


def deny(body: str, *choices: dict[str, Any]) -> tuple[list[tuple[str, str]], list[dict[str, Any]]]:
    r = run(requirements=[*BASE["requirements"], {"id": "RX", "text": body, "version": "v1", "approvedBy": "業務責任者"}],
            requiredTests=[*BASE["requiredTests"], {"testId": "TX", "reqId": "RX", "title": "受付", "polarity": "allow"}],
            denyChoices=[{"reqId": "RX", "text": body, **c} for c in choices])
    return ([(f["severity"], f["status"]) for f in rule(r, "TA-30") if f["target"] == "RX"],
            [x for x in r["audit"]["unread"]["rows"] if x["reqId"] == "RX"])


@pytest.mark.parametrize("body", [
    "定員を超えた予約は無効とする。", "期限後の受付を停止する。", "休会中の会員は対象外とする。", "重複する申込みを拒む。"])
def test_n1_a_sentence_that_cannot_be_read_is_listed(body: str) -> None:
    found, rows = deny(body)
    assert found or len(rows) == 1


def test_n1_the_choice_is_used_until_the_sentence_changes() -> None:
    body = "・退会者の貸出を締め出す"
    assert deny(body)[0] == []
    assert deny(body, {"choice": "deny", **ME})[0] == [("High", "確定")]
    found, rows = deny(body, {"choice": "none", **ME})
    assert (found, rows[0]["choice"], rows[0]["by"]) == ([], "none", "佐藤")
    assert [deny(body, {"choice": "none", "by": by})[1][0]["choice"] for by in ("", "AI", "未定")] == ["", "", ""]
    assert deny(body, {"choice": "deny", "text": "別の文"})[1][0]["choice"] == ""


def test_n2_an_empty_list_is_unconfirmed_until_declared() -> None:
    def state(x: dict[str, Any]) -> str:
        rows = run(vendors=[], declarations={"vendors": x})["registers"]["rows"]
        return next(str(r["state"]) for r in rows if r["id"] == "vendors")

    assert state(NONE) == "該当なし"
    bad = [{}, {**NONE, "by": ""}, {**NONE, "by": "AI"}, {**NONE, "at": ""}, {**NONE, "version": ""}, {**NONE, "version": "旧"}]
    assert {state(x) for x in bad} == {"未確認"}


def test_n2_the_release_waits_for_the_declaration() -> None:
    ids = ("designs", "defects", "vendors", "aiRuns", "risks", "issues", "residualRisks")
    assert run()["release"]["recommendation"] == "出荷可の勧告"
    assert run(declarations={k: NONE for k in ids})["release"]["recommendation"] == "出荷可の勧告"
    for k in ("vendors", "risks", "issues"):
        r = run(**{k: []}, declarations={x: NONE for x in ids if x != k})
        assert r["release"]["recommendation"] == "出荷保留の勧告（確認待ち）"


def test_n17_only_an_explained_threshold_is_used() -> None:
    risk = {"id": "K", "title": "リスク", "owner": "佐藤", "trigger": "兆候", "deadline": "2026-04-22", "state": "未着手"}
    project = {**BASE["project"], "asOf": "2026-04-12"}
    ok = {"value": 14, **ME, "reason": "対策に2週間かかる"}

    def late(x: dict[str, Any]) -> tuple[bool, Any, int]:
        r = run(project=project, risks=[risk], thresholds={"riskDays": x})
        shown = any("対策の期限が" in f["title"] for f in rule(r, "RP-09"))
        return shown, r["thresholds"]["values"]["riskDays"], len(rule(r, "TH-01"))

    assert late({}) == (False, 7, 0)
    assert late(ok) == (True, 14, 0)
    for x in ({"reason": ""}, {"by": ""}, {"by": "AI"}, {"at": "x"}, {"value": "x"}, {"value": -1}, {"value": True}):
        assert late({**ok, **x}) == (False, 7, 1), x


def test_n18_a_new_version_needs_a_new_evaluation() -> None:
    def rec(q: dict[str, Any], *evs: dict[str, Any]) -> str:
        return str(run(aiQuality={**TARGET, **q, "evaluations": list(evs)})["release"]["recommendation"])

    assert rec({}, EV) == "出荷可の勧告"
    for k in TARGET:
        assert rec({k: "新"}, EV) == "出荷保留の勧告"
        assert rec({k: "新"}, EV, {**EV, "id": "E2", k: "新"}) == "出荷可の勧告"
    low = [{**METRICS[0], "value": 1}, *METRICS[1:]]
    for x in ({"metrics": low}, {"metrics": METRICS[1:]}, {"evaluator": ""}, {"evaluator": "AI"}, {"evaluatedAt": ""}):
        assert rec({}, {**EV, **x}) == "出荷保留の勧告"
    assert rec({}, EV, {**EV, "id": "E2", "evaluatedAt": "2026-04-02", "metrics": low}) == "出荷保留の勧告"


def test_n18_only_a_product_with_ai_is_checked() -> None:
    assert run(project={**BASE["project"], "hasAi": True})["release"]["recommendation"] == "出荷保留の勧告"
    assert run()["aiQuality"]["applicable"] is False


NEW = {"denyChoices": [{"reqId": "R", "text": "t", "choice": "none", **ME}], "declarations": {"vendors": NONE},
       "thresholds": {"riskDays": {"value": 3, **ME, "reason": "実績による"}}, "aiQuality": {**TARGET, "evaluations": [EV]}}


def test_n_new_items_are_read_from_a_file(tmp_path: Path) -> None:
    path = tmp_path / "p.json"
    path.write_text(json.dumps({**BASE, **NEW}, ensure_ascii=False), encoding="utf-8")
    read = load_project(path)
    assert {k: read[k] for k in NEW} == NEW


@pytest.mark.parametrize("path", [("requirements", 0, "id"), ("requirements", 0, "text"), ("changes", 0, "id"),
                                  ("requiredTests", 0, "title"), ("testResults", 0, "testId"), ("aiQuality", "model"),
                                  ("declarations", "vendors", "by"), ("thresholds", "riskDays", "by"),
                                  ("denyChoices", 0, "text")])
def test_n12_a_missing_item_never_shows_as_undefined(path: tuple[Any, ...]) -> None:
    p = {**copy.deepcopy(BASE), **copy.deepcopy(NEW)}
    at: Any = p
    for k in path[:-1]:
        at = at[k]
    del at[path[-1]]
    r = analyze(p, CAT)
    shown = [str(f[k]) for f in r["findings"] for k in ("title", "target", "evidence", "action")]
    assert [x for x in shown if any(w in x for w in ("undefined", "UNDEF", "None", "nan", "[object Object]"))] == []


@pytest.mark.parametrize("key", ["requirements", "designs", "changes", "requiredTests", "testResults", "defects", "vendors",
                                 "aiRuns", "risks", "issues", "people", "wbs", "controlTests", "exemptions"])
def test_n12_a_row_without_a_value_is_read_as_a_blank_row(key: str) -> None:
    shown = json.dumps(run(**{key: [None]})["findings"], ensure_ascii=False)
    assert [w for w in ("undefined", "None") if w in shown] == []
