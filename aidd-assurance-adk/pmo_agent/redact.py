"""認証情報らしい文字列と制御文字を除く。送信、報告書、所見データ、画面の出力の前に使う。"""

from __future__ import annotations

import re
import unicodedata
from typing import Any

MASK = "［伏せ字］"

# Python の \b は日本語も単語の文字とみなし「鍵はsk-…」を見落とす。英数字だけを境界の判定に使う
# 改行の書き方（\\n）と端末の色指定の直後も境界とみなす
_EDGE = r"(?:(?<![A-Za-z0-9])|(?<=\\[nrt])|(?<=\x1b\[[0-9]m)|(?<=\x1b\[[0-9]{2}m))"
_TOKENS = re.compile(
    r"-----BEGIN [A-Z ]*PRIVATE KEY-----.*?(?:-----END [A-Z ]*PRIVATE KEY-----|\Z)"
    rf"|{_EDGE}[sr]k[-_][A-Za-z0-9_-]{{16,}}"
    rf"|{_EDGE}(?:AKIA|ASIA)[0-9A-Z]{{16}}"
    r"|AIza[0-9A-Za-z_-]{30,}"
    rf"|{_EDGE}AQ\.[0-9A-Za-z_-]{{20,}}"
    rf"|{_EDGE}ya29\.[0-9A-Za-z_.-]{{20,}}"
    rf"|{_EDGE}gh[pousr]_[A-Za-z0-9]{{30,}}"
    rf"|{_EDGE}github_pat_[A-Za-z0-9_]{{20,}}"
    rf"|{_EDGE}glpat-[A-Za-z0-9_-]{{16,}}"
    rf"|{_EDGE}npm_[A-Za-z0-9]{{30,}}"
    rf"|{_EDGE}xox[abeoprs]-[A-Za-z0-9-]{{10,}}"
    rf"|{_EDGE}eyJ[A-Za-z0-9_-]{{8,}}\.[A-Za-z0-9_-]{{8,}}\.[A-Za-z0-9_-]*",
    re.DOTALL,
)
_BEARER = re.compile(rf"{_EDGE}(Bearer|Basic)(\s+)[A-Za-z0-9._~+/=-]{{12,}}", re.IGNORECASE)
_URL_USER = re.compile(r"(?<=://)[^\s/@:]*:[^\s/@]+(?=@)")

_NAME = (r"pass(?:word|wd|phrase|code)|(?<![A-Za-z])pwd|secret|(?:api|access|private|secret)[\s_-]?key|token|credential")
_JP_NAME = r"パスワード|パスフレーズ|暗証番号|秘密鍵|認証キー|API\s?キー|アクセスキー|シークレット|トークン"
# *+ は後戻りを防ぐ。後戻りすると、長い英数字で文字数の2乗の時間がかかる
_LABEL = rf"(?:(?:{_NAME})[A-Za-z0-9_-]{{0,400}}+|{_JP_NAME})\\?[\"']?"
# 名前と is が続く「tokenis …」も対象にするため、直前が is の場合も認める
_IS = r"(?:is|(?<=is))\s"
# 引用符の中は、閉じる引用符まで伏せる
_QUOTED = re.compile(
    rf"({_LABEL}\s*(?:[:=：＝]|は|{_IS})\s*)(?:(\\\")(?:\\[^\"]|[^\"\\])+\\\"|(\")(?:\\.|[^\"\\])+\""
    r"|(')[^']+'(?![!-~])|(「)[^」]+」)",
    re.IGNORECASE)
_BRACKETED = re.compile(rf"((?:{_NAME}|{_JP_NAME})\s*)「([!-~][ -~]*)」", re.IGNORECASE)
_ASSIGNED = re.compile(
    rf"({_LABEL}\s*[:=：＝]\s*\\?[\"'「]?)((?:[!#-~]|\"(?![\s,:\]}}]|$)){{3,}})"
    rf"|({_LABEL}\s*(?:は|{_IS})\s*[\"'「]?)((?=[!-~]*[0-9])(?=[!-~]*[A-Za-z])[!#-~]{{4,}}|[!#-~]{{6,}})",
    re.IGNORECASE)
_SECRET_KEY = re.compile(rf"(?:^|[_-])(?:{_NAME})s?$", re.IGNORECASE)

_ESCAPES = re.compile(r"(?:\x1b\[|\x9b)[0-?]*[ -/]*[@-~]|(?:\x1b\]|\x9d)[^\x07\x1b\x9c]*(?:\x07|\x1b\\|\x9c)")


def _mask_quoted(m: re.Match[str]) -> str:
    opening = next(g for g in m.groups()[1:] if g)
    return f"{m[1]}{opening}{MASK}{'」' if opening == '「' else opening}"


def mask_text(text: str) -> str:
    """文字列の中の認証情報らしい部分を伏せる。2回かけても結果は変わらない。"""
    masked = _TOKENS.sub(MASK, text)
    masked = _BEARER.sub(lambda m: f"{m[1]}{m[2]}{MASK}", masked)
    masked = _URL_USER.sub(MASK, masked)
    masked = _QUOTED.sub(_mask_quoted, masked)
    masked = _BRACKETED.sub(lambda m: f"{m[1]}「{MASK}」", masked)
    return _ASSIGNED.sub(lambda m: f"{m[1] or m[3]}{MASK}", masked)


def mask_data(data: Any) -> Any:
    """入れ子の値をたどって伏せた複製を返す。元の値は変更しない。"""
    if isinstance(data, str):
        return mask_text(data)
    if isinstance(data, dict):
        return {
            mask_data(k): MASK if isinstance(k, str) and isinstance(v, str) and v and _SECRET_KEY.search(k)
            else mask_data(v)
            for k, v in data.items()
        }
    if isinstance(data, (list, tuple)):
        return [mask_data(v) for v in data]
    return data


def strip_controls(text: str) -> str:
    """改行とタブ以外の制御文字、端末の制御列、見えない書式文字を除く。"""
    return "".join(c for c in _ESCAPES.sub("", text)
                   if c in "\n\t" or unicodedata.category(c) not in ("Cc", "Cf", "Cs"))


def one_line(value: Any) -> str:
    """制御文字を除いて1行にし、認証情報を伏せる。"""
    text = _ESCAPES.sub("", mask_text(str("" if value is None else value)))
    return mask_text(" ".join(strip_controls(" ".join(text.split())).split()))
