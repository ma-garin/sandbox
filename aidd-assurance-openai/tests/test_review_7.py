"""第3段の修正に対する審査で見つかった誤りの再発防止。入力と期待は、審査の担当が書いた再現手順から取った。"""
from __future__ import annotations

from collections.abc import Iterator
from copy import deepcopy
from typing import Any

import pytest

from assurance import engine

from .test_review_6 import BASE, NG, OK, WAIT, judge, person, with_design, with_requirement


def leaves(x: Any, path: tuple[Any, ...] = ()) -> Iterator[tuple[tuple[Any, ...], Any]]:
    if isinstance(x, (dict, list)):
        for k, v in x.items() if isinstance(x, dict) else enumerate(x):
            yield from leaves(v, (*path, k))
    else:
        yield path, x


def put(path: tuple[Any, ...], value: Any) -> dict[str, Any]:
    p = deepcopy(BASE)
    at: Any = p
    for k in path[:-1]:
        at = at[k]
    at[path[-1]] = value
    return p


def test_a_stand_in_word_is_never_better_than_a_blank() -> None:
    assert judge(deepcopy(BASE))[0] == OK
    seen = 0
    for path, v in leaves(BASE):
        if isinstance(v, bool) or judge(put(path, ""))[0] == OK:
            continue
        seen += 1
        for word in ("-", "不明", "ＴＢＤ"):
            assert judge(put(path, word))[0] != OK, (path, word)
    assert seen > 100


def test_stand_ins_in_hashes_and_reasons() -> None:
    p = deepcopy(BASE)
    p["release"].update(testedHash="-", reviewedHash="-", deliverHash="-")
    assert judge(p)[0] == WAIT
    for reason, want in (("-", NG), ("拒否は R2 の試験で確かめる", OK)):
        q = with_requirement("他人の照会は拒否する。")
        q["requirements"][-1]["pairReason"] = reason
        assert judge(q)[0] == want
    assert engine.tidy({"gates": {"x": {"state": "na", "note": "na"}}})["gates"]["x"] == {"state": "na", "note": ""}
    assert engine.tidy({"controls": [{"enforced": "none"}]})["controls"][0]["enforced"] == "none"
    assert len(engine.tidy({"mutation": {"criticalSurvived": "不明"}})["mutation"]["criticalSurvived"]) == 1


@pytest.mark.parametrize("more", [{}, {"note": "-"}, {"by": "未定"}, {"by": "2026-04-01"}])
def test_rejection_needs_a_real_reason_and_person(more: dict[str, str]) -> None:
    p = deepcopy(BASE)
    p["requirements"][0]["text"] = "現行どおり、本人の予約を返す。"
    f = judge(p)[1]["RQ-01"][0]
    done = {"status": "却下", "note": "別紙で範囲を限定した", "by": "業務責任者", "basis": f["basis"], **more}
    p["findingStatus"] = {f["key"]: done}
    assert (judge(p)[0] == OK) is (more == {})


@pytest.mark.parametrize("author", ["tl-1", "ＴＬ－１", " TL-1 "])
def test_author_and_reviewer_are_compared_without_width_and_case(author: str) -> None:
    p = deepcopy(BASE)
    p["changes"][0]["author"] = author
    rec, found = judge(p)
    assert (rec, len(found["TR-07"])) == (NG, 1)
    assert engine.is_ai_name({"aiPolicy": {"allowedTools": ["ToolA"]}}, "ＴＯＯＬＡ")


def test_repeated_rows_never_pick_the_better_one() -> None:
    lead = person(BASE, "TL-1")
    p = deepcopy(BASE)
    p["people"].append({**deepcopy(lead), "levels": {"R10": 3}, "assigned": ["R10"]})
    rec, found = judge(p)
    assert (rec, len(found["SK-04"])) == (NG, 1)
    for more in ({"trainee": True}, {"levels": {"R08": 1}}, {"id": "tl-1"}):
        p = deepcopy(BASE)
        p["people"].append({**deepcopy(lead), **more})
        rec, found = judge(p)
        assert (rec, len(found["SK-12"])) == (WAIT, 1)
    for enforced in ("instruction", "none"):
        bad = {"area": "GR-1", "enforced": enforced, "testedAt": "2026-04-05"}
        for rows in ([*BASE["controls"], bad], [bad, *BASE["controls"]]):
            assert judge({**deepcopy(BASE), "controls": rows})[0] == NG
    same_row = BASE["requiredTests"][0]
    for row, want in (({**same_row, "expectedBy": ""}, WAIT), (dict(same_row), OK)):
        assert judge({**deepcopy(BASE), "requiredTests": [*BASE["requiredTests"], row]})[0] == want
    rec, found = judge({**deepcopy(BASE), "designs": [*BASE["designs"], {**BASE["designs"][0], "title": "別の設計"}]})
    assert (rec, found["TR-26"][0]["status"]) == (WAIT, "不明")


