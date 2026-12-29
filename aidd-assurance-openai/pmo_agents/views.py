"""担当ごとに渡すデータ。判定結果と要求本文だけから作る。

案件名・顧客名・氏名・AI実行記録の本文は含めない。
"""

from __future__ import annotations

from collections.abc import Iterable
from dataclasses import dataclass
from typing import Any, Literal

from .redact import redact, redact_deep, unique

Data = dict[str, Any]
Area = Literal["plan", "quality", "control", "cost", "lead"]
Severity = Literal["すべて", "Critical", "High", "Medium", "Low"]

SEVERITIES: tuple[Severity, ...] = ("Critical", "High", "Medium", "Low")
_TEXT_KEYS = ("feature", "ruleId", "title", "target", "evidence", "action", "owner", "status")

MAX_ROWS = 80
MAX_TEXT = 600

# 所見の機能名から担当を決める。費用に関する規則だけは規則番号で原価担当へ回す
_FEATURE_AREA: dict[str, Area] = {
    "PMOエージェント": "plan", "リスク予測": "plan", "スキルマネジメント": "plan", "メトリクス管理": "plan",
    "プロジェクト診断": "plan",
    "ガードレール管理": "control", "ハーネス診断": "control", "協力会社管理": "control",
}
_COST_RULES = {"ME-03", "ME-05", "ME-06", "ME-07", "ME-08", "RP-04", "RP-05", "DG-G04", "DG-G08"}
_COST_CARDS = {"M04", "M05", "M07", "M08"}


def area_of(finding: Data) -> Area:
    if finding.get("ruleId") in _COST_RULES:
        return "cost"
    return _FEATURE_AREA.get(str(finding.get("feature", "")), "quality")


def is_ai_finding(finding: Data) -> bool:
    return finding.get("feature") == "AI所見" or finding.get("status") == "候補（AI）"


def judged_findings(analysis: Data) -> list[Data]:
    """判定処理が出した所見。取り込み済みのAI所見と、人が却下・解消した所見は除く。

    外部から取り込んだソース走査の行は形が崩れていることがあるため、重大度と文字の項目をそろえる。
    """
    return [
        {**f, **{k: "" if f.get(k) is None else str(f[k]) for k in _TEXT_KEYS}}
        for f in analysis["findings"]
        if not is_ai_finding(f) and not f.get("settled") and f.get("severity") in SEVERITIES
    ]


def masked_findings(analysis: Data, secrets: tuple[str, ...] = ()) -> list[Data]:
    """伏せ字後の所見。key も伏せる。送信・照合・出力のすべてでこの key を使う。"""
    names: dict[str, str] = {}
    used: set[str] = set()
    out: list[Data] = []
    for f in judged_findings(analysis):
        raw = f["key"]
        if raw not in names:
            names[raw] = unique(redact(raw, secrets), used)
            used.add(names[raw])
        out.append({**redact_deep(f, secrets), "key": names[raw]})
    return out


def _pick(row: Data, *keys: str) -> Data:
    return {k: row.get(k) for k in keys}


def _pick_all(rows: Iterable[Data], *keys: str) -> list[Data]:
    return [_pick(r, *keys) for r in rows]


def _clip(value: Any) -> Any:
    if isinstance(value, str) and len(value) > MAX_TEXT:
        return f"{value[:MAX_TEXT]}…（以下省略）"
    if isinstance(value, dict):
        return {k: _clip(v) for k, v in value.items()}
    if isinstance(value, list):
        return [_clip(v) for v in value]
    return value


def _is_cost_card(card: Data) -> bool:
    return card.get("id") in _COST_CARDS


