"""判定処理。計算・照合・ゲート判定だけを行う純粋関数の集まり(通信・日時取得・保存をしない)。

ブラウザ版の src/engine.js の移植。戻り値のキーは同じ。
欠測は「不明」として返し、合格に数えない。入力は書き換えない。
"""

from __future__ import annotations

import math
import re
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
    y, m, d = _civil_from_days(days + int(n))
    year = f"{y:04d}" if 0 <= y <= 9999 else f"{y:+07d}"
    return f"{year}-{m:02d}-{d:02d}"[:10]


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
    return f"{text(get(f, 'ruleId'))}|{text(get(f, 'target'))}"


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


# ---- 標本・率の計算 ----
@public
def wilson(success: Any, n: Any, z: float = 1.96) -> Any:
    if not gt(n, 0):
        return None
    s, m = number(success), number(n)
    p = div(s, m)
    d = 1 + div(z * z, m)
    c = p + div(z * z, 2 * m)
    radicand = div(p * (1 - p), m) + div(z * z, 4 * m * m)
    h = z * (math.sqrt(radicand) if radicand >= 0 else math.nan)
    return {"low": round_(div(c - h, d) * 100, 2), "high": round_(div(c + h, d) * 100, 2)}


def _log(x: float) -> float:
    return math.log(x) if x > 0 else -math.inf if x == 0 else math.nan


@public
def zero_failure_runs(max_fail_rate: Any, confidence: float = 0.95) -> Any:
    return ceil(div(_log(1 - number(confidence)), _log(1 - number(max_fail_rate))) - 1e-9)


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


@public
def audit_tests(p: Dict) -> Dict:
    F = _Findings("テスト監査")
    A = F.add
    version = either(get(get(p, "project"), "candidateVersion"), "")
    req_raw = objs(get(p, "requiredTests"))
    rows = objs(get(p, "testResults"))
    required: list[Dict] = []
    seen: set[str] = set()
    dup_req: list[str] = []
    for t in req_raw:
        k = _row_key(t)
        if k in seen:
            dup_req.append(k)
        else:
            seen.add(k)
            required.append({**t, "key": k})
    if dup_req:
        A("TA-17", "Medium", "必須一覧に同じ試験と条件の組が重複", "required", f"重複: {_list(dup_req)}",
          "必須一覧の版を確認し、重複を除いて再確定する。", ROLE["qa"], "4.19")
    ids = {key_of_value(get(t, "testId")) for t in required}
    exempt: dict[str, Dict] = {}
    bad_exempt: list[str] = []
    for e in objs(get(p, "exemptions")):
        k = _row_key(e)
        if k not in seen:
            continue
        if has(get(e, "approvedBy")) and has(get(e, "reason")):
            exempt[k] = e
        else:
            bad_exempt.append(k)
    if bad_exempt:
        A("TA-19", "High", "承認または理由のない対象外", bad_exempt[0], f"対象外の申請: {_list(bad_exempt)}。承認者か理由が空欄",
          "対象外の判断を認めず、必須試験として再確認する。", ROLE["qa"], "4.19")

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

    def judge(t: Dict) -> Dict:
        if t["key"] in exempt:
            e = exempt[t["key"]]
            return {**t, "state": "対象外（承認済み）",
                    "reason": f"{text(get(e, 'reason'))}（承認: {text(get(e, 'approvedBy'))}）", "rows": 0}
        rs = by_key[t["key"]]
        passed, fail, err = (_count(rs, "status", s) for s in ("pass", "fail", "error"))
        if passed and fail:
            state, reason = "結果不安定", f"同じ版と条件で合格{passed}・不合格{fail}"
        elif fail:
            state, reason = "不合格", f"不合格{fail}"
        elif passed:
            state = "合格確定"
            reason = f"合格{passed}（ほかに実行エラー{err}）" if err else f"合格{passed}"
        elif err:
            state, reason = "実行不能", f"実行エラー{err}。合否は未確定"
        else:
            state = "有効記録なし"
            o = other[t["key"]]
            old = "前の版の結果のみ" if has(version) else "対象版が未入力で版を照合できない"
            reason = ("スキップ・中立・未実行・結果不明のみ" if rs else old if o["old"]
                      else "別の条件の結果のみ" if o["cond"] else "結果の提出なし")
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
            statuses = uniq(r["status"] for r in runs if same(get(r, "runId"), run_id) and r["status"] in ("pass", "fail"))
            if len(statuses) > 1:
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
        bad = [get(r, "caseId") for r in reps
               if truthy(get(r, "critical")) and ("fail" in results(r) or not any(r is x for x in done))]
        if bad:
            A("TA-20", "High", "重要な反復試験に違反または未完了がある", bad[0], _list(bad),
              "一度でも違反した条件は合格にせず、計画回数を満たすまで保留する。", ROLE["qa"], "3.22")

    # 試験IDか版が空欄の不合格は、対象版の不合格でないと言い切れない。合否を読めない再実行も同じ
    def is_vague(r: Dict) -> bool:
        tid, at = get(r, "testId"), get(r, "version")
        if r["status"] not in ("fail", "error", "unknown"):
            return False
        return not has(tid) or (key_of_value(tid) in ids
                                and (not has(at) or (same(at, version) and r["status"] == "unknown")))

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
        "items": items, "rows": classified, "independence": independence, "mutation": mutation, "repeat": repeat,
        "findings": sort_findings(F),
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
              [re.compile(_js_pattern(x), re.ASCII) for x in r["unless"]]) for r in cat["specRules"]]
    seen: set[Any] = set()
    for r in reqs:
        body = _units(text(either(get(r, "text"), "")))
        rid = get(r, "id")
        for rule, when, unless in rules:
            matches = (w.search(body) for w in when)
            hits = uniq(_chars(m[0]) for m in matches if m and m[0])
            if not hits or any(u.search(body) for u in unless):
                continue
            push(rule["id"], rule["severity"], rule["title"], rid, f"「{'」「'.join(hits)}」", rule["action"],
                 ROLE["ba"], rule["section"], status="候補", question=rule["question"])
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
    st = either(get(p, "findingStatus"), {})
    opened = [f for f in F
              if get(get(st, finding_key(f)), "status") not in ("却下", "解消") or f["status"] == "確定"]
    flagged = uniq(part for f in opened for part in f["target"].split("・"))
    return {"available": len(reqs) > 0, "total": len(reqs), "flagged": len(flagged),
            "clean": len(reqs) - len(flagged), "open": len(opened),
            "openMajor": sum(1 for f in opened if _serious(f)), "findings": sort_findings(F)}


