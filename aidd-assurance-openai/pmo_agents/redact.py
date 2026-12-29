"""認証情報らしい文字列を伏せ、表示を乱す文字を除く。"""

from __future__ import annotations

import re
import unicodedata
from typing import Any

from common.masking import MASK, Term, mask

__all__ = ["MASK", "one_line", "plain", "redact", "redact_deep", "screen", "strip_controls", "unique"]

# \b は日本語の文字も単語とみなし「鍵はsk-…」を見逃す。英数字だけを境界の判定に使う。
# JSON の文字列に入った \n などの後ろも境界とする
_START = r"(?:(?<![A-Za-z0-9])|(?<=\\[nrt]))"
_WHOLE = re.compile(
    r"-----BEGIN [A-Z ]*PRIVATE KEY-----.*?(?:-----END [A-Z ]*PRIVATE KEY-----|\Z)"
    rf"|{_START}(?:"
    r"(?:sk|rk|pk)[-_][A-Za-z0-9_-]{12,}"
    r"|AIza[A-Za-z0-9_-]{20,}"
    r"|(?:AKIA|ASIA)[A-Z0-9]{16}(?![A-Za-z0-9])"
    r"|(?:gh[pousr]_|github_pat_|glpat-|npm_)[A-Za-z0-9_-]{16,}"
    r"|xox[a-z]-[A-Za-z0-9-]{10,}"
    r"|xapp-[A-Za-z0-9-]{10,}"
    r"|eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}(?:\.[A-Za-z0-9_-]*)?)",
    re.DOTALL,
)
_BEARER = re.compile(rf"{_START}(Bearer|Basic)\s+[A-Za-z0-9._~+/-]{{12,}}=*", re.IGNORECASE)
_URL_LOGIN = re.compile(r"((?<![A-Za-z0-9+.-])[a-z][a-z0-9+.-]*://)[^\s/:@]*:[^\s/]+@", re.IGNORECASE)
# 名前の前の英数字は一致に含めない。含めると、長い英数字で文字数の2乗の時間がかかる。後ろの *+ も同じ理由
_NAMED = re.compile(
    r"((?:(?:(?:api|access|private)[\s_-]?key|secret|passw(?:or)?d|pwd|token|credential)[A-Za-z0-9_-]{0,400}+"
    r"|パスワード|暗証番号|(?:秘密|暗号|接続)鍵|API\s?キー|アクセス\s?キー|トークン)"
    r"\\?[\"'」]?\s*(?:(?:[:：=＝]|は)\s*|(?=[「『])))"
    # 引用符で囲んだ値は、空白を含めて閉じる引用符まで。それ以外は空白か閉じる引用符まで
    r"(「[!-~][^」\n]{3,}」|『[!-~][^』\n]{3,}』|\\\"[!-~][^\"\n]{3,}\\\"|\"[!-~][^\"\n]{3,}\"|'[!-~][^'\n]{3,}'(?![A-Za-z0-9])"
    r"|[「『\"']?(?:[!#-\[\]-~]|\\(?!\")|\"(?=[A-Za-z0-9])){4,})",
    re.IGNORECASE,
)
_OPEN, _CLOSE = "「『\"'\\", "」』\"'\\"
_ESCAPE = re.compile(r"(?:\x1b\[|\x9b)[0-?]*[ -/]*[@-~]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)")
# 空白に見えるが、空白として扱われない文字
_BLANK = re.compile("[\u115f\u1160\u2800\u3164\uffa0]")


def _mask_named(m: re.Match[str]) -> str:
    value = m[2].strip(_OPEN + _CLOSE)
    # 「使用トークン: 1,350」のような量は残す
    if re.search(r"token|トークン", m[1], re.IGNORECASE) and re.fullmatch(r"[\d,.]+", value):
        return m[0]
    head = m[2][:len(m[2]) - len(m[2].lstrip(_OPEN))]
    tail = m[2][len(m[2].rstrip(_CLOSE)):]
    return f"{m[1]}{head}{MASK}{tail}"


def redact(value: str, secrets: tuple[str, ...] = ()) -> str:
    """文字列中の認証情報らしい部分を置き換える。secrets は値が分かっている鍵と、伏せる語（Term）。"""
    value = mask(value, [s for s in secrets if isinstance(s, Term)])
    for secret in secrets:
        if len(secret) >= 6 and not isinstance(secret, Term):
            value = value.replace(secret, MASK)
    value = _WHOLE.sub(MASK, value)
    value = _BEARER.sub(lambda m: f"{m[1]} {MASK}", value)
    value = _URL_LOGIN.sub(lambda m: f"{m[1]}{MASK}@", value)
    return _NAMED.sub(_mask_named, value)


def redact_deep(value: Any, secrets: tuple[str, ...] = ()) -> Any:
    """入れ子のデータ中の文字列をすべて伏せた写しを返す。項目名も対象にする。"""
    if isinstance(value, str):
        return redact(value, secrets)
    if isinstance(value, dict):
        out: dict[Any, Any] = {}
        for k, v in value.items():
            name = unique(redact(k, secrets), out) if isinstance(k, str) else k
            out[name] = redact_deep(v, secrets)
        return out
    if isinstance(value, (list, tuple)):
        return [redact_deep(v, secrets) for v in value]
    return value


def unique(name: str, used: Any) -> str:
    """伏せた結果、別のものと同じ名前になったときに番号を付ける。"""
    if name not in used:
        return name
    n = 2
    while f"{name}（{n}）" in used:
        n += 1
    return f"{name}（{n}）"


def strip_controls(value: str) -> str:
    """端末の制御、文字の向きの変更、見えない文字を除く。改行は残す。"""
    value = _BLANK.sub(" ", _ESCAPE.sub("", value))
    value = re.sub("\r\n?|[\x0b\x0c\x85\u2028\u2029]", "\n", value).replace("\t", " ")
    return "".join(c for c in value if c == "\n" or unicodedata.category(c) not in ("Cc", "Cf", "Cs"))


def one_line(value: str) -> str:
    """1行の文にする。複数行に見せて、判定処理の表示を装えないようにする。"""
    return re.sub(r"\s+", " ", strip_controls(value)).strip()


def plain(value: str, secrets: tuple[str, ...] = ()) -> str:
    """AIの文を表示・保存する形にする。"""
    return redact(one_line(value), secrets)


def screen(value: str, secrets: tuple[str, ...] = ()) -> str:
    """画面に出す形にする。伏せ字は行ごとにかける。"""
    return "\n".join(redact(line, secrets) for line in strip_controls(redact(value, secrets)).split("\n"))