def _judgement(a: Data, area: Area) -> Data:
    release, audit, risks, metrics = a["release"], a["audit"], a["risks"], a["metrics"]
    cards = metrics["cards"]
    keys = ("id", "name", "value", "unit", "detail", "state")
    base: Data = {
        "勧告": release["recommendation"], "試験結果の判定": audit["verdict"],
        "必須試験": _pick(audit["summary"], "needed", "valid", "missing", "sufficiency"),
    }
    if area == "plan":
        return {**base, "状況": a["pmo"]["facts"], "リスク水準": risks["levels"], "日程": risks["schedule"],
                "審査能力": risks["capacity"], "指標": _pick_all((c for c in cards if not _is_cost_card(c)), *keys),
                "体制": _pick_all(a["skills"]["roles"], "name", "state", "needHours", "hours"),
                "着手診断": _pick(a["diagnosis"], "level", "score", "fit", "fitReason"),
                "決裁事項の候補": a["pmo"]["decisions"]}
    if area == "quality":
        return {**base, "判定理由": audit["reasons"], "提出の内訳": audit["summary"]["breakdown"],
                "期待値の独立性": audit["independence"], "誤りの検出力": audit["mutation"],
                "要求レビュー": _pick(a["spec"], "total", "flagged", "open", "openMajor"),
                "設計の点検": {**_pick(a["spec"]["designs"], "total", "read"), "findings": len(a["spec"]["designs"]["findings"])},
                "生成の設定ごとの手戻り": risks["bySetting"],
                "追跡": {**_pick(a["trace"], "coverage", "complete"),
                         "不足のある要求": [_pick(r, "reqId", "gaps") for r in a["trace"]["rows"] if r["gaps"]]},
                "関門": _pick_all(a["gates"]["gates"], "id", "name", "decider", "result", "ng", "unknown"),
                "出荷条件": release["checklist"]}
    if area == "control":
        return {**base, "統制領域": _pick_all(a["guard"]["areas"], "id", "name", "state", "testedAt"),
                "変更ごとの実行量": a["guard"].get("usage"), "遮断試験": a["guard"].get("controlTest"),
                "ハーネス": {"判定": a["harness"]["verdict"],
                             "項目": _pick_all(a["harness"]["items"], "id", "name", "state")},
                "協力会社": _pick_all(a["vendors"]["vendors"], "id", "name", "verdict", "declaredAi", "runs")}
    if area == "cost":
        return {**base, "予算": risks["budget"], "費用のリスク水準": risks["levels"]["費用"],
                "指標": _pick_all((c for c in cards if _is_cost_card(c)), *keys),
                "投資対効果": metrics.get("roi"), "損益分岐": metrics.get("breakeven")}
    return {**base, "重大度別の所見件数": a["counts"], "状況": a["pmo"]["facts"], "リスク水準": risks["levels"],
            "出荷条件": release["checklist"], "決裁事項の候補": a["pmo"]["decisions"]}


@dataclass(frozen=True)
class View:
    """1担当が道具で読める内容。作成時に伏せ字を済ませる。"""

    area: Area
    judgement: Data
    findings: tuple[Data, ...]
    requirements: tuple[Data, ...]
    knowledge: tuple[Data, ...]


def list_findings(view: View, severity: Severity = "すべて") -> Data:
    rows = [f for f in view.findings if severity in ("すべて", f["severity"])]
    return {"total": len(rows), "omitted": max(0, len(rows) - MAX_ROWS), "findings": rows[:MAX_ROWS]}


def list_requirements(view: View, page: int = 1) -> Data:
    """要求の1ページ。全件が1回に収まるときは、ページの数を書かない。"""
    pages = requirement_pages(view) or ((),)
    rows = pages[page - 1] if 1 <= page <= len(pages) else ()
    more: Data = {"page": page, "pages": len(pages)} if len(pages) > 1 else {}
    return {"total": len(view.requirements), "omitted": len(view.requirements) - len(rows), **more, "requirements": list(rows)}


def requirement_pages(view: View) -> tuple[tuple[Data, ...], ...]:
    """要求を、1回に読む件数ごとに分ける。"""
    rows = view.requirements
    return tuple(rows[i:i + MAX_ROWS] for i in range(0, len(rows), MAX_ROWS))


def requirement_names(rows: Iterable[Data], start: int = 1) -> list[str]:
    """要求の番号。番号のない行は、何件目かで示す。"""
    return [str(r.get("id") or f"（番号なし、{n}件目）") for n, r in enumerate(rows, start)]


def build_view(project: Data, analysis: Data, area: Area, secrets: tuple[str, ...] = ()) -> View:
    def clean(value: Any) -> Any:
        return _clip(redact_deep(value, secrets))

    mine = [f for f in masked_findings(analysis, secrets) if area in ("lead", area_of(f))]
    rules = {f["ruleId"] for f in mine}
    findings = [
        # key は照合に使うため省略しない
        {**clean(_pick(f, "severity", "title", "target", "evidence", "action", "owner", "status")), "key": f["key"]}
        for f in mine
    ]
    requirements = [r for r in project.get("requirements") or [] if isinstance(r, dict)]
    return View(
        area=area,
        judgement=clean(_judgement(analysis, area)),
        findings=tuple(findings),
        requirements=tuple(clean(_pick_all(requirements, "id", "text", "critical")))
        if area in ("quality", "lead") else (),
        knowledge=tuple(clean([
            _pick(k, "id", "title", "cause", "measure", "targets") for k in analysis["knowledge"]
            if rules & set(k["matchedRules"])
        ])),
    )


def key_index(analysis: Data, secrets: tuple[str, ...] = ()) -> dict[str, Data]:
    """伏せ字後の key から、伏せ字後の所見を引く表。"""
    index: dict[str, Data] = {}
    for f in masked_findings(analysis, secrets):
        index.setdefault(f["key"], f)
    return index
