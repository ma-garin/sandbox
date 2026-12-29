"""所見データ JSON と報告書 Markdown を作る。"""

from __future__ import annotations

import re
from collections.abc import Iterable
from datetime import datetime
from typing import Any

from common import findings
from common.handoff import input_hash
from common.usage import PRICE_ENV, table_rows

from .case import Case
from .redact import mask_data, one_line
from .settings import Settings
from .workflow import Outcome, prompt_hash

Dict = dict[str, Any]
EDITION = "adk"
_FIXED = ("schema", "generatedBy", "generatedAt", "status", "prompt", "runId")
_FINDING_KEYS = ("feature", "ruleId", "severity", "title", "target", "evidence", "action", "owner", "section",
                 "question", "refs", "interpretation", "cause", "source")
_STATE = {"ng": "不成立", "unknown": "確認できていない"}


def _basis(finding: Dict) -> str:
    """所見の根拠の欄。取り込む側はこの欄だけを表示するため、AIの解釈と仮説も印を付けて含める。"""
    return (f"判定処理の根拠: {finding['evidence']}／AIの解釈: {finding['interpretation']}"
            f"／AIが考えた原因（仮説）: {finding['cause']}")


def findings_document(case: Case, outcome: Outcome, settings: Settings, now: datetime, run_id: str = "",
                      report: str | None = None) -> Dict:
    """所見データ（aidd-findings/2）。伏せ字を済ませて返す。"""
    checked = outcome.checked
    usage = outcome.log.ledger.to_dict() if outcome.log.ledger.rows else None
    document: Dict = findings.build(
        project_id=case.id, generated_by=EDITION, generated_at=now.isoformat(timespec="seconds"), status=outcome.status,
        reason=outcome.message, candidate_version=case.info.get("candidateVersion"), as_of=case.info.get("asOf"),
        input_hash=input_hash(case.project), prompt_hash=prompt_hash(case), model_requested=settings.model,
        models_actual=outcome.log.ledger.actual_models,
        findings=[{**{k: f[k] for k in _FINDING_KEYS}, "evidence": _basis(f)} for f in checked.findings],
        brief=checked.brief, excluded=len(checked.excluded), warnings=checked.warnings,
        failures=[{"agent": a["name"], "reason": a["reason"]} for a in outcome.agents if not a["ok"]],
        usage=usage, run_id=run_id, report=report, recommendation=case.result["release"]["recommendation"])
    masked: Dict = mask_data({**document, "excludedItems": checked.excluded})
    # 決めた語とハッシュは、伏せる語と重なっても変えない。変えると取り込む側が読めない
    return {**masked, **{k: document[k] for k in _FIXED}, "target": {**masked["target"], "inputHash": document["target"]["inputHash"]}}


# 行頭にあると見出し・引用・箇条書き・区切り線になる記号
_BLOCK = re.compile(r"^(?:#|>|[-+](?=\s|[-+])|~~~|=+$|\d+[.)](?=\s))")


def escape(value: Any) -> str:
    """1行の文にし、見出し・表・画像・HTMLとして解釈される記号を無効にする。"""
    text = one_line(value).replace("\\", "\\\\").replace("&", "&amp;").replace("<", "&lt;")
    for mark in ("|", "*", "`"):
        text = text.replace(mark, "\\" + mark)
    text = text.replace("](", "]\\(")
    return _BLOCK.sub(lambda m: m[0][:-1] + "\\" + m[0][-1], text)


def _table(head: list[str], rows: Iterable[Iterable[Any]]) -> list[str]:
    body = [f"| {' | '.join(escape(c) or '—' for c in row)} |" for row in rows]
    return [f"| {' | '.join(head)} |", f"|{'---|' * len(head)}", *body, ""] if body else ["なし", ""]


def _bullets(items: Iterable[str]) -> list[str]:
    lines = [f"- {i}" for i in items]
    return [*(lines or ["なし"]), ""]


