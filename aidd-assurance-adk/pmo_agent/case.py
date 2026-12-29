"""案件データを判定し、AIに渡す範囲を切り出す。

AIに渡すのは判定結果・要求本文・同梱の事例だけにする。AIの実行記録や人員の一覧などの元データは渡さない。
"""

from __future__ import annotations

import re
from collections.abc import Iterable
from dataclasses import dataclass
from typing import Any

from assurance import analyze, load_catalog
from common.masking import Term, excluded_terms

from .redact import has_secret, mask_data, mask_text, one_line

Dict = dict[str, Any]
AI_STATUS = "候補（AI）"
CHIEF = "統括PMO"
MIN_QUOTE = 6  # これより短い引用は、ほかの文にも出る一般の語なので伏せない
_FINDING_FIELDS = ("key", "severity", "title", "target", "evidence", "action", "owner", "status", "feature")


@dataclass(frozen=True)
class Area:
    """専門エージェントの担当範囲。"""

    id: str
    name: str
    features: tuple[str, ...]
    diagnosis: str
    mission: str
    reads_requirements: bool = False
    targets: tuple[str, ...] = ()


AREAS = (
    Area("schedule", "計画・進捗管理", ("リスク予測", "スキルマネジメント", "PMOエージェント"), "F",
         "納期、受入の速度、審査能力、体制、課題の停滞を見る。投入量と審査能力の差が納期へどう及ぶかを読み取る。"),
    Area("assurance", "第三者品質保証",
         ("テスト監査", "要求レビュー", "設計レビュー", "品質ゲート", "リリース判定支援", "ソース走査"), "BCD",
         "試験結果の充足、期待値の独立性、要求から試験までの追跡、要求本文のあいまいさを見る。"
         "提出された合格報告のうち、受入の根拠にできない部分を読み取る。", reads_requirements=True),
    Area("control", "AI利用統制", ("ガードレール管理", "ハーネス診断", "協力会社管理"), "AE",
         "承認範囲を外れたAI利用、禁止操作の遮断、協力会社の申告と実績の食い違いを見る。"
         "偶発か、統制の仕組みの欠落かを読み取る。"),
    Area("cost", "原価・投資評価", ("メトリクス管理",), "G",
         "受入1件当たりの原価、AI関連費、予算、投資の回収を見る。工数の減少が費用の改善につながっているかを読み取る。",
         targets=("budget",)),
)


def _pick(row: Any, *keys: str) -> Dict:
    return {k: row.get(k) for k in keys} if isinstance(row, dict) else {}


def _in_area(finding: Dict, area: Area) -> bool:
    if finding.get("feature") == "プロジェクト診断":
        rule = str(finding.get("ruleId", ""))
        return rule[3:4] in area.diagnosis
    return finding.get("feature") in area.features or finding.get("target") in area.targets


_ID_FIELDS = {
    "requirements": ("要求", "id"), "requiredTests": ("必須試験", "testId"), "testResults": ("試験結果", "testId"),
    "designs": ("設計", "id"), "changes": ("変更", "id"), "defects": ("不具合", "id"), "aiRuns": ("AIの実行記録", "id"),
    "vendors": ("協力会社", "id"), "risks": ("リスク", "id"), "issues": ("課題", "id"),
}


def secret_targets(project: Dict) -> list[str]:
    """認証情報らしい文字列のある、案件ID以外の番号の場所。値は含めない。"""
    return [f"{key} {n}行目の {field}（{label}の番号）"
            for key, (label, field) in _ID_FIELDS.items()
            for n, row in enumerate(project.get(key) or [], 1)
            if isinstance(row, dict) and mask_text(str(row.get(field) or "")) != str(row.get(field) or "")]


