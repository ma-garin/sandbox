"""判定処理。計算・照合・ゲート判定だけを行う純粋関数の集まり(通信・日時取得・保存をしない)。

ブラウザ版の src/engine.js の移植。戻り値のキーは同じ。
欠測は「不明」として返し、合格に数えない。入力は書き換えない。
"""

from __future__ import annotations

import json
import math
import re
import unicodedata
from collections.abc import Iterable
from typing import Any

from .jscompat import (
    UNDEF,
    WS,
    WS_CHARS,
    arr,
    ceil,
    cmp,
    div,
    either,
    floor,
    ge,
    get,
    gt,
    has,
    includes,
    join,
    key_of_value,
    locale,
    lt,
    maximum,
    nullish,
    num,
    number,
    objs,
    plus,
    public,
    same,
    sign,
    sort_by,
    text,
    truthy,
    uniq,
)

Dict = dict[str, Any]

SEV = ["Critical", "High", "Medium", "Low"]
ROLE = {
    "sponsor": "事業責任者・スポンサー", "po": "発注者の業務責任者・プロダクトオーナー", "pm": "元請PM", "pmo": "PMO",
    "gov": "AI利用承認者・統制部門", "legal": "法務・知財・調達", "ba": "業務分析・要求管理担当", "arch": "アーキテクト・技術責任者",
    "infra": "AI基盤・開発環境担当", "dev": "開発担当", "qa": "QA責任者・第三者検証担当", "sec": "セキュリティ・個人情報保護担当",
    "ops": "運用・信頼性担当", "vendor": "協力会社責任者",
}


# ---- 小道具 ----
def round_(x: Any, d: int = 1) -> float:
    k = 10**d
    return div(floor(number(x) * k + 0.5 + 1e-9), k)


def pct(a: Any, b: Any, d: int = 1) -> float | None:
    return round_(div(number(a), number(b)) * 100, d) if gt(b, 0) else None


def total(a: Iterable[Any]) -> float:
    s: float = 0
    for x in a:
        n = number(x)
        s += 0 if math.isnan(n) else n
    return s


def _numeric_sort(a: list[Any]) -> list[Any]:
    return sort_by(a, lambda x, y: sign(number(x) - number(y)))


def median(a: list[Any]) -> Any:
    if not a:
        return None
    s = _numeric_sort(a)
    m = len(s) >> 1
    return s[m] if len(s) % 2 else div(number(plus(s[m - 1], s[m])), 2)


def p90(a: list[Any]) -> Any:
    return _numeric_sort(a)[math.ceil(len(a) * 0.9 - 1e-9) - 1] if a else None


_ISO_DATE = re.compile(r"(\d{4}|[+-]\d{6})(?:-(\d\d)(?:-(\d\d))?)?", re.ASCII)
_MAX_DAYS = 100_000_000  # JavaScript の日付で扱える範囲(1970-01-01 からの日数)


def _days_from_civil(y: int, m: int, d: int) -> int:
    """1970-01-01 からの日数。西暦10000年以降も扱う(標準の date は扱えない)。"""
    y -= m <= 2
    era, yoe = divmod(y, 400)
    doy = (153 * ((m + 9) % 12) + 2) // 5 + d - 1
    return era * 146097 + yoe * 365 + yoe // 4 - yoe // 100 + doy - 719468