def _judgement(case: Case) -> list[str]:
    r = case.result
    audit, release, counts = r["audit"], r["release"], r["counts"]
    s = audit["summary"]
    rate = "不明" if s["sufficiency"] is None else f"{s['sufficiency']}%"
    reported = "不明" if s["reportedRate"] is None else f"{s['reportedRate']}%（{s['reportedPass']}/{s['submitted']}件）"
    adopted = len(r["active"]) - len(case.findings)
    levels = "、".join(f"{k} {v}" for k, v in r["risks"]["levels"].items())
    return [
        "## 1. 判定処理の勧告", "", "プログラムが計算・照合した値。AIは関与していない。", "",
        f"**{escape(release['recommendation'])}**", "",
        *_table(["項目", "値"], [
            ["試験結果の受入", audit["verdict"] + (f"（{'、'.join(audit['reasons'])}）" if audit["reasons"] else "")],
            ["必須試験の充足率", f"{rate}（{s['valid']}/{s['needed']}件）"],
            ["提出された報告の合格率", reported],
            ["所見の件数", "、".join(f"{k} {v}" for k, v in counts.items())
             + (f"（採用済みのAI所見{adopted}件を含む）" if adopted else "")],
            ["導入診断", f"{r['diagnosis']['fit']}（{r['diagnosis']['fitReason']}）"],
            ["リスク水準", levels],
        ]),
        "### 出荷条件のうち成立していないもの", "",
        *_table(["条件", "状態", "根拠", "担当"], [
            [c["label"], _STATE[c["state"]], c["evidence"], c["owner"]]
            for c in release["checklist"] if c["state"] in _STATE]),
        "### 決裁が必要な事項（判定処理）", "",
        *_table(["事項", "決裁者", "推奨", "期限", "決めない場合"], [
            [d["title"], d["decider"], d["recommend"], d["due"], d["ifUndecided"]] for d in r["pmo"]["decisions"]]),
    ]


def _thresholds(case: Case) -> list[str]:
    rows = case.result["thresholds"]["changed"]
    return ["### 既定値から変えたしきい値", "", *_table(
        ["しきい値", "既定値", "判定に使った値", "変更者", "変更日", "理由", "扱い"],
        [[x["label"], f"{x['base']}{x['unit']}", f"{x['value']}{x['unit']}", x["by"], x["at"], x["reason"],
          "変更した値で判定" if x["accepted"] else f"既定値で判定（{x['why']}）"] for x in rows])] if rows else []


def _refs(refs: list[str]) -> str:
    return "、".join(f"`{one_line(r).replace('`', '')}`" for r in refs)


def _ai_summary(outcome: Outcome) -> list[str]:
    brief = outcome.checked.brief
    lines = ["## 2. AIの要約", "", f"**{escape(outcome.message)}**", ""]
    if outcome.agents:
        lines += _table(["担当", "結果", "内容"],
                        [[a["name"], "完了" if a["ok"] else "失敗", a["reason"]] for a in outcome.agents])
    if outcome.status in ("no-ai", "aborted", "failed"):
        return [*lines, "この報告書は判定処理の結果だけで作成した。", ""]
    lines += ["AIが書いた文であり、判定ではない。", "",
              f"> AIの要約: {escape(brief['headline']) or '得られなかった。'}", ""]
    lines += ["### 決裁者に求める判断（AIの提案）", ""]
    if not brief["decisions"]:
        return [*lines, "なし", ""]
    for i, d in enumerate(brief["decisions"], 1):
        lines += [f"{i}. **{escape(d['title'])}**", f"   - 決裁者: {escape(d['decider'])}",
                  f"   - 選択肢: {'／'.join(escape(o) for o in d['options']) or '—'}", f"   - 推奨: {escape(d['recommend'])}",
                  f"   - 決めない場合: {escape(d['ifUndecided'])}", f"   - 根拠: {_refs(d['refs'])}"]
    return [*lines, ""]


def _ai_findings(outcome: Outcome) -> list[str]:
    lines = ["## 3. AIの所見（候補）", ""]
    if not outcome.checked.findings:
        return [*lines, "なし", ""]
    lines += ["解釈・原因・対策はAIの案。重大度と根拠は判定処理の所見から転記した。人が採否を決めるまで件数に入れない。", ""]
    for f in outcome.checked.findings:
        lines += [f"### {f['ruleId']} [{f['severity']}] {escape(f['title'])}", "",
                  f"- 対象: {escape(f['target'])}（{f['source']}）", f"- 根拠（判定処理）: {escape(f['evidence'])}",
                  f"- 解釈（AI）: {escape(f['interpretation'])}", f"- 原因の仮説（AI）: {escape(f['cause'])}",
                  f"- 対策案（AI）: {escape(f['action'])}", f"- 担当: {escape(f['owner'])}",
                  f"- 確認する質問（AI）: {escape(f['question'])}", f"- 照合先: {_refs(f['refs'])}", ""]
    return lines


