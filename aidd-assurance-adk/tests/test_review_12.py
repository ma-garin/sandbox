"""12回目の確認で見つかった、要求文の読み方の誤りの再発防止。文と区分はブラウザ版の試験 review-12 と同じ。"""

from __future__ import annotations

import json
from pathlib import Path

import pytest

from .test_review_6 import NG, OK, WAIT, judge, with_requirement

# 文と区分は、判定処理を作った担当とは別の担当が、文の意味だけで決めた
TEXTS = json.loads((Path(__file__).parent / "deny_12.json").read_text(encoding="utf-8"))
FIRM, ASK = [("High", "確定")], [("Medium", "不明")]


def read(body: str) -> tuple[str, list[tuple[str, str]]]:
    rec, found = judge(with_requirement(body))
    return rec, [(f["severity"], f["status"]) for f in found.get("TA-30", [])]


def test_no_sentence_that_denies_is_passed() -> None:
    assert [x for x in TEXTS["deny"] if read(x)[0] == OK or read(x)[1] not in (FIRM, ASK)] == []


def test_other_sentences_are_not_taken_as_denials() -> None:
    assert [x for x in TEXTS["other"] if read(x)[1] == FIRM] == []
    # 前は断定していた文。言い切りを文末の述語だけに絞ったので、断定しない。良い側へも倒れない
    assert [x for x in TEXTS["known"] if read(x)[1] != ASK] == []


SURE = [
    "面会時間外は病棟に入室できず、終了する。",
    "締切後の申請はお受けできかねます。",
    "退会者のログインは拒否しなければならない。",
    "期限後の取消しはエラーを表示する。",
    "閉館後は入館できない時間です。",
    "個人の連絡先は、外部から閲覧できない方式で保存する。",
]
DOUBT = [
    "他人の照会を拒否しなければ不合格とする。",
    "無権限の照会は拒否しないわけにはいかない。",
    "退会者は、保証人になれない。",
    "出席できないと連絡した会員を一覧に出す。",
    "着信拒否の設定を変更できる。",
    "来館できない会員へ変更する。",
    "経費を申請できない人は、休職中の職員、育休中の職員に限る。",
    "エラーの記録を月ごとに集計する。",
    "復旧できないおそれがある操作は、確認を求める。",
    "回答しかねる場合は、担当者から理由を知らせる。",
    "経費を申請できない者は、休職中の職員とする。",
    "前提科目を修得していない学生の登録は却下する。",
    "口座の新規開設は謝絶とする。",
    "実施時刻より前の登録を禁ずる。",
    "住民票の写しは、本人以外には交付しない。",
    "対象年齢でない人の申込みをはじく。",
    "期限後は申請できない\nこと。",
]
MAYBE = [
    "来店できない方は、電話で予約を変更できる。",
    "予約できなくても、来館は受け付ける。",
    "断りなく住所を変更しない。",
    "取消済みの伝票は合計に含めない。",
    "ログインできなくなった会員は、窓口で再登録できる。",
]


@pytest.mark.parametrize(("bodies", "want"), [
    (SURE, (NG, FIRM)),
    (DOUBT, (WAIT, ASK)),
    (MAYBE, (OK, [("Medium", "候補")]))])
def test_only_a_sentence_that_ends_in_a_denial_is_firm(bodies: list[str], want: tuple[str, list[tuple[str, str]]]) -> None:
    for body in bodies:
        assert read(body) == want, body
