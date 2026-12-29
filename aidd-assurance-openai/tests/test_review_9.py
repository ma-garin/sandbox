"""修正の再確認で見つかった誤りの再発防止。入力と期待は、審査の担当が書いた再現手順から取った。"""
from __future__ import annotations

import json
from copy import deepcopy
from pathlib import Path
from typing import Any

import pytest

from assurance import engine, project_io

from .test_review_6 import BASE, NG, OK, WAIT, judge, person, with_requirement


@pytest.mark.parametrize("key", ["controlChange", "aiUsed"])
@pytest.mark.parametrize("value", ["", "  ", "-", None])
def test_blank_flags_of_a_change_are_not_a_no(key: str, value: Any) -> None:
    p = deepcopy(BASE)
    p["changes"][0][key] = value
    assert judge(p)[0] != OK


def test_an_explicit_no_is_a_no() -> None:
    p = deepcopy(BASE)
    p["changes"][0]["controlChange"] = "なし"
    assert judge(p)[0] == OK


@pytest.mark.parametrize("body", [
    "営業時間外の来店予約はお断りとする。", "20歳未満の申込みはお断りです。", "定員に達した後の申込みは、お断り申し上げる。",
    "お断りさせていただく場合がある。", "同意書のない手術は予約できない扱いとする。", "期限切れの切符は使えない扱いにする。",
    "滞納者の申込みは受け付けない決まりとする。", "配車できない運用とする。", "権限のない利用者は管理画面を開けない。",
    "担当者以外は薬を受け取れない。"])
def test_a_plain_refusal_is_a_denial(body: str) -> None:
    rec, found = judge(with_requirement(body))
    assert (rec, [(f["severity"], f["status"]) for f in found["TA-30"]]) == (NG, [("High", "確定")])


@pytest.mark.parametrize("body", [
    "患者が閲覧できない所見を医師だけに表示する。", "監査の記録は削除できない保存先に書く。",
    "一般職員が編集できない項目は、給与と評価である。",
    "締切後は提出できない画面を表示する。", "出席できない日を登録できる。"])
def test_an_undecidable_sentence_waits_for_a_person(body: str) -> None:
    p = with_requirement(body)
    rec, found = judge(p)
    assert (rec, [(f["severity"], f["status"]) for f in found["TA-30"]]) == (WAIT, [("Medium", "不明")])
    p["requirements"][-1]["pairReason"] = "物の状態を述べた文で、拒否の条件ではない"
    assert judge(p)[0] == OK
    p["requirements"][-1]["pairReason"] = "要確認"
    assert judge(p)[0] == WAIT


def test_the_surname_ng_is_a_name() -> None:
    p = deepcopy(BASE)
    person(p, p["changes"][0]["reviewer"])["id"] = "Ng"
    p["changes"][0]["reviewer"] = "Ng"
    assert judge(p)[0] == OK


@pytest.mark.parametrize("word", ["×", "対象外", "済", "要確認"])
def test_a_mark_does_not_point_to_a_record(word: str) -> None:
    for path in (("requiredTests", 0, "basisRef"), ("aiRuns", 0, "user"), ("gates", "G0-1", "note")):
        p = deepcopy(BASE)
        p[path[0]][path[1]][path[2]] = word
        assert judge(p)[0] == WAIT, path


@pytest.mark.parametrize("word", ["2026-04-01 議事録", "認可表v1", "OK判定の記録"])
def test_a_dated_reference_is_a_record(word: str) -> None:
    p = deepcopy(BASE)
    p["requiredTests"][0]["basisRef"] = word
    p["gates"]["G0-1"]["note"] = word
    assert judge(p)[0] == OK


@pytest.mark.parametrize(("value", "want"), [
    ("要承認", "要承認"), ("禁止", "禁止"), ("可", "可"), ("要確認", ""), ("確認中", "")])
def test_subcontract_terms(value: str, want: str) -> None:
    assert engine.tidy({"vendors": [{"contract": {"subcontract": value}}]})["vendors"][0]["contract"]["subcontract"] == want


@pytest.mark.parametrize("value", [False, True, 0, [], {}, ["x"]])
def test_a_value_that_is_not_text_is_not_a_record(value: Any) -> None:
    paths = (("requirements", 0, "approvedBy"), ("requiredTests", 0, "expectedBy"), ("requiredTests", 0, "basisRef"),
             ("changes", 0, "author"), ("aiRuns", 0, "user"), ("gates", "G0-1", "note"))
    for part, row, key in paths:
        p = deepcopy(BASE)
        p[part][row][key] = value
        assert judge(p)[0] != OK, (part, key)


@pytest.mark.parametrize("level", [30, 20260420, -1, 4])
def test_a_level_out_of_range_is_not_a_qualification(level: int) -> None:
    p = deepcopy(BASE)
    for x in p["people"]:
        x["levels"] = dict.fromkeys(x["levels"], level)
    assert judge(p)[0] == NG


def test_a_numeric_project_id_is_accepted(tmp_path: Path) -> None:
    def load(**more: Any) -> dict[str, Any]:
        path = tmp_path / "p.json"
        path.write_text(json.dumps({**BASE, "project": {**BASE["project"], **more}}), encoding="utf-8")
        return project_io.load_project(path)
    assert load(id=12, name=2026)["project"]["id"] == "12"
    with pytest.raises(ValueError, match="文字列で書いて"):
        load(id=True)
    with pytest.raises(ValueError, match="がありません"):
        load(id="")
