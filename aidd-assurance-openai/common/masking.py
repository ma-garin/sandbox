"""利用者が指定する「伏せる語」と「送らない項目」。"""

from __future__ import annotations

import re
import unicodedata
from collections.abc import Callable, Iterable, Mapping
from functools import lru_cache
from pathlib import Path
from typing import Any

MASK = "［伏せ字］"
TERMS_ENV = "PMO_MASK_TERMS"
FILE_ENV = "PMO_MASK_FILE"
EXCLUDE_ENV = "PMO_EXCLUDE"

# 送らない項目。値を集めて、文中に出てきた分も含めて伏せる
EXCLUDABLE = {
    "会社名": "発注元、協力会社、再委託先の名前",
    "担当者": "作業者・審査者・要員の識別子",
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


def load_terms(env: Mapping[str, str], file: str | Path | None = None) -> tuple[Term, ...]:
    """環境変数とファイルの両方から伏せる語を読む。ファイルを指定して読めないときは、伏せずに進まず誤りにする。"""
    found = _checked(re.split(r"[\n,、，]", env.get(TERMS_ENV, "")), f"環境変数 {TERMS_ENV} ")
    for source in dict.fromkeys(str(s) for s in (env.get(FILE_ENV, "").strip(), file) if s):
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


def _rows(project: Mapping[str, Any], key: str) -> list[Mapping[str, Any]]:
    value = project.get(key)
    return [r for r in value if isinstance(r, Mapping)] if isinstance(value, list) else []


def _companies(p: Mapping[str, Any]) -> list[Any]:
    vendors = _rows(p, "vendors")
    contracts = [v["contract"] for v in vendors if isinstance(v.get("contract"), Mapping)]
    subs = [s for c in contracts for s in (c.get("approvedSubs") or []) if isinstance(c.get("approvedSubs"), list)]
    info = p.get("project") if isinstance(p.get("project"), Mapping) else {}
    return [(info or {}).get("client"), *(v.get("name") for v in vendors), *subs,
            *(r.get("company") for r in _rows(p, "aiRuns")), *(r.get("org") for r in _rows(p, "people"))]


def _people(p: Mapping[str, Any]) -> list[Any]:
    policy = p.get("aiPolicy") if isinstance(p.get("aiPolicy"), Mapping) else {}
    users = (policy or {}).get("allowedUsers")
    out: list[Any] = [*(r.get("id") for r in _rows(p, "people")), *(r.get("evaluator") for r in _rows(p, "people")),
                      *(r.get("user") for r in _rows(p, "aiRuns")), *(users if isinstance(users, list) else [])]
    for key in ("changes", "requirements", "requiredTests", "testResults", "exemptions", "designs", "defects", "risks", "issues"):
        for row in _rows(p, key):
            out += [row.get(k) for k in ("author", "reviewer", "controlApprovedBy", "approvedBy", "expectedBy", "executor", "owner")]
    return out


def _tools(p: Mapping[str, Any]) -> list[Any]:
    policy = p.get("aiPolicy") if isinstance(p.get("aiPolicy"), Mapping) else {}
    out: list[Any] = []
    for key in ("allowedTools", "allowedModels"):
        value = (policy or {}).get(key)
        out += value if isinstance(value, list) else []
    for vendor in _rows(p, "vendors"):
        contract = vendor.get("contract")
        tools = contract.get("tools") if isinstance(contract, Mapping) else None
        out += tools if isinstance(tools, list) else []
    return [*out, *(r.get(k) for r in _rows(p, "aiRuns") for k in ("tool", "model"))]


def excluded_terms(project: Mapping[str, Any], items: Iterable[str], keep: Iterable[str] = ()) -> tuple[Term, ...]:
    """送らない項目に当たる値。文中に出てきた分も伏せられるよう、語として返す。

    keep には役割名（元請PM など、判定処理が使う語）を渡す。担当者の欄に役割名が書いてあっても、個人は特定されない。
    1文字の値や出力の項目名と重なる値は伏せられない。除けないまま送らないよう、誤りにする。
    """
    info = project.get("project") if isinstance(project.get("project"), Mapping) else {}
    chosen = set(items)
    groups: dict[str, Callable[[], list[Any]]] = {
        "会社名": lambda: _companies(project), "担当者": lambda: _people(project), "AIツール": lambda: _tools(project),
        "案件名": lambda: [(info or {}).get("name")],
        "要求本文": lambda: [r.get("text") for r in _rows(project, "requirements")],
    }
    kept = {normalize(k) for k in keep}
    picked: set[str] = set()
    for name, collect in groups.items():
        if name not in chosen:
            continue
        for value in collect():
            text = str(value).strip() if isinstance(value, (str, int)) and not isinstance(value, bool) else ""
            flat = normalize(text)
            if not flat or flat in kept:
                continue
            if len(flat) < 2 or any(flat in word for word in _RESERVED):
                raise MaskError(f"送らない項目「{name}」に、短すぎるか出力の項目名と重なる値があり、除けない。案件データの値を直してください。")
            picked.add(text)
    return tuple(Term(t) for t in sorted(picked, key=lambda t: (-len(t), t)))


def quoted_terms(project: Mapping[str, Any], items: Iterable[str], findings: Iterable[Mapping[str, Any]]) -> tuple[Term, ...]:
    """要求本文を送らないとき、判定処理の所見が「…」で引用した要求の一部も集める。"""
    if "要求本文" not in set(items):
        return ()
    texts = [normalize(str(r.get("text") or "")) for r in _rows(project, "requirements")]
    quotes = {q for f in findings for v in f.values() if isinstance(v, str) for q in re.findall(r"「([^「」]{2,})」", v)}
    return tuple(Term(q) for q in sorted(quotes) if len(normalize(q)) >= 2 and any(normalize(q) in t for t in texts))