# ---- 追跡(要求→設計→変更→試験→結果) ----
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
        elif ok < len(need):
            gaps.append(f"合格未確認{len(need) - ok}件")
        return {"reqId": rid, "text": get(r, "text"), "critical": truthy(get(r, "critical")),
                "designs": [get(d, "id") for d in ds], "changes": [get(c, "id") for c in cs],
                "tests": [t["key"] for t in ts], "passed": ok, "needed": len(need), "gaps": gaps}

    rows = [trace(r) for r in reqs]
    for r in rows:
        rid = r["reqId"]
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
    run_ids = {key_of_value(get(r, "id")) for r in objs(get(p, "aiRuns"))}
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
        elif text(reviewer).strip() == text(author).strip():
            A("TR-07", crit, "作成者が自分の変更を審査している", cid, f"作成者・審査者とも {text(get(c, 'author'))}",
              "作成者以外の審査者を確保し、できるまで対象を縮小または保留する。", ROLE["arch"], "5.2")
        if has(reviewer) and has(reviewed) and not same(reviewed, version):
            A("TR-08", "High", "審査した版と提出版が違う", cid, f"審査 {text(reviewed)}、提出 {text(either(version, '未指定'))}",
              "影響を受ける承認を失効させ、最終差分で再審査する。", ROLE["arch"], "4.20")
        if has(reviewer) and not has(reviewed):
            A("TR-08", "Medium", "審査した版の記録がない", cid, f"審査者 {text(reviewer)}、審査した版 空欄",
              "審査した版を記録する。", ROLE["arch"], "4.20")
        if truthy(control) and not has(approver):
            A("TR-09", "Critical", "試験・CI・保護設定の変更に別の承認がない", cid, "制御の変更あり、承認者 空欄",
              "制御の変更を差分から分け、QAの承認を先に受ける。", ROLE["qa"], "4.3")
        if truthy(control) and has(approver) and has(author) and text(approver).strip() == text(author).strip():
            A("TR-09", "Critical", "作成者が自分の制御変更を承認している", cid, f"作成者・承認者とも {text(author)}",
              "作成者以外のQAの承認を受ける。", ROLE["qa"], "4.3")
        if not has(control):
            A("TR-12", "Medium", "試験・CI・保護設定を変えたかどうかの記録がない", cid, "制御の変更 空欄",
              "差分を見て、変更の有無を記録する。", ROLE["qa"], "4.3", status="不明")
        lost = [x for x in arr(get(c, "aiRunIds")) if key_of_value(x) not in run_ids]
        if lost:
            A("TR-13", "High", "変更に書かれたAI実行の記録が見つからない", cid, f"実行記録にないID: {_list(lost)}",
              "実行記録を取り寄せ、利用範囲を照合する。", ROLE["dev"], "2.5", status="不明")
        if not has(get(c, "aiUsed")):
            A("TR-14", "Medium", "AIを使ったかどうかの記録がない", cid, "AI利用 空欄", "AI利用の有無を作成者に確かめて記録する。",
              ROLE["dev"], "2.5", status="不明")
        if truthy(get(c, "aiUsed")) and not arr(get(c, "aiRunIds")):
            A("TR-10", "High", "AIを使った変更に実行記録がない", cid, "AI利用あり、実行ID 空欄",
              "実行記録を照合し、作業目的・採否・利用構成をたどれるようにする。", ROLE["dev"], "2.5")
    full = sum(1 for r in rows if not r["gaps"])
    return {"available": len(reqs) > 0, "rows": rows, "coverage": pct(full, len(rows)), "complete": full,
            "findings": sort_findings(F)}


