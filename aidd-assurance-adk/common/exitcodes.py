"""終了コード。両版で同じ値を使う。"""

from __future__ import annotations

SHIP_OK = "出荷可の勧告"

OK = 0
"""出荷可。勧告を返さないコマンド（ask、samples など）では正常終了。"""
ERROR = 1
"""引数か入力の誤り。"""
AI_REQUIRED = 2
"""--require-ai を付けたが、AIの結果を得られなかった。"""
HOLD = 3
"""出荷保留。出荷可の勧告でない。"""
BATCH_FAILED = 4
"""一括で一部が失敗した。"""
EVAL_FAILED = 5
"""評価の基準割れ。"""
INTERRUPTED = 130
"""Ctrl+C で中断した。"""


def for_recommendation(recommendation: str) -> int:
    """勧告に対応する終了コード。知らない勧告は保留として扱う。"""
    return OK if recommendation == SHIP_OK else HOLD


def for_batch(codes: list[int]) -> int:
    """一括の終了コード。失敗、AIの未達、保留の順に優先する。"""
    if any(c not in (OK, HOLD, AI_REQUIRED) for c in codes):
        return BATCH_FAILED
    if AI_REQUIRED in codes:
        return AI_REQUIRED
    return HOLD if HOLD in codes else OK