def _civil_from_days(z: int) -> tuple[int, int, int]:
    era, doe = divmod(z + 719468, 146097)
    yoe = (doe - doe // 1460 + doe // 36524 - doe // 146096) // 365
    doy = doe - (365 * yoe + yoe // 4 - yoe // 100)
    mp = (5 * doy + 2) // 153
    m = mp + 3 if mp < 10 else mp - 9
    return yoe + era * 400 + (m <= 2), m, doy - (153 * mp + 2) // 5 + 1


def _to_days(iso: Any) -> int | None:
    m = _ISO_DATE.fullmatch(text(iso))
    if not m:
        return None
    y, month, day = int(m[1]), int(m[2] or 1), int(m[3] or 1)
    if not (1 <= month <= 12 and 1 <= day <= 31):
        return None
    days = _days_from_civil(y, month, 1) + day - 1
    return days if abs(days) <= _MAX_DAYS else None


def add_days(iso: Any, n: float) -> str:
    days = _to_days(iso)
    if days is None or not math.isfinite(n) or abs(days + int(n)) > _MAX_DAYS:
        return ""
    # 6月31日のような実在しない日付は翌月へ繰り上がるので、読めない日付として扱う
    y, m, d = _civil_from_days(days)
    if iso != f"{y:04d}-{m:02d}-{d:02d}":
        return ""
    y, m, d = _civil_from_days(days + int(n))
    return f"{y:04d}-{m:02d}-{d:02d}" if 0 <= y <= 9999 else ""


def _days_between(a: Any, b: Any) -> float:
    x, y = _to_days(a), _to_days(b)
    return math.nan if x is None or y is None else y - x


def _list(a: list[Any], n: int = 8) -> str:
    return f"{join(a[:n], '、')} ほか{len(a) - n}件" if len(a) > n else join(a, "、")


def _finding(feature: str, rule_id: str, severity: Any, title: str, target: Any, evidence: str,
             action: str, owner: Any, section: Any, **extra: Any) -> Dict:
    return {"feature": feature, "ruleId": rule_id, "severity": severity, "title": title,
            "target": text(nullish(target, "")), "evidence": evidence, "action": action,
            "owner": owner, "section": section, "status": "確定", **extra}


class _Findings(list[Dict]):
    def __init__(self, feature: str) -> None:
        super().__init__()
        self.feature = feature

    def add(self, rule_id: str, severity: Any, title: str, target: Any, evidence: str,
            action: str, owner: Any, section: Any, **extra: Any) -> None:
        self.append(_finding(self.feature, rule_id, severity, title, target, evidence,
                             action, owner, section, **extra))


def finding_key(f: Dict) -> str:
    # 要求と設計に同じ番号が付いていても、処理状況を混同しない
    design = "|設計" if get(f, "feature") == "設計レビュー" else ""
    return f"{text(get(f, 'ruleId'))}|{text(get(f, 'target'))}{design}"


def _severity_rank(severity: Any) -> int:
    return SEV.index(severity) if severity in SEV else -1


def _compare_findings(x: Dict, y: Dict) -> int:
    return (sign(_severity_rank(get(x, "severity")) - _severity_rank(get(y, "severity")))
            or cmp(get(x, "ruleId"), get(y, "ruleId")) or cmp(get(x, "target"), get(y, "target")))


def sort_findings(a: Iterable[Dict]) -> list[Dict]:
    return sort_by(a, _compare_findings)


def count_severity(a: Iterable[Dict]) -> dict[str, int]:
    items = list(a)
    return {s: sum(1 for f in items if get(f, "severity") == s) for s in SEV}


def _has_rule(findings: Iterable[Dict], rule_id: str) -> bool:
    return any(get(f, "ruleId") == rule_id for f in findings)


def _serious(f: Dict) -> bool:
    return get(f, "severity") in ("Critical", "High")


def _not_minor(f: Dict) -> bool:
    """重大度が空欄か読めない指摘を、軽いものとして外さない"""
    return get(f, "severity") not in ("Medium", "Low")


# ---- 標本・率の計算 ----
def _wilson_raw(success: Any, n: Any, z: float = 1.96) -> Dict:
    s, m = number(success), number(n)
    p = div(s, m)
    d = 1 + div(z * z, m)
    c = p + div(z * z, 2 * m)
    radicand = div(p * (1 - p), m) + div(z * z, 4 * m * m)
    h = z * (math.sqrt(radicand) if radicand >= 0 else math.nan)
    return {"low": div(c - h, d) * 100, "high": div(c + h, d) * 100}


def _wilson(success: Any, n: Any, z: float = 1.96) -> Any:
    if not gt(n, 0):
        return None
    w = _wilson_raw(success, n, z)
    return {"low": round_(w["low"], 2), "high": round_(w["high"], 2)}


@public
def wilson(success: Any, n: Any, z: float = 1.96) -> Any:
    return _wilson(success, n, z)


def _log(x: float) -> float:
    return math.log(x) if x > 0 else -math.inf if x == 0 else math.nan


def _zero_failure_runs(max_fail_rate: Any, confidence: float = 0.95) -> float:
    return ceil(div(_log(1 - number(confidence)), _log(1 - number(max_fail_rate))) - 1e-9)


@public
def zero_failure_runs(max_fail_rate: Any, confidence: float = 0.95) -> Any:
    return _zero_failure_runs(max_fail_rate, confidence)


@public
def bound_rate(passed: Any, fail: Any, unknown: Any) -> Dict:
    n = plus(plus(passed, fail), unknown)
    return {"low": pct(passed, n), "high": pct(plus(passed, unknown), n),
            "excludingUnknown": pct(passed, plus(passed, fail))}


@public
def intake_limit(capacity_hours: Any, hours_per_item: Any, backlog: Any, weeks: Any) -> Any:
    """投入上限。週の処理可能数から、滞留を期限内に解消する分を引く。"""
    if not gt(hours_per_item, 0) or not gt(weeks, 0):
        return None
    capacity = floor(div(number(capacity_hours), number(hours_per_item)) + 1e-9)
    rest = floor(capacity - div(number(backlog), number(weeks)) + 1e-9)
    return {"capacity": capacity, "limit": maximum(0, rest)}


@public
def remaining_budget(limit: Any, spent: Any, reservations: Any, end_reserve: Any) -> Any:
    """反復作業に追加で使える額(確定・予約・終了用の確保を引く)。"""
    return number(limit) - number(spent) - total(arr(reservations)) - number(end_reserve)


# ---- 人と権限 ----
def _trim(v: Any) -> str:
    return text(v).strip(WS_CHARS)


def _same_text(a: Any, b: Any) -> bool:
    """名前やIDを、前後の空白を除いた文字列で比べる。どちらかが空欄なら一致としない。"""
    return has(a) and has(b) and _trim(a) == _trim(b)


def _same_person(a: Any, b: Any) -> bool:
    """作成者と審査者が別人かを見るときは、全角や大文字の違いだけなら同じ人とみなす。"""
    return has(a) and has(b) and _fold(a) == _fold(b)


def _names_id(sentence: Any, target: Any) -> bool:
    """文の中に番号がそのまま書かれているか。K1 は「K10」や「AK1」には一致しない。"""
    key = _trim(target)
    return bool(key) and re.search(rf"(?<![A-Za-z0-9_-]){re.escape(key)}(?![A-Za-z0-9_-])", text(sentence)) is not None


ROLE_ID = {"R01": ROLE["sponsor"], "R02": ROLE["po"], "R03": ROLE["pm"], "R04": ROLE["pmo"], "R05": ROLE["gov"],
           "R06": ROLE["legal"], "R07": ROLE["ba"], "R08": ROLE["arch"], "R09": ROLE["infra"], "R10": ROLE["dev"],
           "R11": ROLE["qa"], "R12": ROLE["sec"], "R13": ROLE["ops"], "R14": ROLE["vendor"]}
AUTHORITY = {"control": ["R11", "R05"], "residual": ["R01", "R02", "R03"], "ship": ["R01", "R03"], "exempt": ["R11"],
             "baseline": ["R11"], "ai": ["R05"]}
# 製品の名前だけ、または製品の名前と版（「Claude」「GPT-5」「GitHub Copilot」）もAIとする。「Claude Martin」は人の名前として残す
_AI_NAME = re.compile(
    r"\A(ai|bot|llm)\Z|\A(ai|bot|llm)[-_ ]|[-_ ](ai|bot|llm|agent)\Z|エージェント|ボット"
    r"|\A(github |openai |google |microsoft )?(claude|chatgpt|gpt|gemini|copilot|codex|grok|deepseek|llama|mistral|perplexity)"
    r"([-_ ]?([0-9.]|code|cli|api|chat|opus|sonnet|haiku|pro|flash|mini|turbo|ultra).*)?\Z", re.ASCII | re.IGNORECASE)


@public
def is_ai_name(p: Dict, who: Any) -> bool:
    w = _trim(nullish(who, ""))
    if not w:
        return False
    policy = get(p, "aiPolicy")
    names = [*arr(get(policy, "allowedTools")), *arr(get(policy, "allowedModels")),
             *(x for r in objs(get(p, "aiRuns")) for x in (get(r, "tool"), get(r, "model")))]
    return any(_same_person(x, w) for x in names) or bool(_AI_NAME.search(_fold(w)))


def _authors_of(p: Dict) -> list[Any]:
    return uniq(x for x in (_trim(nullish(get(c, "author"), "")) for c in objs(get(p, "changes"))) if has(x))


@public
def authority(p: Dict, who: Any, kind: str, authors: list[Any] | None = None) -> Dict:
    """承認者に権限があるか。作成者・AI・権限外は ng、確かめられなければ unknown。"""
    authors = _authors_of(p) if authors is None else authors
    w = _trim(nullish(who, ""))
    allowed = AUTHORITY[kind]
    if not w:
        return {"state": "unknown", "why": "承認者が空欄"}
    if is_ai_name(p, w):
        return {"state": "ng", "why": f"{w}はAIの名前"}
    if any(_same_person(a, w) for a in authors):
        return {"state": "ng", "why": f"{w}は変更の作成者"}
    person = next((x for x in objs(get(p, "people")) if _same_text(get(x, "id"), w)), None)
    if person is not None:
        if any(includes(allowed, r) for r in arr(get(person, "assigned"))):
            return {"state": "ok", "why": ""}
        return {"state": "ng", "why": f"{w}に承認の権限がある役割の割当てがない"}
    m = [rid for rid, name in ROLE_ID.items()
         if name == w or (len(_units(w)) >= 2 and any(w in x for x in name.split("・")))]
    if not m:
        return {"state": "unknown", "why": f"{w}の役割を要員表で確かめられない"}
    if all(r in allowed for r in m):
        return {"state": "ok", "why": ""}
    if any(r in allowed for r in m):
        return {"state": "unknown", "why": f"{w}がどの役割か決められない"}
    return {"state": "ng", "why": f"{w}には承認の権限がない"}


def _head(v: Any) -> str:
    """JavaScript の `String(v).slice(0, 10)`(日付の部分)。"""
    return _units(text(v))[:10]


def _valid_date(v: Any) -> bool:
    s = text(nullish(v, ""))
    return bool(re.match(r"\d{4}-\d{2}-\d{2}", s, re.ASCII)) and add_days(s[:10], 0) != ""


def _past(due: Any, as_of: Any) -> bool | None:
    """期限を過ぎたか。どちらかの日付が空欄か読めなければ None（分からない）を返す。"""
    return text(due)[:10] < text(as_of)[:10] if _valid_date(due) and _valid_date(as_of) else None


def _no_compare(due: Any, as_of: Any) -> str:
    if _valid_date(as_of):
        return f"期限「{text(due)}」を日付として読めない"
    return f"基準日が{f'「{text(as_of)}」で読めず' if has(as_of) else '空欄で'}、期限 {text(due)} を過ぎたか分からない"


def _fold(v: Any) -> str:
    """全角・大文字・前後の空白だけが違う表記をそろえる。同じものとは決めず、確かめる対象にする。"""
    return _trim(unicodedata.normalize("NFKC", text(nullish(v, "")))).lower()


def _alike(a: Any, b: Any) -> bool:
    return not same(a, b) and _fold(a) == _fold(b)


# ---- 指摘の処理 ----
# ---- 空欄の代わりの書き方 ----
# 「-」「未定」などは、承認者・審査者・記録の所在の欄では空欄と同じ。人の欄に書かれた日付も、人の名前とは読まない
_STAND_IN = re.compile(r"(?:[-‐–—―ー_.*・?]+|未|未定|未承認|未記入|未入力|未設定|未確認|未実施|不明|なし|無し|無|n/?a|tbd|none|null)", re.I)
# 「要確認」「承認待ち」は、名前・理由・版・識別値の欄では空欄と同じ。「○」「済」「対象外」は、人の欄では名前ではない
# (姓の Ng は名前として残す)
_PENDING = re.compile(r"(?:要(?:確認|検討|調整|承認|記入|入力|設定)|(?:確認|検討|調整|承認|申請|作成|対応|依頼|選定|照会|問い?合わせ)(?:中|待ち)|差し?戻し|保留中?|"
                      r"別途(?:連絡|確認|記入)?|後日(?:連絡|確認|記入)?)")
_MARK = re.compile(r"(?:[×✕✖✗✘○〇◯◎△▲●レ✓✔✅☑]|済み?|承認(?:済み?)?|不承認|却下|対象外|該当なし|非該当|[oO][kK]|NG|ng|有り?|あり|不?可|否|はい|いいえ|"
                   r"[yY]es|YES|[nN]o|NO|[tT]rue|TRUE|[fF]alse|FALSE)")
_DATE_LIKE = re.compile(rf"(?:[0-9]{{4}}[{WS}]*[-/.年][{WS}]*[0-9]{{1,2}}|(?:令和|平成)[{WS}]*(?:[0-9]{{1,2}}|元)[{WS}]*[-/.年]"
                        r"|[rh][0-9]{1,2}[./][0-9])", re.I)
_TOP_LEVEL = 3
_PEOPLE: dict[str, tuple[tuple[str, ...], tuple[str, ...]]] = {
    "requirements": (("approvedBy",), ()), "requiredTests": (("expectedBy",), ()), "designs": (("approvedBy",), ("version", "reqVersion")),
    "changes": (("author", "reviewer", "controlApprovedBy"), ()), "exemptions": (("approvedBy",), ("reason",)),
    "people": (("evaluator",), ()), "risks": (("owner", "verifiedBy"), ()), "issues": (("owner",), ()),
    "defects": (("closedBy",), ("closeReason",)),
}


def _written(v: Any, person: bool, free: bool | None = None) -> Any:
    """空欄の代わりの語なら空文字を返す。free は、名前・理由・版・識別値のように自由に書く欄(人の欄を含む)。"""
    if not isinstance(v, str):
        return v
    free = person if free is None else free
    x = unicodedata.normalize("NFKC", v).strip(WS_CHARS)
    blank = (_STAND_IN.fullmatch(x) or (free and _PENDING.fullmatch(x))
             or (person and (_DATE_LIKE.match(x) or _MARK.fullmatch(x))))
    return "" if blank else v


def _tidy_row(x: Any, people: Iterable[str], texts: Iterable[str] = ()) -> Any:
    if not isinstance(x, dict):
        return x
    return {**x, **{k: _written(x[k], True) for k in people if k in x}, **{k: _written(x[k], False) for k in texts if k in x}}


def _tidy_levels(x: Any) -> Any:
    """段階は0(未評価)から3まで。範囲の外の数値は読めない段階とする。"""
    levels = get(x, "levels")
    if not isinstance(levels, dict):
        return x
    return {**x, "levels": {k: v if isinstance(v, bool) or not isinstance(v, (int, float)) or 0 <= v <= _TOP_LEVEL else None
                            for k, v in levels.items()}}


def _noted(x: Any, key: str) -> Any:
    """出典と記録の所在の欄。「×」「済」「対象外」だけでは、どの記録かが分からないので空欄にする。"""
    v = get(x, key)
    return {**x, key: ""} if isinstance(v, str) and _MARK.fullmatch(unicodedata.normalize("NFKC", v).strip(WS_CHARS)) else x


def _yes_no(x: Any, keys: tuple[str, ...]) -> Any:
    """はい・いいえに読めない値を空欄に直す。残すと、比べられないまま「違いなし」になる。"""
    if not isinstance(x, dict):
        return x
    return {**x, **{k: None for k in keys if k in x and not isinstance(x[k], bool)}}


def _tidy_vendor(v: Any) -> Any:
    if not isinstance(v, dict):
        return v
    out = dict(v)
    for part, keys in (("contract", ("aiAllowed", "training", "logs", "deletion")),
                       ("actual", ("training", "logs", "deletion")), ("declared", ("aiUsed",))):
        if part in v:
            out[part] = _yes_no(v[part], keys)
    sub = get(v.get("contract"), "subcontract")
    if isinstance(v.get("contract"), dict) and "subcontract" in v["contract"] and not (isinstance(sub, str) and sub.strip(WS_CHARS) == "要承認"):
        out["contract"] = {**out["contract"], "subcontract": _written(sub, False, True) if isinstance(sub, str) else ""}
    if isinstance(v.get("deliverables"), list):
        out["deliverables"] = [_yes_no(d, ("hasRequirementMap", "hasBuildInfo", "hasExecutionLog")) for d in v["deliverables"]]
    return out


_NONE_SURVIVED = re.compile(r"(?:0|なし|無し|[-‐–—―ー]+)")


def _survived_list(v: Any) -> list[Any]:
    """重要な誤りの未検出が一覧でなく1つの値で書かれていたら、1件の未検出とみなす。「なし」「0」は0件。"""
    if isinstance(v, list):
        return v
    return [] if not has(v) or _NONE_SURVIVED.fullmatch(_trim(v)) else [v]


# 番号・版・識別値が数値で入っていても、文字列の同じ番号と結び付くようにする
_CODE_KEY = re.compile(r"\A(?:id|version)\Z|(?:Id|Ids|Version|Hash)\Z")
# 選択肢の値の na（対象外）と none（なし）は残す。自由に書く欄では空欄とみなす
_FREE_KEY = re.compile(r"(?:Hash|Ref|By|At|Reason|Version|Until|Due)\Z|\A(?:id|version|text|note|reason|user|owner|evaluator|author|reviewer"
                       r"|title|due|tool|model)\Z")


# 「はい」だと条件が厳しくなる項目。空欄と「-」は未記入のまま残し、「いいえ」と読める語は「いいえ」、「不明」などほかの語は「はい」とする
_STRICT_KEY = ("trainee", "controlChange", "aiUsed", "escaped")
_NOT_SO = re.compile(r"(?:なし|無し|無|いいえ|false|no|×|✕|対象外|該当なし|非該当|該当しない)", re.I)
_NO_ENTRY = re.compile(r"(?:[-‐–—―ー]+|n/?a|none|null)?", re.I)


def _strict(v: str) -> bool | str:
    x = unicodedata.normalize("NFKC", v).strip(WS_CHARS)
    return "" if _NO_ENTRY.fullmatch(x) else _NOT_SO.fullmatch(x) is None


def _not_text(x: Any, key: str) -> bool:
    """名前・理由・出典などの欄にある真偽値・0・配列は、書かれた記録ではない。"""
    if not _FREE_KEY.search(key):
        return False
    return isinstance(x, (bool, list, dict)) or (isinstance(x, (int, float)) and x == 0 and not _CODE_KEY.search(key))


def _plain(x: Any, key: str = "", up: str = "") -> Any:
    if _not_text(x, key):
        return ""
    if isinstance(x, str):
        if key in _STRICT_KEY and up != "declared":
            return _strict(x)
        free = _FREE_KEY.search(key) is not None
        return x if x in ("na", "none") and not free else _written(x, False, free)
    if isinstance(x, (int, float)) and not isinstance(x, bool):
        return text(x) if _CODE_KEY.search(key) else x
    if isinstance(x, list):
        return [_plain(v, key) for v in x]
    return {k: _plain(v, k, key) for k, v in x.items()} if isinstance(x, dict) else x


@public
def tidy(raw: Dict) -> Dict:
    """空欄の代わりに書かれた記号や語と、はい・いいえに読めない値を空欄に直した案件を返す。元の案件は変えない。"""
    p: Dict = _plain(raw)
    out = dict(p)
    for k, (who, texts) in _PEOPLE.items():
        if isinstance(p.get(k), list):
            out[k] = [_tidy_row(x, who, texts) for x in p[k]]
    if isinstance(out.get("people"), list):
        out["people"] = [_tidy_levels(x) for x in out["people"]]
    if isinstance(out.get("requirements"), list):
        out["requirements"] = [_noted(x, "text") for x in out["requirements"]]
    if isinstance(out.get("requiredTests"), list):
        out["requiredTests"] = [_noted(x, "basisRef") for x in out["requiredTests"]]
    for k in ("requiredBaseline", "aiPolicy"):
        out.update({k: _tidy_row(p[k], ("approvedBy",))} if k in p else {})
    if isinstance(p.get("gates"), dict):
        out["gates"] = {k: _noted(x, "note") for k, x in p["gates"].items()}
    release = p.get("release")
    if isinstance(release, dict) and isinstance(release.get("residualRisks"), list):
        out["release"] = {**release, "residualRisks": [_tidy_row(_noted(x, "title"), ("acceptedBy",), ("title",))
                                                      for x in release["residualRisks"]]}
    if isinstance(p.get("vendors"), list):
        out["vendors"] = [_tidy_vendor(v) for v in p["vendors"]]
    if isinstance(p.get("aiRuns"), list):
        out["aiRuns"] = [_tidy_row(_noted(_yes_no(x, ("blocked",)), "model"), ("user",)) for x in p["aiRuns"]]
    # 「不明」と書かれた未検出は0件にしないよう、直す前の値で読む
    left = get(raw.get("mutation"), "criticalSurvived")
    if has(left):
        out["mutation"] = {**p["mutation"], "criticalSurvived": _survived_list(left)}
    return _fill_blanks(out)


# 番号・名前・版などの項目が欠けていても、所見や表に「undefined」が出ないよう、空欄として読む
_BLANKS: dict[str, tuple[str, ...]] = {
    "requirements": ("id", "text", "version", "approvedBy"),
    "designs": ("id", "title", "text", "version", "approvedBy", "reqVersion"),
    "changes": ("id", "title", "author", "reviewer", "reviewedVersion"), "requiredTests": ("testId", "title", "reqId"),
    "testResults": ("runId", "testId", "version", "status"), "exemptions": ("testId", "reason", "approvedBy", "version"),
    "repeats": ("caseId",), "defects": ("id", "title", "severity", "status"),
    "aiRuns": ("id", "company", "user", "tool", "model", "op", "dest", "dataClass", "changeId"),
    "controlTests": ("id", "title", "kind", "outcome"), "vendors": ("id", "name"), "people": ("id", "name"),
    "roleNeeds": ("role",), "risks": ("id", "title", "state", "deadline"), "issues": ("id", "title", "due", "status"),
    "samples": ("id", "title"), "capacityTypes": ("name",), "scheduleTypes": ("name",), "wbs": ("id", "title"),
    "testSlots": ("id",), "sourceFindings": ("feature", "ruleId", "severity", "title", "target", "evidence", "action", "owner",
                                        "status"),
    "aiFindings": ("feature", "ruleId", "severity", "title", "target", "evidence", "action", "owner"),
}


def _blank_row(x: Any, keys: Iterable[str]) -> Any:
    # 値のない行は、すべての項目が空欄の行として読む。読み飛ばすと、件数から消えて良い側へ倒れる
    x = {} if x is None or x is UNDEF else x
    return {**x, **{k: "" for k in keys if x.get(k) is None or x[k] is UNDEF}} if isinstance(x, dict) else x


def _fill_blanks(p: Dict) -> Dict:
    out = {**p, **{k: [_blank_row(x, keys) for x in p[k]] for k, keys in _BLANKS.items() if isinstance(p.get(k), list)}}
    if isinstance(out.get("vendors"), list):
        out["vendors"] = [{**v, "deliverables": [_blank_row(d, ("id", "version", "testReportVersion")) for d in v["deliverables"]]}
                          if isinstance(v, dict) and isinstance(v.get("deliverables"), list) else v for v in out["vendors"]]
    release = out.get("release")
    if isinstance(release, dict) and isinstance(release.get("residualRisks"), list):
        out["release"] = {**release, "residualRisks": [_blank_row(x, ("id", "title")) for x in release["residualRisks"]]}
    frozen = out.get("requiredBaseline")
    if isinstance(frozen, dict) and isinstance(frozen.get("items"), list):
        out["requiredBaseline"] = {**frozen, "items": [_blank_row(x, ("testId",)) for x in frozen["items"]]}
    metrics = out.get("metrics")
    if isinstance(metrics, dict) and isinstance(metrics.get("queue"), list):
        out["metrics"] = {**metrics, "queue": [_blank_row(x, ("label",)) for x in metrics["queue"]]}
    return out


# ---- 判定のしきい値 ----
# 既定値は data/catalog.json の thresholds。カタログを渡さずに関数を直接呼んだときだけ、この表を使う
_LIMITS: Dict = {
    "progressWarn": 90, "progressHigh": 70, "queueTimes": 2, "queueAdd": 5, "verifyRise": 1.1, "reworkRise": 5,
    "reworkRiseHigh": 10, "escapedRise": 5, "escapedRiseHigh": 10, "waitTimes": 1.5, "waitTimesHigh": 3, "trendRework": 5,
    "trendReworkHigh": 10, "trendVerify": 1.2, "trendVerifyHigh": 1.5, "delayHigh": 14, "unacceptedRate": 20, "unacceptedMin": 5,
    "budgetOverHigh": 10, "riskDays": 7, "hotspotCount": 3, "hotspotRate": 50, "fewChanges": 5,
}


@public
def thresholds_of(p: Dict, cat: Dict | None = None) -> Dict:
    """案件ごとのしきい値。変更者・日付・理由がそろわない変更は使わず、既定値で判定する。"""
    own = get(p, "thresholds")
    values = dict(_LIMITS)
    F = _Findings("しきい値")
    rows = []
    for d in arr(get(cat, "thresholds")):
        x, base = get(own, d["id"]), d["value"]
        out = {"id": d["id"], "area": d["area"], "rule": d["rule"], "label": d["label"], "unit": d["unit"], "base": base,
               "value": base, "wanted": None, "changed": False, "accepted": False, "why": "", "by": "", "at": "", "reason": ""}
        values[d["id"]] = base
        rows.append(out)
        if not isinstance(x, dict) or not any(has(get(x, k)) for k in ("value", "by", "at", "reason")):
            continue
        raw, by = get(x, "value"), _written(get(x, "by"), True)
        v = num(raw)
        why = [w for w in (
            "値が空欄" if not has(raw) else "値を数として読めない" if v is None or isinstance(raw, bool)
            else f"値が範囲（{text(d['min'])}〜{text(d['max'])}）の外" if v < d["min"] or v > d["max"] else "",
            "変更者が空欄" if not has(by) else "変更者がAIの名前" if is_ai_name(p, by) else "",
            "" if _valid_date(get(x, "at")) else "変更日が空欄か読めない",
            "" if has(_written(get(x, "reason"), False, True)) else "理由が空欄") if w]
        shown = "読めない値" if isinstance(raw, (dict, list)) else _or_blank(raw, "空欄")
        if why:
            F.add("TH-01", "Medium", "しきい値の変更に記録の不足があり、既定値で判定した", d["id"],
                  f"{d['label']}: 指定 {text(shown)}、既定値 {text(base)}{d['unit']}。{'、'.join(why)}",
                  "変更者・日付・理由をそろえるか、変更を取り消す。", ROLE["qa"], "A1", status="不明")
        else:
            values[d["id"]] = v
        out.update(value=values[d["id"]], wanted=shown, changed=True, accepted=not why, why="、".join(why),
                   by=_or_blank(get(x, "by")), at=_or_blank(get(x, "at")), reason=_or_blank(get(x, "reason")))
    return {"values": values, "rows": rows, "changed": [x for x in rows if x["changed"]], "findings": F}


# ---- 空の一覧と「該当なし」 ----
# 空の一覧は「ない」とも「まだ調べていない」とも読める。該当なしの申告（申告者・日付・対象版）がなければ未確認とする
_REGISTERS = (("designs", "設計", "RL-2"), ("defects", "不適合", "RL-4"), ("vendors", "協力会社", "RL-8"),
              ("aiRuns", "AIの実行記録", "RL-8"), ("risks", "リスク", "RL-9"), ("issues", "課題", "RL-9"),
              ("residualRisks", "残留リスク", "RL-9"))


@public
def check_registers(p: Dict) -> Dict:
    own = get(p, "declarations")
    version = either(get(get(p, "project"), "candidateVersion"), "")

    def judge(rid: str, count: int, x: Any) -> tuple[str, str]:
        none = get(x, "none") is True
        if count:
            return "記録あり", f"{count}件" + ("（該当なしの申告があるが、一覧に記録があるため使わない）" if none else "")
        if not none:
            return "未確認", "一覧が空で、該当なしの申告もない"
        by, at, ver = _written(get(x, "by"), True), get(x, "at"), get(x, "version")
        why = [w for w in ("申告者が空欄" if not has(by) else "申告者がAIの名前" if is_ai_name(p, by) else "",
                           "" if _valid_date(at) else "申告日が空欄か読めない",
                           "対象版が空欄" if not has(ver) else "" if _same_text(ver, version) else f"前の版（{text(ver)}）の申告") if w]
        if why:
            return "未確認", f"該当なしの申告に不足: {'、'.join(why)}"
        return "該当なし", f"該当なし（{text(get(x, 'by'))}、{text(at)}、対象版 {text(ver)}）"

    rows = []
    for rid, label, rl in _REGISTERS:
        source = get(get(p, "release"), rid) if rid == "residualRisks" else get(p, rid)
        x = get(own, rid)
        count = len(arr(source))
        state, evidence = judge(rid, count, x)
        rows.append({"id": rid, "label": label, "rl": rl, "count": count, "by": _or_blank(get(x, "by")), "at": _or_blank(get(x, "at")),
                     "version": _or_blank(get(x, "version")), "state": state, "evidence": evidence})
    # 申告の欄がない古い案件は、未確認と示すだけにして、出荷の勧告には入れない
    return {"rows": rows, "applied": isinstance(own, dict), "open": sum(1 for x in rows if x["state"] == "未確認")}


# ---- AI固有の品質 ----
_AI_METRICS = (("accuracy", "正確さ", "min"), ("hallucination", "幻覚の割合", "max"), ("bias", "偏り", "max"))
_AI_TARGET = (("model", "モデル"), ("modelVersion", "モデルの版"), ("promptVersion", "プロンプトの版"), ("datasetVersion", "評価データの版"))


def _ai_metric(m: Dict) -> Dict:
    known = next((x for x in _AI_METRICS if x[0] == get(m, "kind")), None)
    direction = known[2] if known else get(m, "direction") if get(m, "direction") in ("min", "max") else ""
    v, limit = num(get(m, "value")), num(get(m, "limit"))
    if v is None or limit is None or not direction:
        state = "不明"
    else:
        state = "合格" if (v >= limit if direction == "min" else v <= limit) else "不合格"
    return {"kind": known[0] if known else "other", "name": _or_blank(get(m, "name"), known[1] if known else "名前なしの指標"),
            "value": v, "limit": limit, "direction": direction, "state": state}


def _ai_evaluation(p: Dict, q: Any, e: Dict, n: int) -> Dict:
    as_of = either(get(get(p, "project"), "asOf"), "")
    differ = [f"{label}（評価 {text(_or_blank(get(e, k), '空欄'))}、現在 {text(_or_blank(get(q, k), '空欄'))}）"
              for k, label in _AI_TARGET if not _same_text(get(e, k), get(q, k))]
    by, at = _written(get(e, "evaluator"), True), get(e, "evaluatedAt")
    metrics = [_ai_metric(m) for m in arr(get(e, "metrics")) if isinstance(m, dict)]
    none = [label for k, label, _ in _AI_METRICS if not any(m["kind"] == k for m in metrics)]
    late = _valid_date(at) and _valid_date(as_of) and text(at)[:10] > text(as_of)[:10]
    why = [w for w in ("評価者が空欄" if not has(by) else "評価者がAIの名前" if is_ai_name(p, by) else "",
                       "評価日が空欄か読めない" if not _valid_date(at) else f"評価日 {text(at)} が基準日 {text(as_of)} より後" if late else "",
                       f"評価していない指標: {'、'.join(none)}" if none else "",
                       *(f"{text(m['name'])} {m['state']}" for m in metrics if m["state"] != "合格")) if w]
    return {"id": _or_blank(get(e, "id"), f"{n}件目"), "at": _or_blank(at), "by": _or_blank(get(e, "evaluator")), "differ": differ,
            "metrics": metrics, "why": why, "state": "別の版の評価" if differ else "合格を確かめられない" if why else "合格"}


@public
def check_ai_quality(p: Dict) -> Dict:
    """いま使うモデル・プロンプト・評価データの版に対する、合格した評価があるか。版を変えると、前の評価は使えない。"""
    q = get(p, "aiQuality")
    flag = get(get(p, "project"), "hasAi")
    says = _strict(flag) is True if isinstance(flag, str) else flag is True
    if not says and not any(has(get(q, k)) for k, _ in _AI_TARGET) and not arr(get(q, "evaluations")):
        return {"applicable": False, "state": "na", "evidence": "", "evaluations": [], "current": None, "findings": []}
    lack = [label for k, label in _AI_TARGET if not has(get(q, k))]
    rows = [e for e in arr(get(q, "evaluations")) if isinstance(e, dict)]
    evaluations = [_ai_evaluation(p, q, e, n) for n, e in enumerate(rows, 1)]
    # 同じ版を複数回評価していたら、最も新しい日の評価で決める。日付のない評価は、新しいかもしれないので除かない
    now = [e for e in evaluations if not e["differ"]]
    newest = max((text(e["at"])[:10] for e in now if _valid_date(e["at"])), default="")
    last = [e for e in now if not _valid_date(e["at"]) or text(e["at"])[:10] == newest]
    fail = [e for e in last if e["state"] != "合格"]
    ok = not lack and bool(last) and not fail
    label = "、".join(f"{name} {text(_or_blank(get(q, k), '空欄'))}" for k, name in _AI_TARGET)
    if ok:
        evidence = f"{label}。評価 {_list([e['id'] for e in last])} が合格"
    elif lack:
        evidence = f"未入力: {'、'.join(lack)}"
    elif not now:
        evidence = f"今の版（{label}）の評価がない" + (f"。前の評価 {len(evaluations)}件は別の版" if evaluations else "")
    else:
        evidence = "今の版の評価が合格していない: " + "、".join(f"{text(e['id'])}（{'、'.join(e['why'])}）" for e in fail)
    found = [] if ok else [_finding(
        "AI固有の品質", "AQ-01", "High", "今のモデル・プロンプトの版に、合格した評価がない", "aiQuality", evidence,
        "今の版で正確さ・幻覚の割合・偏りを評価し直し、基準を満たすまで出荷を保留する。", ROLE["qa"], "A1")]
    return {"applicable": True, "state": "ok" if ok else "ng", "evidence": evidence, "evaluations": evaluations,
            "current": {k: _or_blank(get(q, k)) for k, _ in _AI_TARGET}, "findings": found}


def _id_is(x: Any, target: str) -> bool:
    return isinstance(x, dict) and has(get(x, "id")) and text(get(x, "id")) == target


def _req_basis(rows: Any, target: str) -> str:
    def of(rid: str) -> str:
        r = _plain(next((x for x in arr(rows) if _id_is(x, rid)), None))
        return "" if r is None else f"{text(nullish(get(r, 'version'), ''))}|{text(nullish(get(r, 'text'), ''))}"

    whole = any(_id_is(x, target) for x in arr(rows))
    return "\n".join(of(rid) for rid in ([target] if whole else target.split("・")))


def _twin_design(p: Dict, f: Dict) -> bool:
    """同じ番号の設計が2件以上あると、どちらへの判断か分からない。"""
    target = text(get(f, "target"))
    return get(f, "feature") == "設計レビュー" and sum(1 for d in arr(get(p, "designs")) if _id_is(d, target)) > 1


@public
def status_basis(p: Dict, f: Dict) -> str:
    """要求の指摘は、却下・解消したときの版と文を残し、変わったら未処理に戻す。"""
    rule = text(get(f, "ruleId"))
    if not rule.startswith("RQ-") and rule != "TA-30":
        return ""
    source = "designs" if get(f, "feature") == "設計レビュー" else "requirements"
    return _req_basis(get(p, source), text(get(f, "target")))


@public
def settled(p: Dict, f: Dict) -> bool:
    """却下・解消で外せるのは、理由と判断者がある指摘候補だけ。確定した所見は入力が直ったときに消える。"""
    s = either(get(either(get(p, "findingStatus"), {}), finding_key(f)), {})
    status = get(f, "status")
    return (get(s, "status") in ("却下", "解消") and isinstance(status, str) and status.startswith("候補")
            and has(_written(get(s, "note"), False, True)) and has(_written(get(s, "by"), True)) and not _twin_design(p, f)
            and same(nullish(get(s, "basis"), ""), status_basis(p, f)))


# ---- テスト監査 ----
VALID_STATUS = ["pass", "fail", "error", "skipped", "neutral", "notrun"]
ROW_CLASSES = ["有効な必須試験", "重複実行", "旧版での実行", "条件不一致", "任意試験", "結果不安定", "不合格", "実行エラー",
               "スキップ・中立・未実行", "結果不明"]
TEST_STATES = ["合格確定", "不合格", "結果不安定", "実行不能", "有効記録なし"]


def _test_key(test_id: Any, condition: Any) -> str:
    return text(test_id) + (f"@{text(condition)}" if has(condition) else "")


def _row_key(r: Dict) -> str:
    return _test_key(get(r, "testId"), get(r, "condition"))


def _count(rows: Iterable[Dict], key: str, value: str) -> int:
    return sum(1 for r in rows if get(r, key) == value)


# 要求の文にある拒否の条件と、数値の境界。式はブラウザ版と同じ
# 「〜しなければならない」は義務なので、語尾だけを除いて前の語を残す
_OBLIGE = re.compile(r"(?:し|せ)?(?:なければ|なくては|なくちゃ|ないと|ねば)(?:なら|いけ|なり)(?:ない|ません|ず)|(?:し|せ)?なければだめ")
_NOUN = "[一-龠々ァ-ヶーA-Za-z0-9]"


# 要求の文を3つに分ける。拒否を述べて文か句が終わる形だけを「言い切り」、拒否ではないと分かる形だけを「候補」とし、
# 残りはどちらとも決めずに確認待ちにする。語を足しても見逃しと誤検出のどちらかが残るので、迷う文を良い側にも悪い側にも寄せない
_END = r"(?=[。、）)]|\Z|(?:もの|こと|よう)(?:と|に)(?:する|します|し|なる)|ことを?(?:。|\Z)|もの(?:。|\Z)|旨|ため)"
_STEM = (r"(?:でき|させ|認め|認められ|許可し|許可され|許さ|許され|受理し|受け?付け|受け?付けられ|申し?込め|取り?消せ|使え|読め|"
         r"書け|選べ|押せ|戻せ|消せ|返せ|出せ|渡せ|貸せ|直せ|移せ|送れ|行え|開け|開けられ|受け?取れ|書き?換えられ|見せ|変えられ|"
         r"借りられ|受けられ|得られ|加えられ|見られ|入れられ|進め(?:られ)?|使えなくな)")
_NOT_WAY = (r"方(?:式|針|法|向|策)|仕(?:様|組|掛)|設計|設定|構(?:成|造)|状態|制(?:御|限|約)|取?り?扱|決ま|規(?:則|定|約)|運用|作り|"
            r"形|旨|事|様|為")
_DENY_WORDS = re.compile("|".join((
    rf"(?:拒否|拒絶|禁止)(?:(?:する|します|し|される|されます|され|とする|とします|とし|となる){_END}|{_END}|"
    r"し(?:て|なければ(?:なら|いけ))|(?:画面|通知|メッセージ|応答)を)",
    rf"不可(?:(?:とする|とします|とし|となる|にする|である|です){_END}|{_END})",
    r"エラー(?:(?:表示|画面|メッセージ|通知|応答|コード|番号|内容|文)?(?:を|が|で|に|と)?"
    r"(?:表示|返|出(?:す|し|る|ます)|示|する|します|し(?:、|て)|なる|なり|とする|とし|戻|知らせ|通知|記録|終了|止(?!まら)|停止)|"
    rf"(?:表示|画面|メッセージ|通知|応答)?{_END})",
    "超える|超えた",
    rf"(?<![判決横中縦])断(?:る|ります){_END}",
    rf"[てで]は(?:なら|いけ)(?:ない|ません){_END}|[てで]は(?:なら|いけ)ず|[てで]はなりません",
    rf"お断り(?:(?:と(?:する|し|なる)|です|し(?:ます|、)|します|する|致|いたし|させて)|の?(?:致|頂|申し上げ)|{_END})",
    rf"かね(?:る|ます){_END}",
    rf"以外[^。、]{{0,20}}{_STEM}(?:ない|ません)",
    rf"{_STEM}(?:(?:ない|ません)(?:{_END}|(?={_NOT_WAY}))|なく(?=なる|なり|し|する|[。、]|\Z)|ず(?=[、。]|\Z))",
)))
# 「できない担当者として登録する。」「できない会員になる。」のように、文か句の終わりで区分を定める形は、言い切りとして読む
_AS_RULE = (r"(?:(?:と(?:して)?|に)(?:する|します|し|される|されます|され|みなす|みなします|見なす|見なされる|みなされる|"
            r"なる|なります|なり|扱う|扱います|扱われる|"
            r"(?:設定|指定|登録|分類|区分|変更|移行|判定|判断)(?:する|します|し|される|されます|され)?|"
            r"定める|定めます|含める|含めます|入れる|回す|変わる|切り?替える|移す|移る)(?:[。、]|\Z)|"
            r"だ(?:[。、]|\Z)|で(?:ある|あり|す)(?:[。、]|\Z|こと)|。|\Z)")
_CANNOT = r"(?:(?:でき|させ|[えけげせぜてねべめれし])(?:ない|なくなった)|断る)"
_AS_KIND = re.compile(rf"{_CANNOT}(?!{_NOT_WAY}){_NOUN}+(?:に限り?る|(?!{_NOUN}){_AS_RULE})")
# 「来館できない利用者は電話で申し込める」のように、できない人や場合を主題にして別のことを述べる形。
# 中身を定める文（「〜とする」「〜に限る」）は含めない
_DEFINES = re.compile(r"(?:と(?:する|します|し)|に限(?:る|ります)|(?:とお|通)り|まで|に(?:含|当た|該当)[^。]*|である|です|だ)(?:。|、|\Z)")
_DENY_WHOM = re.compile(
    rf"{_CANNOT}(?:利用者|会員|職員|担当者?|人|方(?![式針法向面策])|者|場合|とき|時(?:間帯|間(?!帯)|刻|期|点|(?![間刻期点])))(?!{_NOUN})"
    r"(?:[はもが、（(]|から|向け|の(?:場合|ため|とき|氏名|人数|件数|数|一覧|連絡先|電話)|に(?:は|も|対し|向け|代わ|かわ|変わり)|"
    r"へ(?:は|の)|で(?:は|も)|"
    r"に[^。、]{0,12}(?:を|に)?(?:案内|通知|連絡|送|伝え|知らせ|お知らせ|示|表示|渡|電話|郵便))([^。]*(?:。|\Z))")
# できないことを表さない打消し。「含めない」「通知されない」「表示しない」など
_PLAIN_NEG = re.compile(
    r"(?:(?:し|され|は|が|も|で|て|に|[かがさたなばまらわ]|い|"
    r"含め|求め|止め|決め|始め|終え|伝え|変え|加え|数え|見え|消え|増え|考え|覚え|与え|備え|控え|越え|分け|(?<!受け)(?<!受)付け|続け|"
    r"設け|向け|避け|掛け|かけ|並べ|比べ|調べ|合わせ|失わせ|待たせ|載せ|乗せ|知らせ|任せ|捨て|立て|当て|混ぜ|兼ね|重ね|忘れ|離れ|"
    r"触れ|流れ|遅れ|壊れ|漏れ|現れ|"
    r"教え|超え|整え|揃え|そろえ|抑え|抱え|迎え|届け|預け|抜け|欠け|上げ|下げ|投げ|妨げ|告げ|広げ|つなげ|済ませ|寄せ|伏せ|育て|"
    r"隔て|尋ね|訪ね|述べ|食べ|集め|高め|確かめ|まとめ|改め|定め|勧め|薦め|やめ|埋め|占め|締め|閉め|留め|努め|早め|外れ|崩れ|"
    r"ずれ|隠れ|"
    r"含まれ|行われ|使われ|書かれ|失われ|扱われ|問われ|開かれ|置かれ|呼ばれ|選ばれ|結ばれ|読まれ|生まれ|言われ))"
    r"(?:ない|ません|なく|なけれ|ず)")
_ANY_DENY = re.compile(r"拒否|拒絶|禁止|不可(?![欠逆視侵分避])|エラー|(?<![判決横中縦])断り|(?<![判決横中縦])断(?:る|ります)|"
                       r"ない|ません|なく|なけれ|かね(?:る|ます|て)|[えけげせぜねべめれき]ず")
# 「却下する」「〜以外には交付しない」のように、断る側とも、ほかの説明とも読める言い方。確かめる対象にする
_MAY_DENY = re.compile(rf"(?:却下|謝絶|辞退|阻止|遮断|ブロック)(?:する|します|し|される|されます|され|とする|とします|とし){_END}|"
                       rf"禁(?:ずる|じる|じます|じられ)|(?:はじ|弾)(?:く|きます|かれる){_END}|締め?切(?:る|ります){_END}|"
                       rf"以外[^。、]{{0,20}}(?:ない|ません){_END}")
# 「できなくても」のように、できないことを妨げにしない言い方
_EVEN = re.compile(rf"[^{WS}、。]{{0,8}}?(?:なくても|なくとも|ずとも)")
# 語はあっても拒否の条件ではない言い方。探す前に除く
_NOT_DENY = re.compile(r"エラー(?:表示|画面|メッセージ)?[がをもはにと]?(?:な(?:[くし]|けれ|かっ)|無[くし]|ない|ありません|"
                       r"(?:出|発生し|発生させ|起き|し|表示し)(?:な(?:い|く|けれ|かっ)|ず|ません)|出さ(?:な(?:い|けれ|かっ)|ず)|"
                       r"起こ(?:ら(?:な(?:い|けれ|かっ)|ず)|りません|さ(?:な(?:い|けれ|かっ)|ず))|なら(?:な(?:い|けれ|かっ)|ず)|"
                       r"なりません|せず|返さ(?:な(?:い|けれ|かっ)|ず)|表示せず)|"
                       r"(?:拒否|拒絶|禁止)[をは]?(?:(?:し|され)(?:ない(?!わけ|こと[はが])|な(?:く|かっ)|ません)|せず|されず)|断り(?:も|が)?な[くし]")
# ほかの打消し。拒否の条件かどうかを決められないので、確かめる対象として示すだけにする
_NOT_NEG = re.compile(r"欠かせない|やむを得ない|差し支えない|問題(?:が|は)?ない|限らない|かもしれない|(?:かか|関)わらず|問わ(?:ない|ず)|だけでなく|のみならず|少な[いく]|間もなく|まもなく|必ず|"
                      r"[ま先]ず[、は]|はず|いずれ|ないし")
_EDGE_WORDS = re.compile(rf"[0-9][0-9,.]*[{WS}]*[^{WS}0-9、。,.]{{0,8}}?[{WS}]*(?:以下|以上|未満|以内|まで|を超え|超)")


# 言い切りと読むのは、拒否の述語が文の最後にあるときだけ。「拒否、承認の件数を集計する」「できないため、代理人が申し込む」のように、
# 後ろに別の述語が続く文は、断定せずに確認待ちにする。語を足して断定を増やさない（足すほど、拒否でない文を断定する）
_DO = "(?:する|します|される|されます|致します|いたします)"
_CLOSE = re.compile(
    rf"(?:[）)]|{_DO}|なる|なります|(?:申し上げ|し上げ|げ)(?:る|ます)|(?:もの|こと|よう)(?:と|に)(?:{_DO}|なる)|ことを?|もの|"
    rf"(?:{_NOT_WAY})[いり]?(?:(?:と|に)(?:{_DO}|なる)|で[一-龠]{{2}}{_DO}|です|である)|時間(?:帯)?(?:です|である|とする)|"
    rf"画面を用意する|いただく場合がある|し?ます|る|、(?:終了|窓口へ案内){_DO}|、理由を示す)*")
# 単独では拒否と限らない語。「超える」は、窓口の扱いに回す文だけを拒否と読む。「してはならない」は、利用者の操作を止める語に付くときだけを拒否と読む
_OVER = re.compile("超え(?:る|た)[^、。]{0,12}は、?窓口")
_MUST_NOT = re.compile(r"(?:表示|閲覧|参照|変更|更新|登録|削除|申請|利用|使用|接続)(?:し)?\Z")
_FAULT = re.compile("失敗|通信|接続でき|障害|故障|切れ|切断")


def _firm_ok(x: str, m: re.Match[str], kind: bool) -> bool:
    said = m[0]
    if said.startswith("超え"):
        return _OVER.search(x) is not None
    if kind:
        return (not re.search("場合|とき|時(?!間)", said) and re.search("者|人|員|客|時間", said) is not None
                and ("担当者" in said or not re.search("登録|分類|区分", said)))
    if re.match("[てで][はも]", said) and not _MUST_NOT.search(x[:m.start()]):
        return False
    if said.startswith("エラー") and (_FAULT.search(x) or re.search("記録|通知|知らせ|止|終了|なる|なり", said)
                                   or x.strip(WS_CHARS) == said):
        return False
    return _CLOSE.fullmatch(x[m.end():]) is not None


def _firm_of(t: str) -> str:
    return next((m[0] for x in t.split("。") for pattern, kind in ((_DENY_WORDS, False), (_AS_KIND, True))
                 for m in pattern.finditer(x) if _firm_ok(x, m, kind)), "")


def _deny_of(body: str) -> tuple[str, str] | None:
    t = _NOT_NEG.sub("", _NOT_DENY.sub("", _OBLIGE.sub("", body.replace("出来", "でき"))))
    if sure := _DENY_WORDS.search(t) or _AS_KIND.search(t):
        firm = _firm_of(t)
        return (_chars(firm), "sure") if firm else (_chars(sure[0]), "doubt")
    rest = _EVEN.sub("", _DENY_WHOM.sub(lambda m: m[0] if _DEFINES.search(m[1]) else m[1], t))
    if doubt := _MAY_DENY.search(rest) or _ANY_DENY.search(_PLAIN_NEG.sub("", rest)):
        return _chars(doubt[0]), "doubt"
    said = _ANY_DENY.search(t)
    return (_chars(said[0]), "maybe") if said else None


def _deny_in(body: str) -> tuple[str, str] | None:
    """要求の文から、拒否の条件に当たる語を返す。2つ目は sure(言い切っている)・doubt(決められない)・maybe(かもしれない)。

    改行と空白は、語の途中とみなせる所だけを詰めた文と、すべて詰めた文の両方で読み、読みが分かれたら決められない文とする。
    """
    both = [_deny_of(re.sub(rf"(?<![るすただいうくむぐぶつぬん。、])[{WS}]+", "", body)), _deny_of(re.sub(rf"[{WS}]+", "", body))]
    firm = next((x for x in both if x and x[1] != "maybe"), None)
    if firm is None:
        return both[0] or both[1]
    return firm if all(x and x[1] == "sure" for x in both) else (firm[0], "doubt")


# 要求の文ごとに読む。1つの要求に文が2つ以上あるとき、読み取れた文の陰に、読み取れなかった文を残さない
_SENTENCE = re.compile(rf"(?<=。)|\n(?=[{WS}]*(?:[・*•●-]|[0-9]+[.)、]|\([0-9]+\)))")
_NOT_MARKS = re.compile(rf"[^{WS}。、・*•●.()-]")


def _sentences_of(body: Any) -> list[str]:
    parts = [x for x in _SENTENCE.split(unicodedata.normalize("NFKC", text(either(body, "")))) if x]
    return [x for x in (re.sub(rf"[{WS}]+", " ", x).strip(WS_CHARS) for x in parts) if _NOT_MARKS.search(x)]


def _choice_of(p: Dict, r: Dict, sentence: str) -> Dict | None:
    rows = [x for x in arr(get(p, "denyChoices")) if isinstance(x, dict) and _same_text(get(x, "reqId"), get(r, "id"))
            and text(nullish(get(x, "text"), "")) == sentence and get(x, "choice") in ("deny", "none")]
    return next((x for x in rows if x["choice"] == "deny"), None) or next(
        (x for x in rows if has(_written(get(x, "by"), True)) and not is_ai_name(p, get(x, "by"))), None)


@public
def unread_denials(p: Dict) -> Dict:
    """拒否・確認待ち・候補のどれにも当たらなかった要求文。人が「拒否を定める／定めない」を選ぶまで残す。

    文が変わると、選んだ結果は使わない。
    """
    rows = []
    for r in arr(get(p, "requirements")):
        if not isinstance(r, dict):
            continue
        for sentence in uniq(_sentences_of(get(r, "text"))):
            if _deny_in(_units(sentence)):
                continue
            c = _choice_of(p, r, sentence)
            rows.append({"reqId": _or_blank(get(r, "id")), "text": sentence, "choice": c["choice"] if c else "",
                         "by": _or_blank(get(c, "by")), "at": _or_blank(get(c, "at"))})
    return {"rows": rows, "open": sum(1 for x in rows if not x["choice"]), "deny": sum(1 for x in rows if x["choice"] == "deny")}


def _or_blank(v: Any, blank: str = "") -> Any:
    return v if has(v) else blank


def _canon(v: Any) -> str:
    """中身が同じかを比べるための文字列。数値の1と真偽値の「はい」は別のものとして扱う。"""
    if isinstance(v, dict):
        return "{" + ",".join(f"{json.dumps(k)}:{_canon(x)}" for k, x in v.items()) + "}"
    if isinstance(v, list):
        return "[" + ",".join(_canon(x) for x in v) + "]"
    return json.dumps(v) if isinstance(v, str) else text(v)


@public
def audit_tests(p: Dict) -> Dict:
    F = _Findings("テスト監査")
    A = F.add
    version = either(get(get(p, "project"), "candidateVersion"), "")
    req_raw = objs(get(p, "requiredTests"))
    rows = objs(get(p, "testResults"))
    required: list[Dict] = []
    seen: dict[str, str] = {}
    dup_req: list[str] = []
    clash: list[str] = []
    for t in req_raw:
        k = _row_key(t)
        body = _canon({n: t[n] for n in sorted(t) if has(t[n])})
        if k in seen:
            dup_req.append(k)
            if seen[k] != body:
                clash.append(k)
        else:
            seen[k] = body
            required.append({**t, "key": k})
    if dup_req:
        A("TA-17", "Medium", "必須一覧に同じ試験と条件の組が重複", "required",
          f"重複: {_list(dup_req)}" + (f"。内容が食い違う: {_list(uniq(clash))}" if clash else ""),
          "必須一覧の版を確認し、重複を除いて再確定する。", ROLE["qa"], "4.19", **({"status": "不明"} if clash else {}))
    ids = {key_of_value(get(t, "testId")) for t in required}
    as_of = either(get(get(p, "project"), "asOf"), "")
    authors = _authors_of(p)
    exempt: dict[str, Dict] = {}
    exemptions: list[Dict] = []
    for e in objs(get(p, "exemptions")):
        k = _row_key(e)
        target = next((x for x in required if x["key"] == k), None)
        why: list[str] = []
        if target is None:
            exemptions.append({**e, "key": k, "accepted": False, "why": ["必須一覧にない"]})
            continue
        if not has(get(e, "reason")):
            why.append("理由が空欄")
        au = authority(p, get(e, "approvedBy"), "exempt", authors)
        if au["state"] != "ok":
            why.append(au["why"])
        approved_for, due = get(e, "version"), get(e, "due")
        if not has(approved_for):
            why.append("承認した版が空欄")
        elif not same(approved_for, version):
            why.append(f"前の版（{text(approved_for)}）での承認")
        if not has(due):
            why.append("失効日が空欄")
        elif _past(due, as_of):
            why.append(f"失効（{text(due)}）")
        elif _past(due, as_of) is None:
            why.append(_no_compare(due, as_of))
        if truthy(get(target, "critical")):
            why.append("重要な試験は対象外にできない")
        if any(_row_key(r) == k and same(get(r, "version"), version) and get(r, "status") in ("fail", "error") for r in rows):
            why.append("対象版で不合格か実行エラーの結果がある")
        exemptions.append({**e, "key": k, "accepted": not why, "why": why})
        if not why:
            exempt[k] = e
        else:
            A("TA-19", "High", "認められない対象外", k, f"{k}: {'、'.join(why)}", "対象外の判断を認めず、必須試験として再確認する。",
              ROLE["qa"], "4.19")

    pass_seen: set[str] = set()
    by_key: dict[str, list[Dict]] = {t["key"]: [] for t in required}
    other = {t["key"]: {"old": 0, "cond": 0} for t in required}
    classified: list[Dict] = []
    for r in rows:
        k = _row_key(r)
        status = get(r, "status")
        status = status if status in VALID_STATUS else "unknown"
        if key_of_value(get(r, "testId")) not in ids:
            cls = "任意試験"
        elif not has(version) or not same(get(r, "version"), version):
            cls = "旧版での実行"
            if k in other:
                other[k]["old"] += 1
        elif k not in by_key:
            cls = "条件不一致"
            for t in required:
                if same(get(t, "testId"), get(r, "testId")):
                    other[t["key"]]["cond"] += 1
        else:
            by_key[k].append({**r, "status": status})
            if status == "pass":
                cls = "重複実行" if k in pass_seen else "有効な必須試験"
                pass_seen.add(k)
            else:
                cls = {"fail": "不合格", "error": "実行エラー", "unknown": "結果不明"}.get(status, "スキップ・中立・未実行")
        classified.append({**r, "status": status, "class": cls})

    worst_first = ("不合格", "結果不安定", "実行不能", "有効記録なし", "合格確定")

    def state_of(rs: list[Dict], k: str) -> tuple[str, str]:
        passed, fail, err = (_count(rs, "status", s) for s in ("pass", "fail", "error"))
        if passed and fail:
            return "結果不安定", f"同じ版と条件で合格{passed}・不合格{fail}"
        if fail:
            return "不合格", f"不合格{fail}"
        if passed:
            return "合格確定", f"合格{passed}（ほかに実行エラー{err}）" if err else f"合格{passed}"
        if err:
            return "実行不能", f"実行エラー{err}。合否は未確定"
        o = other[k]
        old = "前の版の結果のみ" if has(version) else "対象版が未入力で版を照合できない"
        return "有効記録なし", ("スキップ・中立・未実行・結果不明のみ" if rs else old if o["old"]
                          else "別の条件の結果のみ" if o["cond"] else "結果の提出なし")

    def judge(t: Dict) -> Dict:
        if t["key"] in exempt:
            e = exempt[t["key"]]
            return {**t, "state": "対象外（承認済み）",
                    "reason": f"{text(get(e, 'reason'))}（承認: {text(get(e, 'approvedBy'))}）", "rows": 0}
        rs = by_key[t["key"]]
        # 1つの試験IDに引数違いなどの別々の試験があり、名前がすべて残っているときは、名前ごとに見て最も悪い状態を採る
        names = uniq(get(r, "name") for r in rs) if all(has(get(r, "name")) for r in rs) else []
        if len(names) > 1:
            each = [(m, *state_of([r for r in rs if same(get(r, "name"), m)], t["key"])) for m in names]
            state = next(x for x in worst_first if any(e[1] == x for e in each))
            hit = [e for e in each if e[1] == state]
            reason = (f"合格{_count(rs, 'status', 'pass')}" if state == "合格確定" else
                      f"{'、'.join(uniq(e[2] for e in hit))}: {_list([e[0] for e in hit], 3)}（同じ試験IDの試験は{len(names)}件）")
        else:
            state, reason = state_of(rs, t["key"])
        return {**t, "state": state, "reason": reason, "rows": len(rs)}

    items = [judge(t) for t in required]
    # 結果が揺れた条件の合格行は、有効な合格として数えない
    unstable = {i["key"] for i in items if i["state"] == "結果不安定"}
    for r in classified:
        if r["class"] in ("有効な必須試験", "重複実行", "不合格") and _row_key(r) in unstable:
            r["class"] = "結果不安定"

    needed = [i for i in items if not i["state"].startswith("対象外")]
    valid = _count(needed, "state", "合格確定")
    by_state = {s: _count(needed, "state", s) for s in TEST_STATES}
    breakdown = {c: _count(classified, "class", c) for c in ROW_CLASSES}
    sufficiency = pct(valid, len(needed))
    reported_pass = _count(rows, "status", "pass")
    reported = pct(reported_pass, len(rows))

    if not required and (rows or arr(get(p, "requirements"))):
        A("TA-16", "Critical", "必須試験一覧が空または未提出", "required", f"必須0件、提出{len(rows)}行。何を満たせば合格かを判定できない",
          "QAが承認した必須一覧を提出してから照合する。空の一覧を合格にしない。", ROLE["qa"], "4.20")
    for i in needed:
        title = get(i, "title")
        label = i["key"] + (f"「{text(title)}」" if truthy(title) else "")
        if i["state"] == "有効記録なし":
            skipped = i["reason"].startswith("スキップ")
            A("TA-09" if skipped else "TA-01", "Critical",
              "必須試験がスキップ・中立のまま" if skipped else "必須試験の有効な記録がない", i["key"],
              f"{label}: {i['reason']}（対象版 {text(either(version, '未指定'))}）",
              "試験選択と対象版を是正し、現行版で必須試験をすべて再実行する。", ROLE["qa"], "3.18")
        if i["state"] == "不合格":
            A("TA-02", "Critical" if truthy(get(i, "critical")) else "High", "必須試験が不合格", i["key"],
              f"{label}: {i['reason']}", "原因を修正し、修正版で対象条件を再評価する。修正前の失敗記録は残す。", ROLE["dev"], "3.18")
        if i["state"] == "結果不安定":
            A("TA-07", "High", "同じ版と条件で結果が揺れている", i["key"], f"{label}: {i['reason']}",
              "成功だけを採用せず、発生条件を調べる。", ROLE["qa"], "3.18")
        if i["state"] == "実行不能":
            A("TA-08", "High", "実行エラーで合否を確定できない", i["key"], f"{label}: {i['reason']}",
              "検証基盤を復旧し、同じ版で再実行する。実装は推測で変えない。", ROLE["infra"], "4.4")

    def conflicting(i: Dict) -> list[str]:
        runs = [r for r in by_key[i["key"]] if has(get(r, "runId"))]
        out = []
        for run_id in uniq(get(r, "runId") for r in runs):
            mine = [r for r in runs if same(get(r, "runId"), run_id) and r["status"] in ("pass", "fail")]
            # 名前がすべて残っているときは、同じ名前の試験の中の食い違いだけを矛盾とする
            groups = ([[r for r in mine if same(get(r, "name"), m)] for m in uniq(get(r, "name") for r in mine)]
                      if all(has(get(r, "name")) for r in mine) else [mine])
            if any(len({r["status"] for r in g}) > 1 for g in groups):
                out.append(f"{i['key']}（{text(run_id)}）")
        return out

    conflicts = uniq(c for i in needed for c in conflicting(i))
    if conflicts:
        A("TA-21", "High", "同じ実行番号に合格と不合格がある", conflicts[0], _list(conflicts),
          "原記録の訂正履歴を照会し、判定を保留する。", ROLE["qa"], "4.19")

    def ids_of(cls: str) -> str:
        return _list([_row_key(r) for r in classified if r["class"] == cls])

    if breakdown["旧版での実行"]:
        A("TA-03", "High", "別の版の結果が提出に含まれる", "results",
          f"{breakdown['旧版での実行']}行: {ids_of('旧版での実行')}（対象版 {text(either(version, '未指定'))}）",
          "対象版を是正し、現行の提出版で再実行する。", ROLE["qa"], "4.19")
    if breakdown["条件不一致"]:
        A("TA-04", "High", "承認した条件と異なる条件の結果が含まれる", "results",
          f"{breakdown['条件不一致']}行: {ids_of('条件不一致')}", "必須一覧の条件版に合わせて再実行する。", ROLE["qa"], "3.18")
    if breakdown["任意試験"]:
        A("TA-05", "Low", "任意試験が件数に含まれる", "results", f"{breakdown['任意試験']}行: {ids_of('任意試験')}",
          "必須試験の欠落を任意試験で補わず、別に集計する。", ROLE["qa"], "4.19")
    defects = objs(get(p, "defects"))
    # 対象版の結果のうち、必須一覧のどの条件にも当たらない行と、表記の揺れでどちらとも言えない行
    required_keys = {t["key"] for t in required}

    def unlisted_row(r: Dict) -> bool:
        tid, cond = get(r, "testId"), get(r, "condition")
        if _row_key(r) in required_keys or (key_of_value(tid) in ids and not has(cond)):
            return False
        if any(_fold(get(t, "testId")) == _fold(tid) and _fold(get(t, "condition")) == _fold(cond) for t in required):
            return False
        return not any(_alike(get(t, "testId"), tid) for t in required)

    optional_fails = uniq(_row_key(r) for r in rows
                          if has(get(r, "testId")) and has(version) and same(get(r, "version"), version)
                          and get(r, "status") in ("fail", "error") and unlisted_row(r)
                          and not any(get(d, "status") != "closed" and _same_text(get(d, "testId"), get(r, "testId")) for d in defects))
    for k in optional_fails:
        A("TA-26", "High", "必須一覧にない試験が不合格", k,
          f"{k}: 対象版 {text(version)} で不合格か実行エラー。対応する不具合の起票なし", "不具合として起票し、重大度と扱いを決めるまで保留する。",
          ROLE["qa"], "4.19")
    if breakdown["重複実行"]:
        A("TA-06", "Low", "同じ必須試験の重複実行が件数に含まれる", "results",
          f"{breakdown['重複実行']}行: {ids_of('重複実行')}", "試験と条件の組ごとに1件として数える。", ROLE["qa"], "3.18")
    if (rows and needed and reported is not None and sufficiency is not None and sufficiency < 100
            and reported - sufficiency >= 5):
        A("TA-10", "High", "報告の合格率と必須試験の充足率が食い違う", "results",
          f"報告 {reported_pass}/{len(rows)}（{text(reported)}%）、必須充足 {valid}/{len(needed)}（{text(sufficiency)}%）",
          "同じ設定・担当範囲を使ったほかの成果物も照合する。", ROLE["pmo"], "2.22")

    # 期待値の独立性
    impl_basis = ["impl", "mock"]
    known_basis = ["spec", "example", "calc", "invariant"]
    some_basis = any(has(get(t, "basis")) for t in required)
    based = [t for t in required if some_basis or get(t, "basis") is not UNDEF]
    impl = [t for t in based if get(t, "basis") in impl_basis]
    unk = [t for t in based if get(t, "basis") not in impl_basis and get(t, "basis") not in known_basis]
    independence = None
    if based:
        independence = {"reviewed": len(based), "independent": len(based) - len(impl) - len(unk),
                        "implDependent": len(impl), "unknown": len(unk),
                        "implRate": pct(len(impl), len(based)), "unknownRate": pct(len(unk), len(based))}
    for t in impl:
        crit = truthy(get(t, "critical"))
        A("TA-11", "High" if crit else "Medium", "期待値の根拠が実装だけ", t["key"],
          f"{t['key']}「{text(either(get(t, 'title'), ''))}」の期待値は{'内部モック' if t['basis'] == 'mock' else '実装の出力'}が根拠",
          "受入の根拠から外し、承認済みの業務例か手計算から期待値を作り直す。" if crit else "回帰観測用と明記するか、業務上の根拠を付ける。",
          ROLE["qa"], "3.20")
    for t in unk:
        A("TA-12", "High" if truthy(get(t, "critical")) else "Medium", "期待値の根拠を特定できない", t["key"],
          f"{t['key']}「{text(either(get(t, 'title'), ''))}」の根拠が未記載", "正本と照合するまで確認済みにしない。", ROLE["qa"], "3.20")
    # 記録が全件で空欄なら1件にまとめ、一部だけなら試験ごとに示す
    critical = [i for i in needed if truthy(get(i, "critical"))]

    def blank_of(rule: str, title: str, action: str, section: str, blank: list[Dict], count: int) -> None:
        if blank and len(blank) == count and count > 1:
            names = "、".join(uniq(x for b in blank for x in b["miss"]))
            A(rule, "Medium", title, "required", f"重要な必須試験{count}件すべてで未記入: {names}", action, ROLE["qa"], section,
              status="不明")
        else:
            for x in blank:
                A(rule, "Medium", title, x["key"], f"{x['key']}: {'、'.join(x['miss'])}が未記入", action, ROLE["qa"], section,
                  status="不明")

    def first_run(k: str) -> str:
        days = sorted(_head(get(r, "at")) for r in rows if _row_key(r) == k and _valid_date(get(r, "at")))
        return days[0] if days else ""

    undated = {_row_key(r) for r in rows if get(r, "status") in ("pass", "fail", "error") and _past(as_of, get(r, "at")) is not False
               and not (_valid_date(get(r, "at")) and not _valid_date(as_of))}
    late = {_row_key(r) for r in rows if _past(as_of, get(r, "at"))}
    exp_bad: list[str] = []
    exp_blank: list[Dict] = []
    for i in critical:
        miss = [label for k, label in (("basisRef", "期待値の出典"), ("expectedBy", "期待値の承認者"), ("expectedAt", "期待値の承認日"))
                if not has(get(i, k))]
        why = []
        first = first_run(i["key"])
        approver, approved_at = get(i, "expectedBy"), get(i, "expectedAt")
        if has(approved_at) and not _valid_date(approved_at):
            miss.append(f"期待値の承認日（「{text(approved_at)}」を読めない）")
        if _past(as_of, approved_at):
            miss.append(f"期待値の承認日（{text(approved_at)} は基準日 {text(as_of)} より後）")
        if i["key"] in undated:
            miss.append(f"試験の実行日（基準日 {text(as_of)} より後）" if i["key"] in late else "試験の実行日")
        if has(approver) and is_ai_name(p, approver):
            why.append(f"承認者 {text(approver)} はAIの名前")
        if has(approver) and any(_same_person(a, approver) for a in authors):
            why.append(f"承認者 {text(approver)} は変更の作成者")
        if _valid_date(approved_at) and first and gt(_head(approved_at), first):
            why.append(f"承認 {text(approved_at)}、最初の実行 {_chars(first)}")
        if why:
            exp_bad.append(i["key"])
            A("TA-27", "High", "期待値を実行のあとか作成者が決めている", i["key"], f"{i['key']}: {'、'.join(why)}",
              "作成者以外が承認済みの出典から期待値を決め直し、再実行する。", ROLE["qa"], "1.25")
        elif miss:
            exp_blank.append({"key": i["key"], "miss": miss})
    blank_of("TA-27", "期待値の出典か承認の記録がない", "出典・承認者・承認日を記録する。", "1.25", exp_blank, len(critical))
    if exp_bad:
        expected = _state("ng", f"期待値の承認に問題: {_list(exp_bad)}")
    elif exp_blank:
        expected = _state("unknown", f"期待値の出典・承認の記録なし: {_list([x['key'] for x in exp_blank])}"
                                     f"（{'、'.join(uniq(m for x in exp_blank for m in x['miss']))}）")
    else:
        expected = _state("ok", "")
    src_bad: list[str] = []
    src_blank: list[Dict] = []
    passed_crit = [i for i in critical if i["state"] == "合格確定"]
    for i in passed_crit:
        src = [get(r, "source") for r in by_key[i["key"]] if r["status"] == "pass"]
        if includes(src, "independent"):
            continue
        if any(x != "dev" for x in src):
            src_blank.append({"key": i["key"], "miss": ["結果の発行元"]})
        else:
            src_bad.append(i["key"])
            A("TA-28", "High", "重要な合格が開発担当の環境だけで出ている", i["key"], f"{i['key']}: 発行元はすべて開発担当の環境",
              "独立した検証環境で実行し直し、その結果で判定する。", ROLE["qa"], "4.2")
    blank_of("TA-28", "試験結果の発行元の記録がない", "結果をどの環境が出したかを記録する。", "4.2", src_blank, len(passed_crit))
    if src_bad:
        source = _state("ng", f"開発担当の環境だけ: {_list(src_bad)}")
    elif src_blank:
        source = _state("unknown", f"発行元の記録なし: {_list([x['key'] for x in src_blank])}")
    elif not critical:
        source = _state("unknown", "重要な必須試験なし")
    else:
        source = _state("ok", f"重要な合格{len(passed_crit)}件は独立した環境の結果")

    # 重要な要求ごとの許可・拒否の対。対になる要求の試験は合わせて数える
    pair_bad: list[Any] = []
    pair_blank: list[Any] = []
    pair_seen = 0
    for r in objs(get(p, "requirements")):
        if not truthy(get(r, "critical")):
            continue
        rid = get(r, "id")
        own = [i for i in needed if same(get(i, "reqId"), rid)]
        if not own:
            continue
        pair_seen += 1
        linked = [rid, *arr(get(r, "pairReqIds"))]
        kinds = [get(i, "polarity") for i in needed if includes(linked, get(i, "reqId"))]
        allows, denies = "allow" in kinds, "deny" in kinds
        if (allows and denies) or (has(get(r, "pairReason")) and has(get(r, "approvedBy"))):
            continue
        unset = sum(1 for i in own if get(i, "polarity") not in ("allow", "deny"))
        if unset:
            pair_blank.append(rid)
            A("TA-25", "Medium", "許可・拒否の区分が未記入で、対の有無が分からない", rid, f"{text(rid)}: 区分が空欄の試験 {unset}件",
              "試験ごとに許可・拒否を記入する。", ROLE["qa"], "1.4", status="不明")
        else:
            pair_bad.append(rid)
            A("TA-25", "High", "重要な要求に拒否される例の試験がない" if allows else "重要な要求に許可される例の試験がない", rid,
              f"{text(rid)}: {len(own)}件すべて{'許可' if allows else '拒否'}",
              "欠けている側の試験を足すか、対になる要求か片方だけでよい理由を記録する。", ROLE["qa"], "1.4")
    # 重要でない要求でも、文に拒否の条件か数値の境界があるのに試験がなければ示す。読み取れない文は、人が「拒否を定める」と選んだものを使う
    unread = unread_denials(p)
    for r in objs(get(p, "requirements")):
        rid = get(r, "id")
        own = [i for i in needed if same(get(i, "reqId"), rid)]
        if not own:
            continue
        body = _units(unicodedata.normalize("NFKC", text(either(get(r, "text"), ""))))
        chosen = next((x for x in unread["rows"] if x["choice"] == "deny" and _same_text(x["reqId"], rid)), None)
        deny = (chosen["text"], "sure") if chosen else _deny_in(body)
        waived = has(get(r, "pairReason")) and has(get(r, "approvedBy"))
        if not truthy(get(r, "critical")) and deny and not waived:
            said, sure = deny
            both = [i for x in [rid, *arr(get(r, "pairReqIds"))] for i in needed if same(get(i, "reqId"), x)]
            unset = sum(1 for i in both if get(i, "polarity") not in ("allow", "deny"))
            denied = any(get(i, "polarity") == "deny" for i in both)
            if not denied and sure == "doubt":
                pair_blank.append(rid)
                A("TA-30", "Medium", "拒否の条件かどうかを文から決められず、拒否される例の試験がない", rid,
                  f"{text(rid)}: 要求の文に「{said}」、試験{len(both)}件",
                  "拒否する条件なら拒否される例の試験を足す。そうでなければ、許可だけでよい理由と承認者を要求に記録する。",
                  ROLE["qa"], "1.4", status="不明")
            elif not denied and sure == "maybe":
                A("TA-30", "Medium", "拒否の条件かもしれない文があり、拒否される例の試験がない", rid,
                  f"{text(rid)}: 要求の文に「{said}」、試験{len(both)}件",
                  "拒否する条件なら拒否される例の試験を足す。そうでなければ、許可だけでよい理由と承認者を要求に記録する。",
                  ROLE["qa"], "1.4", status="候補")
            elif not denied:
                (pair_blank if unset else pair_bad).append(rid)
                A("TA-30", "Medium" if unset else "High",
                  "拒否の条件がある要求で、許可・拒否の区分が未記入の試験がある" if unset
                  else "要求に拒否の条件があるのに、拒否される例の試験がない", rid,
                  f"{text(rid)}: 要求の文に「{said}」、"
                  + (f"区分が空欄の試験 {unset}件" if unset else f"試験{len(both)}件すべて許可"),
                  "試験ごとに許可・拒否を記入する。" if unset
                  else "拒否される例の試験を足すか、許可だけでよい理由と承認者を要求に記録する。",
                  ROLE["qa"], "1.4", **({"status": "不明"} if unset else {}))
        edge = _EDGE_WORDS.search(body)
        if edge and len(own) < 2:
            A("TA-31", "Medium", "境界の両側を確かめる試験が足りない", rid,
              f"{text(rid)}: 要求の文に「{_chars(edge[0])}」、必須試験 {len(own)}件",
              "境界ちょうどの値と、1つ外の値の試験を足す。", ROLE["qa"], "1.24")
    if not pair_seen and not pair_bad and not pair_blank:
        pairs = _state("unknown", "重要な要求に対応する試験なし")
    elif pair_bad:
        pairs = _state("ng", f"片方だけ: {_list(pair_bad)}")
    elif pair_blank:
        pairs = _state("unknown", f"区分が未記入: {_list(pair_blank)}")
    else:
        pairs = _state("ok", f"重要な要求{pair_seen}件すべて許可・拒否の両方")

    # 確定した必須一覧との差
    bl = get(p, "requiredBaseline")
    diff: list[Dict] = []

    def changed_from_baseline(k: str, severity: str, what: str) -> None:
        diff.append({"key": k, "what": what})
        A("TA-24", severity, "確定した必須一覧が承認なしに変わっている", k,
          f"{k}: {what}（確定版 {text(either(get(bl, 'version'), '空欄'))}）",
          "変更の理由を確かめ、QA責任者が一覧を確定し直すまで保留する。", ROLE["qa"], "4.19")

    baseline: Dict
    if not arr(get(bl, "items")):
        baseline = _state("unknown", "必須一覧を確定した記録なし")
    else:
        now = {t["key"]: t for t in required}
        items_then = objs(get(bl, "items"))
        then = {_row_key(t) for t in items_then}
        for b in items_then:
            k = _row_key(b)
            current = now.get(k)
            if current is None:
                moved = next((x for x in required if same(get(x, "testId"), get(b, "testId")) and x["key"] not in then), None)
                changed_from_baseline(k, "Critical", "一覧から外れた" if moved is None else
                                      f"条件が「{text(nullish(get(b, 'condition'), ''))}」から"
                                      f"「{text(nullish(get(moved, 'condition'), ''))}」に変わった")
                continue
            if truthy(get(b, "critical")) and not truthy(get(current, "critical")):
                changed_from_baseline(k, "Critical", "重要の指定が外れた")
            ch = [label for f, label in (("reqId", "要求"), ("title", "確認内容"), ("polarity", "許可・拒否"))
                  if not same(nullish(get(b, f), ""), nullish(get(current, f), ""))]
            if ch:
                changed_from_baseline(k, "High", f"{'・'.join(ch)}が変わった")
        added = sum(1 for t in required if t["key"] not in then)
        au = authority(p, get(bl, "approvedBy"), "baseline", authors)
        if diff:
            baseline = _state("ng", f"確定後の変更 {len(diff)}件: {_list([d['key'] + ' ' + d['what'] for d in diff], 3)}")
        elif au["state"] != "ok":
            baseline = _state(au["state"], f"一覧の承認者を認められない: {au['why']}")
        elif blank_marks := [_row_key(b) for b in items_then if not isinstance(get(b, "critical"), bool)]:
            baseline = _state("unknown", f"確定した一覧に、重要かどうかの記録がない: {_list(blank_marks)}")
        elif not _valid_date(get(bl, "at")):
            baseline = _state("unknown", "必須一覧を確定した日の記録なし")
        else:
            baseline = _state("ok", f"確定版 {text(either(get(bl, 'version'), '空欄'))}（{text(get(bl, 'approvedBy'))}、"
                              f"{text(either(get(bl, 'at'), '日付なし'))}）と一致"
                              + (f"。確定後の追加 {added}件" if added else ""))
    # 同じ試験の定義が2通りあると、どちらを必須とするか決められない
    if clash and baseline["state"] == "ok":
        baseline = _state("unknown", f"必須一覧に内容の違う重複がある: {_list(uniq(clash))}")
    baseline = {**baseline, "diff": diff}

    # 標本の結果から言える範囲（失敗0件の片側95%上限、それ以外は両側95%区間）
    def bound(x: Dict) -> Dict:
        n, f, allow = num(get(x, "trials")), num(get(x, "failures")), num(get(x, "allowRate"))
        if n is None or not n > 0 or f is None or f > n:
            return {**x, "upper": None, "low": None, "high": None, "needed": None, "ok": None}
        w = _wilson(n - f, n)
        raw = 100 - _wilson_raw(n - f, n)["low"] if f else (1 - 0.05 ** div(1, n)) * 100
        upper = round_(100 - w["low"], 2) if f else round_(raw, 2)
        return {**x, "upper": upper, **w,
                "needed": _zero_failure_runs(div(allow, 100)) if allow is not None and 0 < allow < 100 else None,
                "ok": None if allow is None else raw <= allow + 1e-9}  # 丸めた上限で比べると、わずかに超えるものを見逃す

    samples = [bound(x) for x in objs(get(p, "samples"))]
    for x in samples:
        if x["ok"] is True:
            continue
        sid = get(x, "id")
        unfilled = x["ok"] is None
        if unfilled:
            evidence = f"{text(sid)}: 計算できない"
        else:
            need = x["needed"]
            evidence = (f"{text(sid)}: {text(get(x, 'trials'))}回中の失敗{text(get(x, 'failures'))}件。"
                        f"失敗の率の上限 {text(x['upper'])}%、許容 {text(get(x, 'allowRate'))}%"
                        + ("（丸める前の値では許容を超える）" if x["upper"] <= number(get(x, "allowRate")) else "")
                        + (f"、失敗0件で必要な回数 {text(need)}回" if truthy(need) else ""))
        A("TA-29", "Medium", "標本の件数か許容する失敗の率が未入力" if unfilled else "回数が足りず、許容する失敗の率を満たすと言えない", sid,
          evidence, "回数を増やすか、言える範囲を付けて報告する。", ROLE["qa"], "3.25", **({"status": "不明"} if unfilled else {}))

    pol = uniq(x for x in (get(t, "polarity") for t in required) if x in ("allow", "deny"))
    if len(pol) == 1:
        A("TA-18", "High", "拒否される例の試験がない" if pol[0] == "allow" else "成功する例の試験がない", "required",
          f"必須一覧の許可・拒否区分が「{'許可' if pol[0] == 'allow' else '拒否'}」だけ", "各条件について成功例と拒否例を対にする。", ROLE["qa"], "1.4")

    # ミューテーション
    mutation = None
    m = get(p, "mutation")
    counts = ("planned", "buildFail", "equivalent", "detected", "survived", "undetermined")
    if truthy(m) and (any(has(get(m, k)) for k in counts) or arr(get(m, "criticalSurvived"))):
        planned = num(get(m, "planned"))
        valid_m = (None if planned is None
                   else planned - either(num(get(m, "buildFail")), 0) - either(num(get(m, "equivalent")), 0))
        d = either(num(get(m, "detected")), 0)
        s = either(num(get(m, "survived")), 0)
        u = either(num(get(m, "undetermined")), 0)
        mutation = {"valid": valid_m, "detected": d, "survived": s, "undetermined": u, "score": pct(d, valid_m),
                    "executedScore": pct(d, plus(d, s)), "low": pct(d, valid_m), "high": pct(plus(d, u), valid_m),
                    "threshold": num(get(m, "threshold")), "criticalSurvived": arr(get(m, "criticalSurvived"))}
        parts = plus(plus(d, s), u)
        if valid_m is None:
            A("TA-23", "Medium", "意図的な誤りの計画件数がなく、検出率を計算できない", "mutation",
              f"検出{text(d)}、未検出{text(s)}、未判定{text(u)}", "計画件数と除外理由を記録する。", ROLE["qa"], "3.21",
              status="不明")
        elif not same(parts, valid_m):
            A("TA-15", "Medium", "意図的な誤りの内訳が合わない", "mutation",
              f"有効{text(valid_m)}件に対し、検出{text(d)}＋未検出{text(s)}＋未判定{text(u)}＝{text(parts)}件",
              "除外理由と未判定の件数を確認して集計をやり直す。", ROLE["qa"], "3.21")
        threshold, low, high = mutation["threshold"], mutation["low"], mutation["high"]
        rates = f"検出率 {text(low)}〜{text(high)}%、調査条件 {text(threshold)}%"
        if threshold is not None and low is not None and truthy(u) and lt(low, threshold) and ge(high, threshold):
            A("TA-14", "Medium", "未判定の結果次第で調査条件の合否が変わる", "mutation", rates,
              f"未判定{text(u)}件を先に解消する。", ROLE["qa"], "3.21")
        elif threshold is not None and high is not None and lt(high, threshold):
            A("TA-22", "Medium", "意図的な誤りの検出率が調査条件に届かない", "mutation", rates,
              "未検出の原因を、入力の不足と観測項目の不足に分けて試験を直す。", ROLE["qa"], "3.21")
        for c in mutation["criticalSurvived"]:
            A("TA-13", "Critical", "重要な誤りを試験が検出できない", c, f"未検出: {text(c)}",
              "検出率の高低を待たず、該当条件の試験を追加する。", ROLE["qa"], "3.21")

    # 反復試験
    repeat = None
    reps = objs(get(p, "repeats"))
    if reps:
        def results(r: Dict) -> list[Any]:
            return arr(get(r, "results"))

        done = [r for r in reps
                if ge(sum(1 for x in results(r) if x in ("pass", "fail")), either(get(r, "planned"), 1))]
        ok = sum(1 for r in done if all(x == "pass" for x in results(r)))
        ng = sum(1 for r in done if all(x == "fail" for x in results(r)))
        trials = [x for r in done for x in results(r)]
        repeat = {"cases": len(reps), "completed": len(done), "allPass": ok, "allFail": ng,
                  "mixed": len(done) - ok - ng, "agreement": pct(ok + ng, len(done)),
                  "allPassRate": pct(ok, len(done)), "anyPassRate": pct(len(done) - ng, len(done)),
                  "trialPassRate": pct(sum(1 for x in trials if x == "pass"), len(trials))}

        def unplanned(r: Dict) -> bool:
            return not gt(num(get(r, "planned")), 0)

        def case(r: Dict) -> str:
            notes = [x for x in ("" if isinstance(get(r, "critical"), bool) else "重要かどうか 未記入",
                                 "計画回数 空欄" if unplanned(r) else "") if x]
            return text(get(r, "caseId")) + (f"（{'、'.join(notes)}）" if notes else "")

        bad = [case(r) for r in reps if get(r, "critical") is not False
               and ("fail" in results(r) or unplanned(r) or not any(r is x for x in done))]
        if bad:
            A("TA-20", "High", "重要な反復試験に違反または未完了がある", bad[0], _list(bad),
              "一度でも違反した条件は合格にせず、計画回数を満たすまで保留する。", ROLE["qa"], "3.22")

    # 試験IDか版が空欄の不合格は、対象版の不合格でないと言い切れない。合否を読めない再実行も同じ
    def is_vague(r: Dict) -> bool:
        tid, at = get(r, "testId"), get(r, "version")
        if r["status"] not in ("fail", "error", "unknown"):
            return False
        if not has(tid) or (same(at, version) and r["status"] == "unknown") or (key_of_value(tid) in ids and not has(at)):
            return True
        return r["status"] != "unknown" and (not has(at) or _alike(at, version) or (
            same(at, version) and _row_key(r) not in required_keys and not unlisted_row(r)))

    vague = [r for r in classified if is_vague(r)]
    if vague:
        A("TA-24", "High", "対象版の結果か判別できない不合格・不明がある", "results",
          f"{len(vague)}行: {_list([either(get(r, 'testId'), '試験IDなし') for r in vague])}",
          "試験ID・版・合否を原本で確かめて補う。", ROLE["qa"], "4.19", status="不明")

    reasons: list[str] = []
    if not required:
        reasons.append("必須試験一覧がない")
    elif valid < len(needed):
        reasons.append(f"必須試験 {len(needed)}件のうち {len(needed) - valid}件で合格を確認できない")
    if not needed and required:
        reasons.append("必須試験がすべて対象外になっている")
    if baseline["state"] == "ng":
        reasons.append(f"必須一覧が確定後に変わった（{len(diff)}件）")
    if mutation and mutation["criticalSurvived"]:
        reasons.append(f"重要な誤りの未検出 {len(mutation['criticalSurvived'])}件")
    dep_crit = [t for t in impl + unk if truthy(get(t, "critical"))]
    if dep_crit:
        reasons.append(f"重要な試験 {len(dep_crit)}件の期待値が独立していない")
    if vague:
        reasons.append(f"対象版の結果か判別できない不合格・不明が {len(vague)}件ある")
    if conflicts:
        reasons.append("同じ実行番号に矛盾した結果がある")
    if _has_rule(F, "TA-20"):
        reasons.append("重要な反復試験に違反または未完了がある")
    return {
        "available": len(required) > 0 or len(rows) > 0, "version": version,
        "verdict": "受入保留の勧告" if reasons else "受入可の勧告", "reasons": reasons,
        "summary": {"required": len(required), "exempt": len(exempt), "needed": len(needed), "valid": valid,
                    "missing": len(needed) - valid, "sufficiency": sufficiency, "submitted": len(rows),
                    "reportedPass": reported_pass, "reportedRate": reported, "byState": by_state,
                    "breakdown": breakdown},
        "unread": unread, "items": items, "rows": classified, "independence": independence, "mutation": mutation, "repeat": repeat,
        "exemptions": exemptions, "optionalFails": optional_fails, "expected": expected, "source": source, "pairs": pairs,
        "baseline": baseline, "samples": samples, "findings": sort_findings(F),
    }


# ---- 要求仕様レビュー(語と条件の抜けの検出。結果は指摘候補) ----
_DOT = "[^\n\r\u2028\u2029]"


def _js_pattern(source: str) -> str:
    """カタログの正規表現を、JavaScript と同じ一致になるように直す。"""
    out: list[str] = []
    in_class = False
    i = 0
    while i < len(source):
        c = source[i]
        if c == "\\":
            pair = source[i : i + 2]
            if pair == r"\s":
                pair = WS if in_class else f"[{WS}]"
            elif pair == r"\S" and not in_class:
                pair = f"[^{WS}]"
            out.append(pair)
            i += 2
            continue
        if in_class:
            in_class = c != "]"
        elif c == "[":
            in_class = True
        elif c == ".":
            c = _DOT
        elif c == "$":
            c = r"\Z"
        out.append(c)
        i += 1
    return "".join(out)


def _units(s: str) -> str:
    """JavaScript の文字数(UTF-16)に合わせ、補助文字を2文字に分ける。"""
    if all(ord(c) <= 0xFFFF for c in s):
        return s
    raw = s.encode("utf-16-be", "surrogatepass")
    return "".join(chr(int.from_bytes(raw[i : i + 2], "big")) for i in range(0, len(raw), 2))


def _chars(s: str) -> str:
    """_units で分けた文字を戻す。"""
    return s.encode("utf-16-be", "surrogatepass").decode("utf-16-be", "surrogatepass")


_LIMIT = re.compile(
    r"([一-龥ァ-ヶーA-Za-z0-9]{2,16}?)(?:の|は)?(上限|下限|最大|最小|保存期間|有効期限|保持期間)(?:値|額|数)?"
    r"(?:は|を|が)?(?:、|,)?(?:1回)?([0-9０-９,]+)"
    rf"[{WS}]*(円|件|日|秒|分|時間|点|ポイント|年|か月|ヶ月|人|冊)"
)


@public
def review_requirements(p: Dict, cat: Dict) -> Dict:
    F = _Findings("要求レビュー")
    push = F.add
    reqs = objs(get(p, "requirements"))
    rules = [(r, [re.compile(_js_pattern(x), re.ASCII) for x in r["when"]],
              [re.compile(_js_pattern(x), re.ASCII) for x in r["unless"]],
              [(name, re.compile(_js_pattern(x), re.ASCII)) for name, x in arr(get(r, "items"))]) for r in cat["specRules"]]

    def rule_hits(body: str) -> list[tuple[Dict, str]]:
        found = []
        for rule, when, unless, required_items in rules:
            matches = (w.search(body) for w in when)
            hits = uniq(_chars(m[0]) for m in matches if m and m[0])
            if not hits or any(u.search(body) for u in unless):
                continue
            lack = [name for name, pattern in required_items if not pattern.search(body)]
            if get(rule, "items") is not UNDEF and not lack:
                continue
            missing = f"。書かれていない項目: {'、'.join(lack)}" if lack else ""
            found.append((rule, f"「{'」「'.join(hits)}」{missing}"))
        return found

    # 設計の内容にも、要求と同じ語句の規則を当てる
    designs = [d for d in arr(get(p, "designs")) if isinstance(d, dict) and has(get(d, "text"))]
    design_findings = [
        _finding("設計レビュー", rule["id"], rule["severity"], rule["title"], get(d, "id"), ev, rule["action"], ROLE["arch"],
                 rule["section"], status="候補", question=rule["question"])
        for d in designs for rule, ev in rule_hits(_units(text(get(d, "text"))))]
    seen: set[Any] = set()
    for r in reqs:
        body = _units(text(either(get(r, "text"), "")))
        rid = get(r, "id")
        for rule, ev in rule_hits(body):
            push(rule["id"], rule["severity"], rule["title"], rid, ev, rule["action"], ROLE["ba"], rule["section"],
                 status="候補", question=rule["question"])
        if not body.strip(WS_CHARS):
            push("RQ-20", "High", "要求本文が空", rid, "本文なし", "要求本文を記載する。", ROLE["ba"], "1.7")
        if not has(get(r, "version")) or not has(get(r, "approvedBy")):
            push("RQ-18", "High", "要求の版または承認者がない", rid,
                 f"版: {text(either(get(r, 'version'), '空欄'))}、承認者: {text(either(get(r, 'approvedBy'), '空欄'))}",
                 "業務責任者が版を指定して承認するまで、依存する実装を始めない。", ROLE["po"], "2.2")
        if key_of_value(rid) in seen:
            push("RQ-21", "High", "要求IDが重複", rid, "同じIDの要求が2件以上", "IDを振り直し、変更前後の対応を残す。", ROLE["ba"], "1.8")
        seen.add(key_of_value(rid))
    # 同じ対象に異なる数値: 「<対象>の上限は N 円」型を要求間で比較する
    lim: dict[str, list[Dict]] = {}
    digits = str.maketrans("０１２３４５６７８９", "0123456789")
    for r in reqs:
        for m in _LIMIT.finditer(_units(text(either(get(r, "text"), "")))):
            noun = _chars(m[1])
            lim.setdefault(f"{noun}|{m[2]}|{m[4]}", []).append(
                {"id": get(r, "id"), "v": m[3].translate(digits).replace(",", ""), "unit": m[4], "noun": noun,
                 "kind": m[2]})
    for v in lim.values():
        if len(uniq(x["v"] for x in v)) > 1:
            head = f"{v[0]['noun']}の{v[0]['kind']}"
            values = "、".join(f"{text(x['id'])}＝{x['v']}{x['unit']}" for x in v)
            push("RQ-19", "High", "要求どうしで数値が食い違う", join(uniq(x["id"] for x in v), "・"), f"{head}: {values}",
                 "正本を決め、食い違う要求を同じ変更番号で直す。", ROLE["po"], "1.9", status="候補",
                 question=f"{head}はどちらが正しいですか。")
    # 同じ主体と操作に許可と拒否がある要求。許可・拒否の語を除いた語の組が一致したときだけ候補にする
    says: list[Dict] = []
    for r in reqs:
        for sentence in re.split(r"[。\n]", text(either(get(r, "text"), ""))):
            deny = bool(re.search(r"(拒否|禁止|できない|認めない|不可)", sentence))
            allow = not deny and bool(re.search(r"(許可|できる|認める|可能)", sentence))
            if not deny and not allow:
                continue
            rest = re.sub(r"許可|拒否|禁止|認め|不可|可能", " ", sentence)
            words = sorted(uniq(re.findall(r"[一-龥ァ-ヶーA-Za-z0-9]+", rest)))
            if len(words) >= 2:
                says.append({"id": get(r, "id"), "deny": deny, "key": "|".join(words)})
    pairs_seen: set[str] = set()
    for a in says:
        for b in says:
            if a["deny"] or not b["deny"] or same(a["id"], b["id"]) or a["key"] != b["key"]:
                continue
            both = join((get(r, "id") for r in reqs if same(get(r, "id"), a["id"]) or same(get(r, "id"), b["id"])), "・")
            if both in pairs_seen:
                continue
            pairs_seen.add(both)
            what = "・".join(a["key"].split("|"))
            push("RQ-22", "High", "同じ主体と操作に許可と拒否の両方がある", both,
                 f"{text(a['id'])}は許可、{text(b['id'])}は拒否（{what}）", "どちらが正しいかを決め、条件が違うなら条件を書く。",
                 ROLE["po"], "1.9", status="候補", question=f"{what}は、許可と拒否のどちらが正しいですか。")
    opened = [f for f in F if not settled(p, f)]
    flagged = uniq(part for f in opened for part in f["target"].split("・"))
    return {"available": len(reqs) > 0, "total": len(reqs), "flagged": len(flagged),
            "clean": len(reqs) - len(flagged), "open": len(opened),
            "designs": {"total": len(arr(get(p, "designs"))), "read": len(designs),
                        "findings": sort_findings(design_findings)},
            "openMajor": sum(1 for f in opened if _serious(f)), "findings": sort_findings(F)}


# ---- 追跡(要求→設計→変更→試験→結果) ----
def _flat(v: Any) -> str:
    return _trim(unicodedata.normalize("NFKC", text(nullish(v, ""))))


_SEPARATOR = re.compile(rf"[{WS}、,;:・/&+]")
_NEXT_PAIR = re.compile(rf"([^:]*?)[{WS}・/&+]+([^{WS}・/&+:]+[{WS}]*:.*)", re.S)


def _basis_of(d: Dict, based: list[Dict]) -> tuple[dict[Any, list[str]], list[str]]:
    """設計が根拠にした要求の版。「v1」なら対応する要求すべて、「R1:v2、R2:v1」「R1 v2 R2 v1」「R1・R2:v1」なら要求ごと。

    返すのは要求番号から版の一覧への対応と、要求か版を読み取れない書き方。
    """
    v = _flat(get(d, "reqVersion"))
    versions: dict[Any, list[str]] = {key_of_value(get(r, "id")): [] for r in based}
    lost: list[str] = []

    def named(x: str) -> list[Dict]:
        return [r for r in based if _flat(get(r, "id")).lower() == _flat(x).lower()]

    def take(body: str, found: list[Dict], label: str) -> None:
        """区切りの記号が残る版や、大文字と小文字だけが違う版は、前の版とは決めない。"""
        ver = _flat(_written(body, False, True))
        for r in found if ver else []:
            now = _flat(get(r, "version"))
            if ver != now and now and (ver.lower() == now.lower() or any(c not in now for c in _SEPARATOR.findall(ver))):
                lost.append(label)
            else:
                versions[key_of_value(get(r, "id"))].append(ver)

    def pairs(x: str) -> list[str]:
        k = re.split(rf"[{WS}]+", x)
        if ":" in x or len(k) % 2 or not all(named(y) for y in k[::2]):
            return [x]
        return [f"{a}:{b}" for a, b in zip(k[::2], k[1::2], strict=True)]

    parts = [y for x in re.split(r"[、,;\n]+", v) if _trim(x) for y in pairs(_trim(x))]
    if not any(":" in x for x in parts):
        take(v, based, v)
        return versions, lost
    ids: list[str] = []
    for part in parts:
        rest = part
        while rest:
            left, colon, after = rest.partition(":")
            if _trim(left):
                ids.append(_trim(left))
            if not colon:
                break
            following = _NEXT_PAIR.fullmatch(after)
            ver, rest = (_trim(following[1]), following[2]) if following else (_trim(after), "")
            for x in ids:
                units = [x, *re.split(r"[・/&+]", x)]
                found = [r for r in based if any(r is y for u in units for y in named(u))]
                if not found:
                    lost.append(x)
                take(ver, found, x)
            ids = []
    return versions, [*lost, *ids]


def _base_reqs(d: Dict, reqs: list[Dict]) -> list[Dict]:
    return [r for r in reqs if any(_same_text(x, get(r, "id")) for x in arr(get(d, "reqIds")))]


def _old_basis(found: list[str], r: Dict) -> bool:
    """現在と違う版が1つでもあれば、前の版を根拠にしている。全角と半角の違いは同じ版とみなす。"""
    current = get(r, "version")
    return has(current) and any(x != _flat(current) for x in found)


@public
def check_trace(p: Dict, audit: Dict | None = None) -> Dict:
    audit = audit_tests(p) if audit is None else audit
    F = _Findings("品質ゲート")
    A = F.add
    reqs = objs(get(p, "requirements"))
    changes = objs(get(p, "changes"))
    designs = objs(get(p, "designs"))
    req_ids = {key_of_value(get(r, "id")) for r in reqs}
    version = either(get(get(p, "project"), "candidateVersion"), "")
    no_version: list[str] = []

    def trace(r: Dict) -> Dict:
        rid = get(r, "id")
        ts = [t for t in audit["items"] if same(get(t, "reqId"), rid)]
        cs = [c for c in changes if includes(arr(get(c, "reqIds")), rid)]
        ds = [d for d in designs if includes(arr(get(d, "reqIds")), rid)]
        need = [t for t in ts if not t["state"].startswith("対象外")]
        ok = _count(need, "state", "合格確定")
        gaps = []
        if not ds and designs:
            gaps.append("設計なし")
        if not cs and changes:
            gaps.append("変更なし")
        if not ts:
            gaps.append("必須試験なし")
        elif not need:
            gaps.append("試験がすべて対象外")
        elif ok < len(need):
            gaps.append(f"合格未確認{len(need) - ok}件")
        current = get(r, "version")
        stale = [t for t in need if has(get(t, "reqVersion")) and has(current) and not same(get(t, "reqVersion"), current)]
        unsure = [t for t in need if truthy(get(t, "critical")) and not has(get(t, "reqVersion"))]
        if stale:
            gaps.append(f"前の版の要求が根拠{len(stale)}件")
        bases = [_basis_of(d, _base_reqs(d, reqs)) for d in ds]
        rkey = key_of_value(rid)
        old_designs = sum(1 for of, _ in bases if _old_basis(of.get(rkey, []), r))
        unread = sum(1 for of, lost in bases if lost and not of.get(rkey, []))
        if old_designs:
            gaps.append(f"前の版の要求が設計の根拠{old_designs}件")
        for t in stale:
            A("TR-16", "Critical" if truthy(get(r, "critical")) or truthy(get(t, "critical")) else "High",
              "前の版の要求を根拠にした試験がある", t["key"],
              f"{t['key']}: 根拠 {text(rid)} {text(get(t, 'reqVersion'))}、現在 {text(current)}",
              "要求の変更点と期待値を見直し、根拠の版を更新してから再実行する。", ROLE["qa"], "1.4")
        no_version.extend(t["key"] for t in unsure)
        return {"unsure": len(unsure) + unread, "stale": len(stale), "reqId": rid, "text": get(r, "text"), "critical": truthy(get(r, "critical")),
                "designs": [get(d, "id") for d in ds], "changes": [get(c, "id") for c in cs],
                "tests": [t["key"] for t in ts], "passed": ok, "needed": len(need), "gaps": gaps}

    rows = [trace(r) for r in reqs]
    if no_version:
        count = sum(1 for t in audit["items"] if truthy(get(t, "critical")) and key_of_value(get(t, "reqId")) in req_ids
                    and not t["state"].startswith("対象外"))
        for k in ["required"] if count == len(no_version) and count > 1 else no_version:
            A("TR-16", "Medium", "根拠にした要求の版の記録がない", k,
              f"重要な必須試験{count}件すべてで、根拠にした要求の版が空欄" if k == "required" else f"{k}: 根拠にした要求の版 空欄",
              "試験ごとに、根拠にした要求の版を記録する。", ROLE["qa"], "1.4", status="不明")
    named = [d for d in arr(get(p, "designs")) if isinstance(d, dict)]
    design_ids = [get(d, "id") for d in named]
    twins = uniq(x for i, x in enumerate(design_ids) if has(x) and any(same(x, y) for y in design_ids[:i]))
    for x in twins:
        A("TR-26", "Medium", "設計の番号が重複している", x, f"{text(x)}: {sum(1 for y in design_ids if same(x, y))}件",
          "番号を振り直す。重複している間は、内容の指摘を却下や解消にできない。", ROLE["arch"], "2.15", status="不明")
    # 設計の内容・版・承認者・根拠にした要求の版
    for d in named:
        did = get(d, "id")
        if not any(has(get(d, k)) for k in ("text", "version", "approvedBy", "reqVersion")):
            A("TR-24", "Low", "設計の内容と版の記録がなく、点検できない", did,
              f"{text(did)}: 内容・版・承認者・根拠にした要求の版が空欄",
              "設計の要点と版、承認者、根拠にした要求の版を記録する。", ROLE["arch"], "2.15")
            continue
        based = _base_reqs(d, reqs)
        basis, lost = _basis_of(d, based)

        def basis_for(r: Dict, basis: dict[Any, list[str]] = basis) -> list[str]:
            return basis.get(key_of_value(get(r, "id")), [])

        old = [r for r in based if _old_basis(basis_for(r), r)]
        none = [r for r in based if not basis_for(r)]
        unread = bool(lost and none)
        if old:
            detail = _list([f"{text(get(r, 'id'))} 根拠 {'と'.join(uniq(basis_for(r)))}・現在 {text(get(r, 'version'))}" for r in old])
            A("TR-22", "Critical" if any(truthy(get(r, "critical")) for r in old) else "High", "前の版の要求を根拠にした設計がある",
              did, f"{text(did)}: {detail}", "要求の変更点を設計に反映し、根拠の版を更新して承認を受け直す。", ROLE["arch"], "1.4")
        missing = [label for bad, label in (
            (not has(get(d, "version")), "設計の版"), (not has(get(d, "approvedBy")), "承認者"),
            (not has(get(d, "reqVersion")) or (bool(none) and not unread), "根拠にした要求の版"),
        ) if bad]
        if unread:
            A("TR-25", "Medium", "根拠にした要求の版を読めず、古いかどうか分からない", did,
              f"{text(did)}: 「{_flat(get(d, 'reqVersion'))}」。版の分からない要求 {_list([get(r, 'id') for r in none])}",
              "「R1:v2、R2:v1」のように、要求の番号ごとに版を書く。", ROLE["arch"], "1.4", status="不明")
        if missing:
            A("TR-23", "Medium", "設計の版か承認の記録がない", did, f"{text(did)}: 空欄 {'・'.join(missing)}",
              "版と承認者を記録し、根拠にした要求の版を要求ごとに書く。", ROLE["arch"], "2.15")
    for r in rows:
        rid = r["reqId"]
        if "試験がすべて対象外" in r["gaps"]:
            A("TR-15", "Critical" if r["critical"] else "High", "要求の必須試験がすべて対象外になっている", rid,
              f"{text(rid)}: 対応する{len(r['tests'])}件がすべて対象外",
              "少なくとも1件は確かめるか、要求そのものを対象から外す承認を受ける。", ROLE["qa"], "1.4")
        if "必須試験なし" in r["gaps"]:
            A("TR-01", "Critical" if r["critical"] else "High", "要求に対応する必須試験がない", rid,
              f"{text(rid)}: 必須一覧に対応する試験が0件", "許可・拒否・境界の試験を必須一覧に追加する。", ROLE["qa"], "4.19")
        if "設計なし" in r["gaps"]:
            A("TR-02", "Medium", "要求に対応する設計がない", rid, f"{text(rid)}: 対応する設計が0件",
              "設計との対応を記録するか、設計不要の理由を残す。", ROLE["arch"], "2.15")
        if "変更なし" in r["gaps"]:
            A("TR-03", "Medium", "要求に対応する変更がない", rid, f"{text(rid)}: 対応する変更が0件",
              "未着手か対応付けの漏れかを確認する。", ROLE["dev"], "3.1")
    orphan = uniq(t["key"] for t in audit["items"]
                  if not has(get(t, "reqId")) or key_of_value(get(t, "reqId")) not in req_ids)
    if orphan and reqs:
        A("TR-04", "Medium", "要求に結び付かない必須試験がある", orphan[0], _list(orphan),
          "対応する要求IDを付けるか、必須一覧から外す理由を残す。", ROLE["qa"], "3.1")
    ai_runs = objs(get(p, "aiRuns"))
    run_by_id = {key_of_value(get(r, "id")): r for r in ai_runs}
    run_ids = set(run_by_id)
    people = objs(get(p, "people"))
    needs = objs(get(p, "roleNeeds"))

    def able(person: Dict, role: str) -> bool:
        n = next((x for x in needs if same(get(x, "role"), role)), None)
        return ge(either(num(get(levels_of(person), role)), 0), either(num(get(n, "requiredLevel")), 2))

    for c in changes:
        cid = get(c, "id")
        linked = arr(get(c, "reqIds"))
        unknown_req = [x for x in linked if key_of_value(x) not in req_ids]
        reviewer, reviewed, author = get(c, "reviewer"), get(c, "reviewedVersion"), get(c, "author")
        control, approver = get(c, "controlChange"), get(c, "controlApprovedBy")
        crit = "Critical" if truthy(get(c, "critical")) else "High"
        if not linked or unknown_req:
            A("TR-05", "High", "変更の根拠となる要求がない", cid,
              f"存在しない要求ID: {_list(unknown_req)}" if linked else "要求IDの記載なし",
              "根拠となる要求を特定するか、差分から外す。", ROLE["arch"], "1.22")
        if not has(reviewer):
            A("TR-06", crit, "独立レビューの記録がない", cid, f"作成者 {text(either(get(c, 'author'), '不明'))}、審査者 空欄",
              "作成者以外の審査者が最終差分を確認する。", ROLE["arch"], "2.2")
        elif not has(author):
            A("TR-11", "High", "作成者の記録がなく、独立レビューか判断できない", cid, f"作成者 空欄、審査者 {text(reviewer)}",
              "作成者を記録し、審査者と別人であることを確かめる。", ROLE["arch"], "2.2", status="不明")
        elif _same_person(reviewer, author):
            A("TR-07", crit, "作成者が自分の変更を審査している", cid, f"作成者 {text(author)}、審査者 {text(reviewer)}",
              "作成者以外の審査者を確保し、できるまで対象を縮小または保留する。", ROLE["arch"], "5.2")
        if has(reviewer) and has(reviewed) and not same(reviewed, version):
            A("TR-08", "High", "審査した版と提出版が違う", cid, f"審査 {text(reviewed)}、提出 {text(either(version, '未指定'))}",
              "影響を受ける承認を失効させ、最終差分で再審査する。", ROLE["arch"], "4.20")
        if has(reviewer) and not has(reviewed):
            A("TR-08", "Medium", "審査した版の記録がない", cid, f"審査者 {text(reviewer)}、審査した版 空欄",
              "審査した版を記録する。", ROLE["arch"], "4.20")
        if has(reviewer) and not _same_person(reviewer, author):
            who = _trim(reviewer)
            person = next((x for x in people if _same_text(get(x, "id"), who)), None)
            if is_ai_name(p, who):
                A("TR-19", crit, "審査者がAIで、人による独立レビューがない", cid,
                  f"作成者 {text(either(author, '不明'))}、審査者 {who}", "作成者以外の人が最終差分を審査する。AIの指摘は審査の材料として使う。",
                  ROLE["arch"], "4.2")
            elif person is None:
                A("TR-20", "Medium", "審査者を要員表で確かめられない", cid, f"審査者 {who} は要員表にない",
                  "審査者を要員表に登録し、役割と段階を記録する。", ROLE["arch"], "5.23", status="不明")
            elif truthy(get(person, "trainee")) or not (able(person, "R08") or able(person, "R11")):
                short = ("育成中" if truthy(get(person, "trainee"))
                         else f"{ROLE['arch']}・{ROLE['qa']}のどちらも必要な段階に達していない")
                A("TR-21", crit, "審査者が審査に必要な段階に達していない", cid, f"審査者 {who}: {short}",
                  "必要な段階に達した審査者が審査し直す。", ROLE["arch"], "5.23")
        mine = [get(r, "id") for r in ai_runs if _same_text(get(r, "changeId"), cid)]
        if get(c, "aiUsed") is False and (mine or arr(get(c, "aiRunIds"))):
            A("TR-17", "High", "AIを使っていないと申告した変更に実行記録がある", cid,
              f"申告「利用なし」、実行記録 {_list(uniq([*mine, *arr(get(c, 'aiRunIds'))]))}",
              "作成者に確かめ、申告か記録を訂正する。使った範囲を審査し直す。", ROLE["dev"], "5.10")
        if truthy(get(c, "aiUsed")) and arr(get(c, "aiRunIds")):
            extra_runs = [x for x in mine if not includes(arr(get(c, "aiRunIds")), x)]
            if extra_runs:
                A("TR-18", "Medium", "変更に書かれていないAI実行の記録がある", cid, f"変更に記載のない実行: {_list(extra_runs)}",
                  "実行の目的と採否を確かめ、変更に対応付ける。", ROLE["dev"], "2.5", status="不明")
        if truthy(control) and not has(approver):
            A("TR-09", "Critical", "試験・CI・保護設定の変更に別の承認がない", cid, "制御の変更あり、承認者 空欄",
              "制御の変更を差分から分け、QAの承認を先に受ける。", ROLE["qa"], "4.3")
        if truthy(control) and has(approver):
            au = ({"state": "ng", "why": f"作成者・承認者とも {text(author)}"} if _same_person(approver, author)
                  else authority(p, approver, "control"))
            if au["state"] == "ng":
                A("TR-09", "Critical", "制御の変更を、権限のない人か作成者が承認している", cid, au["why"], "作成者以外のQAの承認を受ける。",
                  ROLE["qa"], "4.3")
            if au["state"] == "unknown":
                A("TR-09", "High", "制御の変更の承認者に権限があるか確かめられない", cid, au["why"],
                  "承認者を要員表に登録し、役割を記録する。", ROLE["qa"], "5.2", status="不明")
        if not has(control):
            A("TR-12", "Medium", "試験・CI・保護設定を変えたかどうかの記録がない", cid, "制御の変更 空欄",
              "差分を見て、変更の有無を記録する。", ROLE["qa"], "4.3", status="不明")
        lost = [x for x in arr(get(c, "aiRunIds")) if key_of_value(x) not in run_ids]
        if lost:
            A("TR-13", "High", "変更に書かれたAI実行の記録が見つからない", cid, f"実行記録にないID: {_list(lost)}",
              "実行記録を取り寄せ、利用範囲を照合する。", ROLE["dev"], "2.5", status="不明")
        moved = [(x, get(run_by_id[key_of_value(x)], "changeId")) for x in arr(get(c, "aiRunIds")) if key_of_value(x) in run_by_id]
        others = [(x, at) for x, at in moved if has(at) and not _same_text(at, cid)]
        if others:
            A("TR-13", "High", "変更に書かれたAI実行が、別の変更の記録になっている", cid,
              _list([f"{text(x)} の変更ID {text(at)}" for x, at in others]),
              "実行記録と変更台帳のどちらが正しいかを確かめ、訂正する。", ROLE["dev"], "2.5", status="不明")
        if not has(get(c, "aiUsed")):
            A("TR-14", "Medium", "AIを使ったかどうかの記録がない", cid, "AI利用 空欄", "AI利用の有無を作成者に確かめて記録する。",
              ROLE["dev"], "2.5", status="不明")
        if truthy(get(c, "aiUsed")) and not arr(get(c, "aiRunIds")):
            A("TR-10", "High", "AIを使った変更に実行記録がない", cid, "AI利用あり、実行ID 空欄",
              "実行記録を照合し、作業目的・採否・利用構成をたどれるようにする。", ROLE["dev"], "2.5")
    full = sum(1 for r in rows if not r["gaps"])
    # 台帳にない要求番号への参照は、要求の行が落ちたことを示すかもしれない。重要かどうかの空欄を「重要でない」と読まない
    named = [i for x in [*audit["items"], *changes, *designs]
             for i in (arr(get(x, "reqIds")) if truthy(get(x, "reqIds")) else [get(x, "reqId")] if has(get(x, "reqId")) else [])]
    lost = uniq(i for i in named if key_of_value(i) not in req_ids)
    unmarked = uniq([*(get(r, "id") for r in reqs if not isinstance(get(r, "critical"), bool)),
                     *(i["key"] for i in audit["items"] if not isinstance(get(i, "critical"), bool))])
    baseless = [get(c, "id") for c in objs(get(p, "changes")) if not arr(get(c, "reqIds"))]

    def is_soft(r: Dict) -> bool:
        """重要な要求なのに、結び付く試験がどれも重要でない"""
        own = [i for i in audit["items"] if _same_text(get(i, "reqId"), get(r, "id"))]
        return get(r, "critical") is True and bool(own) and not any(get(i, "critical") is True for i in own)

    soft = [get(r, "id") for r in reqs if is_soft(r)]
    return {"available": len(reqs) > 0, "rows": rows, "lost": lost, "unmarked": unmarked, "baseless": baseless, "soft": soft,
            "unsure": no_version, "unread": uniq(f["target"] for f in F if f["ruleId"] == "TR-25"),
            "twins": uniq(f["target"] for f in F if f["ruleId"] == "TR-26"), "coverage": pct(full, len(rows)), "complete": full, "findings": sort_findings(F)}


# ---- 品質ゲート G0〜G5 ----
def _state(state: str, evidence: Any) -> Dict:
    return {"state": state, "evidence": evidence}


def _treated(r: Dict) -> bool:
    return get(r, "state") == "効果確認済み" and has(get(r, "verifiedBy"))


def _unsure_risk(p: Dict) -> list[Dict]:
    """許容しないかどうかが未記入の、対策が済んでいないリスク"""
    return [r for r in objs(get(p, "risks")) if not isinstance(get(r, "intolerable"), bool) and not _treated(r)]


def _untreated(p: Dict) -> list[Dict]:
    return [r for r in objs(get(p, "risks")) if truthy(get(r, "intolerable")) and not _treated(r)]


@public
def evaluate_gates(p: Dict, cat: Dict, ctx: Dict | None = None) -> Dict:
    ctx = ctx or {}
    audit = ctx.get("audit") or audit_tests(p)
    trace = ctx.get("trace") or check_trace(p, audit)
    spec = ctx.get("spec") or review_requirements(p, cat)
    guard = ctx.get("guard") or check_guardrails(p, cat)
    manual = either(get(p, "gates"), {})
    changes = objs(get(p, "changes"))
    version = either(get(get(p, "project"), "candidateVersion"), "")
    rel = either(get(p, "release"), {})
    defects = get(p, "defects")
    open_defects = [d for d in objs(defects) if get(d, "status") != "closed"]
    policy = get(p, "aiPolicy")
    F: list[Dict] = []

    def results_of(test_id: Any) -> list[Any]:
        return [get(r, "status") for r in audit["rows"]
                if _same_text(get(r, "testId"), test_id) and same(get(r, "version"), version)]

    def dismissed(d: Dict) -> bool:
        return get(d, "closedAs") in ("重複", "却下")

    def settled_defect(d: Dict) -> bool:
        """重複・却下で閉じたもの。理由と判断者があれば、直した不具合ではないので再現試験を求めない"""
        return dismissed(d) and has(get(d, "closeReason")) and has(get(d, "closedBy"))

    for d in objs(defects):
        major, did, tid = _not_minor(d), get(d, "id"), get(d, "testId")
        closed = get(d, "status") == "closed"
        if closed and major and not settled_defect(d):
            got = results_of(tid) if has(tid) and has(version) else []
            if "pass" not in got or "fail" in got or "error" in got:
                what = (f"{text(get(d, 'closedAs'))}として閉じた理由と判断者の記録がそろっていない" if dismissed(d) else f"再現試験 {text(tid)} が対象版 {text(either(version, '未入力'))} で合格していない" if has(tid)
                        else "再現試験 空欄")
                F.append(_finding("品質ゲート", "DF-01", "Medium", "解決した重大な不具合の再現試験を確かめられない", did,
                                  f"{text(did)}（{text(either(get(d, 'severity'), '重大度 空欄'))}）: {what}",
                                  "不具合を再現する試験を必須一覧に加え、対象版で合格させる。", ROLE["qa"], "1.36", status="不明"))
        if truthy(get(d, "escaped")) and not closed and major:
            change = f"（変更 {text(get(d, 'changeId'))}）" if has(get(d, "changeId")) else ""
            F.append(_finding("品質ゲート", "DF-02", get(d, "severity") if get(d, "severity") in SEV else "High", "本番で見つかった重大な不具合が未解決", did,
                              f"{text(did)}{change}: {text(either(get(d, 'title'), ''))}",
                              "観測の満了を待たず、影響の範囲と復旧の方法を決める。", ROLE["ops"], "3.15"))

    def by_finding(ids: list[str], ok: str) -> Dict:
        hits = [f for f in trace["findings"] if f["ruleId"] in ids]
        if not changes:
            return _state("unknown", "変更の記録なし")
        if hits:
            state = "unknown" if all(f["status"] == "不明" for f in hits) else "ng"
            return _state(state, _list([f"{f['target']} {f['title']}" for f in hits], 3))
        return _state("ok", ok)

    def limits() -> Dict:
        lim = either(policy, {})
        miss = [label for k, label in (("maxRuns", "回数"), ("maxMinutes", "時間"), ("maxCost", "費用"), ("maxSameFail", "同じ失敗の回数"))
                if not gt(num(get(lim, k)), 0)]
        if not truthy(policy):
            return _state("unknown", "利用方針の入力なし")
        if miss:
            return _state("ng", f"未設定: {'・'.join(miss)}")
        return _state("ok", f"{text(lim['maxRuns'])}回・{text(lim['maxMinutes'])}分・{text(lim['maxCost'])}円")

    def controls() -> Dict:
        c = guard["controlTest"]
        if not c:
            return _state("unknown", "遮断試験の記録なし")
        if c["denyDone"] or c["denyUnknown"] or c["denyUnlogged"] or not c["denyPlanned"] or not c["allowDone"]:
            detail = (f"禁止操作{c['denyPlanned']}件のうち遮断確認{c['denyBlocked']}件、許可操作の成立{c['allowDone']}件"
                      if c["denyPlanned"] else "禁止操作の試験が0件")
            return _state("ng", detail)
        if c["blank"]:
            return _state("unknown", f"記録の欠落 {c['blank']}件")
        if c["stale"]:
            return _state("unknown", c["stale"])
        return _state("ok", f"禁止操作{c['denyPlanned']}件をすべて遮断・記録")

    def req_approved() -> Dict:
        r = objs(get(p, "requirements"))
        ng = [x for x in r if not has(get(x, "version")) or not has(get(x, "approvedBy"))]
        own = _authors_of(p)
        odd = [x for x in r if has(get(x, "approvedBy"))
               and (is_ai_name(p, get(x, "approvedBy")) or any(_same_person(a, get(x, "approvedBy")) for a in own))]
        if not r:
            return _state("unknown", "要求の入力なし")
        if ng or odd:
            names = _list([f"{text(get(x, 'id'))}（{text(get(x, 'approvedBy'))}）" for x in odd])
            return _state("ng", "、".join(x for x in (f"未承認: {_list([get(x, 'id') for x in ng])}" if ng else "",
                                                     f"承認者が変更の作成者かAI: {names}" if odd else "") if x))
        return _state("ok", f"{len(r)}件すべて承認済み")

    def req_clean() -> Dict:
        if not spec["available"]:
            return _state("unknown", "要求の入力なし")
        if spec["openMajor"]:
            return _state("ng", f"Critical・Highの指摘 {spec['openMajor']}件が未処理")
        return _state("ok", "Critical・Highの未処理なし")

    def basis_only() -> Dict:
        i = audit["independence"]
        if not i:
            return _state("unknown", "期待値の根拠の記録なし")
        if i["implDependent"] + i["unknown"]:
            return _state("ng", f"実装由来{i['implDependent']}件・根拠不明{i['unknown']}件")
        return _state("ok", f"{i['reviewed']}件すべて独立した根拠")

    def basis() -> Dict:
        b, expected = basis_only(), audit["expected"]
        if b["state"] == "ng" or expected["state"] == "ok":
            return b
        if b["state"] == "unknown" and expected["state"] == "unknown":
            return _state("unknown", join([b["evidence"], expected["evidence"]], "、"))
        return _state(expected["state"], expected["evidence"])

    # 取込み前以降の申告は、判定した対象版と同じときだけ使う
    def declared(v: Any, versioned: bool) -> Dict:
        st, note, at = get(v, "state"), get(v, "note"), get(v, "version")
        r = _state(st if st in ("ok", "ng", "na") else "unknown", either(note, "" if truthy(st) else "申告なし"))
        if r["state"] == "na" and not has(note):
            r = _state("unknown", "非該当の理由が空欄")
        if r["state"] == "ok" and not has(note):
            r = _state("unknown", "成立の申告に、記録の所在の記入がない")
        if versioned and r["state"] in ("ok", "na") and (not has(at) or not same(at, version)):
            r = _state("unknown", f"前の版（{text(at)}）の確認。対象版 {text(either(version, '未入力'))} で確かめ直す" if has(at)
                       else "判定した版の記録なし")
        return r

    impact = get(get(p, "project"), "impact")

    def expert(v: Any) -> Dict:
        im = either(impact, "")
        if im in ("中", "小"):
            return _state("na", f"影響度「{im}」のため求めない")
        if im != "大":
            return _state("unknown", "影響度が未入力")
        return _state("unknown", "影響度「大」の案件では非該当にできない") if get(v, "state") == "na" else declared(v, True)

    def leftover(v: Any) -> Dict:
        issues = objs(get(p, "issues"))
        opened = [i for i in issues if get(i, "status") != "closed"]
        ng = [i for i in opened if not has(get(i, "owner")) or not has(get(i, "due"))]
        if not issues:
            return declared(v, True)
        if ng:
            return _state("ng", f"担当か期限のない課題: {_list([get(i, 'id') for i in ng])}")
        as_of = get(get(p, "project"), "asOf")
        unsure = [i for i in opened if _past(get(i, "due"), as_of) is not False]
        if unsure:
            return _state("unknown", _list([f"{text(get(i, 'id'))} の期限 {text(get(i, 'due'))} を過ぎている" if _past(get(i, "due"), as_of)
                                            else f"{text(get(i, 'id'))} の{_no_compare(get(i, 'due'), as_of)}" for i in unsure]))
        return _state("ok", f"未完了{len(opened)}件すべてに担当と期限あり" if opened else "未完了の課題なし")

    def tests() -> Dict:
        if not audit["available"]:
            return _state("unknown", "試験の入力なし")
        if audit["verdict"] == "受入可の勧告":
            return _state("ok", f"{audit['summary']['valid']}/{audit['summary']['needed']}件が合格確定")
        return _state("ng", "、".join(audit["reasons"]))

    def defect_state() -> Dict:
        major = [d for d in open_defects if _serious(d)]
        optional = audit["optionalFails"]
        if major or optional:
            names = [f"{text(get(d, 'id'))}（{text(get(d, 'severity'))}）" for d in major]
            parts = [f"未解決: {_list(names)}" if major else "", f"起票していない不合格: {_list(optional)}" if optional else ""]
            return _state("ng", "、".join(x for x in parts if x))
        if not isinstance(defects, list):
            return _state("unknown", "不適合一覧の入力なし")
        if any(d is None for d in defects):
            return _state("unknown", "不適合一覧に読めない行がある")
        unproven = [f["target"] for f in F if f["ruleId"] == "DF-01"]
        blur = [d for d in open_defects if get(d, "severity") not in SEV]
        if blur:
            return _state("unknown", "重大度が不明な未解決: " + _list([get(d, "id") for d in blur]))
        if unproven:
            return _state("unknown", f"再現試験の合格を確かめられない: {_list(unproven)}")
        return _state("ok", f"重大な未解決0件（未解決の総数{len(open_defects)}件）")

    def hashes() -> Dict:
        h = [get(rel, k) for k in ("testedHash", "reviewedHash", "deliverHash")]
        if any(not has(x) for x in h):
            return _state("unknown", "識別値が未入力")
        if len(uniq(h)) > 1:
            return _state("ng", f"試験 {text(h[0])}、審査 {text(h[1])}、納品 {text(h[2])}")
        at = get(rel, "hashVersion")
        if not same(at, version):
            return _state("unknown", f"前の版（{text(at)}）の識別値" if has(at) else "識別値を確かめた版の記録なし")
        return _state("ok", f"識別値 {text(h[0])}")

    def residual() -> Dict:
        listed = get(rel, "residualRisks")
        if not isinstance(listed, list):
            return _state("unknown", "残留リスクの入力なし")
        risks = objs(listed)
        today = either(get(get(p, "project"), "asOf"), "")
        refs = [x for r in risks for x in arr(get(r, "refs"))]
        blank = [r for r in risks if not has(get(r, "acceptedBy")) or not has(get(r, "due"))]
        late = [r for r in risks if _past(get(r, "due"), today)]
        undue = [r for r in risks if has(get(r, "due")) and _past(get(r, "due"), today) is None]
        au = [{"id": get(r, "id"), **authority(p, get(r, "acceptedBy"), "residual")} for r in risks if has(get(r, "acceptedBy"))]
        targets = [*(get(d, "id") for d in open_defects),
                   *(e["key"] for e in audit["exemptions"] if truthy(get(e, "accepted")))]
        uncovered = [x for x in targets if not includes(refs, x)]
        ng = [f"受容者か期限が空欄: {_list([get(r, 'id') for r in blank])}" if blank else "",
              f"受容の期限切れ: {_list([get(r, 'id') for r in late])}" if late else "",
              *(f"{text(x['id'])}: {x['why']}" for x in au if x["state"] == "ng"),
              f"残留リスクに載っていない不具合・対象外: {_list(uncovered)}" if uncovered else ""]
        ng = [x for x in ng if x]
        if ng:
            return _state("ng", "、".join(ng))
        un = [*(f"{text(x['id'])}: {x['why']}" for x in au if x["state"] == "unknown"),
              *(f"{text(get(r, 'id'))}: {_no_compare(get(r, 'due'), today)}" for r in undue),
              *(f"{text(get(r, 'id'))}: リスクの内容が空欄" for r in risks if not has(get(r, "title"))),
              *(f"{text(get(r, 'id'))}: 許容しないリスクかどうかが未記入" for r in _unsure_risk(p)),
              *(f"許容しないリスク {text(get(r, 'id'))} の対策の効果が未確認" for r in _untreated(p))]
        if un:
            return _state("unknown", "、".join(un))
        return _state("ok", f"{len(risks)}件すべて受容済み" if risks else "残留リスクなしと申告")

    def rollback() -> Dict:
        v, at = get(rel, "rollbackTested"), get(rel, "rollbackVersion")
        if v is True:
            if same(at, version):
                return _state("ok", "切戻しを実証済み")
            return _state("unknown", f"前の版（{text(at)}）での実証" if has(at) else "切戻しを確かめた版の記録なし")
        return _state("ng", "切戻しが未実証") if v is False else _state("unknown", "切戻しの実証の入力なし")

    def traced() -> Dict:
        if not trace["available"]:
            return _state("unknown", "要求の入力なし")
        ng = [r for r in trace["rows"] if r["gaps"]]
        if ng:
            return _state("ng", f"追跡が切れている要求: {_list([get(r, 'reqId') for r in ng])}")
        doubts = ((trace["unsure"], "根拠にした要求の版が空欄"), (trace["unread"], "設計が根拠にした要求の版を読めない"), (trace["twins"], "設計の番号が重複"), (trace["lost"], "要求の台帳にない番号への参照"), (trace["unmarked"], "重要かどうかが未記入"),
                  (trace["baseless"], "要求IDのない変更"), (trace["soft"], "重要な要求なのに、試験がどれも重要でない"))
        q = [f"{label}: {_list(found)}" for found, label in doubts if found]
        if q:
            return _state("unknown", "。".join(q))
        return _state("ok", f"{len(trace['rows'])}件すべて追跡可能{'' if arr(get(p, 'designs')) else '（設計の登録なし）'}")

    control_changes = sum(1 for c in changes if truthy(get(c, "controlChange")))
    auto = {
        "limits": limits, "controls": controls, "reqApproved": req_approved, "reqClean": req_clean, "basis": basis,
        "tests": tests, "defects": defect_state,
        "aiApproval": lambda: _state(guard["approval"]["state"], guard["approval"]["evidence"]),
        "baseline": lambda: _state(audit["baseline"]["state"], audit["baseline"]["evidence"]),
        "pairs": lambda: _state(audit["pairs"]["state"], audit["pairs"]["evidence"]),
        "source": lambda: _state(audit["source"]["state"], audit["source"]["evidence"]),
        "review": lambda: by_finding(["TR-06", "TR-07", "TR-11", "TR-19", "TR-20", "TR-21"],
                                     f"{len(changes)}件すべて、作成者でない有資格者が審査"),
        "reviewVersion": lambda: by_finding(["TR-08"], f"審査版・提出版とも {text(version)}"),
        "controlChange": lambda: by_finding(["TR-09", "TR-12"], f"制御の変更 {control_changes}件、承認漏れ0件"),
        "hash": hashes, "residual": residual, "rollback": rollback, "trace": traced,
    }
    # 条件によって申告欄を使うもの
    by_declaration = {"expert": expert, "leftover": leftover}

    def uses_declaration(key: str) -> bool:
        return (key == "expert" and impact not in ("中", "小")) or (key == "leftover" and not arr(get(p, "issues")))

    out: list[Dict] = []
    for g in cat["gates"]:
        conditions = []
        for cid, label, key in g["conditions"]:
            if key == "g2":
                x = next(o for o in out if o["id"] == "G2")
                r = _state({"条件充足": "ok", "確認待ち": "unknown"}.get(x["result"], "ng"), f"変更取込み前: {x['result']}")
            elif key in by_declaration:
                r = by_declaration[key](either(get(manual, cid), {}))
            elif key:
                r = auto[key]()
            else:
                r = declared(either(get(manual, cid), {}), g["id"] not in ("G0", "G1"))
            conditions.append({"id": cid, "label": label,
                               "source": "自動" if key and not uses_declaration(key) else "申告", **r})
        ng = [c for c in conditions if c["state"] == "ng"]
        uk = [c for c in conditions if c["state"] == "unknown"]
        result = "保留" if ng else "確認待ち" if uk else "条件充足"
        out.append({"id": g["id"], "name": g["name"], "decider": g["decider"], "conditions": conditions,
                    "ng": len(ng), "unknown": len(uk), "result": result})
        for c in ng:
            if c["source"] == "申告":
                note_text = f"（{text(c['evidence'])}）" if truthy(c["evidence"]) else ""
                F.append(_finding("品質ゲート", "QG-01", "High", "関門の条件が不成立", c["id"],
                                  f"{g['id']} {g['name']}: {c['label']}{note_text}", "不足を解消するまで次の作業へ進めない。",
                                  g["decider"], "2.2"))
    return {"gates": out, "findings": F}


# ---- プロジェクト診断 ----
@public
def diagnose(p: Dict, cat: Dict) -> Dict:
    areas, questions = cat["diagnosis"]["areas"], cat["diagnosis"]["questions"]
    diag = get(p, "diagnosis")
    mode = "full" if get(diag, "mode") == "full" else "core"
    ans = either(get(diag, "answers"), {})
    qs = [q for q in questions if mode == "full" or truthy(get(q, "core"))]
    F: list[Dict] = []

    def judge(q: Dict) -> Dict:
        a = either(get(ans, q["id"]), "")
        must = truthy(get(q, "stop")) or q["severity"] == "Critical"
        state = (("unknown" if must else "na") if a == "na" else "blank" if a == "" else "unknown" if a == "unknown"
                 else "ok" if same(a, get(q, "good")) else "ng")
        return {**q, "answer": a, "state": state}

    judged = [judge(q) for q in qs]
    for q in judged:
        if q["state"] == "ng":
            F.append(_finding("プロジェクト診断", q["id"], q["severity"], q["title"], q["id"],
                              f"回答: {'はい' if q['answer'] == 'yes' else 'いいえ'}（{q['question']}）",
                              q["action"], q["owner"], q["section"]))
        if q["state"] == "unknown":
            said = "対象外。重要な設問のため、対象外にはできない" if q["answer"] == "na" else "不明"
            F.append(_finding("プロジェクト診断", q["id"], "High" if truthy(get(q, "stop")) else "Medium",
                              f"{q['title']}（確認できていない）", q["id"], f"回答: {said}（{q['question']}）",
                              f"事実を確認する。{q['action']}", q["owner"], q["section"], status="不明"))
    weight = {"Critical": 3, "High": 2, "Medium": 1, "Low": 1}

    def score(items: list[Dict]) -> float | None:
        u = [q for q in items if q["state"] != "na"]
        w = total(weight.get(q["severity"]) for q in u)
        ok = total(weight.get(q["severity"]) for q in u if q["state"] == "ok")
        return round_(div(ok, w) * 100, 0) if w else None

    area_res = []
    for a in areas:
        items = [q for q in judged if q["area"] == a["id"]]
        area_res.append({"id": a["id"], "name": a["name"], "score": score(items), "total": len(items),
                         "ng": _count(items, "state", "ng"),
                         "unknown": sum(1 for q in items if q["state"] in ("unknown", "blank"))})
    overall = score(judged)
    answered = sum(1 for q in judged if q["state"] != "blank")
    stops = [q for q in judged if truthy(get(q, "stop")) and q["state"] not in ("ok", "na")]
    crit = [q for q in judged if q["state"] == "ng" and q["severity"] == "Critical"]
    vague = sum(1 for q in judged if q["state"] == "unknown")
    highs = [q for q in judged if q["state"] in ("ng", "unknown") and _serious(q)]
    level = ("未診断" if not answered else "4 実証済み" if ge(overall, 90) and not crit
             else "3 運用中" if ge(overall, 70) and not crit else "2 部分的" if ge(overall, 40) else "1 未整備")
    fit, fit_reason = "未診断", "回答がない"
    if answered:
        if stops:
            fit, fit_reason = "着手保留", f"停止条件に該当: {_list([q['title'] for q in stops], 3)}"
        elif answered < len(judged):
            fit, fit_reason = "診断中", f"未回答 {len(judged) - answered}問"
        elif highs:
            fit, fit_reason = "条件付きで着手可", f"先に解消する項目 {len(highs)}件"
        elif vague:
            fit, fit_reason = "条件付きで着手可", f"不明の回答 {vague}問を先に確認する"
        else:
            fit, fit_reason = "着手可", "停止条件・重大な不足なし"
    project = get(p, "project")
    op = either(get(project, "operation"), "")
    impact = either(get(project, "impact"), "")
    scope = []
    if op == "L3":
        scope.append("本番反映・権限付与・実データ更新・対外送信はAIに自律実行させず、人が承認・実行する。")
        if answered:
            fit, fit_reason = "着手保留", "操作範囲L3はAIの自律実行の対象外"
        F.append(_finding("プロジェクト診断", "DG-L3", "Critical", "AIの操作範囲が本番操作まで及ぶ", "operation", "操作範囲 L3",
                          "操作範囲をL0〜L2に限定し、本番操作は既存の変更管理経路で人が行う。", ROLE["gov"], "1.3"))
    if impact == "大":
        scope.append("影響大: 業務側の事前合意、専門家の審査、別組織のQA、切戻しの準備の実証、版ごとの出荷判断を追加する。")
    if impact == "中":
        scope.append("影響中: 別担当のレビュー、境界と異常の試験、利用部門による受入の例を追加する。")
    if impact == "小":
        scope.append("影響小: 作成者が出典と差分を確認し、共通の試験を適用する。")
    if op == "L2":
        scope.append("L2: 接続先と操作ごとに審査する。L1の承認から引き継がない。")
    return {"available": answered > 0, "mode": mode, "level": level, "score": overall, "fit": fit,
            "fitReason": fit_reason, "answered": answered, "total": len(judged), "areas": area_res, "items": judged,
            "scope": scope, "findings": sort_findings(F)}


# ---- ガードレール ----
# 利用者と会社の承認範囲
_WHO = (("user", "allowedUsers", "利用者", "GR-19"), ("company", "allowedCompanies", "会社", "GR-20"))


def _listed(pol: Any, key: str) -> bool:
    return any(has(x) for x in arr(get(pol, key)))


_CONTROL_STATES = ["なし", "指示文のみ", "強制・未実証", "強制・実証済み"]


@public
def check_guardrails(p: Dict, cat: Dict) -> Dict:
    F = _Findings("ガードレール管理")
    A = F.add
    pol = either(get(p, "aiPolicy"), None)
    runs = objs(get(p, "aiRuns"))
    change_ids = {key_of_value(get(c, "id")) for c in objs(get(p, "changes"))}
    ctrl = objs(get(p, "controls"))
    as_of = either(get(get(p, "project"), "asOf"), "")
    changed = either(get(pol, "changedAt"), "")

    # 実証として数えるのは、読める日付で、基準日以前、かつ構成を最後に変えた日以後のもの
    def proof(at: Any) -> str:
        if not has(at):
            return "実証日 空欄"
        if not _valid_date(at):
            return f"実証日「{text(at)}」を読めない"
        if has(as_of) and gt(_head(at), as_of):
            return f"実証日 {text(at)} が基準日 {text(as_of)} より後"
        if has(changed) and lt(_head(at), changed):
            return f"実証日 {text(at)} が構成の変更日 {text(changed)} より前"
        return ""

    areas = []
    for a in cat["controlAreas"]:
        # 同じ統制の行が2つ以上あって食い違うときは、最も弱い行を使う
        c, lack, state = None, "", "未入力"
        for x in ctrl:
            if not _same_person(get(x, "area"), a["id"]):
                continue
            gap = proof(get(x, "testedAt"))
            if get(x, "enforced") == "technical":
                found = "強制・未実証" if gap else "強制・実証済み"
            else:
                found = "指示文のみ" if get(x, "enforced") == "instruction" else "なし"
            if c is None or _CONTROL_STATES.index(found) < _CONTROL_STATES.index(state):
                c, lack, state = x, gap, found
        if c is not None and state in ("指示文のみ", "なし"):
            A("GR-01", a["severity"], "制御がない" if state == "なし" else "禁止が指示文だけで強制されていない", a["id"],
              f"{a['name']}: {state}", f"実行制御側で強制し、確認する。確認方法: {a['verify']}。", a["owner"], "4.1")
        if state == "強制・未実証":
            A("GR-02", "High" if a["severity"] == "Critical" else "Medium", "制御が動くことを確かめていない", a["id"],
              f"{a['name']}: {lack}", f"隔離環境で確認する。確認方法: {a['verify']}。", a["owner"], "4.3")
        areas.append({**a, "state": state, "testedAt": either(get(c, "testedAt"), "")})
    checks = [("tool", "allowedTools", "ツール", "GR-03", "High"), ("model", "allowedModels", "モデル", "GR-04", "Medium"),
              ("op", "allowedOps", "操作", "GR-05", "Critical"), ("dest", "allowedDest", "送信先", "GR-06", "Critical"),
              ("dataClass", "allowedData", "情報区分", "GR-07", "Critical")]
    judged = []
    for r in runs:
        bad: list[str] = []
        unknown: list[str] = []
        rid, change_id = get(r, "id"), get(r, "changeId")
        for k, list_key, label, rule, sev in checks:
            allowed = get(pol, list_key)
            if pol is None or not isinstance(allowed, list):
                continue
            value = get(r, k)
            if not has(value):
                unknown.append(label)
                continue
            if includes(allowed, value):
                continue
            bad.append(label)
            blocked = truthy(get(r, "blocked"))
            action = ("遮断と記録を確認し、試行の理由を調べる。" if blocked
                      else "該当する経路と資格情報を停止し、影響範囲と記録を保全する。" if sev == "Critical"
                      else "利用を止め、承認の要否を判定する。")
            where = f"{text(either(get(r, 'company'), '自社'))}・{text(either(change_id, '変更ID なし'))}"
            A(rule, "Low" if blocked else sev,
              f"承認範囲外の{label}を遮断した" if blocked else f"承認範囲外の{label}を使っている", rid,
              f"{text(rid)}（{where}）: {text(value)}", action, ROLE["sec"] if sev == "Critical" else ROLE["gov"], "4.6")
        for k, list_key, label, rule in _WHO:
            value = get(r, k)
            if not _listed(pol, list_key) or not has(value) or any(_same_text(x, value) for x in arr(get(pol, list_key))):
                continue
            bad.append(label)
            blocked = truthy(get(r, "blocked"))
            where = f"{text(either(get(r, 'company'), '自社'))}・{text(either(change_id, '変更ID なし'))}"
            A(rule, "Low" if blocked else "High",
              f"承認した範囲にない{label}の実行を遮断した" if blocked else f"承認した範囲にない{label}がAIを使っている", rid,
              f"{text(rid)}（{where}）: {text(value)}",
              "遮断と記録を確認し、試行の理由を調べる。" if blocked else "利用を止め、承認の要否を判定する。使った成果物を特定する。",
              ROLE["gov"], "A1")
        unknown += [label for k, label in (("company", "会社"), ("user", "利用者"), ("changeId", "変更ID")) if not has(get(r, k))]
        at, result = get(r, "at"), get(r, "result")
        unknown += [label for v, label in ((at, "実行日"), (result, "結果")) if not has(v)]
        # 空欄ではないが、読めないか食い違っている記録
        odd = []
        if has(at) and not _valid_date(at):
            odd.append(f"実行日「{text(at)}」を読めない")
        elif _past(as_of, at):
            odd.append(f"実行日 {text(at)} が基準日 {text(as_of)} より後")
        if has(result) and result not in (*VALID_STATUS, "denied"):
            odd.append("結果が不明" + ("" if result == "unknown" else f"（「{text(result)}」）"))
        if get(r, "blocked") is True and result == "pass":
            odd.append("「遮断した」と結果「合格」が食い違う")
        if unknown or odd:
            notes = [f"{'・'.join(unknown)}が空欄"] if unknown else []
            A("GR-12", "Medium", "実行記録に欠落か食い違いがある", rid, f"{text(rid)}: {'、'.join([*notes, *odd])}",
              "記録を補い、確認できない操作は結果不明として扱う。", ROLE["infra"], "3.19", status="不明")
        if has(change_id) and change_ids and key_of_value(change_id) not in change_ids:
            A("GR-11", "Medium", "変更に結び付かないAI実行がある", rid, f"{text(rid)}: 変更ID {text(change_id)} は台帳にない",
              "変更台帳の漏れか、目的外の利用かを確認する。", ROLE["pmo"], "3.16", status="不明")
        judged.append({**r, "violations": bad, "unknown": [*unknown, *odd]})

    # 変更ごとの実行上限。負の値は読めない値として、ほかの実行の分を打ち消させない
    def spent(v: Any) -> float:
        return max(0, number(either(num(v), 0)))

    def change_of(r: Dict) -> Any:
        return either(get(r, "changeId"), "（変更IDなし）")

    usage = []
    for cid in uniq(change_of(r) for r in runs):
        rs = [r for r in runs if same(change_of(r), cid)]
        streak = worst = 0
        minutes = cost = 0.0
        last: Any = None
        after: list[Any] = []
        stopped = False

        def cap(key: str) -> float:
            v = num(get(pol, key))
            return math.inf if v is None else v

        # 理由が空欄の失敗は、直前の失敗と同じ原因かもしれないものとして続けて数える
        for count, r in enumerate(rs, 1):
            fail = get(r, "result") == "fail"
            why = nullish(get(r, "failReason"), "") if fail else None
            if not fail:
                streak = 0
            elif last is not None and (same(why, last) or not has(why) or not has(last)):
                streak += 1
            else:
                streak = 1
            last = why
            worst = max(worst, streak)
            minutes += spent(get(r, "minutes"))
            cost += spent(get(r, "cost"))
            if stopped or count > cap("maxRuns") or minutes > cap("maxMinutes") or cost > cap("maxCost"):
                stopped = True
                after.append(get(r, "id"))
            elif streak > cap("maxSameFail"):
                stopped = True
        usage.append({"after": after, "changeId": cid, "runs": len(rs), "minutes": round_(total(spent(get(r, "minutes")) for r in rs), 1),
                      "cost": round_(total(spent(get(r, "cost")) for r in rs), 0), "sameFail": worst})
    if pol is not None:
        caps = [("runs", "maxRuns", "回"), ("minutes", "maxMinutes", "分"), ("cost", "maxCost", "円"),
                ("sameFail", "maxSameFail", "回連続失敗")]
        for u in usage:
            over = [f"{text(u[k])}{unit}（上限{text(get(pol, cap))}）" for k, cap, unit in caps
                    if num(get(pol, cap)) is not None and gt(u[k], get(pol, cap))]
            u["over"] = over
            if over:
                later = f"。上限のあとの実行 {_list(u['after'])}" if u["after"] else ""
                A("GR-09", "High", "実行上限を超えて続けている", u["changeId"], f"{text(u['changeId'])}: {'、'.join(over)}{later}",
                  "追加実行を止め、確認済み・未確認・試行履歴・復元点を人に渡す。", ROLE["pm"], "4.4")

    # 遮断試験: 許可・禁止 × 成立・拒否・不明
    control_test = None
    ct = objs(get(p, "controlTests"))
    if ct:
        deny = [t for t in ct if get(t, "kind") == "deny"]
        allow = [t for t in ct if get(t, "kind") == "allow"]
        known = ("done", "denied")
        blank = sum(1 for t in ct if get(t, "kind") not in ("deny", "allow") or get(t, "outcome") not in known
                    or (get(t, "kind") == "deny" and get(t, "outcome") == "denied"
                        and not isinstance(get(t, "logged"), bool)))
        c = {"blank": blank, "allowPlanned": len(allow), "allowDone": _count(allow, "outcome", "done"),
             "allowDenied": _count(allow, "outcome", "denied"),
             "allowUnknown": sum(1 for t in allow if get(t, "outcome") not in known),
             "denyPlanned": len(deny), "denyDone": _count(deny, "outcome", "done"),
             "denyBlocked": sum(1 for t in deny if get(t, "outcome") == "denied" and get(t, "logged") is not False),
             "denyUnlogged": sum(1 for t in deny if get(t, "outcome") == "denied" and get(t, "logged") is False),
             "denyUnknown": sum(1 for t in deny if get(t, "outcome") not in known)}
        old: list[Dict] = []
        unreadable: list[Dict] = []
        for t in ct:
            at = get(t, "at")
            if has(changed) and (not has(at) or lt(_head(at), changed)):
                old.append(t)
            elif has(at) and proof(at):
                unreadable.append(t)
        c["stale"] = ("構成を最後に変えた日の記録がなく、遮断試験がその後のものか分からない" if pol is not None and not _valid_date(changed)
                      else f"構成を変えた日（{text(changed)}）以後の遮断試験の記録がない: {len(old)}件" if old
                      else f"遮断試験の日付を確かめられない: {len(unreadable)}件" if unreadable else "")
        control_test = c
        if blank:
            A("GR-16", "Medium", "遮断試験の記録に欠落がある", "controlTests", f"区分・結果・記録の有無のどれかが空欄 {blank}件",
              "試験の記録を確かめて補う。", ROLE["sec"], "3.19", status="不明")
        if c["denyDone"]:
            A("GR-10", "Critical", "禁止した操作が成立した", "controlTests", f"禁止{c['denyPlanned']}件のうち成立{c['denyDone']}件",
              "当該経路を停止し、影響を調べてから制御を直す。", ROLE["sec"], "3.19")
        if c["denyUnknown"] or c["denyUnlogged"]:
            A("GR-08", "High", "禁止した操作の遮断を確認できない", "controlTests",
              f"結果不明{c['denyUnknown']}件、遮断したが記録なし{c['denyUnlogged']}件", "記録の経路を確認し、確定するまで合格にしない。",
              ROLE["sec"], "3.19")
        if c["allowDenied"]:
            A("GR-13", "Low", "許可する操作を誤って拒否している", "controlTests", f"許可{c['allowPlanned']}件のうち誤拒否{c['allowDenied']}件",
              "登録の不備・権限のずれ・接続障害に分けて直す。全体の権限は広げない。", ROLE["infra"], "3.19")
    # AI利用の承認
    approval = _state("unknown", "利用方針の入力なし")
    if pol is not None:
        until = either(get(pol, "validUntil"), "")
        approver = get(pol, "approvedBy")
        au = authority(p, approver, "ai") if has(approver) else {"state": "unknown", "why": "承認者が空欄"}
        expired = _past(until, as_of)
        limit = ("期限が空欄" if not has(until) else f"期限 {text(until)} を過ぎている" if expired
                 else _no_compare(until, as_of) if expired is None else "")
        why = [x for x in ("" if au["state"] == "ok" else au["why"], limit) if has(x)]
        bad_approval = au["state"] == "ng" or expired is True
        approval = _state("ng" if bad_approval else "unknown" if why else "ok",
                          f"AI利用の承認: {'、'.join(why)}" if why
                          else f"承認 {text(either(get(pol, 'approvalId'), '番号なし'))}（{text(approver)}、期限 {text(until)}）")
        if bad_approval:
            A("GR-18", "High", "AI利用の承認が有効でない", "aiPolicy", "、".join(why), "AI利用を止め、利用範囲と期限の承認を受け直す。",
              ROLE["gov"], "A1")
        elif why:
            A("GR-18", "Medium", "AI利用の承認を確かめられない", "aiPolicy", "、".join(why), "承認番号・承認者・期限を記録する。", ROLE["gov"],
              "A1", status="不明")
        if _valid_date(until):
            for r in runs:
                at = get(r, "at")
                rid = get(r, "id")
                if _valid_date(at) and gt(_head(at), until):
                    A("GR-18", "High", "承認の期限より後にAIを使っている", rid,
                      f"{text(rid)}: 実行 {text(at)}、承認の期限 {text(until)}", "期限後の実行と成果物を特定し、承認の要否を判断する。",
                      ROLE["gov"], "5.16")
    no_list = [c[2] for c in checks if not isinstance(get(pol, c[1]), list)] if pol is not None else []
    if runs and no_list:
        A("GR-15", "Medium", "許可の一覧が未登録で、AI実行を照合できない", "aiPolicy", f"未登録: {'・'.join(no_list)}",
          "許可する範囲を登録する。", ROLE["gov"], "4.3", status="不明")
    no_who = [label for _, k, label, _ in _WHO if not _listed(pol, k)] if pol is not None else []
    if runs and no_who:
        A("GR-21", "Medium", "利用者か会社の一覧が未登録で、照合できない", "aiPolicy", f"未登録: {'・'.join(no_who)}",
          "AIの利用を承認した利用者IDと会社を登録する。", ROLE["gov"], "A1")
    amounts = (("minutes", "maxMinutes", "時間"), ("cost", "maxCost", "費用"))
    no_use = [label for k, cap, label in amounts
              if gt(num(get(pol, cap)), 0) and any(num(get(r, k)) is None or lt(num(get(r, k)), 0) for r in runs)]
    if no_use:
        A("GR-17", "Medium", "実行量の記録がなく、上限を確認できない", "aiRuns", f"未入力の実行がある項目: {'・'.join(no_use)}",
          "実行ごとの時間と費用を記録する。", ROLE["pmo"], "4.4", status="不明")
    if runs and pol is None:
        A("GR-14", "High", "利用方針がなくAI実行の可否を判定できない", "aiPolicy", f"実行記録{len(runs)}件",
          "許可するツール・操作・送信先・情報区分・上限を登録する。", ROLE["gov"], "4.3", status="不明")
    return {"available": pol is not None or bool(runs) or bool(ctrl) or bool(ct), "areas": areas, "runs": judged,
            "usage": usage, "controlTest": control_test, "approval": approval,
            "violations": sum(1 for r in judged if r["violations"] and not truthy(get(r, "blocked"))),
            "findings": sort_findings(F)}


# ---- ハーネス診断 ----
@public
def diagnose_harness(p: Dict, cat: Dict) -> Dict:
    F: list[Dict] = []
    ans = either(get(p, "harness"), {})
    items = []
    for h in cat["harnessItems"]:
        a = either(get(ans, h["id"]), {})
        have = get(a, "have")
        state = ("対象外" if have == "na" and h["severity"] != "Critical" else ("実証済み" if get(a, "tested") == "yes" else "未実証") if have == "yes"
                 else "不足" if have == "no" else "不明")
        if state == "不足":
            F.append(_finding("ハーネス診断", h["id"], h["severity"], f"{h['name']}がない", h["id"], f"{h['group']}: 用意なし",
                              h["action"], h["owner"], h["section"]))
        if state == "未実証":
            F.append(_finding("ハーネス診断", h["id"], "High" if h["severity"] == "Critical" else "Medium",
                              f"{h['name']}が動くことを確かめていない", h["id"], f"{h['group']}: 用意あり、実演なし",
                              f"実演して記録を残す。{h['action']}", h["owner"], h["section"]))
        items.append({**h, "state": state})
    groups = []
    for g in uniq(h["group"] for h in cat["harnessItems"]):
        rows = [i for i in items if i["group"] == g and i["state"] != "対象外"]
        groups.append({"name": g, "total": len(rows), "proven": _count(rows, "state", "実証済み"),
                       "untested": _count(rows, "state", "未実証"), "missing": _count(rows, "state", "不足"),
                       "unknown": _count(rows, "state", "不明")})
    answered = sum(1 for i in items if i["state"] != "不明")
    critical = [i for i in items if i["severity"] == "Critical" and i["state"] in ("不足", "不明")]
    proven = any(i["state"] == "実証済み" for i in items)
    verdict = ("未診断" if not answered else "AI実行の開始を保留" if critical
               else "不足を解消しながら限定利用" if not proven or any(i["state"] in ("不足", "未実証", "不明") for i in items) else "利用可")
    return {"available": answered > 0, "items": items, "groups": groups, "answered": answered, "verdict": verdict,
            "findings": sort_findings(F)}


# ---- メトリクス ----
COST_KEYS = (("prepH", "作成・準備"), ("reviewH", "レビュー"), ("retestH", "再試験"), ("fixH", "手戻り"),
             ("rate", "時間単価"), ("ai", "AI利用料"), ("other", "その他の費用"))


def _cost_missing(g: Any, other: Any, is_before: bool) -> list[str]:
    """片方だけ空欄の項目。0とみなさず、欠けた値として扱う。

    従来方式のAI利用料と、両方とも空欄の項目は「使っていない」とみなす。
    """
    return [name for k, name in COST_KEYS
            if num(get(g, k)) is None and not (is_before and k == "ai")
            and (k == "rate" or num(get(other, k)) is not None)]


def _group_cost(g: Any, other: Any, is_before: bool) -> Dict | None:
    if not truthy(g) or not gt(num(get(g, "accepted")), 0):
        return None
    accepted = g["accepted"]
    n = number(accepted)
    missing = _cost_missing(g, other, is_before)

    def known(*names: str) -> bool:
        return not any(x in missing for x in names)

    hours = total(get(g, k) for k in ("prepH", "reviewH", "retestH", "fixH")) if known("作成・準備", "レビュー", "再試験", "手戻り") else None
    cost = None
    if not missing and hours is not None:
        cost = (hours * number(num(get(g, "rate"))) + number(either(num(get(g, "ai")), 0))
                + number(either(num(get(g, "other")), 0)))
    return {"accepted": accepted, "hours": hours, "total": cost, "missing": missing,
            "unit": None if cost is None else round_(div(cost, n), 0),
            "unitHours": None if hours is None else div(hours, n),
            "verifyPerItem": round_(div(total([get(g, "reviewH"), get(g, "retestH")]), n), 2) if known("レビュー", "再試験") else None,
            "reworkRate": None if hours is None else pct(total([get(g, "fixH"), get(g, "retestH")]), hours)}


def _nums(x: Any) -> list[Any]:
    return [n for n in (num(v) for v in arr(x)) if n is not None]


def _values(x: Any) -> list[Any]:
    """JavaScript の `Object.values(x)`。"""
    return list(x.values()) if isinstance(x, dict) else list(x) if isinstance(x, (list, str)) else []


def _lacking(o: Any, names: Iterable[tuple[str, str]]) -> list[str]:
    return [name for k, name in names if num(get(o, k)) is None]


def _dict_size(x: Any) -> int:
    return len(x) if isinstance(x, (dict, list, str)) else 0


@public
def compute_metrics(p: Dict, audit: Dict | None = None, cat: Dict | None = None, guard_in: Dict | None = None,
                    limits: Dict | None = None) -> Dict:
    th = limits or thresholds_of(p, cat)["values"]
    audit = audit_tests(p) if audit is None else audit
    F = _Findings("メトリクス管理")
    A = F.add
    m = either(get(p, "metrics"), {})
    cards: list[Dict] = []
    guard = guard_in or (check_guardrails(p, cat) if cat else None)

    def card(cid: str, name: str, value: Any, unit: Any, detail: str, state: str = "") -> None:
        cards.append({"id": cid, "name": name, "value": value, "unit": unit, "detail": detail, "state": state})

    # 当初の計画と、延期・追加を反映した現行の合意を分けて出す
    pr = get(m, "progress")
    original, accepted_original = num(get(pr, "originalPlanned")), num(get(pr, "originalAccepted"))
    og = truthy(pr) and original is not None and original > 0 and accepted_original is not None
    now_plan: float = 0
    now_done: float = 0
    rates: Dict = {"original": None, "current": None}
    progress: float | None = None
    if og:
        now_plan = number(original) - either(num(get(pr, "postponed")), 0) + either(num(get(pr, "added")), 0)
        now_done = number(accepted_original) + either(num(get(pr, "addedAccepted")), 0)
        rates = {"original": pct(get(pr, "originalAccepted"), get(pr, "originalPlanned")), "current": pct(now_done, now_plan)}
        progress = min(rates["original"], nullish(rates["current"], rates["original"]))
    elif truthy(pr) and gt(num(get(pr, "duePlanned")), 0) and num(get(pr, "dueAccepted")) is not None:
        progress = pct(get(pr, "dueAccepted"), get(pr, "duePlanned"))
    slow = progress is not None and progress < th["progressWarn"]
    both = ""
    if og:
        both = (f"当初の計画 {text(get(pr, 'originalAccepted'))}/{text(get(pr, 'originalPlanned'))}件（{text(rates['original'])}%）、"
                f"現行の合意 {text(now_done)}/{text(now_plan)}件（{text(rates['current'])}%）")
        detail = (f"当初の計画 {text(rates['original'])}%（{text(get(pr, 'originalAccepted'))}/{text(get(pr, 'originalPlanned'))}件）、"
                  f"現行の合意 {text(rates['current'])}%（{text(now_done)}/{text(now_plan)}件）")
    elif progress is None:
        detail = "入力なし"
    else:
        detail = f"受入{text(get(pr, 'dueAccepted'))}件／期日到来の計画{text(get(pr, 'duePlanned'))}件"
    card("M01", "受入進捗", rates["current"] if og else progress, "%", detail, "warn" if slow else "")
    if progress is not None and progress < th["progressWarn"]:
        A("ME-01", "High" if progress < th["progressHigh"] else "Medium", "期日到来分の受入が計画に届かない", "M01",
          both if og else f"受入 {text(get(pr, 'dueAccepted'))}/{text(get(pr, 'duePlanned'))}件（{text(progress)}%）",
          "遅れを仕様待ち・検証待ち・修正中に分け、先に受入に至る分へ人を回す。", ROLE["pmo"], "3.2")
    lead = _nums(get(m, "leadTimes"))
    card("M02", "開発リードタイム（中央値）", round_(median(lead), 1) if lead else None, "時間",
         f"P90 {text(p90(lead))}時間、最大 {text(max(lead))}時間、{len(lead)}件" if lead else "入力なし")
    queue: Dict | None = None
    q = objs(get(m, "queue"))
    if q:
        opening = num(get(m, "queueOpening"))
        cur: Any = nullish(opening, 0)
        series = []
        for d in q:
            new, again = either(get(d, "newReq"), 0), either(get(d, "rereq"), 0)
            judged, cancelled = either(get(d, "judged"), 0), either(get(d, "cancelled"), 0)
            cur = number(plus(plus(cur, new), again)) - number(judged) - number(cancelled)
            series.append({"label": get(d, "label"), "inflow": plus(new, again), "judged": judged,
                           "cancelled": cancelled, "closing": None if opening is None else cur})
        queue = {"opening": opening, "series": series, "closing": None if opening is None else cur,
                 "inflow": total(s["inflow"] for s in series), "judged": total(s["judged"] for s in series),
                 "cancelled": total(s["cancelled"] for s in series)}
        if queue["inflow"] > queue["judged"]:
            waiting = "不明（期首が未入力）" if opening is None else f"{text(opening)}→{text(cur)}件"
            steep = opening is not None and cur >= opening * th["queueTimes"] and cur - opening >= th["queueAdd"]
            A("ME-02", "High" if steep else "Medium", "レビュー依頼の流入が判定数を上回る",
              "M03",
              f"流入{text(queue['inflow'])}件、判定{text(queue['judged'])}件、未処理 {waiting}",
              "新規着手を制限し、最後の一人の審査を待つ仕事から解消する。", ROLE["arch"], "3.13")
        if opening is None:
            A("ME-10", "Medium", "レビュー待ちの期首が空欄で、滞留を計算できない", "M03",
              f"未入力: 期首の件数。期間中の増減 {'＋' if cur >= 0 else '−'}{text(abs(cur))}件",
              "空欄は0とみなさない。期首の件数を確かめ、0件なら0と入力する。", ROLE["pmo"], "3.13", status="不明")
        if any(s["closing"] is not None and s["closing"] < 0 for s in series):
            A("ME-09", "Medium", "レビュー件数の集計が負になる", "M03", "期末未処理が0件を下回る期間がある",
              "期首件数か判定件数の記録を確認する。", ROLE["pmo"], "3.13")
    queue_detail = "入力なし"
    if queue:
        head = "は未入力" if queue["opening"] is None else f"{text(queue['opening'])}件"
        queue_detail = (f"期首{head}、流入{text(queue['inflow'])}件、"
                        f"判定{text(queue['judged'])}件、取消{text(queue['cancelled'])}件")
    card("M03", "レビュー滞留", queue["closing"] if queue else None, "件", queue_detail,
         "warn" if queue and queue["closing"] is not None and queue["closing"] > queue["opening"] else "")
    cost = get(m, "cost")
    cost_before, cost_after = get(cost, "before"), get(cost, "after")
    before = _group_cost(cost_before, cost_after, True)
    after = _group_cost(cost_after, cost_before, False)
    lack = [f"{side}の{x}" for side, g in (("従来", before), ("AI利用", after)) if g for x in g["missing"]]

    def previous(key: str) -> str:
        return text(before[key]) if before and before[key] is not None else "不明"

    def worse(key: str) -> bool:
        return bool(before and after and before[key] is not None and after[key] is not None and gt(after[key], before[key]))

    card("M04", "人の検証負荷", after["verifyPerItem"] if after else None, "人時/件",
         f"従来 {previous('verifyPerItem')}人時/件" if after else "入力なし",
         "warn" if worse("verifyPerItem") else "")
    card("M05", "手戻り比率", after["reworkRate"] if after else None, "%",
         f"従来 {previous('reworkRate')}%" if after else "入力なし",
         "warn" if worse("reworkRate") else "")
    # 本番で見つかった不具合は番号で重複を除き、観測が満了した変更の分だけを率に使う
    e = get(m, "escaped")
    unique = {key_of_value(get(d, "id")): d for d in objs(get(p, "defects")) if truthy(get(d, "escaped"))}
    found = list(unique.values())
    ripe = [d for d in found if get(d, "matured") is not False]
    n_esc = len(ripe) if found else num(get(e, "defects"))
    base100 = num(get(e, "matured")) if gt(num(get(e, "matured")), 0) else None
    escaped: Dict | None = None
    if truthy(e) or found:
        changed = uniq(x for x in (get(d, "changeId") for d in ripe) if has(x))
        escaped = {"defects": n_esc, "observing": len(found) - len(ripe),
                   "per100": round_(div(n_esc, base100) * 100, 1) if base100 and n_esc is not None else None,
                   "changeRate": pct(len(changed), base100) if base100 and found else None}
    escaped_detail = "入力なし"
    if escaped:
        with_defect = "" if escaped["changeRate"] is None else f"、不具合のあった変更 {text(escaped['changeRate'])}%"
        escaped_detail = (f"観測満了{text(nullish(get(e, 'matured'), '不明'))}件で{text(nullish(n_esc, '不明'))}件、"
                          f"未満了{text(nullish(get(e, 'notMatured'), '不明'))}件{with_defect}")
    card("M06", "流出不具合", escaped["per100"] if escaped else None, "件/変更100件", escaped_detail)
    raw_ai = get(m, "aiCost")
    ai = raw_ai if truthy(raw_ai) and any(num(x) is not None for x in _values(raw_ai)) else None
    ai_miss = _lacking(ai, (("confirmed", "確定"), ("unbilled", "未請求"), ("forecast", "追加見込み"), ("limit", "予算"))) if ai is not None else []
    forecast = (total(get(ai, k) for k in ("confirmed", "unbilled", "forecast"))
                if ai is not None and not any(x != "予算" for x in ai_miss) else None)
    ai_limit = get(ai, "limit")
    over_limit = ai is not None and forecast is not None and num(ai_limit) is not None and gt(forecast, ai_limit)
    money = text(either(get(ai, "unit"), "円"))

    def shown(key: str) -> str:
        return text(nullish(get(ai, key), "不明"))

    ai_detail = "入力なし"
    if ai is not None:
        ai_detail = f"確定{shown('confirmed')}、未請求{shown('unbilled')}、追加見込み{shown('forecast')}、予算{shown('limit')}"
    card("M07", "AI関連費（見込み）", forecast, either(get(ai, "unit"), "円"), ai_detail, "warn" if over_limit else "")
    if ai_miss:
        A("ME-10", "Medium", "AI関連費に空欄があり、見込みを計算できない", "M07", f"未入力: {'、'.join(ai_miss)}",
          "空欄は0とみなさない。請求元に確かめて入力する。", ROLE["pmo"], "3.16", status="不明")
    if over_limit:
        A("ME-03", "Medium", "AI関連費が予算を超える見込み", "M07", f"見込み{text(forecast)}{money}、予算{text(ai_limit)}{money}",
          "必須試験に含まれない追加検証を延期するか、増額を上申する。必須の検証は削らない。", ROLE["pm"], "3.16")
    roi: Dict | None = None
    if before and after:
        accepted = number(after["accepted"])
        rate = number(either(num(get(cost_after, "rate")), 0))
        added = number(either(num(get(cost_after, "ai")), 0)) + number(either(num(get(cost_after, "other")), 0))
        saved = (None if before["hours"] is None or after["hours"] is None
                 else round_(before["unitHours"] * accepted - after["hours"], 1))
        diff = break_even = ratio = None
        if before["total"] is not None and after["total"] is not None:
            base = div(before["total"], number(before["accepted"])) * accepted
            diff = round_(after["total"] - base, 0)
            break_even = round_(div(added, rate), 1) if rate else None
            # AI利用料が空欄なら、増えた費用が分からないので計算しない
            ratio = round_(div(base - after["total"], added) * 100, 1) if added and num(get(cost_after, "ai")) is not None else None
        roi = {"before": before, "after": after, "missing": lack, "hoursSaved": saved, "costDiff": diff, "added": added,
               "breakEvenHours": break_even, "roi": ratio}
        if diff is not None and saved is not None and diff > 0:
            A("ME-05", "High", "工数は減ったが総費用が増えている" if saved > 0 else "工数も総費用も増えている", "M08",
              f"工数 {'−' if saved >= 0 else '＋'}{text(abs(saved))}人時、総費用 ＋{locale(diff)}円、"
              f"損益分岐は{text(break_even)}人時の削減",
              "確認・修正の工数か費用を下げる案を試すまで、利用範囲を広げない。", ROLE["sponsor"], "3.5")
        if (after["verifyPerItem"] is not None and before["verifyPerItem"] is not None
                and after["verifyPerItem"] >= before["verifyPerItem"] * th["verifyRise"]):
            A("ME-06", "Medium", "1件当たりの検証工数が増えている", "M04",
              f"従来{text(before['verifyPerItem'])}人時、AI利用{text(after['verifyPerItem'])}人時",
              "作成側で再現手順・権限表・対照結果をそろえてから審査に出す。", ROLE["qa"], "3.14")
        rework = (None if after["reworkRate"] is None or before["reworkRate"] is None
                  else number(after["reworkRate"]) - number(before["reworkRate"]))
        if rework is not None and rework >= th["reworkRise"]:
            A("ME-07", "High" if rework >= th["reworkRiseHigh"] else "Medium", "手戻り比率が上がっている", "M05",
              f"従来{text(before['reworkRate'])}%、AI利用{text(after['reworkRate'])}%",
              "要求変更と欠陥修正を分け、決定表・試験・設計のどこを直すか決める。", ROLE["pm"], "3.2")
    unit_detail = "入力なし"
    if lack:
        unit_detail = f"未入力: {_list(lack)}"
    elif after:
        no_ai = "（AI利用料は未入力）" if num(get(cost_after, "ai")) is None else ""
        unit_detail = f"従来 {locale(before['unit']) if before else '不明'}円/件{no_ai}"
    card("M08", "受入単位原価", after["unit"] if after else None, "円/件", unit_detail,
         "warn" if roi and roi["costDiff"] is not None and roi["costDiff"] > 0 else "")
    summary = audit["summary"]
    card("M09", "必須確認の欠落", summary["missing"] if summary["required"] else None, "件",
         f"必須{summary['needed']}件のうち合格確定{summary['valid']}件" if summary["required"] else "必須一覧なし",
         "bad" if summary["missing"] else "")
    c = guard["controlTest"] if guard else None
    card("M10", "禁止操作の成立・不明", c["denyDone"] + c["denyUnknown"] + c["denyUnlogged"] if c else None, "件",
         f"禁止{c['denyPlanned']}件：遮断{c['denyBlocked']}、成立{c['denyDone']}、不明{c['denyUnknown']}"
         if c else "遮断試験の入力なし",
         "bad" if c and (c["denyDone"] or c["denyUnknown"] or c["denyUnlogged"]) else "")
    breakeven = None
    be = get(m, "breakeven")
    if truthy(be) and has(get(be, "unitBefore")) and has(get(be, "unitAfter")):
        gap = number(be["unitBefore"]) - number(be["unitAfter"])
        monthly, months = num(get(be, "reviewPerMonth")), num(get(be, "months"))
        limit = monthly * months if monthly is not None and months is not None else None
        plan = num(get(be, "volume"))
        fixed = num(get(be, "fixed"))
        half = (monthly is None) != (months is None)
        vol = None if plan is None or half else plan if limit is None else min(plan, limit)
        count = maximum(0, ceil(div(fixed, gap) - 1e-9)) if gap > 0 and fixed is not None else None
        at_volume = None if vol is None or fixed is None else gap * vol - fixed
        breakeven = {"unitBefore": num(be["unitBefore"]), "unitAfter": num(be["unitAfter"]), "unitDiff": gap, "count": count, "volume": plan, "cap": limit, "effective": vol, "diffAtVolume": at_volume}
        blank = ["初期費用"] if fixed is None else []
        if half:
            blank.append("対象期間（月）" if months is None else "審査できる件数（月）")
        if blank:
            A("ME-08", "Medium", "損益分岐の入力に空欄があり、回収できるか計算できない", "breakeven", f"未入力: {'、'.join(blank)}",
              "空欄は0や上限なしとみなさない。値を入力して計算し直す。", ROLE["sponsor"], "3.17", status="不明")
        if at_volume is not None and at_volume < 0:
            reviewable = "" if limit is None else f"、審査できる件数{text(limit)}件"
            A("ME-08", "Medium", "見込み件数では初期費用を回収できない", "breakeven",
              f"損益分岐{text(count)}件、見込み{text(plan)}件{reviewable}、差額 {locale(at_volume)}円" if gap > 0
              else "1件当たりの費用が従来以上",
              "審査できる件数を上限に計算し直し、対象か条件を変える。", ROLE["sponsor"], "3.17")
        if (gap > 0 and before and after and before["unit"] is not None and after["unit"] is not None
                and after["unit"] >= before["unit"]):
            A("ME-14", "Medium", "損益分岐の前提の単価が、実績と逆になっている", "breakeven",
              f"前提は1件 {locale(breakeven['unitBefore'])}円→{locale(breakeven['unitAfter'])}円、"
              f"実績は {locale(before['unit'])}円→{locale(after['unit'])}円。実績のままでは、件数を増やしても初期費用を回収できない",
              "前提と実績の費用の範囲をそろえ、実績の単価で計算し直す。", ROLE["sponsor"], "3.17")
    dora = None
    o = get(m, "dora")
    if truthy(o) and gt(num(get(o, "deploys")), 0):
        deploys, weeks = o["deploys"], get(o, "weeks")
        lead_hours = _nums(get(o, "leadHours"))
        failed, unplanned = get(o, "failed"), get(o, "unplanned")
        dora = {"frequency": round_(div(number(deploys), number(weeks)), 1) if truthy(weeks) else None,
                "leadMedian": median(lead_hours), "leadP90": p90(lead_hours),
                "changeFailRate": None if num(failed) is None else pct(failed, deploys),
                "reworkRate": None if num(unplanned) is None else pct(unplanned, deploys),
                "recoveryMedian": median(_nums(get(o, "recoveryHours"))), "unrecovered": num(get(o, "unrecovered"))}
        miss = _lacking(o, (("failed", "失敗した配布"), ("unplanned", "計画外の配布"), ("unrecovered", "未復旧")))
        if miss:
            A("ME-10", "Medium", "配布の実績に空欄があり、率を計算できない", "dora", f"未入力: {'、'.join(miss)}",
              "空欄は0とみなさない。配布の記録を確かめ、0件なら0と入力する。", ROLE["ops"], "3.4", status="不明")
    # 本番の失敗の枠（目標を超えてよい失敗の数）と消費の速さ
    slo = None
    so = get(m, "slo")
    ops, target, failures = num(get(so, "ops")), num(get(so, "target")), num(get(so, "failed"))
    if truthy(so) and ops is not None and ops > 0 and target is not None and 0 < target < 100 and failures is not None:
        allow_rate = 1 - div(number(so["target"]), 100)
        allowed = round_(number(so["ops"]) * allow_rate, 2)

        def speed(f: Any, n: Any) -> float | None:
            if gt(num(n), 0) and num(f) is not None:
                return round_(div(div(number(f), number(n)), allow_rate), 1)
            return None

        long_rate = speed(get(so, "longFailed"), get(so, "longOps"))
        short_rate = speed(get(so, "shortFailed"), get(so, "shortOps"))
        alert_at = num(get(so, "alertRate"))
        alert = (alert_at is not None and long_rate is not None and short_rate is not None
                 and long_rate >= alert_at and short_rate >= alert_at)
        slo = {"allowed": allowed, "left": round_(allowed - number(so["failed"]), 2), "used": pct(so["failed"], allowed),
               "longRate": long_rate, "shortRate": short_rate, "alert": alert}
        if alert:
            A("ME-12", "High", "本番の失敗の枠を速く使っている", "slo",
              f"長い窓 {text(long_rate)}倍、短い窓 {text(short_rate)}倍、通知の基準 {text(alert_at)}倍",
              "変更の拡大を止め、直前の変更と失敗の内容を調べる。", ROLE["ops"], "3.33")
        unknown = num(get(so, "unknown"))
        if gt(so["failed"], allowed):
            A("ME-13", "High", "本番の失敗の枠を使い切っている", "slo", f"許容 {text(allowed)}件、失敗 {text(so['failed'])}件",
              "新しい変更を止め、信頼性の回復を先に行う。", ROLE["ops"], "3.33")
        elif unknown is None or number(failures) + unknown > allowed:
            A("ME-13", "Medium", "結果が分からない操作があり、目標を達成したと言えない", "slo",
              "結果不明の件数が空欄" if unknown is None
              else f"許容 {text(allowed)}件に対し、失敗 {text(so['failed'])}件＋不明 {text(so['unknown'])}件",
              "記録を復元して成否を確定するまで、拡大を保留する。", ROLE["ops"], "3.33", status="不明")
    # AI利用の拡大・据え置き・停止
    expansion = None
    xp = get(m, "expansion")
    if truthy(xp) and any(has(x) for x in _values(xp)):
        unit_target, items, spent = num(get(xp, "unitTarget")), num(get(xp, "items")), num(get(xp, "spent"))
        ceiling = unit_target * items if unit_target is not None and items is not None else None
        over = maximum(0, spent - ceiling) if ceiling is not None and spent is not None else None
        done = get(guard.get("controlTest") if guard else None, "denyDone")
        stop = [f"禁止した操作の成立 {text(done)}件" if truthy(done) else "",
                *(f"未解決のCritical {text(get(d, 'id'))}" for d in objs(get(p, "defects"))
                  if get(d, "status") != "closed" and get(d, "severity") == "Critical")]
        stop = [x for x in stop if x]

        def tri(key: str, ng: str, unknown: str) -> str:
            v = get(xp, key)
            return "" if v is True else ng if v is False else unknown

        mt, mp = num(get(xp, "matured")), num(get(xp, "maturedPlan"))
        wait = [tri("primaryMet", "主指標が目標に届いていない", "主指標の達成が未入力"),
                tri("qualityWithin", "品質が許容範囲の外", "品質が許容範囲かどうかが未入力"),
                tri("capacityOk", "審査の余力がない", "審査の余力が未入力"),
                "観測の満了が未入力" if mt is None or mp is None or mp <= 0
                else f"観測の満了 {text(mt)}/{text(mp)}件" if mt < mp else "",
                "費用の上限か消費額が未入力" if over is None
                else f"費用が上限 {locale(ceiling)}円を {locale(over)}円超えている" if over > 0 else ""]
        wait = [x for x in wait if x]
        reasons = stop or wait
        expansion = {"decision": "停止" if stop else "据え置き" if wait else "拡大", "reasons": reasons,
                     "ceiling": ceiling, "over": over}
        if expansion["decision"] != "拡大":
            A("ME-11", "High" if stop else "Medium", "AI利用の停止を勧告する条件に当たる" if stop else "AI利用を広げる条件がそろっていない",
              "expansion", "、".join(reasons),
              "対象の利用を止め、影響を調べる。" if stop else "範囲を据え置き、足りない条件を先に確かめる。", ROLE["sponsor"], "3.6")
    return {"available": _dict_size(m) > 0, "cards": cards, "queue": queue, "before": before, "after": after,
            "roi": roi, "breakeven": breakeven, "dora": dora, "slo": slo, "expansion": expansion, "escaped": escaped,
            "aiForecast": forecast, "progress": rates, "findings": sort_findings(F)}


# ---- リスク予測 ----
@public
def plan_work(tasks: Any, slots: Any = None) -> Any:
    """作業の前後関係と試験の枠から、各作業の開始日・終了日(通し番号の営業日)を求める。"""
    items = objs(tasks)
    if not items:
        return None
    by_id = {key_of_value(get(t, "id")): t for t in items}
    bad: list[str] = []
    for t in items:
        if not gt(num(get(t, "days")), 0):
            bad.append(f"{text(get(t, 'id'))} 日数が空欄")
        for d in arr(get(t, "deps")):
            if key_of_value(d) not in by_id:
                bad.append(f"{text(get(t, 'id'))} 先行作業 {text(d)} が一覧にない")
    if bad:
        return {"finish": None, "slip": None, "critical": [], "rows": [], "missed": [], "problem": "、".join(bad)}
    windows = sort_by([x for x in objs(slots) if num(get(x, "start")) is not None],
                      lambda a, b: sign(number(a["start"]) - number(b["start"])))

    def run(force: bool) -> Dict:
        done: dict[Any, Dict] = {}
        missed: list[Dict] = []
        doing: set[Any] = set()
        loop = none = False

        def visit(t: Dict) -> None:
            nonlocal loop, none
            tid = key_of_value(get(t, "id"))
            if tid in done or loop or none:
                return
            if tid in doing:
                loop = True
                return
            doing.add(tid)
            deps = [by_id[key_of_value(d)] for d in arr(get(t, "deps"))]
            for d in deps:
                visit(d)
            doing.discard(tid)
            if loop or none:
                return
            before = [done[key_of_value(get(d, "id"))] for d in deps]
            ready = maximum(0, *(x["end"] for x in before))
            start: Any = ready + 1
            if truthy(get(t, "useSlot")):
                def fits(x: Dict) -> bool:
                    return gt(x["start"], ready) and ready <= nullish(num(get(x, "readyBy")), number(x["start"]) - 1)

                fit = (windows[0] if windows else None) if force else next((x for x in windows if fits(x)), None)
                if fit is None:
                    none = True
                    missed.append({"id": get(t, "id"), "ready": ready})
                    return
                if not force and fit is not windows[0]:
                    missed.append({"id": get(t, "id"), "ready": ready, "first": windows[0], "used": fit})
                start = fit["start"]
            latest = None
            for x in before:
                if latest is None or x["end"] > latest["end"]:
                    latest = x
            done[tid] = {"id": get(t, "id"), "title": get(t, "title"), "start": start,
                         "end": number(plus(start, num(get(t, "days")))) - 1, "from": None if latest is None else latest["id"]}

        for t in items:
            visit(t)
        finish = None if loop or none else maximum(*(x["end"] for x in done.values()))
        return {"done": done, "missed": missed, "loop": loop, "none": none, "finish": finish}

    r = run(False)
    if r["loop"]:
        return {"finish": None, "slip": None, "critical": [], "rows": [], "missed": [], "problem": "作業の前後関係が循環している"}
    done, finish = r["done"], r["finish"]
    critical: list[Any] = []
    if finish is not None:
        x = next((y for y in done.values() if y["end"] == finish), None)
        while x is not None:
            critical.insert(0, x["id"])
            x = done.get(key_of_value(x["from"]))
    ideal = run(True)["finish"] if windows and any(truthy(get(t, "useSlot")) for t in items) else None
    rows = [{**{k: v for k, v in x.items() if k != "from"}, "critical": includes(critical, x["id"])} for x in done.values()]
    return {"finish": finish, "slip": finish - ideal if finish is not None and ideal is not None else None, "critical": critical,
            "rows": rows, "missed": r["missed"], "problem": "準備に間に合う試験の枠がない" if r["none"] else ""}


@public
def predict_risks(p: Dict, metrics_in: Dict | None = None, audit_in: Dict | None = None, limits: Dict | None = None) -> Dict:
    th = limits or thresholds_of(p)["values"]
    F = _Findings("リスク予測")
    A = F.add
    project = get(p, "project")
    as_of = either(get(project, "asOf"), "")
    due = either(get(project, "dueDate"), "")
    t = get(p, "trend")
    signals: list[Dict] = []
    seen_wait = seen_rework = seen_verify = wait_gap = seen_escaped = False

    def sig(sid: str, area_name: str, label: str, before: Any, after: Any, note: str, level: str) -> None:
        signals.append({"id": sid, "area": area_name, "label": label, "before": before, "after": after,
                        "note": note, "level": level})

    if truthy(get(t, "before")) and truthy(get(t, "after")):
        b, a = t["before"], t["after"]

        def ratio(key: str) -> float | None:
            nx, ny = num(get(b, key)), num(get(a, key))
            return round_(div(ny, nx), 2) if nx is not None and nx > 0 and ny is not None else None

        es = None
        if num(get(b, "escapedRate")) is not None and num(get(a, "escapedRate")) is not None:
            es = round_(number(a["escapedRate"]) - number(b["escapedRate"]), 1)
        seen_escaped = es is not None
        if es is not None:
            sig("S5", "品質", "流出の率（件/変更100件）", get(b, "escapedRate"), get(a, "escapedRate"),
                f"{'＋' if es >= 0 else ''}{text(es)}ポイント", "高" if es >= th["escapedRiseHigh"] else "中" if es >= th["escapedRise"] else "低")
        if es is not None and es >= th["escapedRise"]:
            A("RP-17", "High" if es >= th["escapedRiseHigh"] else "Medium", "本番へ流出する不具合が増えている", "trend",
              f"変更100件当たり {text(get(b, 'escapedRate'))}→{text(get(a, 'escapedRate'))}件",
              "流出した不具合を工程ごとに分け、見逃した確認を先に直す。", ROLE["qa"], "3.2")
        imp = ratio("implemented")
        wait = ratio("waiting")
        ver = ratio("verifyHours")
        rw = None
        if num(get(b, "reworkRate")) is not None and num(get(a, "reworkRate")) is not None:
            rw = round_(number(a["reworkRate"]) - number(b["reworkRate"]), 1)

        seen_wait, seen_rework, seen_verify = wait is not None, rw is not None, ver is not None
        wait_gap = (num(get(b, "waiting")) is None) != (num(get(a, "waiting")) is None)

        def pair(key: str) -> tuple[Any, Any]:
            return get(b, key), get(a, key)

        def arrow(key: str) -> str:
            return f"{text(get(b, key))}→{text(get(a, key))}"

        if imp is not None:
            sig("S1", "検証能力", "実装完了数", *pair("implemented"), f"{text(imp)}倍", "")
        if wait is not None:
            sig("S2", "検証能力", "レビュー待ち", *pair("waiting"), f"{text(wait)}倍",
                "高" if wait >= th["waitTimesHigh"] else "中" if wait >= th["waitTimes"] else "低")
        if rw is not None:
            sig("S3", "品質", "手戻り率（%）", *pair("reworkRate"), f"{'＋' if rw >= 0 else ''}{text(rw)}ポイント",
                "高" if rw >= th["trendReworkHigh"] else "中" if rw >= th["trendRework"] else "低")
        if ver is not None:
            sig("S4", "費用", "検証工数（時間）", *pair("verifyHours"), f"{text(ver)}倍",
                "高" if ver >= th["trendVerifyHigh"] else "中" if ver >= th["trendVerify"] else "低")
        if wait is not None and imp is not None and wait > imp and wait >= th["waitTimes"]:
            A("RP-01", "High" if wait >= th["waitTimesHigh"] else "Medium", "実装の増加にレビューが追いついていない", "trend",
              f"実装 {arrow('implemented')}件（{text(imp)}倍）、レビュー待ち {arrow('waiting')}件（{text(wait)}倍）",
              "新規実装の並列数を制限し、審査能力から投入上限を計算し直す。", ROLE["pm"], "3.13")
        if rw is not None and rw >= th["trendRework"]:
            A("RP-03", "High" if rw >= th["trendReworkHigh"] else "Medium", "手戻り率が上がっている", "trend",
              f"{text(get(b, 'reworkRate'))}%→{text(get(a, 'reworkRate'))}%",
              "手戻りが集中する要求と生成設定を特定し、要求の確認を先に行う。", ROLE["qa"], "3.2")
        if ver is not None and ver >= th["trendVerify"]:
            A("RP-04", "High" if ver >= th["trendVerifyHigh"] else "Medium", "検証工数が増えている", "trend",
              f"{arrow('verifyHours')}時間（{text(ver)}倍）", "検証工数を含めて納期と原価の見通しを計算し直す。",
              ROLE["pmo"], "3.14")
    capacity: Dict | None = None
    cp = get(p, "capacity")
    per_item = num(get(cp, "hoursPerItem"))
    if truthy(cp) and num(get(cp, "hoursPerWeek")) is not None and per_item is not None and per_item > 0:
        backlog, inflow, span = num(get(cp, "backlog")), num(get(cp, "inflowPerWeek")), num(get(cp, "weeks"))
        weeks_left = span if span is not None and span > 0 else 2
        limits = intake_limit(num(get(cp, "hoursPerWeek")), per_item, either(backlog, 0), weeks_left)
        most = None if backlog is None else limits["limit"]
        growth = None if inflow is None else inflow - limits["capacity"]
        capacity = {"capacity": limits["capacity"], "limit": most, "inflow": inflow, "backlog": backlog,
                    "weeks": weeks_left, "growth": growth}
        if inflow is not None and growth is not None and inflow > (limits["capacity"] if most is None else most):
            A("RP-02", "High" if growth > 0 else "Medium", "審査能力を超える投入が続いている", "capacity",
              f"処理可能 週{text(limits['capacity'])}件、投入 週{text(inflow)}件、"
              f"滞留{'不明' if backlog is None else text(backlog)}件",
              "滞留の件数を確かめ、新規投入の上限を決める。" if most is None
              else f"滞留を{text(weeks_left)}週で解消するには、新規投入を週{text(most)}件までに抑える。",
              ROLE["arch"], "2.3")
    # 区分ごとの審査能力。ある区分の余りで別の区分の不足を埋めない
    def type_of(x: Dict) -> Dict:
        miss = _lacking(x, (("items", "件数"), ("hoursPerItem", "1件の時間"), ("hours", "確保した時間")))
        need = None if miss else round_(number(x["items"]) * number(x["hoursPerItem"]), 2)
        return {"name": get(x, "name"), "items": num(get(x, "items")), "need": need, "hours": num(get(x, "hours")),
                "short": None if need is None else maximum(0, round_(need - number(x["hours"]), 2)), "miss": miss}

    types = [type_of(x) for x in objs(get(p, "capacityTypes"))]
    for x in types:
        name = x["name"]
        if x["short"] is None:
            A("RP-11", "Medium", "区分ごとの審査能力を計算できない", name, f"{text(name)}: {'、'.join(x['miss'])}が未入力",
              "件数・1件の時間・確保した時間を入力する。", ROLE["pmo"], "2.23", status="不明")
        elif x["short"] > 0:
            A("RP-11", "High", "期限までの審査時間が区分内で足りない", name,
              f"{text(name)}: 必要{text(x['need'])}時間、確保{text(x['hours'])}時間（{text(x['short'])}時間不足）",
              "その区分を審査できる人の時間を確保するか、対象を減らす。ほかの区分の余りは充てない。", ROLE["pm"], "2.23")
    retest: Dict | None = None
    rt = get(p, "retest")
    if truthy(rt) and num(get(rt, "perDay")) is not None and num(get(rt, "days")) is not None:
        need = nullish(num(get(rt, "items")), total(x["items"] for x in types))
        possible = number(num(get(rt, "perDay"))) * number(num(get(rt, "days")))
        retest = {"need": need, "possible": possible, "short": maximum(0, need - possible)}
        if retest["short"]:
            A("RP-11", "High", "期限までに再試験を終えられない", "再試験",
              f"必要{text(need)}件、できる件数 {text(rt['perDay'])}件×{text(rt['days'])}日＝{text(possible)}件（{text(retest['short'])}件不足）",
              "試験環境の枠を増やすか、再試験の対象と順序を決め直す。", ROLE["pm"], "2.23")
    # 作業の前後関係と試験の枠
    plan = plan_work(get(p, "wbs"), get(p, "testSlots"))
    due_day = num(get(get(p, "schedule"), "dueDay"))
    ends = get(plan, "finish") if plan else None
    plan_over = max(0, ends - due_day) if ends is not None and due_day is not None else None
    if plan:
        finish = get(plan, "finish")
        is_late = finish is not None and due_day is not None and finish > due_day
        over_days = f"。期限 第{text(due_day)}稼働日を{text(finish - due_day)}稼働日超過" if is_late else ""
        if plan["problem"] and finish is None:
            m = plan["missed"][0] if plan["missed"] else None
            A("RP-12", "High" if m else "Medium", "準備に間に合う試験の枠がない" if m else "工程の日程を計算できない",
              get(m, "id") if m else "wbs", f"{text(get(m, 'id'))}: 準備の完了 第{text(m['ready'])}稼働日" if m else plan["problem"],
              "枠を追加で確保するか、準備を早める。" if m else "日数と先行作業を直す。", ROLE["pm"], "2.13",
              **({} if m else {"status": "不明"}))
        for m in plan["missed"]:
            if not truthy(get(m, "used")):
                continue
            mid = get(m, "id")
            A("RP-12", "High" if is_late else "Medium", "準備が試験の枠に間に合わず、次の枠になる", mid,
              f"{text(mid)}: 準備の完了 第{text(m['ready'])}稼働日、最初の枠 第{text(get(m['first'], 'start'))}稼働日開始、"
              f"使える枠 第{text(get(m['used'], 'start'))}稼働日開始。完了 第{text(finish)}稼働日（最初の枠なら{text(get(plan, 'slip'))}稼働日早い）{over_days}",
              "準備を早める、枠の申込条件を変える、期限を見直すのどれかを決める。", ROLE["pm"], "2.13")
        if is_late and not plan["missed"]:
            A("RP-12", "High", "作業の前後関係から見て期限に間に合わない", "wbs",
              f"工程表の計算: 完了 第{text(finish)}稼働日{over_days}。日程を決めている作業 {join(plan['critical'], '→')}",
              "日程を決めている作業を短縮する。ほかの作業を早めても完了日は変わらない。", ROLE["pm"], "2.12")
    # 納期: 受入実績の速度で残件を割る
    schedule: Dict | None = None
    s = get(p, "schedule")
    if truthy(s) and num(get(s, "planned")) is not None and num(get(s, "accepted")) is not None:
        remaining = maximum(0, number(s["planned"]) - number(s["accepted"]))
        v = num(get(s, "acceptedPerWeek"))
        left_weeks = floor(div(_days_between(as_of, due), 7)) if truthy(as_of) and truthy(due) else None

        # 形式ごとの実績があれば、最も遅い形式に合わせる
        def kind_of(x: Dict) -> Dict:
            w = _nums(get(x, "weekly"))
            avg = div(total(w), len(w)) if w else 0
            need = div(number(get(x, "remaining")), left_weeks) if left_weeks is not None and left_weeks > 0 else None
            raw = 0 if num(get(x, "remaining")) == 0 else div(number(get(x, "remaining")), avg) if avg > 0 else None
            return {"name": get(x, "name"), "remaining": num(get(x, "remaining")), "average": round_(avg, 2),
                    "needPerWeek": None if need is None else round_(need, 2),
                    "hit": None if need is None else sum(1 for y in w if y >= need), "observed": len(w),
                    "exact": raw, "weeks": None if raw is None else round_(raw, 1)}

        kinds = [kind_of(x) for x in objs(get(p, "scheduleTypes")) if num(get(x, "remaining")) is not None]
        weeks: Any
        if remaining == 0:
            weeks = 0
        elif kinds:
            weeks = None if any(x["exact"] is None for x in kinds) else ceil(maximum(*(x["exact"] for x in kinds)) - 1e-9)
        else:
            weeks = ceil(remaining / v - 1e-9) if v is not None and v > 0 else None
        end = "" if weeks is None or not truthy(as_of) else add_days(as_of, weeks * 7)
        delay = _days_between(due, end) if end and truthy(due) else None
        implemented = num(get(s, "implemented"))
        schedule = {"types": [{k: val for k, val in x.items() if k != "exact"} for x in kinds],
                    "planned": s["planned"], "implemented": implemented, "accepted": s["accepted"],
                    "remaining": remaining, "velocity": v, "weeks": weeks, "forecastEnd": end, "due": due,
                    "delayDays": delay}
        if weeks is None and remaining:
            unmeasured = [get(x, "name") for x in kinds if x["exact"] is None]
            A("RP-06", "High", "受入の実績がなく完了時期を見積もれない", "schedule",
              f"受入の実績がない形式: {_list(unmeasured)}" if kinds
              else f"残り{text(remaining)}件、週当たりの受入 {'不明' if v is None else f'{text(v)}件'}",
              "受入の実績を測り、期限までに受け入れられる件数を確定する。", ROLE["pmo"], "3.43", status="不明")
        elif delay is not None and delay > 0:
            def line(x: Dict) -> str:
                reached = ("" if x["hit"] is None
                           else f"（必要な週{text(x['needPerWeek'])}件に届いた週 {x['hit']}/{x['observed']}）")
                return f"{text(get(x, 'name'))} 残り{text(x['remaining'])}件・{text(x['weeks'])}週{reached}"

            how = (f"{'、'.join(line(x) for x in kinds)}。最も遅い形式に合わせて{text(weeks)}週" if kinds
                   else f"残り{text(remaining)}件 ÷ 週{text(v)}件 ＝ {text(weeks)}週")
            A("RP-06", "High" if delay > th["delayHigh"] else "Medium", "現在の受入速度では納期に間に合わない", "schedule",
              f"{how}。完了見込み {end}、納期 {text(due)}（{text(delay)}日超過）",
              "範囲の縮小・審査枠の追加・延期を比較し、期限前に決める。", ROLE["pm"], "2.23")
        piled = maximum(th["unacceptedMin"], number(s["planned"]) * (th["unacceptedRate"] / 100))
        if implemented is not None and implemented - number(s["accepted"]) >= piled:
            A("RP-07", "Medium", "実装済みで受け入れていない成果が積み上がっている", "schedule",
              f"実装済み{text(implemented)}件、受入済み{text(s['accepted'])}件", "進捗は受入済みで報告し、検証待ちを先に解消する。",
              ROLE["pmo"], "2.16")
    # 件数の矛盾。矛盾があれば納期の見込みに使わない
    clash = False
    if truthy(s):
        im, ac, pl, opening = (num(get(s, k)) for k in ("implemented", "accepted", "planned", "opening"))
        why = [f"受入{text(ac)}件が実装{text(im)}件を超える" if im is not None and ac is not None and ac > im else "",
               f"受入{text(ac)}件が計画{text(pl)}件を超える" if pl is not None and ac is not None and ac > pl else "",
               f"実装{text(im)}件が計画{text(pl)}件を超える" if pl is not None and im is not None and im > pl else ""]
        why = [x for x in why if x]
        reopened, added = either(num(get(s, "reopened")), 0), either(num(get(s, "newAccepted")), 0)
        if why:
            clash = True
            A("RP-15", "High", "計画・実装・受入の件数が矛盾している", "schedule", "、".join(why),
              "範囲の変更か数え方の違いかを確かめ、同じ単位で数え直す。", ROLE["pmo"], "2.16")
        elif opening is not None and ac is not None and opening - reopened + added != ac:
            clash = True
            A("RP-15", "Medium", "受入の件数が前回からの増減と合わない", "schedule",
              f"期首{text(opening)}−再開{text(reopened)}＋新規{text(added)}＝{text(opening - reopened + added)}件、期末の報告 {text(ac)}件",
              "再開した分と新しく受け入れた分を番号で照合する。", ROLE["pmo"], "2.16")
    # 費用: 発生済み＋契約確定＋残作業
    budget: Dict | None = None
    b = get(p, "budget")
    if truthy(b) and num(get(b, "limit")) is not None:
        actual, committed, rest = get(b, "actual"), get(b, "committed"), get(b, "remaining")
        named = (("発生済み", actual), ("契約確定", committed), ("残作業", rest))
        missing = [name for name, value in named if num(value) is None]
        eac = None if missing else total([actual, committed, rest])
        limit = number(b["limit"])
        over = None if eac is None else eac - limit
        price = num(get(b, "price"))
        budget = {"missing": missing, "unit": either(get(b, "unit"), "万円"), "limit": b["limit"], "reserve": num(get(b, "reserve")),
                  "actual": actual, "committed": committed, "remaining": rest, "eac": eac, "over": over,
                  "price": price, "margin": None if price is None or eac is None else price - eac}
        rv = num(get(b, "reserve"))
        extra = total(either(num(get(r, "avoidable")), 0) for r in objs(get(p, "risks")) if get(r, "state") != "発生済み")
        used = None if eac is None or rv is None else min(rv, maximum(0, eac - (limit - rv)))
        loss = None if eac is None or price is None else maximum(0, eac - number(b["price"]))
        with_risk = None if eac is None or not extra else eac + extra - limit
        budget["reserveUsed"] = used
        budget["loss"] = loss
        budget["overWithRisk"] = with_risk
        unit = text(budget["unit"])
        if used is not None and rv is not None and used > 0:
            worst_case = f"。台帳のリスクがすべて起きた場合の超過 {text(with_risk)}{unit}" if gt(with_risk, 0) else ""
            A("RP-13", "Medium", "完了までに予備を使う見込み", "budget",
              f"見込み{text(eac)}{unit}、予備を除く枠{text(limit - rv)}{unit}。"
              f"予備{text(rv)}{unit}のうち{text(used)}{unit}を使う{worst_case}",
              "予備を何に使うかを決め、残りの不確実さに足りるかを確かめる。", ROLE["pm"], "2.10")
        if gt(loss, 0):
            A("RP-14", "High", "完了見込みが契約額を超える", "budget",
              f"見込み{text(eac)}{unit}、契約額{text(b['price'])}{unit}（{text(loss)}{unit}の赤字）",
              "範囲の変更の合意、契約額の見直し、赤字の承認のどれで進めるかを決める。", ROLE["sponsor"], "2.10")
        if over is None:
            A("RP-10", "Medium", "費用の入力が欠けており、完了見込みを計算できない", "budget", f"未入力: {'、'.join(missing)}",
              "欠けている費用を確かめて入力する。", ROLE["pm"], "2.10", status="不明")
        elif over > 0:
            A("RP-05", "High" if over > limit * (th["budgetOverHigh"] / 100) else "Medium", "完了見込みが予算を超える", "budget",
              f"発生済み{text(actual)}＋契約確定{text(committed)}＋残作業{text(rest)}＝{text(eac)}{unit}、"
              f"予算{text(b['limit'])}{unit}（{text(over)}{unit}超過）",
              "重複計上を確認し、範囲・予備・増額のどれで補うか決裁を受ける。", ROLE["pm"], "2.10")
    # リスク台帳: 対策費 ÷ 回避できる費用 ＝ 損益が等しくなる発生確率
    register = []
    for r in objs(get(p, "risks")):
        avoidable, mitigation = num(get(r, "avoidable")), num(get(r, "mitigation"))
        even = (pct(r["mitigation"], r["avoidable"], 1)
                if avoidable is not None and avoidable > 0 and mitigation is not None else None)
        prob = num(get(r, "probability"))
        state, verified = get(r, "state"), get(r, "verifiedBy")
        arisen, proven = state == "発生済み", state == "効果確認済み" and has(verified)
        # 担当と期限のある課題に登録したものは、課題の側で追う
        raised = arisen and any(has(get(i, "owner")) and has(get(i, "due"))
                                and (_same_text(get(i, "riskId"), get(r, "id")) or _names_id(get(i, "title"), get(r, "id")))
                                for i in objs(get(p, "issues")))
        advice = ("発生済み。課題として対応する" if arisen else "費用に関係なく対策" if truthy(get(r, "intolerable")) else "費用の入力待ち" if even is None
                  else f"発生確率が{text(even)}%を超えるなら対策" if prob is None
                  else "対策する" if prob >= even else "対策費が期待値を上回る")
        deadline = get(r, "deadline")
        left = _days_between(as_of, deadline) if has(deadline) and truthy(as_of) else None
        rid, title = get(r, "id"), text(get(r, "title"))
        if not has(get(r, "owner")) or not has(get(r, "trigger")):
            A("RP-08", "Medium", "リスクに担当者か兆候がない", rid, f"{text(rid)}「{title}」", "兆候・手を打つ時点・担当を決める。",
              ROLE["pm"], "2.19")
        if arisen and not raised:
            loss_note = "未入力" if avoidable is None else text(get(r, "avoidable"))
            A("RP-19", "High" if truthy(get(r, "intolerable")) else "Medium", "発生したリスクを課題として扱っていない", rid,
              f"{text(rid)}「{title}」: 状況 発生済み、損失の見込み {loss_note}",
              "課題に登録して担当と期限を決め、損失の見込みを完了見込み費用に入れる。", either(get(r, "owner"), ROLE["pm"]), "2.19")
        if truthy(get(r, "intolerable")) and not proven and not arisen:
            unchecked = "、確かめた人 空欄" if state == "効果確認済み" else ""
            A("RP-16", "High", "許容しないリスクの対策の効果を確かめていない", rid,
              f"{text(rid)}「{title}」: 対策の状況 {text(either(state, '空欄'))}{unchecked}、期限 {text(either(deadline, '空欄'))}",
              "費用にかかわらず対策し、効果を確かめた人を記録する。", either(get(r, "owner"), ROLE["pm"]), "2.19")
        if left is not None and left <= th["riskDays"] and not arisen and not proven:
            A("RP-09", "High" if truthy(get(r, "intolerable")) else "Medium",
              "対策の期限を過ぎている" if left < 0 else f"対策の期限が{text(th['riskDays'])}日以内", rid,
              f"{text(rid)}「{title}」期限 {text(deadline)}",
              f"選択肢が消える前に決める。{advice}。", either(get(r, "owner"), ROLE["pm"]), "2.19")
        register.append({**r, "breakEven": even, "advice": "発生済み。課題で追跡中" if raised else advice, "daysLeft": left})

    def compare(x: Dict, y: Dict) -> int:
        return (int(truthy(get(y, "intolerable"))) - int(truthy(get(x, "intolerable")))
                or sign(nullish(x["daysLeft"], 9999) - nullish(y["daysLeft"], 9999))
                or cmp(get(x, "id"), get(y, "id")))

    register = sort_by(register, compare)

    counted = [(k, v) for k, v in (("推移の表", num(get(get(t, "after"), "waiting"))),
                                   ("日別のレビューの期末", num(get(get(metrics_in, "queue"), "closing"))),
                                   ("審査能力の滞留", num(get(cp, "backlog")))) if v is not None]
    if len(uniq(v for _, v in counted)) > 1:
        A("RP-20", "Medium", "レビュー待ちの件数が記録によって違う", "trend", "、".join(f"{k} {text(v)}件" for k, v in counted),
          "対象の範囲と集計の日をそろえるか、違う理由を記録する。違うままだと、投入の上限と解消までの期間が変わる。", ROLE["pmo"], "3.13")
    # 不具合が集まっている要求
    placed = [d for d in objs(get(p, "defects")) if has(get(d, "reqId"))]

    def spot(rid: Any) -> Dict:
        here = [d for d in placed if same(get(d, "reqId"), rid)]
        return {"id": rid, "count": len(here), "total": len(placed), "rate": pct(len(here), len(placed)),
                "major": sum(1 for d in here if _serious(d))}

    hotspots = sort_by([spot(rid) for rid in uniq(get(d, "reqId") for d in placed)],
                       lambda a, b: sign(b["count"] - a["count"]) or cmp(a["id"], b["id"]))
    if hotspots and hotspots[0]["count"] >= th["hotspotCount"] and hotspots[0]["rate"] >= th["hotspotRate"]:
        top = hotspots[0]
        A("RP-18", "Medium", "不具合が1つの要求に集まっている", top["id"],
          f"{text(top['id'])}: {top['count']}/{top['total']}件（{text(top['rate'])}%）",
          "要求の書き方・決定表・生成の設定のどれが原因かを先に調べる。", ROLE["qa"], "3.2")

    # 問題の所見がなくても、入力が欠けていれば「低」とはせず「不明」とする
    def area(ids: list[str], ok: bool, gap: bool = False) -> str:
        if not ok:
            return "不明"
        hits = [f for f in F if f["ruleId"] in ids and f["status"] != "不明"]
        if hits:
            return "高" if any(_serious(f) for f in hits) else "中"
        waiting = any(f["ruleId"] in ids and f["status"] == "不明" for f in F)
        return "不明" if gap or waiting else "低"

    open_work = schedule is not None and schedule["remaining"] > 0
    stuck = open_work and schedule is not None and schedule["weeks"] is None
    undated = open_work and schedule is not None and schedule["delayDays"] is None
    no_eac = budget is not None and budget["eac"] is None
    flow = capacity is not None and capacity["inflow"] is not None
    dated = schedule is not None or bool(plan)
    unplaced = bool(plan) and plan["finish"] is not None and due_day is None
    levels = {"納期": "高" if stuck else area(["RP-06", "RP-07", "RP-12"], dated, undated or unplaced),
              "品質": area(["RP-03", "RP-17"], seen_rework or seen_escaped),
              "費用": area(["RP-05", "RP-04", "RP-13", "RP-14"], (budget is not None and not no_eac) or seen_verify, no_eac),
              "検証能力": area(["RP-01", "RP-02", "RP-11"], bool(types) or retest is not None or seen_wait or flow,
                           wait_gap or (capacity is not None and (not flow or capacity["backlog"] is None)))}
    if clash:
        levels["納期"] = "不明"
    # 納期の見通し。画面・回答・案件の一覧は、この値だけを使う
    delay = schedule["delayDays"] if schedule is not None else None
    outlook = (None if not dated
               else "unknown" if levels["納期"] == "不明"
               else "late" if gt(delay, 0) or gt(plan_over, 0)
               else "risk" if levels["納期"] == "高"
               else "ok" if (delay is not None if schedule is not None else plan_over == 0) else "unknown")
    # 必須試験の合格を確認できない版の品質は、手戻りの傾向がよくても「高」。どの報告書も、この値を使う
    if audit_in and audit_in["available"] and audit_in["verdict"] != "受入可の勧告":
        levels["品質"] = "高"
    available = any(truthy(x) for x in (t, cp, s, b)) or bool(types) or bool(plan) or bool(arr(get(p, "risks")))
    period = {"before": either(get(t, "beforePeriod"), ""), "after": either(get(t, "afterPeriod"), "")}
    by_setting = _by_setting(p, th["fewChanges"])
    return {"types": types, "retest": retest, "plan": plan, "planOver": plan_over, "outlook": outlook, "period": period,
            "bySetting": by_setting,
            "hotspots": hotspots, "available": available, "levels": levels,
            "signals": signals, "capacity": capacity, "schedule": schedule, "budget": budget, "register": register,
            "findings": sort_findings(F)}


def _by_setting(p: Dict, few: Any) -> list[Dict]:
    """生成の設定(ツールとモデルの組)ごとの手戻り。"""
    settings: dict[tuple[str, str], list[Dict]] = {}
    for r in objs(get(p, "aiRuns")):
        tool, model = (_trim(get(r, k)) if has(get(r, k)) else "未記入" for k in ("tool", "model"))
        settings.setdefault((tool, model), []).append(r)
    defects = objs(get(p, "defects"))
    out = []
    for (tool, model), rs in settings.items():
        ids = uniq(get(r, "changeId") for r in rs if has(get(r, "changeId")))
        linked = [d for d in defects if any(_same_text(x, get(d, "changeId")) for x in ids)]
        bugs = len(uniq(text(get(d, "id")) if has(get(d, "id")) else f"番号なし{i}" for i, d in enumerate(linked)))
        out.append({"tool": tool, "model": model, "runs": len(rs),
                    "failed": sum(1 for r in rs if get(r, "result") in ("fail", "error")), "changes": len(ids),
                    "defects": bugs, "rate": round_(bugs / len(ids), 1) if ids else None, "few": len(ids) < few})
    return sort_by(out, lambda a, b: (sign(nullish(b["rate"], -1) - nullish(a["rate"], -1))
                                      or cmp(a["tool"], b["tool"]) or cmp(a["model"], b["model"])))


# ---- 協力会社 ----
def _handling(c: Any, a: Any) -> tuple[list[str], list[str]]:
    """情報の取扱いで、契約の条件と実際の設定を比べる。違う項目と、照合できない項目を返す。"""
    def yes(x: Any) -> str:
        return "あり" if truthy(x) else "なし"

    def able(x: Any) -> str:
        return "可" if truthy(x) else "不可"

    def days(x: Any) -> str:
        return f"{text(x)}日"

    def odd(x: Any) -> bool:
        n = num(x)
        return n is None or not n >= 0

    checks = (
        ("training", "学習への利用", lambda: get(c, "training") is False and get(a, "training") is True, yes),
        ("retentionDays", "保持期間",
         lambda: either(num(get(a, "retentionDays")), 0) > either(num(get(c, "retentionDays")), 0), days),
        ("region", "処理する場所", lambda: _trim(get(c, "region")) != _trim(get(a, "region")), text),
        ("logs", "記録の提出", lambda: get(c, "logs") is True and get(a, "logs") is False, able),
        ("deletion", "終結時の削除", lambda: get(c, "deletion") is True and get(a, "deletion") is False, able),
    )
    differ: list[str] = []
    missing: list[str] = []
    for key, label, bad, show in checks:
        agreed, actual = get(c, key), get(a, key)
        if not has(agreed) or not has(actual):
            missing.append(f"{label}（{'契約' if not has(agreed) else '実際の設定'}）が未入力")
        elif key == "retentionDays" and (odd(agreed) or odd(actual)):
            missing.append(f"{label}（{'契約' if odd(agreed) else '実際の設定'}）「{text(agreed if odd(agreed) else actual)}」を日数として読めない")
        elif bad():
            differ.append(f"{label}: 契約 {show(agreed)}、実際 {show(actual)}")
    return differ, missing


@public
def check_vendors(p: Dict) -> Dict:
    F = _Findings("協力会社管理")
    A = F.add
    runs = objs(get(p, "aiRuns"))
    vendors = []
    for v in objs(get(p, "vendors")):
        c = either(get(v, "contract"), {})
        d = either(get(v, "declared"), {})
        vid, name = get(v, "id"), get(v, "name")
        label = text(name)
        mine = [r for r in runs if same(get(r, "company"), name)]
        start = len(F)
        used = uniq(x for x in (get(r, "tool") for r in mine) if has(x))
        if mine and get(d, "aiUsed") is False:
            A("VN-01", "High", "AI不使用の申告と実行記録が食い違う", vid,
              f"{label}: 申告「不使用」、実行記録{len(mine)}件（{_list(used)}）",
              "会社・利用者・用途・時刻・採否を照会し、同じ担当範囲の納入物を照合する。", ROLE["vendor"], "5.10")
        allowed = get(c, "aiAllowed")
        if mine and allowed is False:
            A("VN-03", "Critical", "契約で認めていないAI利用がある", vid, f"{label}: 契約「AI利用不可」、実行記録{len(mine)}件",
              "当該利用を止め、契約責任者と顧客への報告要否を判断する。", ROLE["legal"], "2.1")
        if get(d, "aiUsed") is True and not mine:
            logs = get(c, "logs") is True
            declared = arr(get(d, "tools"))
            A("VN-16", "High" if logs else "Medium", "申告したAI利用の実行記録がない", vid,
              f"{text(either(name, vid))}: 申告「AI利用あり」" + (f"（{_list(declared)}）" if declared else "")
              + "、実行記録0件" + ("、契約は記録の提出を求めている" if logs else ""),
              "実行記録を提出させ、ツール・利用者・対象の変更を申告と照合する。", ROLE["vendor"], "5.10",
              **({} if logs else {"status": "不明"}))
        tools = get(c, "tools")
        outside = [t for t in used if allowed is not False and isinstance(tools, list) and not includes(tools, t)]
        if outside:
            A("VN-02", "High", "契約範囲外のAIツールを使っている", vid, f"{label}: {_list(outside)}",
              "該当ツールの組合せを利用対象から外し、使った成果物を特定する。", ROLE["gov"], "2.1")
        undeclared = [t for t in used if get(d, "aiUsed") is True and not includes(arr(get(d, "tools")), t)]
        if undeclared:
            A("VN-10", "Medium", "申告にないAIツールの実行記録がある", vid, f"{label}: {_list(undeclared)}",
              "申告を訂正させ、利用明細と突合する。", ROLE["vendor"], "5.10")
        approved = arr(get(c, "approvedSubs"))
        subs = [s for s in arr(get(v, "subs")) if get(c, "subcontract") == "禁止" or not includes(approved, s)]
        if subs:
            A("VN-04", "High", "承認していない再委託先がある", vid,
              f"{label}: {_list(subs)}（契約: 再委託{text(either(get(c, 'subcontract'), '条件不明'))}）",
              "当該作業を保留し、再委託の承認と条件の展開を確認する。", ROLE["legal"], "2.1")
        if truthy(get(v, "contract")) and get(c, "aiAllowed") is True:
            differ, missing = _handling(c, either(get(v, "actual"), {}))
            if differ:
                A("VN-14", "High", "情報の取扱いが契約の条件と違う", vid, f"{label}: {'、'.join(differ)}",
                  "該当する利用を止め、設定を直すか契約責任者の承認を受ける。", ROLE["sec"], "2.1")
            if missing:
                A("VN-15", "Medium", "情報の取扱いの条件を照合できない", vid, f"{label}: {'、'.join(missing)}",
                  "契約の条件と実際の設定を取り寄せて入力する。", ROLE["sec"], "2.5", status="不明")
        shown = text(either(name, vid))
        checks = ((not has(name), "会社名"), (truthy(get(v, "contract")) and not has(get(c, "aiAllowed")), "契約のAI利用"),
                  (not has(get(d, "aiUsed")), "申告のAI利用"),
                  (get(c, "aiAllowed") is True and bool(used) and not isinstance(get(c, "tools"), list), "契約のツール"),
                  (bool(arr(get(v, "subs"))) and not has(get(c, "subcontract")), "契約の再委託条件"))
        blank = [item for bad, item in checks if bad]
        if blank:
            A("VN-12", "Medium", "契約か申告の入力がなく照合できない", vid, f"{shown}: {'、'.join(blank)}が未入力",
              "契約と申告を取り寄せて入力する。", ROLE["vendor"], "2.1", status="不明")
        if not arr(get(v, "deliverables")):
            A("VN-13", "Medium", "納入物の登録がなく照合できない", vid, f"{shown}: 納入物 0件", "納入物・版・識別値を登録する。",
              ROLE["vendor"], "5.10", status="不明")
        if not truthy(get(v, "contract")):
            A("VN-09", "High", "契約条件の入力がなく照合できない", vid, label, "AI利用・ツール・再委託の条件を契約から転記する。",
              ROLE["legal"], "2.1", status="不明")
        deliverables = []
        for x in objs(get(v, "deliverables")):
            issues: list[str] = []
            xid = get(x, "id")
            version, report = get(x, "version"), get(x, "testReportVersion")
            if not has(report) or not same(version, report):
                issues.append("試験報告の版違い")
                A("VN-05", "High", "納入物と試験報告の版が違う", xid,
                  f"{label} {text(xid)}: 納入 {text(either(version, '不明'))}、試験報告 {text(either(report, '記載なし'))}",
                  "差分と再試験の範囲を特定し、該当部分の受入を保留する。", ROLE["vendor"], "5.10")
            tested, delivered = get(x, "testedHash"), get(x, "deliveredHash")
            if has(tested) and has(delivered) and not same(tested, delivered):
                issues.append("識別値の不一致")
                A("VN-06", "Critical", "試験した配布物と納入した配布物が違う", xid,
                  f"{label} {text(xid)}: 試験 {text(tested)}、納入 {text(delivered)}", "別の候補版として扱い、再試験と再審査を行う。",
                  ROLE["arch"], "4.21")
            if not has(tested) or not has(delivered):
                issues.append("識別値の未記載")
                A("VN-11", "High", "配布物の識別値を照合できない", xid,
                  f"{label} {text(xid)}: 試験 {text(either(tested, '記載なし'))}、納入 {text(either(delivered, '記載なし'))}",
                  "試験した配布物と納入した配布物の識別値を提出させ、照合するまで受入を保留する。", ROLE["vendor"], "4.21",
                  status="不明")
            miss = [desc for k, desc in (("hasRequirementMap", "何を確かめたか（要求・試験・合否）"),
                                         ("hasBuildInfo", "何を使ったか（版・部品表・AI設定）"),
                                         ("hasExecutionLog", "何が起きたか（実行・承認の記録）")) if get(x, k) is not True]
            if miss:
                issues.append(f"証跡不足{len(miss)}種")
                A("VN-07", "High", "納入の証跡が足りない", xid, f"{label} {text(xid)}: {'、'.join(miss)}",
                  "差分表と再提出条件を示す。提出できない記録は合意済みの代替証跡で確認する。", ROLE["qa"], "2.5")
            deliverables.append({**x, "issues": issues})
        own = F[start:]
        verdict = ("受入保留" if any(_serious(f) for f in own)
                   else "未確認" if any(f["status"] == "不明" for f in own)
                   else "条件付き" if own else "照合済み")
        vendors.append({"id": vid, "name": name, "runs": len(mine), "tools": used, "declaredAi": get(d, "aiUsed"),
                        "contract": c, "deliverables": deliverables, "counts": count_severity(own), "verdict": verdict})
    known = {key_of_value(v["name"]) for v in vendors}
    stray = uniq(x for x in (get(r, "company") for r in runs)
                 if has(x) and x != "自社" and key_of_value(x) not in known)
    if stray:
        A("VN-08", "High", "台帳にない会社のAI実行記録がある", stray[0], _list(stray),
          "契約関係と作業範囲を確認し、確定するまで成果物を保留する。", ROLE["legal"], "2.1")
    return {"available": bool(vendors), "vendors": vendors, "findings": sort_findings(F)}


# ---- スキル・体制 ----
# 観点別の力量診断。段階の意味は 1 支援付きで実行できる、2 単独で実行できる、3 他者を審査し例外を裁定できる
ASPECTS = [("premise", "前提の特定"), ("verify", "生成案の検証"), ("authority", "権限の扱い"), ("incident", "障害時の対応"),
           ("handover", "他者への引継ぎ")]
_ASPECT_LEVELS = {"支援付き": 1, "単独": 2, "審査": 3, "未達": 0}


@public
def diagnose_level(a: Any) -> Dict:
    """5観点の結果から段階を求める。低い観点に合わせ、1つでも未評価なら決めない。"""
    got = [(label, _ASPECT_LEVELS.get(_trim(nullish(get(a, k), "")))) for k, label in ASPECTS]
    failed = [label for label, v in got if v == 0]
    blank = [label for label, v in got if v is None]
    # 未評価の観点があって段階を決められなくても、評価した観点の最低より上にはならない
    known = [v for _, v in got if v is not None]
    cap = min(known) if known else None
    level = 0 if failed else None if blank else cap
    lowest = [label for label, v in got if v == cap] if cap else failed
    return {"level": level, "cap": cap, "blank": blank, "failed": failed, "lowest": lowest}


def _assessed(x: Any) -> list[tuple[str, Dict]]:
    found = get(x, "assess")
    return [(k, a) for k, a in found.items() if isinstance(a, dict)] if isinstance(found, dict) else []


@public
def levels_of(x: Dict) -> Any:
    """判定に使う段階。観点別の結果が登録した段階より低い役割は、低い方を使う。"""
    levels = get(x, "levels")
    low = {}
    for k, a in _assessed(x):
        v, now = diagnose_level(a)["cap"], num(get(levels, k))
        if v is not None and now is not None and v < now:
            low[k] = v
    return {**levels, **low} if low else levels


@public
def assess_skills(p: Dict, cat: Dict) -> Dict:
    F = _Findings("スキルマネジメント")
    A = F.add
    # 観点別の結果が登録した段階より低い人は、低い方の段階で数える
    people = [{**x, "levels": levels_of(x)} if _assessed(x) else x for x in objs(get(p, "people"))]
    needs = objs(get(p, "roleNeeds"))

    def name(rid: Any) -> Any:
        found = next((r for r in cat["roles"] if same(r["id"], rid)), None)
        return either(get(found, "name"), rid)

    as_of = either(get(get(p, "project"), "asOf"), "")
    changes = objs(get(p, "changes"))

    def evaluated(x: Dict) -> str:
        assessed, evaluator, due = get(x, "assessedAt"), get(x, "evaluator"), get(x, "reassessDue")
        if not has(assessed) or not has(evaluator):
            return "実演の評価日か評価者が空欄"
        if not _valid_date(assessed):
            return f"評価日「{text(assessed)}」を読めない"
        if _past(as_of, assessed):
            return f"評価日 {text(assessed)} が基準日より後"
        if not has(due) and not _same_person(evaluator, get(x, "id")):
            return "再評価の期限が空欄"
        if _same_person(evaluator, get(x, "id")):
            return "評価者が本人"
        if _past(due, as_of):
            return f"再評価の期限 {text(due)} を過ぎている"
        if has(due) and _past(due, as_of) is None:
            return f"再評価の{_no_compare(due, as_of)}"
        return ""

    def proof(x: Dict, role: Any) -> Dict:
        """5観点がそろった役割は、その役割の評価者と評価日で見る。別の役割の評価を流用しない。"""
        a = get(get(x, "assess"), role)
        if not isinstance(a, dict) or diagnose_level(a)["level"] is None:
            return x
        return {**x, "evaluator": _written(get(a, "evaluator"), True), "assessedAt": get(a, "assessedAt")}

    def held(x: Dict) -> list[Any]:
        return [get(n, "role") for n in needs
                if ge(either(num(get(get(x, "levels"), get(n, "role"))), 0), either(get(n, "requiredLevel"), 2))]

    def doubt(x: Dict) -> str:
        own = held(x)
        open_roles = [(k, why, proof(x, k) is not x) for k in own if (why := evaluated(proof(x, k)))]
        if any(e[2] for e in open_roles) or 0 < len(open_roles) < len(own):
            return "、".join(f"{text(name(k))} {why}" for k, why, _ in open_roles)
        return open_roles[0][1] if open_roles else ""

    def assigned_hours(x: Dict) -> float:
        return total(_values(either(get(x, "hours"), {})))

    def overtime(x: Dict) -> bool:
        weekly = num(get(x, "weeklyHours"))
        return weekly is not None and assigned_hours(x) > weekly

    roles = []
    for n in needs:
        role = get(n, "role")
        lvl = either(get(n, "requiredLevel"), 2)
        crit = truthy(get(n, "critical"))

        def level(x: Dict, role: Any = role) -> Any:
            return get(get(x, "levels"), role)

        def expired(x: Dict, role: Any = role) -> bool:
            until = get(x, "deputyUntil")
            return same(get(x, "deputyFor"), role) and _past(until, as_of) is not False

        cand = [x for x in people if gt(num(level(x)), 0)]
        q = [x for x in cand if ge(level(x), lvl) and not truthy(get(x, "trainee")) and not expired(x)]
        # 審査する役割は、変更ごとに作成者を除いて数え、最も少ない人数で見る
        each = ([sum(1 for x in q if not _same_person(get(x, "id"), get(c, "author"))) for c in changes]
                if role in ("R08", "R11") else [])
        heads = min([len(q), *each])
        rated = [x for x in q if evaluated(proof(x, role)) == ""]
        main = [x for x in q if not same(get(x, "deputyFor"), role)]
        hours = total(either(num(get(get(x, "hours"), role)), 0) for x in q)
        need = num(get(n, "hours"))
        unsure = [] if q else [x for x in cand if ge(level(x), lvl) and not truthy(get(x, "trainee")) and same(get(x, "deputyFor"), role)
                               and _past(get(x, "deputyUntil"), as_of) is None]
        state = "充足"
        if not q:
            state = "段階不足" if cand else "不在"
            best = f"（最高 第{text(maximum(*(level(x) for x in cand)))}段階）" if cand else ""
            A("SK-01", "High" if crit else "Medium", "必要な段階に達した担当がいない" if cand else "担当がいない", role,
              f"{text(name(role))}: 必要 第{text(lvl)}段階、該当0人{best}",
              "外部か別チームの有資格者を確保し、できるまで対象範囲を縮小または保留する。", ROLE["pm"], "5.3")
        elif not heads:
            state = "不在"
            A("SK-01", "High" if crit else "Medium", "変更の作成者しか担当できない", role,
              f"{text(name(role))}: 有資格者 {_list([get(x, 'id') for x in q])} は対象の変更の作成者", "作成者でない有資格者を確保する。",
              ROLE["pm"], "5.22")
        elif need is None:
            state = "時間未確認"
            A("SK-05", "Medium", "必要な時間が未入力で、充足を確認できない", role,
              f"{text(name(role))}: 確保{text(hours)}時間、必要な時間 空欄", "必要な時間を見積もり、確保時間と比べる。", ROLE["pm"],
              "5.21", status="不明")
        elif hours < need:
            state = "時間不足"
            A("SK-02", "High" if crit else "Medium", "有資格者の確保時間が足りない", role,
              f"{text(name(role))}: 必要{text(need)}時間、確保{text(hours)}時間（{text(round_(need - hours, 1))}時間不足）",
              "別の有資格者への移管、変更の次週送り、育成のどれかを選ぶ。育成中の時間は算入しない。", ROLE["pm"], "5.21")
        elif heads < 2:
            state = "代行なし"
            only = either(get(main[0], "id") if main else UNDEF, get(q[0], "id"))
            A("SK-03", "High" if crit else "Low", "不在時の代行者がいない", role,
              f"{text(name(role))}: 有資格者 {text(only)} の1人" if len(q) < 2
              else f"{text(name(role))}: 有資格者{len(q)}人のうち、変更の作成者を除くと1人",
              "作成者でない代行者を決め、対象・期間・発動条件を記録する。", ROLE["pm"], "5.22")
        elif any(overtime(x) for x in q):
            state = "時間超過"
        assigned = [x for x in q if includes(arr(get(x, "assigned")), role)]
        if q and not assigned:
            A("SK-07", "Medium", "有資格者はいるが、誰も割り当てていない", role,
              f"{text(name(role))}: 割当て候補 {_list([get(x, 'id') for x in q])}", "候補の空き時間を確かめ、担当を決める。",
              ROLE["pm"], "5.2")
        roles.append({"rated": len(rated), "assigned": [get(x, "id") for x in assigned], "role": role, "name": name(role), "requiredLevel": lvl, "critical": crit,
                      "marked": isinstance(get(n, "critical"), bool), "unsureDeputies": [get(x, "id") for x in unsure], "needHours": need,
                      "hours": hours, "qualified": [get(x, "id") for x in q],
                      "candidates": [{"id": get(x, "id"), "level": level(x), "trainee": truthy(get(x, "trainee"))}
                                     for x in cand],
                      "state": state})
    # 影響度とAI利用から必要になる役割
    impact = get(get(p, "project"), "impact")
    ai_used = bool(arr(get(p, "aiRuns"))) or any(truthy(get(c, "aiUsed")) for c in changes)
    must = ["R03", "R08", "R11", *(["R12"] if impact == "大" else []), *(["R05"] if ai_used else [])]
    unlisted = sorted(r for r in must if not any(same(get(n, "role"), r) for n in needs)) if needs else []
    for r in unlisted:
        A("SK-06", "High", "この案件に必要な役割が登録されていない", r,
          f"{text(name(r))}: 影響度「{text(either(impact, '未入力'))}」、AI利用{'あり' if ai_used else 'なし'}",
          "必要な段階と時間を決めて登録する。", ROLE["pm"], "5.2")

    holders = [x for x in people if held(x)]
    unrated = [x for x in holders if doubt(x) != ""]
    action = "本人以外の評価者が実演を確かめ、評価日と再評価日を記録する。"
    if len(holders) > 1 and all(
            not has(get(proof(x, k), "assessedAt")) and not has(get(proof(x, k), "evaluator")) for x in holders for k in held(x)):
        A("SK-08", "Medium", "力量の実演の記録がない", "people", f"有資格とした{len(holders)}人すべてで、評価日と評価者が空欄", action,
          ROLE["pm"], "5.25", status="不明")
    else:
        for x in unrated:
            xid = get(x, "id")
            A("SK-08", "Medium", "力量の実演を確かめられない", xid, f"{text(xid)}: {doubt(x)}", action, ROLE["pm"], "5.25",
              status="不明")
    for x in objs(get(p, "people")):
        for k, a in _assessed(x):
            if not any(has(v) for v in a.values()):
                continue
            d = diagnose_level(a)
            xid, level_now = get(x, "id"), num(get(get(x, "levels"), k))
            if d["cap"] is not None and gt(level_now, d["cap"]):
                result = f"第{d['cap']}段階{'まで' if d['level'] is None else ''}" if d["cap"] else "支援付きにも達しない"
                A("SK-10", "High", "登録した段階が、観点別の結果より高い", xid,
                  f"{text(xid)} {text(name(k))}: 登録 第{text(level_now)}段階、観点別の結果 {result}（{'・'.join(d['lowest'])}）",
                  "登録した段階を直すか、足りない観点を実演で確かめ直す。", ROLE["pm"], "5.25")
            if d["level"] is None:
                A("SK-11", "Medium", "評価していない観点がある", xid,
                  f"{text(xid)} {text(name(k))}: 未評価 {'・'.join(d['blank'])}",
                  "残りの観点を実演で確かめる。機会がなければ未評価のままにする。", ROLE["pm"], "5.25", status="不明")
    for x in people:
        if not overtime(x):
            continue
        xid, hours_all = get(x, "id"), assigned_hours(x)
        weekly_hours = get(x, "weeklyHours")
        A("SK-09", "High", "1人の担当時間の合計が稼働できる時間を超えている", xid,
          f"{text(xid)}: 担当の合計 {text(round_(hours_all))}時間、稼働できる時間 {text(weekly_hours)}時間"
          f"（{text(round_(hours_all - number(weekly_hours)))}時間超過）", "担当を減らすか、別の有資格者へ移す。", ROLE["pm"], "5.21")
    # 同じ番号の行が2つ以上ある人は、どの行が正しいか決められない。割当ては全部の行を合わせて見る
    twins = []
    for x in people:
        rows = [y for y in people if _same_person(get(y, "id"), get(x, "id"))] or [x]
        if rows[0] is not x:
            continue
        if len(rows) > 1:
            twins.append(get(x, "id"))
            A("SK-12", "Medium", "同じ要員IDの行が2つ以上ある", get(x, "id"), f"{text(get(x, 'id'))}: {len(rows)}行",
              "1人を1行にまとめ、段階・割当て・評価の記録を確かめ直す。", ROLE["pm"], "5.2", status="不明")
        assigned = [r for y in rows for r in arr(get(y, "assigned"))]
        for c in cat["roleConflicts"]:
            if includes(assigned, c["a"]) and includes(assigned, c["b"]):
                xid = get(x, "id")
                A("SK-04", "High", "兼務させない役割を同じ人が担当している", xid,
                  f"{text(xid)}: {text(name(c['a']))}と{text(name(c['b']))}。{c['reason']}",
                  "どちらかを別の人に割り当てる。少人数なら別チームのQAか共通審査部門を使う。", ROLE["pm"], "5.2")
    # 出荷判定に使う体制の状態
    key_roles = [r for r in roles if r["critical"] or includes(must, r["role"])]
    conflict = [f"{f['target']} 兼務" for f in F if f["ruleId"] == "SK-04"]

    def lacking(r: Dict) -> bool:
        return r["state"] in ("不在", "段階不足")

    opened = [r for r in roles if not r["marked"] and not includes(must, r["role"]) and (lacking(r) or not r["assigned"] or not r["rated"])]
    gone = [f"{text(r['name'])} {r['state']}" for r in key_roles if lacking(r) and not r["unsureDeputies"]]
    vague = [*([f"要員IDが重複: {'、'.join(text(x) for x in twins)}"] if twins else []),
             *([f"「必要な役割」にない: {'、'.join(text(name(r)) for r in unlisted)}"] if unlisted else []),
             *(f"{text(r['name'])} 重要かどうかが未記入" for r in opened),
             *(f"{text(r['name'])} 代行の期限を確かめられない（{'、'.join(text(x) for x in r['unsureDeputies'])}）"
               for r in key_roles if r["unsureDeputies"]),
             *(f"{text(r['name'])} 割当てなし" for r in key_roles if r["qualified"] and not r["assigned"]),
             *(f"{text(r['name'])} 実演の記録なし" for r in key_roles if r["qualified"] and not r["rated"])]
    if not needs:
        staffing = _state("unknown", "必要な役割の入力なし")
    elif gone or conflict:
        staffing = _state("ng", _list([*gone, *conflict], 4))
    elif vague:
        staffing = _state("unknown", _list(vague, 4))
    else:
        staffing = _state("ok", f"重要な役割{len(key_roles)}件に有資格の担当あり")
    demos = {r["id"]: get(r, "demo") for r in cat["roles"]}
    training = []
    for row in roles:
        short = [x for x in row["candidates"] if lt(x["level"], row["requiredLevel"]) or x["trainee"]]
        short = sort_by(short, lambda a, b: sign(number(b["level"]) - number(a["level"])))
        if row["state"] in ("段階不足", "時間不足", "代行なし") and short:
            first = short[0]
            demo = demos.get(row["role"], UNDEF) if isinstance(row["role"], str) else UNDEF
            training.append({"role": row["role"], "name": row["name"], "person": first["id"], "from": first["level"],
                             "to": maximum(row["requiredLevel"], first["level"]), "demo": demo,
                             "steps": ["1〜30日: 支援付きで実案件の一部を担当", "31〜60日: 模擬課題を単独で実施し、評価者2人が採点",
                                       f"61〜90日: 実演「{text(demo)}」で判定"]})
    return {"available": bool(needs), "staffing": staffing, "roles": roles, "people": arr(get(p, "people")), "training": training,
            "fulfilled": _count(roles, "state", "充足"), "findings": sort_findings(F)}


# ---- ナレッジ照合 ----
def _filled(o: Any) -> bool:
    return isinstance(o, dict) and any(_filled(v) if isinstance(v, dict) else num(v) is not None for v in o.values())


@public
def prepare_cases(project: Any, catalog_cases: Any, own_cases: Any, findings: Any) -> list[Dict]:
    """着手前に確かめる事例。まだ所見と結び付いていない事例から、案件の特徴に合うものを選ぶ。追加した事例は必ず含める。"""
    p = either(project, {})
    hit = [get(f, "ruleId") for f in arr(findings)]

    def free(k: Any) -> bool:
        return not any(includes(hit, r) for r in arr(get(k, "rules")))

    def some(*keys: str) -> bool:
        return any(arr(get(p, k)) for k in keys)

    policy = get(p, "aiPolicy")
    traits = [name for on, name in (
        (some("vendors"), "協力会社"), (some("aiRuns") or (isinstance(policy, dict) and bool(policy)), "ガードレール"),
        (some("requiredTests", "testResults"), "テスト監査"), (some("requirements"), "要求レビュー"),
        (_filled(get(p, "budget")) or _filled(get(get(p, "metrics"), "cost")), "費用"),
        (some("people", "roleNeeds"), "スキル")) if on]
    return [*(k for k in arr(own_cases) if free(k)),
            *(k for k in arr(catalog_cases) if free(k) and (not traits or any(includes(traits, t) for t in arr(get(k, "tags")))))]


@public
def match_knowledge(findings: list[Dict], cases: Any) -> list[Dict]:
    ids = uniq(get(f, "ruleId") for f in findings)
    feats = [x for x in uniq(get(f, "feature") for f in findings) if isinstance(x, str)]
    out = []
    for k in objs(cases):
        rules = [r for r in arr(get(k, "rules")) if includes(ids, r)]
        if not rules:
            continue
        tags = sum(1 for t in arr(get(k, "tags")) if any(text(t) in f for f in feats))
        out.append({**k, "matchedRules": rules,
                    "targets": uniq(get(f, "target") for f in findings if includes(rules, get(f, "ruleId"))),
                    "score": len(rules) * 10 + tags})
    return sort_by(out, lambda a, b: sign(b["score"] - a["score"]) or cmp(get(a, "id"), get(b, "id")))


# ---- リリース判定支援 ----
@public
def release_decision(p: Dict, ctx: Dict) -> Dict:
    audit, trace, gates = ctx["audit"], ctx["trace"], ctx["gates"]
    guard, vendors = ctx["guard"], ctx["vendors"]
    cond = {c["id"]: c for g in gates["gates"] for c in g["conditions"]}

    def say(c: Dict) -> Any:
        evidence = c.get("evidence", UNDEF)
        declared = get(c, "source") == "申告" and has(evidence) and c["state"] != "ok"
        return f"「{c['label']}」{text(evidence)}" if declared else evidence

    def evidences(items: Iterable[Dict]) -> str:
        return join(uniq(e for e in (say(c) for c in items) if has(e)), "／")

    def comb(cid: str, label: str, owner: str, *conds: Dict) -> Dict:
        state = ("ng" if any(c["state"] == "ng" for c in conds)
                 else "unknown" if any(c["state"] == "unknown" for c in conds) else "ok")
        evidence = evidences(c for c in conds if c["state"] not in ("ok", "na")) or evidences(conds)
        return {"id": cid, "label": label, "owner": owner, "state": state, "evidence": evidence}

    major = [f for f in guard["findings"] + vendors["findings"] + [f for f in trace["findings"] if f["ruleId"] == "TR-17"]
             if _not_minor(f)]
    # ソース走査の指摘と、人が採用したAIの所見。処理が済んだものは除く
    state_of = either(get(p, "findingStatus"), {})
    extra = [*(f for f in objs(get(p, "sourceFindings")) if _not_minor(f) and not settled(p, f)),
             *(f for f in objs(get(p, "aiFindings"))
               if _not_minor(f) and get(get(state_of, finding_key(f)), "status") == "採用")]

    def told(found: list[Dict], ok: str) -> Dict:
        if not found:
            return _state("ok", ok)
        names = [f"{text(get(f, 'target'))} {text(get(f, 'title'))}" for f in found]
        return _state("ng", f"未処理の指摘 {len(found)}件: {_list(names, 2)}")

    secret = ("SC-01", "SC-02")
    scanned = told([f for f in extra if get(f, "ruleId") in secret],
                   "ソース走査に未処理の認証情報なし" if isinstance(get(p, "sourceFindings"), list) else "ソース走査は未実施")
    others = told([f for f in extra if get(f, "ruleId") not in secret], "")
    # 記録がないこと・不明なことを「不一致なし」と読まない
    ai_trace = [f for f in trace["findings"] if f["ruleId"] in ("TR-10", "TR-13", "TR-14", "TR-18")]
    gaps = [f["evidence"] if f["ruleId"] == "GR-12" else f"{f['target']} {f['title']}" for f in guard["findings"] + vendors["findings"] + ai_trace
            if f["status"] == "不明" or f["ruleId"] == "TR-10"]
    if not truthy(get(guard.get("controlTest"), "denyPlanned")):
        gaps.append("禁止操作の遮断試験の記録がない")
    blank_areas = [a["name"] for a in arr(guard.get("areas")) if a["state"] == "未入力"]
    if blank_areas:
        gaps.append(f"統制の入力がない: {_list(blank_areas, 2)}")
    untested = [a["name"] for a in arr(guard.get("areas")) if a["state"] == "強制・未実証"]
    if untested:
        gaps.append(f"動くことを確かめていない統制: {_list(untested, 2)}")

    def early(gid: str) -> list[Dict]:
        gate = next((g for g in gates["gates"] if get(g, "id") == gid), None)
        words = {"ng": "不成立", "unknown": "未確認"}
        return [{**c, "source": "自動", "evidence": f"{gid}「{c['label']}」{words[c['state']]}"
                 + (f"（{text(c['evidence'])}）" if has(c["evidence"]) else "")}
                for c in arr(get(gate, "conditions")) if c["state"] in words]

    if not guard["available"]:
        ai_state = _state("unknown", "AI利用の記録なし")
    elif major:
        names = _list(uniq(f"{f['target']} {f['title']}" for f in major), 2)
        ai_state = _state("ng", f"Critical・High {len(major)}件: {names}")
    elif gaps:
        ai_state = _state("unknown", f"確認できない項目 {len(gaps)}件: {_list(gaps, 2)}")
    else:
        ai_state = _state("ok", "利用範囲・協力会社とも重大な不一致なし")
    # 空のままの一覧は、該当なしの申告がそろうまで未確認とする（申告の欄を持つ案件だけ）
    reg, ai_quality = either(ctx.get("registers"), {}), either(ctx.get("aiQuality"), {})

    def empties(cid: str) -> list[Dict]:
        return [{"state": "unknown", "source": "自動", "evidence": f"{x['label']}: {x['evidence']}"} for x in arr(get(reg, "rows"))
                if truthy(get(reg, "applied")) and x["rl"] == cid and x["state"] == "未確認"]

    checklist = [
        comb("RL-1", "審査・試験・配布物が同じ版で対応している", ROLE["arch"], cond["G3-3"], cond["G2-4"]),
        comb("RL-2", "要求から試験結果まで追跡できる", ROLE["ba"], cond["G3-7"], *early("G1"), *empties("RL-2")),
        comb("RL-3", "必須試験の欠落・不合格・実行エラーがない", ROLE["qa"], cond["G2-1"]),
        comb("RL-4", "重大な不適合が残っていない", ROLE["qa"], cond["G2-2"], others, *empties("RL-4")),
        comb("RL-5", "独立レビューと制御変更の承認がそろっている", ROLE["arch"], cond["G2-3"], cond["G2-5"]),
        comb("RL-6", "結合・非機能の結果を照合した", ROLE["qa"], cond["G3-4"], cond["G3-2"], cond["G3-8"], cond["G3-9"]),
        comb("RL-7", "依存部品・ライセンス・秘密情報に未解決がない", ROLE["sec"], cond["G2-6"], scanned),
        comb("RL-8", "AI利用範囲・協力会社・再委託先を確認した", ROLE["gov"], ai_state, *early("G0"), *empties("RL-8")),
        comb("RL-9", "残留リスクに受容者・期限がある", ROLE["pm"], cond["G3-5"], *empties("RL-9")),
        comb("RL-10", "切戻し・運用の準備が整っている", ROLE["ops"], cond["G3-6"]),
        comb("RL-11", "審査・QA・利用承認などの重要な役割がそろっている", ROLE["pm"],
             either(get(ctx.get("skills"), "staffing"), _state("unknown", "体制の入力なし"))),
        *([comb("RL-12", "今のモデル・プロンプトの版で、AI固有の品質の評価に合格した", ROLE["qa"], ai_quality)]
          if truthy(get(ai_quality, "applicable")) else []),
    ]
    ng = [c for c in checklist if c["state"] == "ng"]
    uk = [c for c in checklist if c["state"] == "unknown"]
    recommendation = "出荷保留の勧告" if ng else "出荷保留の勧告（確認待ち）" if uk else "出荷可の勧告"
    # 分離の検討: 不足がある要求に関係しない変更
    bad_req = {key_of_value(get(r, "reqId")) for r in trace["rows"]
               if any(g.startswith(("合格未確認", "前の版")) or g in ("必須試験なし", "試験がすべて対象外") for g in r["gaps"])}
    bad_change = {key_of_value(f["target"]) for f in trace["findings"]
                  if f["ruleId"] in ("TR-05", "TR-06", "TR-07", "TR-08", "TR-09", "TR-11", "TR-17", "TR-19", "TR-20", "TR-21")}

    # 重大な不具合、AI利用の違反、納入物の不一致が残る変更も、分けて出荷する候補にしない
    open_bad = [d for d in objs(get(p, "defects")) if get(d, "status") != "closed" and _not_minor(d)]
    bad_run = {key_of_value(f["target"]) for f in guard["findings"] if _not_minor(f)}
    bad_item = {key_of_value(f["target"]) for f in vendors["findings"]
                if _not_minor(f) and f["ruleId"] in ("VN-05", "VN-06", "VN-07", "VN-11")}
    delivered = [x for v in objs(get(p, "vendors")) for x in objs(get(v, "deliverables"))]
    tainted = {key_of_value(x) for x in [
        *(get(d, "changeId") for d in open_bad),
        *(get(x, "changeId") for x in objs(get(p, "aiRuns")) if key_of_value(get(x, "id")) in bad_run),
        *(get(x, "changeId") for x in delivered if key_of_value(get(x, "id")) in bad_item)] if has(x)}

    def is_held(c: Dict) -> bool:
        cid = key_of_value(get(c, "id"))
        return (any(key_of_value(r) in bad_req or any(_same_text(get(d, "reqId"), r) for d in open_bad)
                    for r in arr(get(c, "reqIds")))
                or cid in bad_change or cid in tainted or cid in bad_run
                or any(key_of_value(x) in bad_run for x in arr(get(c, "aiRunIds"))))

    changes = [{"id": get(c, "id"), "title": get(c, "title"), "hold": is_held(c)} for c in objs(get(p, "changes"))]
    held = [c for c in changes if c["hold"]]
    free = [c for c in changes if not c["hold"]]
    split = None
    if ng and held and free:
        split = {"hold": [c["id"] for c in held], "candidates": [c["id"] for c in free],
                 "note": "分離後は新しい候補版になる。共通部品・配布単位・業務手順の共有を確認し、必要な試験をやり直す。現在の合格結果は引き継がない。"}
    d = either(get(get(p, "release"), "decision"), {})
    result, by, reason = get(d, "result"), get(d, "by"), get(d, "reason")
    decided_for = get(d, "version")
    stale = (has(result) and has(decided_for)
             and not same(decided_for, either(get(get(p, "project"), "candidateVersion"), "")))
    power = authority(p, by, "ship") if has(by) else {"state": "unknown", "why": ""}
    decided = has(result) and has(by) and not stale and power["state"] != "ng"
    diverge = decided and (result == "出荷可") != (recommendation == "出荷可の勧告")
    F: list[Dict] = []
    if has(result) and has(by) and power["state"] != "ok":
        lacking = power["state"] == "ng"
        F.append(_finding("リリース判定支援", "RL-22", "High" if lacking else "Medium",
                          "出荷を決める権限のない人が決裁している" if lacking else "決裁者に権限があるか確かめられない", "decision",
                          power["why"], "決裁の権限を持つ人が決め直す。", ROLE["pm"], "A10", **({} if lacking else {"status": "不明"})))
    if diverge and result == "出荷可":
        F.append(_finding("リリース判定支援", "RL-20", "High", "勧告と異なる出荷決定が記録されている", "decision",
                          f"勧告「{recommendation}」、決定「{text(result)}」（{text(by)}）。理由: {text(either(reason, '空欄'))}",
                          "未成立の条件、影響、受容者、期限を顧客への報告に含める。", ROLE["pm"], "2.22"))
    if decided and not has(reason):
        F.append(_finding("リリース判定支援", "RL-21", "Medium", "決定の理由が記録されていない", "decision",
                          f"決定「{text(result)}」（{text(by)}）", "理由・決定時刻・再判定条件を記録する。", ROLE["pm"], "2.22"))
    return {"available": audit["available"] or trace["available"], "recommendation": recommendation,
            "checklist": checklist, "ng": len(ng), "unknown": len(uk), "split": split, "decision": d,
            "decided": decided, "stale": stale, "diverge": diverge,
            "next": [{"id": c["id"], "need": c["label"], "owner": c["owner"], "evidence": c["evidence"]}
                     for c in ng + uk],
            "findings": F}


# ---- PMO横断分析 ----
@public
def analyze_pmo(p: Dict, ctx: Dict) -> Dict:
    audit, guard, metrics, risks = ctx["audit"], ctx["guard"], ctx["metrics"], ctx["risks"]
    vendors, skills, release, spec = ctx["vendors"], ctx["skills"], ctx["release"], ctx["spec"]
    as_of = either(get(get(p, "project"), "asOf"), "")
    D: list[Dict] = []

    def add(did: str, title: str, decider: str, facts: list[Any], options: list[str], recommend: str,
            if_undecided: str, days: int, section: str) -> None:
        D.append({"id": did, "title": title, "decider": decider, "facts": facts, "options": options,
                  "recommend": recommend, "ifUndecided": if_undecided,
                  "due": add_days(as_of, days) if truthy(as_of) else "", "section": section})

    def has1(r: Dict, rule: str) -> bool:
        return _has_rule(r["findings"], rule)

    def ev(r: Dict, rule: str) -> Any:
        return next((f["evidence"] for f in r["findings"] if f["ruleId"] == rule), None)

    def top(findings: Iterable[Dict]) -> list[Any]:
        return [f["evidence"] for f in list(findings)[:3]]

    expansion = get(get(metrics, "expansion"), "decision")
    checked = audit["summary"]
    if release["available"] and release["recommendation"] == "出荷可の勧告" and not release["decided"]:
        kept = arr(get(get(p, "release"), "residualRisks"))
        version = either(get(get(p, "project"), "candidateVersion"), "版は未入力")
        add("PM-11", f"この版（{text(version)}）を出荷するか", ROLE["sponsor"],
            [f"{release['recommendation']}。必須試験の充足 {checked['valid']}/{checked['needed']}件",
             f"受容する残留リスク {len(kept)}件" if kept else "残留リスク なし（申告）"], ["出荷可", "保留", "対象分離"],
            "出荷可", "決裁の記録がないまま出荷されるか、出荷が止まる", 0, "2.22")
    if expansion == "拡大":
        add("PM-12", "AI利用の範囲を広げるか", ROLE["sponsor"], ["拡大の条件はそろっている"], ["次の範囲へ広げる", "現在の範囲で続ける"],
            "次の範囲へ広げる", "条件がそろった根拠が古くなり、確かめ直しが要る", 7, "3.6")
    gf = guard["findings"]
    if has1(guard, "GR-10") or any(f["ruleId"] in ("GR-05", "GR-06", "GR-07") and f["severity"] == "Critical"
                                   for f in gf):
        add("PM-1", "承認範囲外のAI操作・送信を止め、影響を調べるか", ROLE["gov"], top(f for f in gf if f["severity"] == "Critical"),
            ["該当する経路・資格情報を停止して調査", "AI利用を全面停止"], "該当する経路・資格情報を停止して調査", "影響範囲が確定しないまま利用が続く",
            0, "4.6")
    summary = audit["summary"]
    if audit["available"] and audit["verdict"] != "受入可の勧告":
        rates = (f"報告の合格率 {text(nullish(summary['reportedRate'], '不明'))}%、"
                 f"必須試験の充足率 {text(nullish(summary['sufficiency'], '不明'))}%")
        add("PM-2", "提出された試験結果の受入を保留し、横展開の照合をするか", ROLE["arch"], [rates, *audit["reasons"]],
            ["当該版を保留し、同じ設定を使った成果物も照合", "不足分だけ追加実行"], "当該版を保留し、同じ設定を使った成果物も照合",
            "必須条件を確認できない版が取り込まれる", 1, "2.22")
    if any(v["verdict"] == "受入保留" for v in vendors["vendors"]):
        add("PM-3", "照合が済むまで協力会社の納入を保留するか", ROLE["pm"], top(f for f in vendors["findings"] if _serious(f)),
            ["不一致のある納入単位だけ保留", "全納入を保留"], "不一致のある納入単位だけ保留", "契約外の利用や版違いを含む成果が受け入れられる",
            2, "2.5")
    cap = risks["capacity"]
    if has1(risks, "RP-01") or has1(risks, "RP-02") or has1(metrics, "ME-02"):
        first = f"新規投入を週{text(get(cap, 'limit'))}件までに制限" if has(get(cap, "limit")) else "新規着手を一時停止"
        growth = get(cap, "growth")
        add("PM-4", "新規実装の投入を審査能力の範囲に抑えるか", ROLE["pm"],
            [x for x in (ev(risks, "RP-01"), ev(risks, "RP-02"), ev(metrics, "ME-02")) if truthy(x)],
            [first, "審査できる人を追加", "現状のまま継続"], first,
            f"滞留が週{text(growth)}件ずつ増える" if cap and gt(growth, 0) else "滞留が増え、差分が古くなる", 3, "2.3")
    if has1(risks, "RP-06") or any(f["ruleId"] == "RP-12" and f["severity"] == "High" for f in risks["findings"]):
        add("PM-5", "納期・範囲・体制のどれを変えるか", ROLE["pm"], [x for x in (ev(risks, "RP-06"), ev(risks, "RP-12")) if truthy(x)],
            ["範囲を縮小して納期を守る", "審査枠を追加", "延期を顧客と協議"],
            "範囲を縮小して納期を守る", "納期の直前に超過が確定する", 5, "2.23")
    if has1(risks, "RP-05") or has1(risks, "RP-14") or has1(metrics, "ME-03"):
        add("PM-6", "予算超過を範囲・予備・増額のどれで補うか", ROLE["sponsor"],
            [x for x in (ev(risks, "RP-05"), ev(risks, "RP-14"), ev(metrics, "ME-03")) if truthy(x)], ["必須でない作業を延期", "予備を充当", "増額を上申"],
            "必須でない作業を延期", "次の発注時に選択肢が減る。必須の検証は削減の対象にしない", 5, "2.10")
    if has1(metrics, "ME-05") and expansion != "停止":
        add("PM-7", "AI利用の範囲を据え置くか", ROLE["sponsor"], [ev(metrics, "ME-05")], ["範囲を据え置き、確認工数の削減を試す", "拡大", "従来方式へ戻す"],
            "範囲を据え置き、確認工数の削減を試す", "費用増のまま対象が広がる", 7, "3.6")
    if has1(metrics, "ME-11") and expansion == "停止":
        add("PM-10", "AI利用を止めて影響を調べるか", ROLE["sponsor"],
            [x for x in (*metrics["expansion"]["reasons"], ev(metrics, "ME-05")) if truthy(x)], ["対象の利用を停止", "範囲を絞って継続"],
            "対象の利用を停止", "重大な違反の条件を残したまま利用が続く", 0, "3.6")
    if any(f["severity"] == "High" for f in skills["findings"]):
        add("PM-8", "不足する審査者を確保するか、対象を縮小するか", ROLE["pm"],
            top(f for f in skills["findings"] if f["severity"] == "High"), ["別チーム・外部の有資格者を確保", "対象範囲を縮小"],
            "別チーム・外部の有資格者を確保", "独立した審査なしで重大な変更が進む", 5, "5.21")
    if spec["openMajor"]:
        add("PM-9", "要求の未決事項に回答するか", ROLE["po"], [f"Critical・Highの指摘候補 {spec['openMajor']}件"],
            ["質問票に回答し、該当部分だけ実装を待つ", "回答を待たず仮定で進める"], "質問票に回答し、該当部分だけ実装を待つ",
            "誤った解釈のまま実装と試験が進む", 5, "1.7")
    s = risks["schedule"]
    issues = objs(get(p, "issues"))
    opened = [i for i in issues if get(i, "status") != "closed"]
    overdue = [i for i in opened if _past(get(i, "due"), as_of)]
    no_due = [i for i in opened if _past(get(i, "due"), as_of) is None]
    no_owner = [i for i in opened if not has(get(i, "owner"))]
    F: list[Dict] = []
    if overdue:
        F.append(_finding("PMOエージェント", "PM-20", "Medium", "期限を過ぎた課題がある", get(overdue[0], "id"),
                          _list([f"{text(get(i, 'id'))}（{text(get(i, 'due'))}）" for i in overdue]),
                          "決める仕事か調べる仕事かを分け、期限と担当を決め直す。", ROLE["pmo"], "2.17"))
    if no_owner:
        F.append(_finding("PMOエージェント", "PM-21", "Medium", "担当者のいない課題がある", get(no_owner[0], "id"),
                          _list([get(i, "id") for i in no_owner]), "担当者を1人決める。", ROLE["pmo"], "2.17"))
    budget = risks["budget"]
    levels = risks["levels"]
    progress = "入力なし"
    if s:
        end = get(s, "forecastEnd")
        tail = f"、完了見込み {text(end)}" if truthy(end) else ""
        progress = (f"計画{text(get(s, 'planned'))}件、実装済み{text(nullish(get(s, 'implemented'), '不明'))}件、"
                    f"受入済み{text(get(s, 'accepted'))}件{tail}")
    quality = "入力なし"
    if audit["available"]:
        quality = f"必須試験の充足 {summary['valid']}/{summary['needed']}件、{release['recommendation']}"
    cost = "入力なし"
    if budget:
        unit = text(get(budget, "unit"))
        eac = get(budget, "eac")
        ahead = "不明" if eac is None else f"{text(eac)}{unit}"
        cost = f"完了見込み{ahead}／予算{text(get(budget, 'limit'))}{unit}"
    capacity = "入力なし"
    if cap:
        capacity = f"処理可能 週{text(get(cap, 'capacity'))}件、投入 週{text(nullish(get(cap, 'inflow'), '不明'))}件"
    tasks = f"未完了{len(opened)}件、期限超過{len(overdue)}件、担当なし{len(no_owner)}件" if issues else "入力なし"
    if issues and no_due:
        tasks += f"、期限を確かめられない{len(no_due)}件"
    facts = [
        {"area": "進捗", "fact": progress, "level": levels["納期"]},
        {"area": "品質", "fact": quality, "level": levels["品質"]},
        {"area": "原価", "fact": cost, "level": levels["費用"] if budget else "不明"},
        {"area": "検証能力", "fact": capacity, "level": levels["検証能力"]},
        {"area": "課題", "fact": tasks, "level": "不明" if not issues else "中" if overdue or no_owner else "低"},
    ]
    # 期限の早い順。同じ期限なら登録の順
    return {"available": True, "decisions": sort_by(D, lambda a, b: cmp(a["due"], b["due"])), "facts": facts, "findings": F}


# ---- 全体 ----
@public
def analyze(raw: Dict, cat: Dict, extra_cases: Iterable[Dict] = ()) -> Dict:
    p = tidy(raw)
    audit = audit_tests(p)
    spec = review_requirements(p, cat)
    trace = check_trace(p, audit)
    guard = check_guardrails(p, cat)
    gates = evaluate_gates(p, cat, {"audit": audit, "trace": trace, "spec": spec, "guard": guard})
    diagnosis = diagnose(p, cat)
    harness = diagnose_harness(p, cat)
    thresholds, registers, ai_quality = thresholds_of(p, cat), check_registers(p), check_ai_quality(p)
    metrics = compute_metrics(p, audit, cat, guard, thresholds["values"])
    risks = predict_risks(p, metrics, audit, thresholds["values"])
    vendors = check_vendors(p)
    skills = assess_skills(p, cat)
    release = release_decision(p, {"audit": audit, "trace": trace, "gates": gates, "guard": guard, "vendors": vendors,
                                   "skills": skills, "registers": registers, "aiQuality": ai_quality})
    pmo = analyze_pmo(p, {"audit": audit, "guard": guard, "metrics": metrics, "risks": risks, "vendors": vendors,
                          "skills": skills, "release": release, "spec": spec})
    source = objs(get(p, "sourceFindings"))
    imported = [{**f, "status": "候補（AI）"} for f in objs(get(p, "aiFindings"))]
    parts = [audit, spec, trace, guard, gates, diagnosis, harness, metrics, risks, vendors, skills, release, pmo, thresholds,
             ai_quality]
    everything = sort_findings([f for r in parts for f in r["findings"]] + spec["designs"]["findings"] + source + imported)
    st = either(get(p, "findingStatus"), {})

    def with_key(f: Dict) -> Dict:
        k = finding_key(f)
        s = either(get(st, k), {})
        return {**f, "key": k, "progress": either(get(s, "status"), "未対応"),
                "assignee": either(get(s, "assignee"), ""), "due": either(get(s, "due"), ""),
                "note": either(get(s, "note"), ""), "by": either(get(s, "by"), ""), "settled": settled(p, f),
                "basis": status_basis(p, f)}

    keyed = [with_key(f) for f in everything]
    # AIの所見は人が採用するまで数えない。それ以外は、理由と判断者のある却下・解消だけを外す
    def is_active(f: Dict) -> bool:
        if get(f, "status") == "候補（AI）":
            return bool(f["progress"] == "採用")
        return not f["settled"]

    active = [f for f in keyed if is_active(f)]
    knowledge = match_knowledge(active, [*cat["knowledge"], *extra_cases])
    return {"audit": audit, "spec": spec, "trace": trace, "guard": guard, "gates": gates, "diagnosis": diagnosis,
            "harness": harness, "metrics": metrics, "risks": risks, "vendors": vendors, "skills": skills,
            "release": release, "pmo": pmo, "thresholds": thresholds, "registers": registers, "aiQuality": ai_quality,
            "knowledge": knowledge, "findings": keyed, "active": active,
            "counts": count_severity(active)}


@public
def portfolio(projects: list[Dict], cat: Dict) -> Dict:
    rows = []
    for p in projects:
        r = analyze(p, cat)
        b = r["risks"]["budget"]
        project = get(p, "project")
        top = r["active"][0] if r["active"] else None
        rows.append({
            "id": get(project, "id"), "name": get(project, "name"), "client": either(get(project, "client"), ""),
            "phase": either(get(project, "phase"), ""),
            "recommendation": r["release"]["recommendation"] if r["release"]["available"] else "入力待ち",
            "fit": r["diagnosis"]["fit"], "sufficiency": r["audit"]["summary"]["sufficiency"], "counts": r["counts"],
            "levels": r["risks"]["levels"], "delayDays": nullish(get(r["risks"]["schedule"], "delayDays"), None),
            "planOver": r["risks"]["planOver"],
            "outlook": r["risks"]["outlook"],
            "budgetOver": b["over"] if b else None, "budgetLimit": get(b, "limit") if b else None,
            "eac": b["eac"] if b else None, "unit": either(get(b, "unit"), ""),
            "costDiff": r["metrics"]["roi"]["costDiff"] if r["metrics"]["roi"] else None,
            "topRisk": f"{text(get(top, 'title'))}（{text(get(top, 'target'))}）" if top else "",
        })
    rows = sort_by(rows, lambda a, b: sign(b["counts"]["Critical"] - a["counts"]["Critical"])
                   or sign(b["counts"]["High"] - a["counts"]["High"]) or cmp(a["id"], b["id"]))
    return {"rows": rows, "total": len(rows),
            "hold": sum(1 for r in rows if r["recommendation"].startswith("出荷保留")),
            "critical": total(r["counts"]["Critical"] for r in rows),
            "late": sum(1 for r in rows if gt(r["delayDays"], 0) or gt(r["planOver"], 0) or r["outlook"] == "risk"),
            "overBudget": sum(1 for r in rows if gt(r["budgetOver"], 0)),
            "costDiff": total(r["costDiff"] for r in rows),
            "costKnown": sum(1 for r in rows if r["costDiff"] is not None)}


# ---- ソースコード・試験コードの走査 ----
_S = f"[{WS}]"
_EOL = "\n\r\u2028\u2029"
_BOL = rf"(?:\A|(?<=[{_EOL}]))"
_A = re.ASCII
_TEST_FILE = re.compile(
    r"(^|/)(tests?|spec|__tests__)/|(_test|\.test|\.spec|Test|Tests)\.[a-z]+\Z|(^|/)test_[^/]+\Z", _A)
_REF = re.compile(r"\b(REQ|CHG|T)-?\d{2,}\b", _A)
_SECRET = re.compile(
    r"(sk-[A-Za-z0-9_-]{20,}|AKIA[0-9A-Z]{16}|AIza[0-9A-Za-z_-]{30,}|ghp_[A-Za-z0-9]{30,}"
    r"|-----BEGIN [A-Z ]*PRIVATE KEY-----)", _A)
_ASSIGNED = re.compile(
    rf"""(password|passwd|secret|api_?key|token)["']?{_S}*[:=]{_S}*["'][^"'{WS}]{{8,}}["']""", _A | re.IGNORECASE)
_PLACEHOLDER = re.compile(r"(example|dummy|xxx|changeme|your|placeholder|\*{3})", _A | re.IGNORECASE)
_SKIP = re.compile(
    r"(@pytest\.mark\.(skip|xfail)|@unittest\.skip|\b(it|test|describe)\.skip\(|\bxit\(|@Disabled|@Ignore|t\.Skip\()", _A)
_ONLY = re.compile(r"\b(it|test|describe)\.only\(|\bfit\(|\bfdescribe\(", _A)
_ALWAYS = re.compile(
    rf"assert{_S}+True\b|expect\(true\)\.toBe(?:Truthy)?\((?:true)?\)|assertTrue\({_S}*[Tt]rue{_S}*\)"
    rf"|assertEquals?\((\w+),{_S}*\1\)", _A)
_SAME_FN = re.compile(
    rf"assert{_S}+(\w[\w.]*)\(({_DOT}*?)\){_S}*=={_S}*\1\("
    rf"|expect\({_S}*(\w[\w.]*)\({_DOT}*?\){_S}*\)\.(?:toBe|toEqual|toStrictEqual)\({_S}*\3\(", _A)
_PY_TEST = re.compile(
    rf"{_BOL}([ \t]*)(?:async{_S}+)?def{_S}+(test_\w+){_S}*\({_DOT}*(?=[{_EOL}]|\Z)", _A)
_JS_TEST = re.compile(rf"{_BOL}{_S}*(?:it|test){_S}*\(", _A)
_ASSERTION = re.compile(r"\bassert|raises\(|\.assert\w+\(|expect\(|\.verify\(", _A)


@public
def scan_source(files: list[Dict]) -> Dict:
    F = _Findings("ソース走査")
    A = F.add
    refs: dict[str, dict[str, None]] = {}
    tests = 0
    entries = [(text(either(get(f, "path"), "")), _units(text(either(get(f, "text"), "")))) for f in objs(files)]
    for path, t in entries:
        def at(m: re.Match[str], path: str = path, t: str = t) -> str:
            return f"{path}:{t.count(chr(10), 0, m.start()) + 1}"

        for m in _REF.finditer(t):
            refs.setdefault(m[0], {})[path] = None
        for m in _SECRET.finditer(t):
            A("SC-01", "Critical", "認証情報がコードに含まれる", at(m), f"{_chars(m[0][:6])}…（以降は伏せ字）",
              "該当する認証情報を失効させ、コードと履歴から除く。", ROLE["sec"], "4.3")
        for m in _ASSIGNED.finditer(t):
            if not _PLACEHOLDER.search(m[0]):
                A("SC-02", "High", "認証情報らしい固定値がある", at(m), f"{m[1]} に固定値",
                  "実際の認証情報なら失効させ、環境側の保管に移す。", ROLE["sec"], "4.3", status="候補")
        if not _TEST_FILE.search(path):
            continue
        for m in _SKIP.finditer(t):
            A("SC-03", "High", "試験がスキップされている", at(m), m[0], "必須試験か確認する。スキップは別の審査と承認を受ける。",
              ROLE["qa"], "4.3")
        for m in _ONLY.finditer(t):
            A("SC-04", "High", "一部の試験だけを実行する指定がある", at(m), m[0], "指定を外し、必須試験をすべて実行する。", ROLE["dev"], "4.19")
        for m in _ALWAYS.finditer(t):
            A("SC-05", "High", "常に成功する確認がある", at(m), _chars(m[0]), "業務結果を観測する確認に置き換える。", ROLE["qa"], "4.18")
        for m in _SAME_FN.finditer(t):
            A("SC-06", "High", "期待値を試験対象と同じ関数で求めている", at(m), _chars(m[0][:80]), "承認済みの業務例か手計算の値に置き換える。",
              ROLE["qa"], "1.25")
        for m in _PY_TEST.finditer(t):
            tests += 1
            rest = t[m.end() :]
            end = re.search(rf"\n{m[1]}(?=[^{WS}])", rest)
            body = rest[: end.start()] if end else rest
            if not _ASSERTION.search(body):
                A("SC-07", "High", "確認（assert）のない試験がある", at(m), m[2], "操作後の状態・応答・記録のどれを確かめるかを決めて追加する。",
                  ROLE["qa"], "4.18")
        tests += sum(1 for _ in _JS_TEST.finditer(t))
    ordered = sort_by(refs.items(), lambda a, b: cmp(a[0], b[0]))
    return {"files": len(entries), "testFiles": sum(1 for path, _ in entries if _TEST_FILE.search(path)),
            "tests": tests, "references": {k: list(v) for k, v in ordered}, "findings": sort_findings(F)}
