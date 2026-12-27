"""10回目の確認で見つかった判定の誤りの再発防止。入力と期待はブラウザ版の試験 review-10 と同じ。"""

from __future__ import annotations

from copy import deepcopy
from typing import Any

import pytest

from .test_review_6 import BASE, NG, OK, WAIT, judge, with_requirement

SURE = [
    "担当外の職員は、カルテを閲覧できない職員とみなす。",
    "滞納のある会員は、新しい本を予約できない会員となる。",
    "休会中の会員は施設を予約できない会員と判定する。",
    "卒業生は図書を予約できない利用者に変更する。",
    "閉館後は入館できない時間となる。",
    "期限後の申請は登録でき\nない。",
    "期限後は登録できない\n会員は窓口で申し込む。",
    "期限後の申込みはお断り致します。",
    "期限後は申請できず、窓口へ案内する。",
]
DOUBT = [
    "定員に達した講座の申込みには、お断りの返信を送る。",
    "期限後の申込みはお断りメールを送って終了する。",
    "採用のお断り状を印刷する。",
    "寄付のお断り件数を月ごとに集計する。",
    "期限後は申請できずに終了する。",
    "不在で荷物を受け取れず持ち戻った場合は、再配達を申し込める。",
]
MAYBE = [
    "通知メールを受け取れなくても、画面で結果を確認できる。",
    "患者が画面を開けなくても、窓口で予約を確認できる。",
    "行を開けずに明細を印刷する。",
    "来館できなくても電話で申し込める。",
    "予約できない会員に登録の案内を送る。",
]
NONE = [
    "少なくとも1件を表示する。",
    "断りなく住所を変更した会員を一覧で示す。",
]


@pytest.mark.parametrize(("bodies", "want"), [
    (SURE, (NG, [("High", "確定")])),
    (DOUBT, (WAIT, [("Medium", "不明")])),
    (MAYBE, (OK, [("Medium", "候補")])),
    (NONE, (OK, []))])
def test_how_firmly_a_sentence_denies(bodies: list[str], want: tuple[str, list[tuple[str, str]]]) -> None:
    for body in bodies:
        rec, found = judge(with_requirement(body))
        assert (rec, [(f["severity"], f["status"]) for f in found.get("TA-30", [])]) == want, body


@pytest.mark.parametrize(("part", "key"), [("requirements", "text"), ("aiRuns", "model"), ("residualRisks", "title")])
def test_a_mark_alone_is_not_a_record(part: str, key: str) -> None:
    def rec(value: Any) -> str:
        p = deepcopy(BASE)
        (p["release"] if part == "residualRisks" else p)[part][0][key] = value
        return judge(p)[0]
    blank = rec("")
    assert blank != OK
    assert {rec(v) for v in ("×", "済", "対象外", " ○ ")} == {blank}
