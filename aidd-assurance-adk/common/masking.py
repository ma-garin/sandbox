"""利用者が指定する「伏せる語」と「送らない項目」。"""

from __future__ import annotations

import re
import unicodedata
from collections.abc import Iterable, Iterator, Mapping
from functools import lru_cache
from pathlib import Path
from typing import Any

MASK = "［伏せ字］"
TERMS_ENV = "PMO_MASK_TERMS"
FILE_ENV = "PMO_MASK_FILE"
EXCLUDE_ENV = "PMO_EXCLUDE"

# 送らない項目。値を集めて、文中に出てきた分も含めて伏せる
EXCLUDABLE = {
    "会社名": "発注元、協力会社、再委託先、所属の名前",
    "担当者": "作業者・審査者・承認者・要員の名前と識別子",
    "AIツール": "AIツールとモデルの名前",
    "案件名": "案件の名前",
    "要求本文": "要求の文章（番号は残す）",
}

# 所見データの項目名や重大度と重なる語を伏せると、出力の形が壊れる
_RESERVED = (
    "critical", "high", "medium", "low", "schema", "status", "findings", "brief", "severity", "title", "target", "evidence",
    "action", "owner", "question", "refs", "headline", "decisions", "unknowns", "options", "recommend", "decider",
    "projectid", "generatedby", "generatedat", "usage", "models", "report", "warnings", "excluded", "failures", "format", "state",
    "aidd-findings/1", "aidd-findings/2", "ok", "ng", "unknown", "na", "done", "partial", "aborted", "no-ai", "failed",
)
_HALF_MARKS = "\u3099\u309a\uff9e\uff9f"


class MaskError(ValueError):
    """伏せる語の指定の誤り。語そのものは文に入れない。"""


class Term(str):
    """伏せる語。値の分かっている鍵の一覧に混ぜても見分けられるようにする。"""

    __slots__ = ()


@lru_cache(maxsize=20_000)
def _fold(cluster: str) -> str:
    """1文字（濁点などを含む）の比べるための形。空白と見えない文字は空になる。"""
    folded = unicodedata.normalize("NFKC", unicodedata.normalize("NFKC", cluster).casefold())
    return "".join(c for c in folded if not c.isspace() and unicodedata.category(c) not in ("Cf", "Cc"))


def _normalize(text: str) -> tuple[str, list[int], list[int]]:
    """比べるための形と、その各文字の元の位置（始め、終わり）。空白と見えない文字は除く。"""
    out: list[str] = []
    starts: list[int] = []
    ends: list[int] = []
    i = 0
    while i < len(text):
        j = i + 1
        while j < len(text) and (text[j] in _HALF_MARKS or unicodedata.combining(text[j])):
            j += 1
        for c in _fold(text[i:j]):
            out.append(c)
            starts.append(i)
            ends.append(j)
        i = j
    return "".join(out), starts, ends


def normalize(text: str) -> str:
    return _normalize(text)[0]


def mask(text: str, terms: Iterable[str], label: str = MASK) -> str:
    """text の中の伏せる語を置き換える。全角半角、大文字小文字、空白の違いは同じ語とみなす。"""
    wanted = _wanted(tuple(terms))
    return _mask(text, wanted, label) if wanted and text else text


@lru_cache(maxsize=64)
def _wanted(terms: tuple[str, ...]) -> tuple[str, ...]:
    return tuple(sorted({normalize(t) for t in terms} - {""}))


@lru_cache(maxsize=8_192)
def _mask(text: str, wanted: tuple[str, ...], label: str) -> str:
    plain, starts, ends = _normalize(text)
    spans: list[tuple[int, int]] = []
    for term in wanted:
        at = plain.find(term)
        while at >= 0:
            spans.append((starts[at], ends[at + len(term) - 1]))
            at = plain.find(term, at + 1)
    if not spans:
        return text
    out: list[str] = []
    last = 0
    for start, end in _merge(spans):
        out += [text[last:start], label]
        last = end
    return "".join([*out, text[last:]])


def _merge(spans: list[tuple[int, int]]) -> list[tuple[int, int]]:
    merged: list[tuple[int, int]] = []
    for start, end in sorted(spans):
        if merged and start < merged[-1][1]:
            merged[-1] = (merged[-1][0], max(end, merged[-1][1]))
        else:
            merged.append((start, end))
    return merged


def contains(text: str, terms: Iterable[str]) -> bool:
    """伏せる語が残っているか。検査に使う。"""
    plain = normalize(text)
    return any(n and n in plain for n in (normalize(t) for t in terms))