def secret_id_note(project: Dict) -> str | None:
    """案件IDに認証情報らしい文字列があれば、直す場所と直し方の文を返す。値そのものは含めない。"""
    info = project.get("project")
    value = str((info.get("id") if isinstance(info, dict) else "") or "")
    if mask_text(value) == value:
        return None
    kind = "認証情報らしい文字列" if has_secret(value) else "伏せる語に指定した文字列"
    lines = [
        f"案件IDに{kind}があるため、実行前に止めた。AIへの送信も、報告書の出力もしていない。",
        f"直す項目: 案件データの project.id（案件ID）。伏せた後の値: {one_line(value)}",
        "直し方: ［伏せ字］の部分を除き、PJ-001 のような番号だけにする。"
        "このまま実行すると所見データの案件IDが変わり、ブラウザ版に取り込めない。",
        *(["本物の鍵なら、発行元で無効にして作り直す。"] if has_secret(value) else []),
    ]
    if others := secret_targets(project):
        lines.append(f"ほかに直すとよい項目: {'、'.join(others[:5])}{f'、ほか{len(others) - 5}か所' if len(others) > 5 else ''}")
    return "\n".join(lines)


def _send_terms(project: Dict, items: tuple[str, ...], roles: Iterable[str], findings: list[Dict]) -> tuple[str, ...]:
    """送信だけで伏せる語。要求本文を送らないときは、文の一部と、所見が引用した部分も含める。"""
    terms: tuple[str, ...] = excluded_terms(project, items, keep=roles)
    if "要求本文" not in items:
        return terms
    texts = [str(r.get("text") or "") for r in project.get("requirements") or [] if isinstance(r, dict)]
    parts = {s.strip() for t in texts for s in re.split(r"[。\n]", t)}
    parts |= {q for f in findings for q in re.findall(r"「([^」]+)」", str(f.get("evidence"))) if any(q in t for t in texts)}
    return (*terms, *(Term(p) for p in sorted(parts, key=len, reverse=True) if len(p) >= MIN_QUOTE))


