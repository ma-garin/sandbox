"""上限の設定の読取り。誤りを黙って既定値や「上限なし」にしない。"""

from __future__ import annotations

import math
import re
from collections.abc import Mapping

HIGHEST = 1e9
_NUMBER = re.compile(r"[+-]?(?:[0-9]+(?:\.[0-9]*)?|\.[0-9]+)(?:[eE][+-]?[0-9]+)?")


class LimitError(ValueError):
    """上限の設定の誤り。値そのものは文に入れない。別の設定の鍵を貼り違えることがあるため。"""


def read_number(env: Mapping[str, str], name: str, default: float | None, low: float | None = None) -> float | None:
    """環境変数の数値。未設定と空欄は default。low がなければ、0より大きい値だけを受け付ける。"""
    raw = env.get(name, "").strip()
    if not raw:
        return default
    value = float(raw) if _NUMBER.fullmatch(raw) else math.nan
    if math.isnan(value):
        raise LimitError(f"環境変数 {name} は数値にしてください。")
    if value < low if low is not None else value <= 0:
        raise LimitError(f"環境変数 {name} は {'0より大きい値' if low is None else f'{low:g} 以上'}にしてください。")
    if value >= HIGHEST:
        raise LimitError(f"環境変数 {name} は {HIGHEST:.0f} より小さい値にしてください。")
    return value


def read_whole(env: Mapping[str, str], name: str, default: int, low: int = 1) -> int:
    """環境変数の整数。"""
    value = read_number(env, name, default, low)
    if value is None or value != int(value):
        raise LimitError(f"環境変数 {name} は整数にしてください。")
    return int(value)
