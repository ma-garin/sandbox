"""4回目の別担当の審査で直した判定規則。ブラウザ版の test/review-4.test.mjs と同じ条件を確かめる。"""
from __future__ import annotations

import copy
from typing import Any

import pytest

from assurance import engine, load_catalog, load_samples

from .test_missing_records import BASE, NG, OK, edit

CAT = load_catalog()
SAMPLES = {p["project"]["id"]: p for p in load_samples()}
WBS = [{"id": "W1", "title": "改修", "days": 20, "deps": []}, {"id": "W2", "title": "試験", "days": 20, "deps": ["W1"]}]
SCHEDULE = {"planned": 20, "implemented": 12, "accepted": 10, "acceptedPerWeek": 5, "dueDay": 10}


def run(p: dict[str, Any]) -> dict[str, Any]:
    return engine.analyze(p, CAT)


def rules(r: dict[str, Any], rule: str) -> list[dict[str, Any]]:
    return [f for f in r["findings"] if f["ruleId"] == rule]


@pytest.mark.parametrize(("value", "want"), [
    (["認可条件の反転"], NG), ("認可条件の反転", NG), (1, NG), ("不明", NG), ([], OK), ("", OK), ("なし", OK), (0, OK),
    ("-", OK)])
def test_single_value_counts_as_one_survived_fault(value: Any, want: str) -> None:
    mutation = {"planned": 10, "buildFail": 0, "equivalent": 0, "detected": 9, "survived": 1, "undetermined": 0,
                "threshold": 75}
    r = run(edit(("mutation", {**mutation, "criticalSurvived": value})))
    assert r["release"]["recommendation"] == want


def candidates(**extra: dict[str, Any]) -> list[str]:
    change = {"author": "dev-01", "reviewer": "TL-1",
              "reviewedVersion": "V2", "critical": True, "controlChange": False,
              "aiUsed": True}
    p = copy.deepcopy(BASE)
    p["requirements"].append({"id": "R9", "text": "本人だけが履歴を閲覧できる。", "version": "v1", "approvedBy": "業務責任者",
                              "critical": True})
    p["changes"] += [{"id": f"C{n}", "reqIds": [req], "aiRunIds": [f"A{n}"], **change} for n, req in ((8, "R9"), (9, "R1"))]
    p["aiRuns"] += [{**BASE["aiRuns"][0], "id": f"A{n}", "changeId": f"C{n}"} for n in (8, 9)]
    for key, row in extra.items():
        p.setdefault(key, []).append(row)
    split = run(p)["release"]["split"]
    return list(split["candidates"]) if split else []


def test_split_leaves_out_changes_with_serious_problems() -> None:
    defect = {"id": "B9", "title": "他人の履歴が見える", "severity": "Critical", "status": "open"}
    item = {"id": "D9", "changeId": "C9", "version": "V2", "testReportVersion": "V2", "testedHash": "aaa", "deliveredHash": "bbb",
            "hasRequirementMap": True, "hasBuildInfo": True, "hasExecutionLog": True}
    vendor = {"id": "VD-9", "name": "B社", "contract": {"aiAllowed": False, "subcontract": "禁止"}, "declared": {"aiUsed": False},
              "deliverables": [item]}
    assert "C9" in candidates()
    assert "C9" in candidates(defects={**defect, "changeId": "C9", "severity": "Low"})
    assert "C9" not in candidates(defects={**defect, "changeId": "C9"})
    assert "C9" not in candidates(defects={**defect, "reqId": "R1"})
    assert "C9" not in candidates(aiRuns={**BASE["aiRuns"][0], "id": "A9", "changeId": "C9", "op": "本番書込み"})
    assert "C9" not in candidates(vendors=vendor)


def test_quality_level_is_the_same_everywhere() -> None:
    failed = copy.deepcopy(SAMPLES["PJ-LIB2"])
    next(x for x in failed["testResults"] if x["testId"] == "T02" and x["version"] == "APP-17")["status"] = "fail"
    for p in (failed, *SAMPLES.values(), BASE):
        r = run(p)
        assert next(f["level"] for f in r["pmo"]["facts"] if f["area"] == "品質") == r["risks"]["levels"]["品質"]
    assert run(failed)["risks"]["levels"]["品質"] == "高"
    assert run(SAMPLES["PJ-LIB2"])["risks"]["levels"]["品質"] == "低"


def test_shipping_decision_is_asked_until_decided() -> None:
    ready = SAMPLES["PJ-LIB2"]
    asked = run(ready)["pmo"]["decisions"]
    assert asked[0]["title"] == "この版（APP-17）を出荷するか"
    assert "PM-12" in [d["id"] for d in asked]
    done = copy.deepcopy(ready)
    done["release"]["decision"] = {"result": "出荷可", "by": "元請PM", "version": "APP-17",
                                   "reason": "条件を確認", "at": "2026-04-20"}
    assert "PM-11" not in [d["id"] for d in run(done)["pmo"]["decisions"]]


def test_decisions_are_sorted_and_do_not_contradict() -> None:
    d = run(SAMPLES["PJ-LIB"])["pmo"]["decisions"]
    assert [x["due"] for x in d] == sorted(x["due"] for x in d)
    ids = {x["id"] for x in d}
    assert "PM-10" in ids
    assert not ids & {"PM-7", "PM-12"}


def test_plan_overrun_counts_as_late() -> None:
    p = edit(("schedule", SCHEDULE), ("wbs", WBS), ("project.dueDate", "2026-05-30"))
    assert run(p)["risks"]["planOver"] == 30
    assert engine.portfolio([p], CAT)["late"] == 1
    assert engine.portfolio([edit(("schedule", SCHEDULE), ("project.dueDate", "2026-05-30"))], CAT)["late"] == 0


@pytest.mark.parametrize(("opening", "closing"), [("", None), (0, 2), (4, 6)])
def test_blank_opening_queue_is_unknown(opening: Any, closing: Any) -> None:
    day = {"label": "月", "newReq": 5, "rereq": 0, "judged": 3, "cancelled": 0}
    m = run(edit(("metrics", {"queueOpening": opening, "queue": [day]})))["metrics"]
    assert m["queue"]["closing"] == closing
    assert any(f["ruleId"] == "ME-10" for f in m["findings"]) is (closing is None)


def test_arisen_and_proven_risks() -> None:
    row = {"id": "K1", "title": "審査者の離任", "owner": "PM-1", "trigger": "応答の遅れ", "probability": 10, "mitigation": 5,
           "avoidable": 10, "deadline": "2026-04-01", "intolerable": False, "state": "対策中"}

    def count(**change: Any) -> tuple[int, int]:
        r = run(edit(("risks", [{**row, **change}])))
        return len(rules(r, "RP-09")), len(rules(r, "RP-19"))

    assert count() == (1, 0)
    assert count(state="発生済み") == (0, 1)
    assert count(state="効果確認済み", intolerable=True, verifiedBy="QA-1") == (0, 0)
    assert count(state="効果確認済み", intolerable=True) == (1, 0)


def test_contradicting_records_are_reported() -> None:
    first, second = run(SAMPLES["PJ-LIB"]), run(SAMPLES["PJ-LIB2"])
    assert "36,000円→26,000円、実績は 96,000円→98,000円" in rules(first, "ME-14")[0]["evidence"]
    assert "推移の表 65件、日別のレビューの期末 8件" in rules(first, "RP-20")[0]["evidence"]
    assert not rules(second, "ME-14") + rules(second, "RP-20")