class Case:
    """1案件の判定結果と、AIに渡すための切り出し。"""

    def __init__(self, project: Dict, catalog: Dict | None = None, exclude: Iterable[str] = ()) -> None:
        self.project = project
        self.catalog = catalog if catalog is not None else load_catalog()
        self.result: Dict = analyze(project, self.catalog)
        info = project.get("project")
        self.info: Dict = info if isinstance(info, dict) else {}
        # AIの過去の所見は根拠にしない。却下・解消した候補も除く
        self.findings: list[Dict] = [f for f in self.result["active"] if f.get("status") != AI_STATUS]
        self.roles: tuple[str, ...] = tuple(dict.fromkeys(
            [r["name"] for r in self.catalog["roles"]] + [g["decider"] for g in self.catalog["gates"]]))
        self.send_terms = _send_terms(project, tuple(exclude), self.roles, self.findings)
        rows = list(reversed(self.findings))
        # 送らない項目を伏せた key でも引けるようにする。AIにはその形で見えている
        self._by_key = {**{self._masked(self.ref(f)): f for f in rows}, **{self.ref(f): f for f in rows}}

    @property
    def id(self) -> str:
        return str(self.info.get("id") or "")

    @property
    def name(self) -> str:
        return str(self.info.get("name") or "")

    def resolve(self, ref: str) -> Dict | None:
        """AIが示した key に対応する所見を返す。実在しなければ None。伏せ字後の key で照合する。"""
        return self._by_key.get(one_line(ref))

    def verdict_line(self) -> str:
        """判定処理の値の1行。AIの文の後ろに必ず示す。"""
        s = self.result["audit"]["summary"]
        return f"{self.result['release']['recommendation']}、必須試験の充足 {s['valid']}/{s['needed']}件"

    @staticmethod
    def ref(finding: Dict) -> str:
        """出力に使う key。認証情報は伏せる。"""
        return one_line(finding["key"])

    # ---- AIに渡す内容。どれも伏せ字にした複製を返す ----

    def judgement(self) -> Dict:
        """全担当に共通の判定値。"""
        r = self.result
        release, audit = r["release"], r["audit"]
        return self._masked({
            "project": _pick(self.info, "id", "name", "phase", "asOf", "dueDate", "impact", "candidateVersion"),
            "recommendation": release["recommendation"],
            "acceptance": {"verdict": audit["verdict"], "reasons": audit["reasons"]},
            "requiredTests": _pick(audit["summary"], "needed", "valid", "missing", "sufficiency", "submitted",
                                   "reportedPass", "reportedRate"),
            "severityCounts": r["counts"],
            "openConditions": release["next"],
            "riskLevels": r["risks"]["levels"],
            "fit": _pick(r["diagnosis"], "fit", "fitReason"),
        })

    def area_findings(self, area: Area | None, severity: str = "") -> list[Dict]:
        """担当範囲の所見。area が None なら全件。"""
        rows = self.findings if area is None else [f for f in self.findings if self._belongs(f, area)]
        return [self._masked(_pick(f, *_FINDING_FIELDS)) for f in rows if not severity or f["severity"] == severity]

    def details(self, area: Area) -> Dict:
        """担当範囲の数値と状態。"""
        r = self.result
        by_area = {
            "schedule": lambda: {
                "schedule": r["risks"]["schedule"], "capacity": r["risks"]["capacity"], "signals": r["risks"]["signals"],
                "reviewQueue": _pick(r["metrics"]["queue"], "opening", "inflow", "judged", "cancelled", "closing"),
                "roles": [_pick(x, "role", "name", "requiredLevel", "needHours", "hours", "state")
                          for x in r["skills"]["roles"]],
                "pmoFacts": r["pmo"]["facts"], "decisions": r["pmo"]["decisions"],
            },
            "assurance": lambda: {
                "acceptance": r["audit"]["summary"], "independence": r["audit"]["independence"],
                "mutation": r["audit"]["mutation"], "requirementReview": _pick(r["spec"], "total", "flagged", "open"),
                "designReview": {**_pick(r["spec"]["designs"], "total", "read"),
                                 "findings": len(r["spec"]["designs"]["findings"])},
                "reworkBySetting": r["risks"]["bySetting"],
                "trace": [_pick(x, "reqId", "critical", "passed", "needed", "gaps") for x in r["trace"]["rows"]],
                "gates": [{**_pick(g, "id", "name", "decider", "result"),
                           "open": [_pick(c, "id", "label", "state", "evidence") for c in g["conditions"]
                                    if c["state"] in ("ng", "unknown")]} for g in r["gates"]["gates"]],
            },
            "control": lambda: {
                "controls": [_pick(x, "id", "name", "state") for x in r["guard"]["areas"]],
                "controlTest": r["guard"]["controlTest"],
                "harness": [_pick(x, "id", "name", "state") for x in r["harness"]["items"]],
                "vendors": [_pick(x, "id", "name", "declaredAi", "runs", "tools", "contract", "verdict")
                            for x in r["vendors"]["vendors"]],
            },
            "cost": lambda: {
                "cards": r["metrics"]["cards"], "before": r["metrics"]["before"], "after": r["metrics"]["after"],
                "roi": r["metrics"]["roi"], "breakeven": r["metrics"]["breakeven"], "budget": r["risks"]["budget"],
                "riskRegister": [_pick(x, "id", "title", "probability", "mitigation", "avoidable", "advice")
                                 for x in r["risks"]["register"]],
            },
        }
        return self._masked(by_area[area.id]())

    def requirements(self) -> list[Dict]:
        """要求本文。"""
        rows = self.project.get("requirements")
        return [self._masked(_pick(x, "id", "text", "version", "approvedBy", "critical"))
                for x in (rows if isinstance(rows, list) else []) if isinstance(x, dict)]

    def knowledge(self, area: Area | None) -> list[Dict]:
        """担当範囲の所見に当てはまる同梱の事例。"""
        rules = {f.get("ruleId") for f in self.findings if area is None or self._belongs(f, area)}
        return [self._masked(_pick(k, "id", "title", "cause", "measure", "matchedRules"))
                for k in self.result["knowledge"] if rules & set(k["matchedRules"])]

    def _belongs(self, finding: Dict, area: Area) -> bool:
        if any(_in_area(finding, a) for a in AREAS):
            return _in_area(finding, area)
        return area.id == "assurance"  # 担当の決まっていない所見を落とさない

    def _masked[T](self, data: T) -> T:
        masked: T = mask_data(data, self.send_terms)
        return masked
