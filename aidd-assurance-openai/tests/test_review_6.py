"""第3段の審査で見つかった誤りの再発防止。入力と期待は、審査の担当が書いた再現手順から取った。"""
from __future__ import annotations

from copy import deepcopy
from typing import Any

import pytest

from assurance import analyze, load_catalog

from .test_golden_add import GOLDEN

OK, NG, WAIT = "出荷可の勧告", "出荷保留の勧告", "出荷保留の勧告（確認待ち）"
ASPECTS = ("premise", "verify", "authority", "incident", "handover")
BASE: dict[str, Any] = GOLDEN["base"]
CATALOG = load_catalog()


def assess(*values: str, evaluator: str = "評価者-1", at: str = "2026-01-15") -> dict[str, str]:
    levels = values if len(values) > 1 else values * len(ASPECTS)
    return {**dict(zip(ASPECTS, levels, strict=True)), "evaluator": evaluator, "assessedAt": at}


def person(p: dict[str, Any], who: str) -> dict[str, Any]:
    people: list[dict[str, Any]] = p["people"]
    return next(x for x in people if x["id"] == who)


def judge(p: dict[str, Any]) -> tuple[str, dict[str, list[dict[str, Any]]]]:
    r = analyze(p, CATALOG)
    found: dict[str, list[dict[str, Any]]] = {}
    for f in r["findings"]:
        found.setdefault(f["ruleId"], []).append(f)
    return r["release"]["recommendation"], found


def with_design(req_version: str, current: str = "v2") -> dict[str, Any]:
    p: dict[str, Any] = deepcopy(BASE)
    p["requirements"] = [{**r, "version": current} for r in p["requirements"]]
    p["requiredTests"] = [{**t, "reqVersion": current} for t in p["requiredTests"]]
    p["designs"][0].update(text="本人の予約だけを返し、他人の照会は拒否する。", version="d1", approvedBy="TL-1",
                           reqVersion=req_version)
    return p


def with_requirement(body: str) -> dict[str, Any]:
    p: dict[str, Any] = deepcopy(BASE)
    p["requirements"].append({"id": "R3", "text": body, "version": "v1", "approvedBy": "業務責任者", "critical": False})
    p["designs"][0]["reqIds"].append("R3")
    p["changes"][0]["reqIds"].append("R3")
    p["requiredTests"].append({**p["requiredTests"][0], "testId": "T-R3", "title": "許可", "reqId": "R3", "polarity": "allow",
                               "critical": False, "reqVersion": "v1"})
    p["testResults"].append({**p["testResults"][0], "testId": "T-R3"})
    return p


def test_unrated_aspect_never_raises_the_level() -> None:
    p = deepcopy(BASE)
    for who, role in (("QA-1", "R11"), ("QA-2", "R11")):
        person(p, who)["assess"] = {role: assess("支援付き", "支援付き", "支援付き", "未評価", "支援付き")}
    rec, found = judge(p)
    assert rec == NG
    assert sorted(f["target"] for f in found["SK-10"]) == ["QA-1", "QA-2"]


def test_evaluation_of_another_role_is_not_reused() -> None:
    p = deepcopy(BASE)
    for who in ("QA-1", "QA-2"):
        person(p, who).update(evaluator=who, assess={"R08": assess("単独", evaluator="評価者-9", at="2026-04-01")})
    assert judge(p)[0] == WAIT
    # 評価していない観点が残るうちは、役割ごとの評価者を実演の記録に使わない
    for who in ("QA-1", "QA-2"):
        person(p, who)["assess"] = {"R11": assess("審査", "審査", "審査", "未評価", "審査", evaluator="評価者-9")}
    assert judge(p)[0] == WAIT
    for who in ("QA-1", "QA-2"):
        person(p, who)["assess"] = {"R11": assess("審査", evaluator="", at="")}
    assert judge(p)[0] == WAIT
    for who in ("QA-1", "QA-2"):
        person(p, who)["assess"] = {"R11": assess("審査")}
    assert judge(p)[0] == OK


@pytest.mark.parametrize("basis", [
    "R1・R2:v1", "R1/R2:v1", "R1、R2:v1", "r1:v1、r2:v1", "R1：ｖ１、R2：ｖ１", "R1:v2、R1:v1、R2:v2"])