@pytest.mark.parametrize("day", ["2026-06-31", "2027-02-29", "2026-13-01"])
def test_a_day_that_does_not_exist_is_unreadable(day: str) -> None:
    p = deepcopy(BASE)
    p["aiPolicy"]["validUntil"] = day
    assert judge(p)[0] == WAIT
    assert engine.add_days(day, 0) == ""
    assert engine.add_days("2028-02-29", 1) == "2028-03-01"


@pytest.mark.parametrize("body", [
    "他人の照会は拒否しなくてはならない。", "他人の照会は拒否しないといけない。",
    "本人以外は予約の内容を閲覧できない方式とする。",
    "延滞者の予約を認めない方針とする。", "夜間は、予約を変更できない時間とする。", "延滞者は、予約できない者とする。",
    "延滞者の予約は認めず、窓口へ案内する。", "締切後は申し込めない。", "本人以外は予約を変えられません。",
    "本人以外は閲覧出来ない。",
    "他人の予約を表示してはならない。", "承認前は変更してはいけません。", "本人以外は閲覧できないこと。"])
def test_denial_is_read(body: str) -> None:
    rec, found = judge(with_requirement(body))
    assert (rec, [f["severity"] for f in found.get("TA-30", [])]) == (NG, ["High"])


@pytest.mark.parametrize("body", [
    "夜間処理は、エラーを出さずに完了する。", "夜間処理は、エラーが発生しません。", "申込みを拒否せず、仮受付とする。",
    "正しい入力を拒否しない。", "通信は暗号化しなければならない。", "入力は必ず確認する。", "欠かせない項目を示す。"])
def test_other_negations_are_not_denials(body: str) -> None:
    rec, found = judge(with_requirement(body))
    assert (rec, "TA-30" in found) == (OK, False)


@pytest.mark.parametrize("body", [
    "来館できない利用者は電話で申し込める。", "通信が切れても入力を失わせない。", "他人の予約は一覧に表示しない。",
    "予約できない時間帯は灰色で示す。"])
def test_unclear_denials_are_only_candidates(body: str) -> None:
    rec, found = judge(with_requirement(body))
    assert (rec, [(f["severity"], f["status"]) for f in found["TA-30"]]) == (OK, [("Medium", "候補")])


@pytest.mark.parametrize(("written", "rule", "want"), [
    *((v, "", OK) for v in ("R1:v2 R2:v2", "R1:v2/R2:v2", "R1:v2・R2:v2", "R1 v2、R2 v2", "R1 v2 R2 v2", "R1・R2:v2", "ｖ２")),
    *((v, "TR-22", NG) for v in ("R1:v1 R2:v2", "R1:v1/R2:v2", "R1 v1、R2 v2", "R1・R2:v1", "v1")),
    *((v, "TR-25", WAIT) for v in ("V2", "要求定義書:v2", "v1、v2", "R1:v2・追補、R2:v2"))])
def test_every_way_of_writing_the_basis(written: str, rule: str, want: str) -> None:
    rec, found = judge(with_design(written))
    assert (rec, ",".join(k for k in ("TR-22", "TR-23", "TR-25") if k in found)) == (want, rule)


def test_numbers_are_read_as_codes() -> None:
    rows = [{**BASE["designs"][0], "id": 1, "version": "d1", "approvedBy": "TL-1", "reqVersion": "v1", "text": t}
            for t in ("現行どおりの認可の処理を使い、他人の照会は拒否する。", "督促の通知は従来どおりとする。")]
    p = {**deepcopy(BASE), "designs": rows}
    f = next(x for x in judge(p)[1]["RQ-01"] if x["feature"] == "設計レビュー")
    assert f["basis"].startswith("d1|")
    p["findingStatus"] = {f["key"]: {"status": "却下", "note": "別紙", "by": "業務責任者", "basis": f["basis"]}}
    assert [x["settled"] for x in judge(p)[1]["RQ-01"]] == [False, False]
