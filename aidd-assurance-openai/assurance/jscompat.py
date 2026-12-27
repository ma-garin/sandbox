"""JavaScript と同じ値の扱いをするための小道具。

判定処理はブラウザ版と同じ結果を返す必要があるため、型の揺れた入力
(欠けたキー、null、文字列の数値)は JavaScript の規則で解釈する。
"""

from __future__ import annotations

import math
import re
from collections.abc import Callable, Iterable
from decimal import ROUND_HALF_UP, Decimal
from functools import cmp_to_key, wraps
from typing import Any, TypeVar, cast


class Undefined:
    """キーがないことを表す値。JSON にするときはキーごと消える。"""

    def __bool__(self) -> bool:
        return False

    def __repr__(self) -> str:
        return "undefined"


UNDEF: Any = Undefined()

# JavaScript の空白文字。WS は正規表現の文字クラス用、WS_CHARS は strip 用。
WS = "\t\n\x0b\x0c\r \xa0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000\ufeff"
WS_CHARS = WS.replace("\u2000-\u200a", "".join(map(chr, range(0x2000, 0x200B))))
_NUMBER = re.compile(r"[+-]?(?:Infinity|(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?)", re.ASCII)
_RADIX = re.compile(r"0(?:[xX][0-9a-fA-F]+|[oO][0-7]+|[bB][01]+)")


def get(obj: Any, key: Any) -> Any:
    if not isinstance(obj, dict):
        return UNDEF
    return obj.get(key if isinstance(key, str) else text(key), UNDEF)


def arr(x: Any) -> list[Any]:
    return x if isinstance(x, list) else []


def _record(e: Any) -> dict[str, Any]:
    if isinstance(e, dict):
        return e
    if isinstance(e, (str, list)):
        return {str(i): v for i, v in enumerate(e)}
    return {}


def objs(x: Any) -> list[dict[str, Any]]:
    """レコードの配列。辞書でない要素もレコードとして数える(展開の結果は JavaScript と同じ)。"""
    return [_record(e) for e in arr(x)]


def truthy(x: Any) -> bool:
    if isinstance(x, (dict, list)):
        return True
    if isinstance(x, float) and math.isnan(x):
        return False
    return bool(x)


def either(x: Any, y: Any) -> Any:
    """JavaScript の `x || y`。"""
    return x if truthy(x) else y


def nullish(x: Any, y: Any) -> Any:
    """JavaScript の `x ?? y`。"""
    return y if x is None or x is UNDEF else x


def has(v: Any) -> bool:
    return not (v is None or v is UNDEF or (isinstance(v, str) and v.strip(WS_CHARS) == ""))


def number(x: Any) -> float:
    """JavaScript の `Number(x)`。整数は int のまま返す。"""
    if isinstance(x, bool):
        return int(x)
    if isinstance(x, int) and abs(x) >= 2**1023:
        return math.inf if x > 0 else -math.inf
    if isinstance(x, (int, float)):
        return x
    if x is None:
        return 0
    if isinstance(x, list):
        return number(text(x))
    if not isinstance(x, str):
        return math.nan
    s = x.strip(WS_CHARS)
    if not s:
        return 0
    if _RADIX.fullmatch(s):
        return int(s, 0)
    if not _NUMBER.fullmatch(s):
        return math.nan
    f = float(s)
    return int(f) if f.is_integer() and abs(f) < 2**53 else f


def num(v: Any) -> float | None:
    """数値として読める入力だけを返す。欠測と読めない値は None。"""
    if not has(v):
        return None
    n = number(v)
    return n if math.isfinite(n) else None


def _shortest_int(x: float) -> int:
    """整数値を JavaScript が書き出す桁にする(2^53 を超える値は丸めた表記)。"""
    return int(x) if abs(x) < 2**53 else int(Decimal(repr(float(x))))


def number_text(x: float) -> str:
    if isinstance(x, float) and math.isnan(x):
        return "NaN"
    if isinstance(x, float) and math.isinf(x):
        return "Infinity" if x > 0 else "-Infinity"
    if (isinstance(x, int) or x.is_integer()) and abs(x) < 1e21:
        return str(_shortest_int(x))
    r = repr(float(x))
    if "e" not in r:
        return r
    mantissa, exponent = r.split("e")
    e = int(exponent)
    if -7 < e < 0:
        return format(Decimal(r), "f")
    return f"{mantissa}e{e:+d}"


def text(x: Any) -> str:
    """JavaScript の `String(x)` とテンプレート文字列の埋め込み。"""
    if isinstance(x, str):
        return x
    if x is UNDEF:
        return "undefined"
    if x is None:
        return "null"
    if isinstance(x, bool):
        return "true" if x else "false"
    if isinstance(x, (int, float)):
        return number_text(x)
    if isinstance(x, list):
        return join(x, ",")
    return "[object Object]"


def join(a: Iterable[Any], sep: str) -> str:
    return sep.join("" if v is None or v is UNDEF else text(v) for v in a)


