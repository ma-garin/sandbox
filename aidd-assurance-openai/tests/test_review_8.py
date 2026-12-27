"""修正の確認で見つかった誤りの再発防止。入力と期待は、審査の担当が書いた再現手順から取った。"""
from __future__ import annotations

from copy import deepcopy
from typing import Any

import pytest

from assurance import engine

from .test_review_6 import BASE, NG, OK, WAIT, judge, person, with_requirement


@pytest.mark.parametrize("word", [
    "要確認", "承認待ち", "申請中", "調整中", "対象外", "差戻し", "要承認", "×", "○", "済", "承認済み"])
def test_a_mark_is_not_the_name_of_an_approver(word: str) -> None:
    p = deepcopy(BASE)
    p["requirements"][0]["approvedBy"] = word
    assert judge(p)[0] == NG
    p = deepcopy(BASE)
    p["release"]["residualRisks"][0]["acceptedBy"] = word
    assert judge(p)[0] != OK


@pytest.mark.parametrize(("reason", "by", "shippable"), [
    ("仕様どおり", "業務責任者", True), ("要確認", "業務責任者", False), ("仕様どおり", "要確認", False)])
def test_a_rejected_defect_needs_a_reason_and_a_person(reason: str, by: str, shippable: bool) -> None:
    p = deepcopy(BASE)
    p["defects"].append({"id": "B2", "title": "担当外に見える", "severity": "High", "status": "closed", "closedAs": "却下",
                         "closeReason": reason, "closedBy": by})
    assert (judge(p)[0] == OK) is shippable


def test_pending_words_in_hashes_and_expected_values_wait() -> None:
    p = deepcopy(BASE)
    p["release"].update(testedHash="確認中", reviewedHash="確認中", deliverHash="確認中")
    assert judge(p)[0] == WAIT
    p = deepcopy(BASE)
    p["requiredTests"] = [{**t, "expectedBy": "要確認"} for t in p["requiredTests"]]
    assert judge(p)[0] == WAIT


@pytest.mark.parametrize(("word", "want"), [
    *((w, NG) for w in ("不明", "未確認", "未定", "要確認")), *((w, OK) for w in ("－", "なし", "", "N/A", "該当しない"))])
def test_unknown_trainee_counts_as_a_trainee(word: str, want: str) -> None:
    p = deepcopy(BASE)
    person(p, "TL-1")["trainee"] = word
    assert judge(p)[0] == want


@pytest.mark.parametrize("key", ["controlChange", "aiUsed"])
def test_unknown_flags_of_a_change_count_as_yes(key: str) -> None:
    def rec(value: Any) -> str:
        p = deepcopy(BASE)
        p["changes"][0][key] = value
        return judge(p)[0]
    assert rec("不明") == rec(True)
    assert engine.tidy({"vendors": [{"declared": {"aiUsed": "不明"}}]})["vendors"][0]["declared"]["aiUsed"] is None


@pytest.mark.parametrize("body", [
    "使えない端末がある場合は、予備の端末で受付できる。", "読めないバーコードは、番号を手で入力できる。",
    "使えなくなった端末を台帳から外す。", "漢字が読めない子ども向けに、ふりがなを表示する。",
    "電話を断る患者には郵便で通知する。", "利用できない機能は灰色で表示する。"])
def test_describing_a_thing_waits_for_a_person(body: str) -> None:
    rec, found = judge(with_requirement(body))
    assert (rec, [(f["severity"], f["status"]) for f in found["TA-30"]]) == (WAIT, [("Medium", "不明")])


@pytest.mark.parametrize("body", [
    "兼務の職員は、自分が起票した伝票を承認できない担当者として登録する。",
    "研修中の職員は、返金を実行できない職員として扱う。",
    "延滞中の会員は予約できない会員になる。", "延滞者は、貸出を許可しない者に含める。",
    "18時以降は受け付けない時間帯に設定する。", "本人以外は閲覧できない画面を用意する。",
    "締切後の申込みは断ります。", "締切後の申込みはお断りします。"])
def test_assigning_a_role_or_a_class_is_a_denial(body: str) -> None:
    rec, found = judge(with_requirement(body))
    assert (rec, [f["severity"] for f in found["TA-30"]]) == (NG, ["High"])