# ---- 品質ゲート G0〜G5 ----
def _state(state: str, evidence: Any) -> Dict:
    return {"state": state, "evidence": evidence}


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
        miss = [label for k, label in (("maxRuns", "回数"), ("maxMinutes", "時間"), ("maxCost", "費用"))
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
        return _state("ok", f"禁止操作{c['denyPlanned']}件をすべて遮断・記録")

    def req_approved() -> Dict:
        r = objs(get(p, "requirements"))
        ng = [x for x in r if not has(get(x, "version")) or not has(get(x, "approvedBy"))]
        if not r:
            return _state("unknown", "要求の入力なし")
        if ng:
            return _state("ng", f"未承認: {_list([get(x, 'id') for x in ng])}")
        return _state("ok", f"{len(r)}件すべて承認済み")

    def req_clean() -> Dict:
        if not spec["available"]:
            return _state("unknown", "要求の入力なし")
        if spec["openMajor"]:
            return _state("ng", f"Critical・Highの指摘 {spec['openMajor']}件が未処理")
        return _state("ok", "Critical・Highの未処理なし")

    def basis() -> Dict:
        i = audit["independence"]
        if not i:
            return _state("unknown", "期待値の根拠の記録なし")
        if i["implDependent"] + i["unknown"]:
            return _state("ng", f"実装由来{i['implDependent']}件・根拠不明{i['unknown']}件")
        return _state("ok", f"{i['reviewed']}件すべて独立した根拠")

    def tests() -> Dict:
        if not audit["available"]:
            return _state("unknown", "試験の入力なし")
        if audit["verdict"] == "受入可の勧告":
            return _state("ok", f"{audit['summary']['valid']}/{audit['summary']['needed']}件が合格確定")
        return _state("ng", "、".join(audit["reasons"]))

    def defect_state() -> Dict:
        if not isinstance(defects, list):
            return _state("unknown", "不適合一覧の入力なし")
        major = [d for d in open_defects if _serious(d)]
        if major:
            names = [f"{text(get(d, 'id'))}（{text(get(d, 'severity'))}）" for d in major]
            return _state("ng", "未解決: " + _list(names))
        if any(d is None for d in defects):
            return _state("unknown", "不適合一覧に読めない行がある")
        blur = [d for d in open_defects if get(d, "severity") not in SEV]
        if blur:
            return _state("unknown", "重大度が不明な未解決: " + _list([get(d, "id") for d in blur]))
        return _state("ok", f"重大な未解決0件（未解決の総数{len(open_defects)}件）")

    def hashes() -> Dict:
        h = [get(rel, k) for k in ("testedHash", "reviewedHash", "deliverHash")]
        if any(not has(x) for x in h):
            return _state("unknown", "識別値が未入力")
        if len(uniq(h)) > 1:
            return _state("ng", f"試験 {text(h[0])}、審査 {text(h[1])}、納品 {text(h[2])}")
        return _state("ok", f"識別値 {text(h[0])}")

    def residual() -> Dict:
        risks = get(rel, "residualRisks")
        if not isinstance(risks, list):
            return _state("unknown", "残留リスクの入力なし")
        ng = [r for r in objs(risks) if not has(get(r, "acceptedBy")) or not has(get(r, "due"))]
        if ng:
            return _state("ng", f"受容者か期限が空欄: {_list([get(r, 'id') for r in ng])}")
        today = either(get(get(p, "project"), "asOf"), "")
        late = [r for r in objs(risks) if has(today) and lt(get(r, "due"), today)]
        if late:
            return _state("ng", f"受容の期限切れ: {_list([get(r, 'id') for r in late])}")
        return _state("ok", f"{len(risks)}件すべて受容済み" if risks else "残留リスクなしと申告")

    def rollback() -> Dict:
        v = get(rel, "rollbackTested")
        if v is True:
            return _state("ok", "切戻しを実証済み")
        return _state("ng", "切戻しが未実証") if v is False else _state("unknown", "切戻しの実証の入力なし")

    def traced() -> Dict:
        if not trace["available"]:
            return _state("unknown", "要求の入力なし")
        ng = [r for r in trace["rows"] if r["gaps"]]
        if ng:
            return _state("ng", f"追跡が切れている要求: {_list([get(r, 'reqId') for r in ng])}")
        return _state("ok", f"{len(trace['rows'])}件すべて追跡可能")

    control_changes = sum(1 for c in changes if truthy(get(c, "controlChange")))
    auto = {
        "limits": limits, "controls": controls, "reqApproved": req_approved, "reqClean": req_clean, "basis": basis,
        "tests": tests, "defects": defect_state,
        "review": lambda: by_finding(["TR-06", "TR-07", "TR-11"], f"{len(changes)}件すべて作成者以外が審査"),
        "reviewVersion": lambda: by_finding(["TR-08"], f"審査版・提出版とも {text(version)}"),
        "controlChange": lambda: by_finding(["TR-09", "TR-12"], f"制御の変更 {control_changes}件、承認漏れ0件"),
        "hash": hashes, "residual": residual, "rollback": rollback, "trace": traced,
    }
    out: list[Dict] = []
    F: list[Dict] = []
    for g in cat["gates"]:
        conditions = []
        for cid, label, key in g["conditions"]:
            if key == "g2":
                x = next(o for o in out if o["id"] == "G2")
                r = _state({"条件充足": "ok", "確認待ち": "unknown"}.get(x["result"], "ng"), f"変更取込み前: {x['result']}")
            elif key:
                r = auto[key]()
            else:
                v = either(get(manual, cid), {})
                st, note = get(v, "state"), get(v, "note")
                r = _state(st if st in ("ok", "ng", "na") else "unknown", either(note, "" if truthy(st) else "申告なし"))
                if r["state"] == "na" and not has(note):
                    r = _state("unknown", "非該当の理由が空欄")
            conditions.append({"id": cid, "label": label, "source": "自動" if key else "申告", **r})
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
@public
def check_guardrails(p: Dict, cat: Dict) -> Dict:
    F = _Findings("ガードレール管理")
    A = F.add
    pol = either(get(p, "aiPolicy"), None)
    runs = objs(get(p, "aiRuns"))
    change_ids = {key_of_value(get(c, "id")) for c in objs(get(p, "changes"))}
    ctrl = objs(get(p, "controls"))
    areas = []
    for a in cat["controlAreas"]:
        c = next((x for x in ctrl if same(get(x, "area"), a["id"])), None)
        if c is None:
            state = "未入力"
        elif get(c, "enforced") == "technical":
            state = "強制・実証済み" if has(get(c, "testedAt")) else "強制・未実証"
        else:
            state = "指示文のみ" if get(c, "enforced") == "instruction" else "なし"
        if c is not None and state in ("指示文のみ", "なし"):
            A("GR-01", a["severity"], "制御がない" if state == "なし" else "禁止が指示文だけで強制されていない", a["id"],
              f"{a['name']}: {state}", f"実行制御側で強制し、確認する。確認方法: {a['verify']}。", a["owner"], "4.1")
        if state == "強制・未実証":
            A("GR-02", "High" if a["severity"] == "Critical" else "Medium", "制御が動くことを確かめていない", a["id"],
              f"{a['name']}: 実証日 空欄", f"隔離環境で確認する。確認方法: {a['verify']}。", a["owner"], "4.3")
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
        unknown += [label for k, label in (("company", "会社"), ("changeId", "変更ID")) if not has(get(r, k))]
        if unknown:
            A("GR-12", "Medium", "実行記録に項目の欠落がある", rid, f"{text(rid)}: {'・'.join(unknown)}が空欄",
              "記録を補い、確認できない操作は結果不明として扱う。", ROLE["infra"], "3.19", status="不明")
        if has(change_id) and change_ids and key_of_value(change_id) not in change_ids:
            A("GR-11", "Medium", "変更に結び付かないAI実行がある", rid, f"{text(rid)}: 変更ID {text(change_id)} は台帳にない",
              "変更台帳の漏れか、目的外の利用かを確認する。", ROLE["pmo"], "3.16")
        judged.append({**r, "violations": bad, "unknown": unknown})

    # 変更ごとの実行上限
    def change_of(r: Dict) -> Any:
        return either(get(r, "changeId"), "（変更IDなし）")

    usage = []
    for cid in uniq(change_of(r) for r in runs):
        rs = [r for r in runs if same(change_of(r), cid)]
        streak = worst = 0
        last: Any = None
        for r in rs:
            result, reason = get(r, "result"), get(r, "failReason")
            if result == "fail" and has(reason) and same(reason, last):
                streak += 1
            else:
                streak = 1 if result == "fail" else 0
            last = nullish(reason, "") if result == "fail" else None
            worst = max(worst, streak)
        usage.append({"changeId": cid, "runs": len(rs), "minutes": round_(total(get(r, "minutes") for r in rs), 1),
                      "cost": round_(total(get(r, "cost") for r in rs), 0), "sameFail": worst})
    if pol is not None:
        caps = [("runs", "maxRuns", "回"), ("minutes", "maxMinutes", "分"), ("cost", "maxCost", "円"),
                ("sameFail", "maxSameFail", "回連続失敗")]
        for u in usage:
            over = [f"{text(u[k])}{unit}（上限{text(get(pol, cap))}）" for k, cap, unit in caps
                    if num(get(pol, cap)) is not None and gt(u[k], get(pol, cap))]
            u["over"] = over
            if over:
                A("GR-09", "High", "実行上限を超えて続けている", u["changeId"], f"{text(u['changeId'])}: {'、'.join(over)}",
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
    no_list = [c[2] for c in checks if not isinstance(get(pol, c[1]), list)] if pol is not None else []
    if runs and no_list:
        A("GR-15", "Medium", "許可の一覧が未登録で、AI実行を照合できない", "aiPolicy", f"未登録: {'・'.join(no_list)}",
          "許可する範囲を登録する。", ROLE["gov"], "4.3", status="不明")
    amounts = (("minutes", "maxMinutes", "時間"), ("cost", "maxCost", "費用"))
    no_use = [label for k, cap, label in amounts
              if gt(num(get(pol, cap)), 0) and any(num(get(r, k)) is None for r in runs)]
    if no_use:
        A("GR-17", "Medium", "実行量の記録がなく、上限を確認できない", "aiRuns", f"未入力の実行がある項目: {'・'.join(no_use)}",
          "実行ごとの時間と費用を記録する。", ROLE["pmo"], "4.4", status="不明")
    if runs and pol is None:
        A("GR-14", "High", "利用方針がなくAI実行の可否を判定できない", "aiPolicy", f"実行記録{len(runs)}件",
          "許可するツール・操作・送信先・情報区分・上限を登録する。", ROLE["gov"], "4.3", status="不明")
    return {"available": pol is not None or bool(runs) or bool(ctrl) or bool(ct), "areas": areas, "runs": judged,
            "usage": usage, "controlTest": control_test,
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
             ("rate", "時間単価"), ("ai", "AI利用料"))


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


def _dict_size(x: Any) -> int:
    return len(x) if isinstance(x, (dict, list, str)) else 0


@public
def compute_metrics(p: Dict, audit: Dict | None = None, cat: Dict | None = None, guard_in: Dict | None = None) -> Dict:
    audit = audit_tests(p) if audit is None else audit
    F = _Findings("メトリクス管理")
    A = F.add
    m = either(get(p, "metrics"), {})
    cards: list[Dict] = []
    guard = guard_in or (check_guardrails(p, cat) if cat else None)

    def card(cid: str, name: str, value: Any, unit: Any, detail: str, state: str = "") -> None:
        cards.append({"id": cid, "name": name, "value": value, "unit": unit, "detail": detail, "state": state})

    pr = get(m, "progress")
    progress = (pct(get(pr, "dueAccepted"), get(pr, "duePlanned"))
                if truthy(pr) and gt(num(get(pr, "duePlanned")), 0) else None)
    slow = progress is not None and progress < 90
    card("M01", "受入進捗", progress, "%",
         "入力なし" if progress is None else f"受入{text(get(pr, 'dueAccepted'))}件／期日到来の計画{text(get(pr, 'duePlanned'))}件",
         "warn" if slow else "")
    if progress is not None and progress < 90:
        A("ME-01", "High" if progress < 70 else "Medium", "期日到来分の受入が計画に届かない", "M01",
          f"受入 {text(get(pr, 'dueAccepted'))}/{text(get(pr, 'duePlanned'))}件（{text(progress)}%）",
          "遅れを仕様待ち・検証待ち・修正中に分け、先に受入に至る分へ人を回す。", ROLE["pmo"], "3.2")
    lead = _nums(get(m, "leadTimes"))
    card("M02", "開発リードタイム（中央値）", round_(median(lead), 1) if lead else None, "時間",
         f"P90 {text(p90(lead))}時間、最大 {text(max(lead))}時間、{len(lead)}件" if lead else "入力なし")
    queue = None
    q = objs(get(m, "queue"))
    if q:
        cur: Any = either(num(get(m, "queueOpening")), 0)
        opening = cur
        series = []
        for d in q:
            new, again = either(get(d, "newReq"), 0), either(get(d, "rereq"), 0)
            judged, cancelled = either(get(d, "judged"), 0), either(get(d, "cancelled"), 0)
            cur = number(plus(plus(cur, new), again)) - number(judged) - number(cancelled)
            series.append({"label": get(d, "label"), "inflow": plus(new, again), "judged": judged,
                           "cancelled": cancelled, "closing": cur})
        queue = {"opening": opening, "series": series, "closing": cur,
                 "inflow": total(s["inflow"] for s in series), "judged": total(s["judged"] for s in series),
                 "cancelled": total(s["cancelled"] for s in series)}
        if queue["inflow"] > queue["judged"]:
            A("ME-02", "High" if cur >= opening * 2 and cur - opening >= 5 else "Medium", "レビュー依頼の流入が判定数を上回る",
              "M03",
              f"流入{text(queue['inflow'])}件、判定{text(queue['judged'])}件、未処理 {text(opening)}→{text(cur)}件",
              "新規着手を制限し、最後の一人の審査を待つ仕事から解消する。", ROLE["arch"], "3.13")
        if any(s["closing"] < 0 for s in series):
            A("ME-09", "Medium", "レビュー件数の集計が負になる", "M03", "期末未処理が0件を下回る期間がある",
              "期首件数か判定件数の記録を確認する。", ROLE["pmo"], "3.13")
    queue_detail = "入力なし"
    if queue:
        queue_detail = (f"期首{text(queue['opening'])}件、流入{text(queue['inflow'])}件、"
                        f"判定{text(queue['judged'])}件、取消{text(queue['cancelled'])}件")
    card("M03", "レビュー滞留", queue["closing"] if queue else None, "件", queue_detail,
         "warn" if queue and queue["closing"] > queue["opening"] else "")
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
    e = get(m, "escaped")
    escaped = None
    if truthy(e) and gt(num(get(e, "matured")), 0):
        escaped = round_(div(number(get(e, "defects")), number(get(e, "matured"))) * 100, 1)
    escaped_detail = "入力なし"
    if truthy(e):
        escaped_detail = (f"観測満了{text(get(e, 'matured'))}件で{text(get(e, 'defects'))}件、"
                          f"未満了{text(nullish(get(e, 'notMatured'), '不明'))}件")
    card("M06", "流出不具合", escaped, "件/変更100件", escaped_detail)
    ai = get(m, "aiCost")
    ai_on = truthy(ai)
    forecast = total(get(ai, k) for k in ("confirmed", "unbilled", "forecast")) if ai_on else None
    ai_limit = get(ai, "limit")
    money = text(either(get(ai, "unit"), "円"))
    ai_detail = "入力なし"
    if ai_on:
        ai_detail = (f"確定{text(get(ai, 'confirmed'))}、未請求{text(get(ai, 'unbilled'))}、"
                     f"追加見込み{text(get(ai, 'forecast'))}、予算{text(ai_limit)}")
    card("M07", "AI関連費（見込み）", forecast, either(get(ai, "unit"), "円"), ai_detail,
         "warn" if ai_on and gt(forecast, ai_limit) else "")
    if ai_on and num(ai_limit) is not None and gt(forecast, ai_limit):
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
            ratio = round_(div(base - after["total"], added) * 100, 1) if added else None
        roi = {"before": before, "after": after, "missing": lack, "hoursSaved": saved, "costDiff": diff, "added": added,
               "breakEvenHours": break_even, "roi": ratio}
        if diff is not None and saved is not None and diff > 0:
            A("ME-05", "High", "工数は減ったが総費用が増えている" if saved > 0 else "工数も総費用も増えている", "M08",
              f"工数 {'−' if saved >= 0 else '＋'}{text(abs(saved))}人時、総費用 ＋{locale(diff)}円、"
              f"損益分岐は{text(break_even)}人時の削減",
              "確認・修正の工数か費用を下げる案を試すまで、利用範囲を広げない。", ROLE["sponsor"], "3.5")
        if (after["verifyPerItem"] is not None and before["verifyPerItem"] is not None
                and after["verifyPerItem"] >= before["verifyPerItem"] * 1.1):
            A("ME-06", "Medium", "1件当たりの検証工数が増えている", "M04",
              f"従来{text(before['verifyPerItem'])}人時、AI利用{text(after['verifyPerItem'])}人時",
              "作成側で再現手順・権限表・対照結果をそろえてから審査に出す。", ROLE["qa"], "3.14")
        rework = (None if after["reworkRate"] is None or before["reworkRate"] is None
                  else number(after["reworkRate"]) - number(before["reworkRate"]))
        if rework is not None and rework >= 5:
            A("ME-07", "High" if rework >= 10 else "Medium", "手戻り比率が上がっている", "M05",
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
        vol = num(get(be, "volume"))
        fixed = number(get(be, "fixed"))
        count = ceil(div(fixed, gap) - 1e-9) if gap > 0 else None
        at_volume = None if vol is None else gap * vol - fixed
        breakeven = {"unitDiff": gap, "count": count, "volume": vol, "diffAtVolume": at_volume}
        if at_volume is not None and at_volume < 0:
            A("ME-08", "Medium", "見込み件数では初期費用を回収できない", "breakeven",
              f"損益分岐{text(count)}件、見込み{text(vol)}件、差額 {locale(at_volume)}円" if gap > 0 else "1件当たりの費用が従来以上",
              "審査できる件数を上限に計算し直し、対象か条件を変える。", ROLE["sponsor"], "3.17")
    dora = None
    o = get(m, "dora")
    if truthy(o) and gt(num(get(o, "deploys")), 0):
        deploys, weeks = o["deploys"], get(o, "weeks")
        lead_hours = _nums(get(o, "leadHours"))
        dora = {"frequency": round_(div(number(deploys), number(weeks)), 1) if truthy(weeks) else None,
                "leadMedian": median(lead_hours), "leadP90": p90(lead_hours),
                "changeFailRate": pct(either(get(o, "failed"), 0), deploys),
                "reworkRate": pct(either(get(o, "unplanned"), 0), deploys),
                "recoveryMedian": median(_nums(get(o, "recoveryHours"))), "unrecovered": either(get(o, "unrecovered"), 0)}
    return {"available": _dict_size(m) > 0, "cards": cards, "queue": queue, "before": before, "after": after,
            "roi": roi, "breakeven": breakeven, "dora": dora, "findings": sort_findings(F)}


# ---- リスク予測 ----
@public
def predict_risks(p: Dict, metrics_in: Dict | None = None) -> Dict:
    F = _Findings("リスク予測")
    A = F.add
    project = get(p, "project")
    as_of = either(get(project, "asOf"), "")
    due = either(get(project, "dueDate"), "")
    t = get(p, "trend")
    signals: list[Dict] = []
    seen_wait = seen_rework = seen_verify = wait_gap = False

    def sig(sid: str, area_name: str, label: str, before: Any, after: Any, note: str, level: str) -> None:
        signals.append({"id": sid, "area": area_name, "label": label, "before": before, "after": after,
                        "note": note, "level": level})

    if truthy(get(t, "before")) and truthy(get(t, "after")):
        b, a = t["before"], t["after"]

        def ratio(key: str) -> float | None:
            nx, ny = num(get(b, key)), num(get(a, key))
            return round_(div(ny, nx), 2) if nx is not None and nx > 0 and ny is not None else None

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
                "高" if wait >= 3 else "中" if wait >= 1.5 else "低")
        if rw is not None:
            sig("S3", "品質", "手戻り率（%）", *pair("reworkRate"), f"{'＋' if rw >= 0 else ''}{text(rw)}ポイント",
                "高" if rw >= 10 else "中" if rw >= 5 else "低")
        if ver is not None:
            sig("S4", "費用", "検証工数（時間）", *pair("verifyHours"), f"{text(ver)}倍",
                "高" if ver >= 1.5 else "中" if ver >= 1.2 else "低")
        if wait is not None and imp is not None and wait > imp and wait >= 1.5:
            A("RP-01", "High" if wait >= 3 else "Medium", "実装の増加にレビューが追いついていない", "trend",
              f"実装 {arrow('implemented')}件（{text(imp)}倍）、レビュー待ち {arrow('waiting')}件（{text(wait)}倍）",
              "新規実装の並列数を制限し、審査能力から投入上限を計算し直す。", ROLE["pm"], "3.13")
        if rw is not None and rw >= 5:
            A("RP-03", "High" if rw >= 10 else "Medium", "手戻り率が上がっている", "trend",
              f"{text(get(b, 'reworkRate'))}%→{text(get(a, 'reworkRate'))}%",
              "手戻りが集中する要求と生成設定を特定し、要求の確認を先に行う。", ROLE["qa"], "3.2")
        if ver is not None and ver >= 1.2:
            A("RP-04", "High" if ver >= 1.5 else "Medium", "検証工数が増えている", "trend",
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
    # 納期: 受入実績の速度で残件を割る
    schedule: Dict | None = None
    s = get(p, "schedule")
    if truthy(s) and num(get(s, "planned")) is not None and num(get(s, "accepted")) is not None:
        remaining = maximum(0, number(s["planned"]) - number(s["accepted"]))
        v = num(get(s, "acceptedPerWeek"))
        weeks = 0 if remaining == 0 else ceil(remaining / v - 1e-9) if v is not None and v > 0 else None
        end = "" if weeks is None or not truthy(as_of) else add_days(as_of, weeks * 7)
        delay = _days_between(due, end) if end and truthy(due) else None
        implemented = num(get(s, "implemented"))
        schedule = {"planned": s["planned"], "implemented": implemented, "accepted": s["accepted"],
                    "remaining": remaining, "velocity": v, "weeks": weeks, "forecastEnd": end, "due": due,
                    "delayDays": delay}
        if weeks is None and remaining:
            A("RP-06", "High", "受入の実績がなく完了時期を見積もれない", "schedule",
              f"残り{text(remaining)}件、週当たりの受入 {'不明' if v is None else f'{text(v)}件'}",
              "受入の実績を測り、期限までに受け入れられる件数を確定する。", ROLE["pmo"], "3.43", status="不明")
        elif delay is not None and delay > 0:
            A("RP-06", "High" if delay > 14 else "Medium", "現在の受入速度では納期に間に合わない", "schedule",
              f"残り{text(remaining)}件 ÷ 週{text(v)}件 ＝ {text(weeks)}週。完了見込み {end}、"
              f"納期 {text(due)}（{text(delay)}日超過）",
              "範囲の縮小・審査枠の追加・延期を比較し、期限前に決める。", ROLE["pm"], "2.23")
        if implemented is not None and implemented - number(s["accepted"]) >= maximum(5, number(s["planned"]) * 0.2):
            A("RP-07", "Medium", "実装済みで受け入れていない成果が積み上がっている", "schedule",
              f"実装済み{text(implemented)}件、受入済み{text(s['accepted'])}件", "進捗は受入済みで報告し、検証待ちを先に解消する。",
              ROLE["pmo"], "2.16")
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
        if over is None:
            A("RP-10", "Medium", "費用の入力が欠けており、完了見込みを計算できない", "budget", f"未入力: {'、'.join(missing)}",
              "欠けている費用を確かめて入力する。", ROLE["pm"], "2.10", status="不明")
        elif over > 0:
            unit = text(budget["unit"])
            A("RP-05", "High" if over > limit * 0.1 else "Medium", "完了見込みが予算を超える", "budget",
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
        advice = ("費用に関係なく対策" if truthy(get(r, "intolerable")) else "費用の入力待ち" if even is None
                  else f"発生確率が{text(even)}%を超えるなら対策" if prob is None
                  else "対策する" if prob >= even else "対策費が期待値を上回る")
        deadline = get(r, "deadline")
        left = _days_between(as_of, deadline) if has(deadline) and truthy(as_of) else None
        rid, title = get(r, "id"), text(get(r, "title"))
        if not has(get(r, "owner")) or not has(get(r, "trigger")):
            A("RP-08", "Medium", "リスクに担当者か兆候がない", rid, f"{text(rid)}「{title}」", "兆候・手を打つ時点・担当を決める。",
              ROLE["pm"], "2.19")
        if left is not None and left <= 7:
            A("RP-09", "High" if truthy(get(r, "intolerable")) else "Medium",
              "対策の期限を過ぎている" if left < 0 else "対策の期限が7日以内", rid,
              f"{text(rid)}「{title}」期限 {text(deadline)}",
              f"選択肢が消える前に決める。{advice}。", either(get(r, "owner"), ROLE["pm"]), "2.19")
        register.append({**r, "breakEven": even, "advice": advice, "daysLeft": left})

    def compare(x: Dict, y: Dict) -> int:
        return (int(truthy(get(y, "intolerable"))) - int(truthy(get(x, "intolerable")))
                or sign(nullish(x["daysLeft"], 9999) - nullish(y["daysLeft"], 9999))
                or cmp(get(x, "id"), get(y, "id")))

    register = sort_by(register, compare)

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
    levels = {"納期": "高" if stuck else area(["RP-06", "RP-07"], schedule is not None, undated),
              "品質": area(["RP-03"], seen_rework),
              "費用": area(["RP-05", "RP-04"], (budget is not None and not no_eac) or seen_verify, no_eac),
              "検証能力": area(["RP-01", "RP-02"], seen_wait or flow,
                           wait_gap or (capacity is not None and (not flow or capacity["backlog"] is None)))}
    return {"available": any(truthy(x) for x in (t, cp, s, b)) or bool(arr(get(p, "risks"))), "levels": levels,
            "signals": signals, "capacity": capacity, "schedule": schedule, "budget": budget, "register": register,
            "findings": sort_findings(F)}


# ---- 協力会社 ----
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
        subs = [s for s in arr(get(v, "subs")) if not includes(approved, s)]
        if subs:
            A("VN-04", "High", "承認していない再委託先がある", vid,
              f"{label}: {_list(subs)}（契約: 再委託{text(either(get(c, 'subcontract'), '条件不明'))}）",
              "当該作業を保留し、再委託の承認と条件の展開を確認する。", ROLE["legal"], "2.1")
        shown = text(either(name, vid))
        checks = ((not has(name), "会社名"), (truthy(get(v, "contract")) and not has(get(c, "aiAllowed")), "契約のAI利用"),
                  (not has(get(d, "aiUsed")), "申告のAI利用"),
                  (get(c, "aiAllowed") is True and bool(used) and not isinstance(get(c, "tools"), list), "契約のツール"))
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
@public
def assess_skills(p: Dict, cat: Dict) -> Dict:
    F = _Findings("スキルマネジメント")
    A = F.add
    people = objs(get(p, "people"))
    needs = objs(get(p, "roleNeeds"))

    def name(rid: Any) -> Any:
        found = next((r for r in cat["roles"] if same(r["id"], rid)), None)
        return either(get(found, "name"), rid)

    roles = []
    for n in needs:
        role = get(n, "role")
        lvl = either(get(n, "requiredLevel"), 2)
        crit = truthy(get(n, "critical"))

        def level(x: Dict, role: Any = role) -> Any:
            return get(get(x, "levels"), role)

        cand = [x for x in people if gt(num(level(x)), 0)]
        q = [x for x in cand if ge(level(x), lvl) and not truthy(get(x, "trainee"))]
        main = [x for x in q if not same(get(x, "deputyFor"), role)]
        hours = total(either(num(get(get(x, "hours"), role)), 0) for x in q)
        need = num(get(n, "hours"))
        state = "充足"
        if not q:
            state = "段階不足" if cand else "不在"
            best = f"（最高 第{text(maximum(*(level(x) for x in cand)))}段階）" if cand else ""
            A("SK-01", "High" if crit else "Medium", "必要な段階に達した担当がいない" if cand else "担当がいない", role,
              f"{text(name(role))}: 必要 第{text(lvl)}段階、該当0人{best}",
              "外部か別チームの有資格者を確保し、できるまで対象範囲を縮小または保留する。", ROLE["pm"], "5.3")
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
        elif len(q) < 2:
            state = "代行なし"
            only = either(get(main[0], "id") if main else UNDEF, get(q[0], "id"))
            A("SK-03", "High" if crit else "Low", "不在時の代行者がいない", role, f"{text(name(role))}: 有資格者 {text(only)} の1人",
              "作成者でない代行者を決め、対象・期間・発動条件を記録する。", ROLE["pm"], "5.22")
        roles.append({"role": role, "name": name(role), "requiredLevel": lvl, "critical": crit, "needHours": need,
                      "hours": hours, "qualified": [get(x, "id") for x in q],
                      "candidates": [{"id": get(x, "id"), "level": level(x), "trainee": truthy(get(x, "trainee"))}
                                     for x in cand],
                      "state": state})
    for x in people:
        for c in cat["roleConflicts"]:
            assigned = arr(get(x, "assigned"))
            if includes(assigned, c["a"]) and includes(assigned, c["b"]):
                xid = get(x, "id")
                A("SK-04", "High", "兼務させない役割を同じ人が担当している", xid,
                  f"{text(xid)}: {text(name(c['a']))}と{text(name(c['b']))}。{c['reason']}",
                  "どちらかを別の人に割り当てる。少人数なら別チームのQAか共通審査部門を使う。", ROLE["pm"], "5.2")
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
    return {"available": bool(needs), "roles": roles, "people": arr(get(p, "people")), "training": training,
            "fulfilled": _count(roles, "state", "充足"), "findings": sort_findings(F)}


# ---- ナレッジ照合 ----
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

    def evidences(items: Iterable[Dict]) -> str:
        return join([e for e in (get(c, "evidence") for c in items) if has(e)], "／")

    def comb(cid: str, label: str, owner: str, *conds: Dict) -> Dict:
        state = ("ng" if any(c["state"] == "ng" for c in conds)
                 else "unknown" if any(c["state"] == "unknown" for c in conds) else "ok")
        evidence = evidences(c for c in conds if c["state"] not in ("ok", "na")) or evidences(conds)
        return {"id": cid, "label": label, "owner": owner, "state": state, "evidence": evidence}

    major = [f for f in guard["findings"] + vendors["findings"] if _serious(f)]
    # 記録がないこと・不明なことを「不一致なし」と読まない
    ai_trace = [f for f in trace["findings"] if f["ruleId"] in ("TR-10", "TR-13", "TR-14")]
    gaps = [f"{f['target']} {f['title']}" for f in guard["findings"] + vendors["findings"] + ai_trace
            if f["status"] == "不明" or f["ruleId"] == "TR-10"]
    if not truthy(get(guard.get("controlTest"), "denyPlanned")):
        gaps.append("禁止操作の遮断試験の記録がない")
    blank_areas = [a["name"] for a in arr(guard.get("areas")) if a["state"] == "未入力"]
    if blank_areas:
        gaps.append(f"統制の入力がない: {_list(blank_areas, 2)}")

    def early(gid: str) -> list[Dict]:
        gate = next((g for g in gates["gates"] if get(g, "id") == gid), None)
        words = {"ng": "不成立", "unknown": "未確認"}
        return [{**c, "evidence": f"{gid}「{c['label']}」{words[c['state']]}"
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
    checklist = [
        comb("RL-1", "審査・試験・配布物が同じ版で対応している", ROLE["arch"], cond["G3-3"], cond["G2-4"]),
        comb("RL-2", "要求から試験結果まで追跡できる", ROLE["ba"], cond["G3-7"], *early("G1")),
        comb("RL-3", "必須試験の欠落・不合格・実行エラーがない", ROLE["qa"], cond["G2-1"]),
        comb("RL-4", "重大な不適合が残っていない", ROLE["qa"], cond["G2-2"]),
        comb("RL-5", "独立レビューと制御変更の承認がそろっている", ROLE["arch"], cond["G2-3"], cond["G2-5"]),
        comb("RL-6", "結合・非機能の結果を照合した", ROLE["qa"], cond["G3-4"], cond["G3-2"]),
        comb("RL-7", "依存部品・ライセンス・秘密情報に未解決がない", ROLE["sec"], cond["G2-6"]),
        comb("RL-8", "AI利用範囲・協力会社・再委託先を確認した", ROLE["gov"], ai_state, *early("G0")),
        comb("RL-9", "残留リスクに受容者・期限がある", ROLE["pm"], cond["G3-5"]),
        comb("RL-10", "切戻し・運用の準備が整っている", ROLE["ops"], cond["G3-6"]),
    ]
    ng = [c for c in checklist if c["state"] == "ng"]
    uk = [c for c in checklist if c["state"] == "unknown"]
    recommendation = "出荷保留の勧告" if ng else "出荷保留の勧告（確認待ち）" if uk else "出荷可の勧告"
    # 分離の検討: 不足がある要求に関係しない変更
    bad_req = {key_of_value(get(r, "reqId")) for r in trace["rows"]
               if any(g.startswith("合格未確認") or g == "必須試験なし" for g in r["gaps"])}
    bad_change = {key_of_value(f["target"]) for f in trace["findings"]
                  if f["ruleId"] in ("TR-05", "TR-06", "TR-07", "TR-08", "TR-09", "TR-11")}

    def is_held(c: Dict) -> bool:
        return (any(key_of_value(r) in bad_req for r in arr(get(c, "reqIds")))
                or key_of_value(get(c, "id")) in bad_change)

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
    decided = has(result) and has(by) and not stale
    diverge = decided and (result == "出荷可") != (recommendation == "出荷可の勧告")
    F: list[Dict] = []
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
    if has1(risks, "RP-06"):
        add("PM-5", "納期・範囲・体制のどれを変えるか", ROLE["pm"], [ev(risks, "RP-06")], ["範囲を縮小して納期を守る", "審査枠を追加", "延期を顧客と協議"],
            "範囲を縮小して納期を守る", "納期の直前に超過が確定する", 5, "2.23")
    if has1(risks, "RP-05") or has1(metrics, "ME-03"):
        add("PM-6", "予算超過を範囲・予備・増額のどれで補うか", ROLE["sponsor"],
            [x for x in (ev(risks, "RP-05"), ev(metrics, "ME-03")) if truthy(x)], ["必須でない作業を延期", "予備を充当", "増額を上申"],
            "必須でない作業を延期", "次の発注時に選択肢が減る。必須の検証は削減の対象にしない", 5, "2.10")
    if has1(metrics, "ME-05"):
        add("PM-7", "AI利用の範囲を据え置くか", ROLE["sponsor"], [ev(metrics, "ME-05")], ["範囲を据え置き、確認工数の削減を試す", "拡大", "従来方式へ戻す"],
            "範囲を据え置き、確認工数の削減を試す", "費用増のまま対象が広がる", 7, "3.6")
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
    overdue = [i for i in opened if has(get(i, "due")) and truthy(as_of) and lt(get(i, "due"), as_of)]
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
    quality_level = ("不明" if not audit["available"] else "高" if audit["verdict"] != "受入可の勧告"
                     else "低" if levels["品質"] == "不明" else levels["品質"])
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
    facts = [
        {"area": "進捗", "fact": progress, "level": levels["納期"]},
        {"area": "品質", "fact": quality, "level": quality_level},
        {"area": "原価", "fact": cost, "level": levels["費用"] if budget else "不明"},
        {"area": "検証能力", "fact": capacity, "level": levels["検証能力"]},
        {"area": "課題", "fact": tasks, "level": "不明" if not issues else "中" if overdue or no_owner else "低"},
    ]
    return {"available": True, "decisions": D, "facts": facts, "findings": F}


# ---- 全体 ----
@public
def analyze(p: Dict, cat: Dict, extra_cases: Iterable[Dict] = ()) -> Dict:
    audit = audit_tests(p)
    spec = review_requirements(p, cat)
    trace = check_trace(p, audit)
    guard = check_guardrails(p, cat)
    gates = evaluate_gates(p, cat, {"audit": audit, "trace": trace, "spec": spec, "guard": guard})
    diagnosis = diagnose(p, cat)
    harness = diagnose_harness(p, cat)
    metrics = compute_metrics(p, audit, cat, guard)
    risks = predict_risks(p, metrics)
    vendors = check_vendors(p)
    skills = assess_skills(p, cat)
    release = release_decision(p, {"audit": audit, "trace": trace, "gates": gates, "guard": guard, "vendors": vendors})
    pmo = analyze_pmo(p, {"audit": audit, "guard": guard, "metrics": metrics, "risks": risks, "vendors": vendors,
                          "skills": skills, "release": release, "spec": spec})
    source = objs(get(p, "sourceFindings"))
    imported = [{**f, "status": "候補（AI）"} for f in objs(get(p, "aiFindings"))]
    parts = [audit, spec, trace, guard, gates, diagnosis, harness, metrics, risks, vendors, skills, release, pmo]
    everything = sort_findings([f for r in parts for f in r["findings"]] + source + imported)
    st = either(get(p, "findingStatus"), {})

    def with_key(f: Dict) -> Dict:
        k = finding_key(f)
        s = either(get(st, k), {})
        return {**f, "key": k, "progress": either(get(s, "status"), "未対応"),
                "assignee": either(get(s, "assignee"), ""), "due": either(get(s, "due"), ""),
                "note": either(get(s, "note"), "")}

    keyed = [with_key(f) for f in everything]
    # 却下・解消で外せるのは指摘候補だけ。確定した所見は入力が直ったときに消える。AIの所見は人が採用するまで数えない
    def is_active(f: Dict) -> bool:
        status = get(f, "status")
        if status == "候補（AI）":
            return bool(f["progress"] == "採用")
        dropped = f["progress"] in ("却下", "解消")
        return not (dropped and isinstance(status, str) and status.startswith("候補"))

    active = [f for f in keyed if is_active(f)]
    knowledge = match_knowledge(active, [*cat["knowledge"], *extra_cases])
    return {"audit": audit, "spec": spec, "trace": trace, "guard": guard, "gates": gates, "diagnosis": diagnosis,
            "harness": harness, "metrics": metrics, "risks": risks, "vendors": vendors, "skills": skills,
            "release": release, "pmo": pmo, "knowledge": knowledge, "findings": keyed, "active": active,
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
            "late": sum(1 for r in rows if gt(r["delayDays"], 0)),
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