def locale(x: Any) -> str:
    """JavaScript の `toLocaleString('en-US')`。"""
    if isinstance(x, str):
        return x
    n = number(x)
    if isinstance(n, float) and math.isnan(n):
        return "NaN"
    if isinstance(n, float) and math.isinf(n):
        return "∞" if n > 0 else "-∞"
    if isinstance(n, int) or n.is_integer():
        return f"{_shortest_int(n):,}"
    d = Decimal(repr(n)).quantize(Decimal("0.001"), rounding=ROUND_HALF_UP)
    return f"{d:,f}".rstrip("0").rstrip(".")


def _primitive(x: Any) -> Any:
    return text(x) if isinstance(x, (list, dict)) else x


def plus(a: Any, b: Any) -> Any:
    """JavaScript の `a + b`。どちらかが文字列なら連結する。"""
    a, b = _primitive(a), _primitive(b)
    if isinstance(a, str) or isinstance(b, str):
        return text(a) + text(b)
    return number(a) + number(b)


def _utf16(s: str) -> bytes:
    return s.encode("utf-16-be", "surrogatepass")


def lt(a: Any, b: Any) -> bool:
    a, b = _primitive(a), _primitive(b)
    if isinstance(a, str) and isinstance(b, str):
        return _utf16(a) < _utf16(b)
    return number(a) < number(b)


def gt(a: Any, b: Any) -> bool:
    return lt(b, a)


def ge(a: Any, b: Any) -> bool:
    a, b = _primitive(a), _primitive(b)
    if isinstance(a, str) and isinstance(b, str):
        return _utf16(a) >= _utf16(b)
    return number(a) >= number(b)


def cmp(a: Any, b: Any) -> int:
    return -1 if lt(a, b) else 1 if gt(a, b) else 0


def sign(x: float) -> int:
    """並べ替えの比較結果。NaN は 0 として扱う。"""
    return 1 if x > 0 else -1 if x < 0 else 0


def sort_by(a: Iterable[Any], compare: Callable[[Any, Any], int]) -> list[Any]:
    """JavaScript の `Array.prototype.sort` と同じ順に並べる。

    日付が読めない行などは比較が 0 になり順序が一意に定まらないため、
    64件未満はブラウザと同じ手順(先頭の並びを数えて二分挿入)で並べる。
    """
    out = list(a)
    n = len(out)
    if n >= 64:
        return sorted(out, key=cmp_to_key(compare))
    if n < 2:
        return out
    descending = compare(out[1], out[0]) < 0
    run = 2
    while run < n and (compare(out[run], out[run - 1]) < 0) == descending:
        run += 1
    if descending:
        out[:run] = out[:run][::-1]
    for start in range(run, n):
        pivot = out.pop(start)
        low, high = 0, start
        while low < high:
            mid = (low + high) // 2
            if compare(pivot, out[mid]) < 0:
                high = mid
            else:
                low = mid + 1
        out.insert(low, pivot)
    return out


def key_of_value(x: Any) -> Any:
    """`===` と同じ同一性を持つハッシュ用の値。"""
    if isinstance(x, bool):
        return ("b", x)
    if isinstance(x, (int, float)):
        return ("n", x)
    if isinstance(x, str) or x is None or x is UNDEF:
        return x
    return ("o", id(x))


def same(a: Any, b: Any) -> bool:
    """JavaScript の `a === b`。"""
    return bool(key_of_value(a) == key_of_value(b))


def includes(a: Iterable[Any], x: Any) -> bool:
    k = key_of_value(x)
    return any(key_of_value(v) == k for v in a)


def uniq(a: Iterable[Any]) -> list[Any]:
    out: dict[Any, Any] = {}
    for v in a:
        out.setdefault(key_of_value(v), v)
    return list(out.values())


def div(a: float, b: float) -> float:
    if b:
        return a / b
    if not a or math.isnan(a):
        return math.nan
    return math.inf if a > 0 else -math.inf


def floor(x: float) -> float:
    return math.floor(x) if math.isfinite(x) else x


def ceil(x: float) -> float:
    return math.ceil(x) if math.isfinite(x) else x


def maximum(*values: Any) -> float:
    """JavaScript の `Math.max`。NaN が混じれば NaN。"""
    ns = [number(v) for v in values]
    if any(isinstance(n, float) and math.isnan(n) for n in ns):
        return math.nan
    return max(ns)


def to_json_value(x: Any) -> Any:
    """`JSON.parse(JSON.stringify(x))` と同じ形にした複製を返す。"""
    if isinstance(x, dict):
        return {k: to_json_value(v) for k, v in x.items() if v is not UNDEF}
    if isinstance(x, (list, tuple)):
        return [to_json_value(v) for v in x]
    if x is UNDEF:
        return None
    if isinstance(x, float):
        if not math.isfinite(x):
            return None
        if x.is_integer() and abs(x) < 1e21:
            return _shortest_int(x)
    elif isinstance(x, int) and not isinstance(x, bool) and 2**53 <= abs(x) < 1e21:
        return _shortest_int(x)
    return x


F = TypeVar("F", bound=Callable[..., Any])


def public(fn: F) -> F:
    """戻り値を JSON で表せる形にする。"""

    @wraps(fn)
    def wrapper(*args: Any, **kwargs: Any) -> Any:
        return to_json_value(fn(*args, **kwargs))

    return cast(F, wrapper)