def _checked(raw: Iterable[str], where: str) -> list[Term]:
    out: list[Term] = []
    for n, line in enumerate(raw, 1):
        term = line.strip()
        if not term:
            continue
        flat = normalize(term)
        if len(flat) < 2:
            raise MaskError(f"{where}の{n}番目の伏せる語が短すぎる。2文字以上にしてください。")
        if any(flat in word for word in _RESERVED) or flat in normalize(MASK):
            raise MaskError(f"{where}の{n}番目の語は伏せられない。出力の項目名か重大度と重なる。")
        out.append(Term(term))
    return out


def load_terms(env: Mapping[str, str], file: str | Path | Iterable[str | Path] | None = None) -> tuple[Term, ...]:
    """環境変数とすべてのファイルから伏せる語を読んで合わせる。ファイルを指定して読めないときは、伏せずに進まず誤りにする。"""
    found = _checked(re.split(r"[\n,、，]", env.get(TERMS_ENV, "")), f"環境変数 {TERMS_ENV} ")
    files = [file] if isinstance(file, (str, Path)) else list(file or ())
    for source in dict.fromkeys(str(s) for s in (env.get(FILE_ENV, "").strip(), *files) if s):
        try:
            lines = Path(source).expanduser().read_text(encoding="utf-8-sig").splitlines()
        except (OSError, UnicodeDecodeError) as e:
            raise MaskError("伏せる語のファイルを読めない。場所と、UTF-8 で保存したことを確かめてください。") from e
        found += _checked(("" if line.lstrip().startswith("#") else line for line in lines), "伏せる語のファイル")
    return tuple(dict.fromkeys(found))


def parse_exclude(raw: str) -> tuple[str, ...]:
    """送らない項目の指定を読む。知らない名前は誤りにする。"""
    names = [x.strip() for x in re.split(r"[\n,、，]", raw) if x.strip()]
    unknown = [x for x in names if x not in EXCLUDABLE]
    if unknown:
        raise MaskError(f"送らない項目の名前が違う: {'、'.join(unknown)}。使えるのは {'、'.join(EXCLUDABLE)}。")
    return tuple(dict.fromkeys(names))


def load_exclude(env: Mapping[str, str], given: Iterable[str] | None = None) -> tuple[str, ...]:
    """環境変数と、重ねて指定した引数のすべてを合わせる。後の指定で前の指定を消すと、除いたはずの項目を送ってしまう。"""
    return parse_exclude(",".join((env.get(EXCLUDE_ENV, ""), *(given or ()))))


# 送らない項目の値が入る欄。案件データのどの階層にあっても、欄の名前で集める。
# 階層ごとに書くと、欄が増えたときに漏れる。By で終わる欄（承認者、判断者など）はすべて人の欄とみなす
_KEYS = {
    "会社名": frozenset({"client", "company", "org", "subs", "approvedSubs", "allowedCompanies", "recipient"}),
    "担当者": frozenset({"author", "reviewer", "evaluator", "executor", "owner", "assignee", "user", "by", "allowedUsers", "attendees",
                      "recipient"}),
    "AIツール": frozenset({"tool", "tools", "model", "models", "allowedTools", "allowedModels", "modelVersion"}),
}
# 欄の名前だけでは決まらないもの。（親の欄、欄）で書く
_PLACES = {
    "会社名": frozenset({("vendors", "name")}),
    "担当者": frozenset({("people", "id")}),
    "案件名": frozenset({("project", "name")}),
    "要求本文": frozenset({("requirements", "text"), ("denyChoices", "text")}),
}
_AI_OUTPUT = frozenset({"aiFindings", "aiBrief", "aiReports"})  # 取り込んだAIの出力。人や会社の欄ではない
_STAND_IN = frozenset({"なし", "未定", "不明", "未入力", "未記入", "未確認", "空欄", "該当なし", "-", "ー", "—", "n/a", "tbd"})
_GENERIC = frozenset({"ai", "bot", "llm"})  # 伏せると指示文まで読めなくなる一般の語
_PRODUCT = re.compile(r"claude|gpt|gemini|copilot|codex|grok|deepseek|llama|mistral|perplexity", re.IGNORECASE)
MIN_SENTENCE = 6  # これより短い文は、ほかの文にも出る一般の語なので伏せない


def _fields(data: Any, parent: str = "", key: str = "") -> Iterator[tuple[str, str, Any]]:
    """（親の欄、欄、値）を順に返す。一覧の中の値と行は、その一覧の欄にあるものとして扱う。"""
    if isinstance(data, Mapping):
        for name, value in data.items():
            if name not in _AI_OUTPUT:
                yield from _fields(value, key, str(name))
    elif isinstance(data, (list, tuple)):
        for value in data:
            yield from _fields(value, parent, key)
    else:
        yield parent, key, data