def _unknowns(case: Case, outcome: Outcome) -> list[str]:
    r = case.result
    items = [f"関門 {g['id']} {escape(g['name'])}: {escape(c['label'])}（未確認）"
             for g in r["gates"]["gates"] for c in g["conditions"] if c["state"] == "unknown"]
    items += [f"{escape(f['title'])}: {escape(f['evidence'])}" for f in case.findings if f.get("status") == "不明"]
    items += [f"{x['label']}の一覧: {escape(x['evidence'])}" for x in r["registers"]["rows"] if x["state"] == "未確認"]
    if r["audit"]["unread"]["open"]:
        items += [f"拒否の条件か読み取れなかった文 {r['audit']['unread']['open']}件。ブラウザ版の要求仕様レビューで選ぶ"]
    lines = ["## 5. 確認できていない事項", "", "### 判定処理で不明のもの", "", *_bullets(items)]
    if outcome.checked.brief["unknowns"]:
        lines += ["### AIが挙げたもの", "", *_bullets(f"AI: {escape(u)}" for u in outcome.checked.brief["unknowns"])]
    return lines


def _checks(outcome: Outcome) -> list[str]:
    checked = outcome.checked
    lines = ["## 6. AIの出力の照合", ""]
    if not outcome.agents:
        return [*lines, "照合できるAIの出力はない。", "", *_usage(outcome)]
    lines += [f"- 根拠を照合できず除外した件数: {len(checked.excluded)}件", f"- 警告: {len(checked.warnings)}件",
              f"- AIの呼出し {outcome.log.llm_calls}回、道具の呼出し {len(outcome.log.tool_calls)}回、"
              f"トークン {outcome.log.tokens}", ""]
    if checked.excluded:
        lines += _table(["担当", "除外したもの（AIの記述）", "理由"], [[e["source"], e["title"], e["reason"]] for e in checked.excluded])
    if checked.warnings:
        lines += ["警告の内容:", "", *_bullets(escape(w) for w in checked.warnings)]
    return [*lines, *_usage(outcome)]


def _usage(outcome: Outcome) -> list[str]:
    """費用とトークンの内訳。中断したときも出す。"""
    if not outcome.log.ledger.rows:
        return []
    usage = outcome.log.ledger.to_dict()
    lines = ["### 費用とトークンの内訳", "", *_table(["担当", "呼出し", "入力", "出力", "金額"], table_rows(usage))]
    if usage["total"]["cost"] is None:
        lines += [f"金額が不明なのは、使ったモデルの単価の設定がないため（{PRICE_ENV}）。", ""]
    return lines


def report_markdown(case: Case, outcome: Outcome, model: str, now: datetime) -> str:
    """報告書を作る。"""
    head = ["重大度", "規則", "対象", "所見", "根拠", "対応", "担当"]

    def rows(*severities: str) -> list[list[Any]]:
        return [[f["severity"], f["ruleId"], f["target"], f["title"], f["evidence"], f["action"], f["owner"]]
                for f in case.findings if f["severity"] in severities]

    used = "使用していない" if outcome.status == "no-ai" else model
    lines = [
        f"# 品質保証報告書: {escape(case.name)}", "",
        *_table(["案件ID", "対象版", "基準日", "納期", "作成日時", "AIモデル"], [
            [case.id, case.info.get("candidateVersion"), case.info.get("asOf"), case.info.get("dueDate"),
             now.strftime("%Y-%m-%d %H:%M"), used]]),
        *_judgement(case), *_thresholds(case), *_ai_summary(outcome), *_ai_findings(outcome),
        "## 4. 判定処理の所見", "", "### Critical・High", "", *_table(head, rows("Critical", "High")),
        "### Medium・Low", "", *_table(head, rows("Medium", "Low")),
        *_unknowns(case, outcome), *_checks(outcome),
        "---", "", f"判定処理の値（再掲）: {escape(case.verdict_line())}", "",
        "この報告書は勧告であり、承認ではない。受入と出荷は決裁者が決め、理由とともに記録する。", "",
    ]
    return "\n".join(lines)