def test_old_basis_is_found_in_every_notation(basis: str) -> None:
    rec, found = judge(with_design(basis))
    assert rec == NG
    assert [f["severity"] for f in found["TR-22"]] == ["Critical"]


def test_listed_ids_share_the_version_that_follows() -> None:
    p = with_design("R1、R2:v1")
    p["requirements"] = [{**r, "version": "v2" if r["id"] == "R1" else "v1"} for r in p["requirements"]]
    found = judge(p)[1]
    assert "R1 根拠 v1・現在 v2" in found["TR-22"][0]["evidence"]
    assert "R2" not in found["TR-22"][0]["evidence"]
    assert "TR-23" not in found


@pytest.mark.parametrize("basis", ["要求定義書:v1", "全要求:v1", "R1〜R2:v1", "2026-04-01 10:00"])
def test_unreadable_basis_waits_for_confirmation(basis: str) -> None:
    rec, found = judge(with_design(basis))
    assert rec == WAIT
    assert "TR-25" in found
    assert not {"TR-22", "TR-23"} & set(found)


def test_same_version_in_full_width_and_stand_ins() -> None:
    assert judge(with_design("第2版", "第２版"))[0] == OK
    for basis in ("-", "未記入", "不明"):
        found = judge(with_design(basis))[1]
        assert "TR-22" not in found
        assert "TR-23" in found


def test_twin_designs_cannot_be_dismissed() -> None:
    p = with_design("v2")
    p["designs"][0]["text"] = "現行どおりの認可の処理を使う。"
    p["designs"].append({**p["designs"][0], "text": "督促の通知は従来どおりとする。"})
    first = next(f for f in judge(p)[1]["RQ-01"] if f["feature"] == "設計レビュー")
    p["findingStatus"] = {first["key"]: {"status": "却下", "note": "別紙1", "by": "業務責任者", "basis": first["basis"]}}
    found = judge(p)[1]
    assert "TR-26" in found
    assert not any(f["settled"] for f in found["RQ-01"] if f["feature"] == "設計レビュー")


@pytest.mark.parametrize("body", [
    "貸出停止中の会員は延長を申込みできません。", "新規の貸出を認めません。",
    "職員以外は予約を取り消せない。", "期限後の申込みは受け付けない。"])
def test_polite_denials_need_a_denial_test(body: str) -> None:
    rec, found = judge(with_requirement(body))
    assert rec == NG
    assert [f["severity"] for f in found["TA-30"]] == ["High"]


@pytest.mark.parametrize("body", [
    "夜間バッチは、エラーなく完了する。", "予約の取消しを拒否しない。", "記録は監査に欠かせない。"])
def test_negated_words_are_not_denials(body: str) -> None:
    rec, found = judge(with_requirement(body))
    assert rec == OK
    assert "TA-30" not in found


def test_words_about_whom_stay_a_candidate() -> None:
    rec, found = judge(with_requirement("来館できない利用者は、電話で予約を申し込める。"))
    assert rec == OK
    assert [(f["severity"], f["status"]) for f in found["TA-30"]] == [("Medium", "候補")]


@pytest.mark.parametrize("body", [
    "ファイルは 5 MB 以下とする。", "ファイルは5メガバイト以下とする。", "荷物は30キログラム以下とする。"])
def test_boundary_with_long_or_spaced_units(body: str) -> None:
    assert "TA-31" in judge(with_requirement(body))[1]


def test_one_sided_other_cost_is_not_zero() -> None:
    p = deepcopy(BASE)
    side = {"accepted": 20, "rate": 8000, "retestH": 20, "fixH": 20}
    before = {**side, "prepH": 160, "reviewH": 40, "ai": 0, "other": 0}
    after = {**side, "prepH": 100, "reviewH": 60, "ai": 150000, "other": None}
    p["metrics"] = {**p.get("metrics", {}), "cost": {"before": before, "after": after}}
    r = analyze(p, CATALOG)
    assert (r["metrics"]["roi"] or {}).get("roi") is None
    assert "AI利用のその他の費用" in (r["metrics"]["roi"] or {}).get("missing", [])