def _matches(item: str, parent: str, key: str) -> bool:
    return (key in _KEYS.get(item, ()) or (parent, key) in _PLACES.get(item, ())
            or (item == "担当者" and len(key) > 2 and key.endswith("By")))


def _names_in(value: str) -> list[str]:
    """1つの欄に並べて書いた名前と、かっこの前の名前。文の中には、分けた形で出てくる。"""
    found: list[str] = []
    for part in re.split(r"[、,，;；\n]", value):
        found += [part.strip(), re.split(r"[（(]", part)[0].strip()]
    found += [x.strip() for x in re.split(r"[/／]", value) if len(normalize(x)) > 1]
    return [x for x in dict.fromkeys(found) if x and x != value and normalize(x) not in _GENERIC]


def _values(project: Mapping[str, Any], item: str) -> Iterator[str]:
    for parent, key, value in _fields(project):
        if isinstance(value, bool) or not isinstance(value, (str, int, float)):
            continue
        text = str(value).strip()
        if item == "AIツール" and _matches("担当者", parent, key) and _PRODUCT.search(normalize(text)):
            yield text  # 作成者などの欄に、AIの製品名を書いた場合
        if not _matches(item, parent, key) or (key == "modelVersion" and not re.search(r"[^\W\d_]{3}", text)):
            continue
        yield text
        if item == "要求本文":
            yield from (s for s in map(str.strip, re.split(r"[。\n]", text)) if len(s) >= MIN_SENTENCE)
        elif item != "案件名":
            yield from _names_in(text)


def excluded_terms(project: Mapping[str, Any], items: Iterable[str], keep: Iterable[str] = ()) -> tuple[Term, ...]:
    """送らない項目に当たる値。文中に出てきた分も伏せられるよう、語として返す。

    keep には役割名（元請PM など、判定処理が使う語）を渡す。担当者の欄に役割名が書いてあっても、個人は特定されない。
    1文字の値や出力の項目名と重なる値は伏せられない。除けないまま送らないよう、誤りにする。
    """
    chosen = set(items)
    kept = {normalize(k) for k in keep} | {normalize(w) for w in _STAND_IN}
    picked: set[str] = set()
    for name in EXCLUDABLE:
        for text in _values(project, name) if name in chosen else ():
            flat = normalize(text)
            if not flat or flat in kept:
                continue
            if len(flat) < 2 or any(flat in word for word in _RESERVED):
                raise MaskError(f"送らない項目「{name}」に、短すぎるか出力の項目名と重なる値があり、除けない。案件データの値を直してください。")
            picked.add(text)
    return tuple(Term(t) for t in sorted(picked, key=lambda t: (-len(t), t)))


def _quotes(text: str) -> Iterator[str]:
    """「…」の中身。入れ子なら、外側と内側の両方を返す。"""
    opened: list[int] = []
    for i, c in enumerate(text):
        if c == "「":
            opened.append(i + 1)
        elif c == "」" and opened:
            yield text[opened.pop():i]


_LISTED = re.compile(r"（([^（）]+・[^（）]+)）")
_LIMIT_VALUES = re.compile(r"\A(.+の[^の:]+): (?=.*＝)")


def quoted_terms(project: Mapping[str, Any], items: Iterable[str], findings: Iterable[Mapping[str, Any]]) -> tuple[Term, ...]:
    """要求本文を送らないとき、判定処理の所見が引用した要求の一部も集める。

    引用の形は3つある。「…」、許可と拒否の食い違いで並べた語（語・語）、数値の食い違い（対象の上限: 番号＝値）。
    """
    if "要求本文" not in set(items):
        return ()
    texts = [normalize(text) for text in _values(project, "要求本文")]

    def known(part: str) -> bool:
        flat = normalize(part)
        return bool(flat) and any(flat in t for t in texts)

    found: set[str] = set()
    for text in {v for f in findings for v in f.values() if isinstance(v, str)}:
        found |= {q for q in _quotes(text) if known(q)}
        found |= {x for x in _LISTED.findall(text) if all(known(w) for w in x.split("・"))}
        limit = _LIMIT_VALUES.match(text)
        if limit and known(limit[1].rsplit("の", 1)[0]):
            found |= {limit[1], *re.findall(r"＝[^、]+", text)}
    return tuple(Term(q) for q in sorted(found) if len(normalize(q)) >= 2)


def send_terms(project: Mapping[str, Any], items: Iterable[str], keep: Iterable[str], findings: Iterable[Mapping[str, Any]]) -> tuple[Term, ...]:
    """送信で伏せる語のすべて。両版ともこれを使う。"""
    chosen = tuple(items)
    return tuple(dict.fromkeys((*excluded_terms(project, chosen, keep), *quoted_terms(project, chosen, findings))))
