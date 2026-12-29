"""所見データ JSON と報告書 Markdown を作る。"""

from __future__ import annotations

import re
from collections import Counter
from collections.abc import Iterable
from datetime import datetime
from typing import Any

from common import findings as shared
from common.handoff import input_hash
from common.usage import screen_lines, table_rows

from .config import Settings
from .models import AiResult
from .redact import one_line, redact, redact_deep
from .team import EXPERTS, LEAD_NAME
from .verify import OVER_LIMIT, caution
from .views import SEVERITIES, Data, judged_findings, masked_findings

STATE = {"ok": "成立", "ng": "不成立", "unknown": "確認できていない", "na": "対象外"}


def text(value: Any, empty: str = "記載なし") -> str:
    """1行の文にする。見出し・表・リンク・画像・HTML として解釈される文字は無効にする。"""
    flat = re.sub(r"([\\`*\[\]<>|])", r"\\\1", one_line("" if value is None else str(value)))
    # 行頭に置かれたとき、見出し・箇条書き・区切り線にならないようにする
    return re.sub(r"^(?=#|[-+]\s|[-=~_]{3})", r"\\", flat) or empty


def code(value: Any) -> str:
    return "`" + one_line(str(value)).replace("`", "'") + "`"


def refs_text(refs: Iterable[str]) -> str:
    return "、".join(code(r) for r in refs)


def table(head: tuple[str, ...], rows: Iterable[Iterable[Any]]) -> list[str]:
    return [f"| {' | '.join(head)} |", f"|{'---|' * len(head)}",
            *(f"| {' | '.join(text(c) for c in row)} |" for row in rows), ""]


def shared_findings(project: Data, ai: AiResult, settings: Settings, now: datetime, *, recommendation: str = "",
                    secrets: tuple[str, ...] | None = None, run_id: str = "", report: str | None = None,
                    source_hash: str = "") -> dict[str, Any]:
    """2つのPython版で共通の所見データ（aidd-findings/2）。"""
    hidden = settings.secrets if secrets is None else secrets
    info = project["project"]
    brief = None
    if ai.used and ai.brief is not None:
        brief = {**ai.brief, "decisions": [
            {**d, "recommend": caution(d["warnings"]) + d["recommend"]} for d in ai.brief["decisions"]]}
    document = shared.build(
        project_id=info["id"], generated_by="openai", generated_at=now.isoformat(timespec="seconds"), status=ai.status,
        reason=ai.reason, recommendation=recommendation, candidate_version=info.get("candidateVersion"), as_of=info.get("asOf"),
        input_hash=source_hash or input_hash(project), prompt_hash=ai.prompt_hash, model_requested=settings.model,
        models_actual=ai.models, findings=ai.findings, brief=brief,
        excluded=[vars(x) for x in ai.exclusions], warnings=ai.warnings,
        failures=[{"agent": a.name, "reason": a.failure} for a in ai.agents if a.failure], usage=ai.usage,
        unread_requirements=ai.unread, run_id=run_id, report=report)
    cleaned: dict[str, Any] = redact_deep(document, hidden)
    return cleaned


def findings_json(project: Data, ai: AiResult, settings: Settings, now: datetime, **more: Any) -> dict[str, Any]:
    """従来の読み手も読める形（schema は aidd-findings/1）の所見データ。refs と案件IDも伏せ字後の値にする。"""
    return shared.compat(shared_findings(project, ai, settings, now, **more))


def _header(project: Data, ai: AiResult, settings: Settings, now: datetime) -> list[str]:
    p = project["project"]
    state = {"完了": f"実施（モデル {settings.model}）", "一部失敗": f"一部失敗（モデル {settings.model}）"}.get(
        ai.status, f"なし。{ai.reason}")
    return [
        f"# 品質保証・PMO報告書 {text(p['name'])}", "",
        *table(("項目", "内容"), (
            ("案件", p["id"]), ("候補版", p.get("candidateVersion")), ("基準日", p.get("asOf")),
            ("納期", p.get("dueDate")), ("作成日時", now.strftime("%Y-%m-%d %H:%M %Z").strip()), ("AIの分析", state))),
        "最終の決裁は人が行う。1章はプログラムの判定、2章と3章はAIが書いた文。", "",
    ]


def _judgement(a: Data) -> list[str]:
    s, release = a["audit"]["summary"], a["release"]
    rate = "不明" if s["sufficiency"] is None else f"{s['sufficiency']:g}%"
    reported = "不明" if s["reportedRate"] is None else f"{s['reportedRate']:g}%"
    lines = [
        "## 1. 判定処理の勧告", "",
        f"**{text(release['recommendation'])}**", "",
        *table(("判定", "値"), (
            ("試験結果の判定", a["audit"]["verdict"]),
            ("必須試験の充足", f"{s['valid']}/{s['needed']}件（充足率 {rate}）"),
            ("提出側が報告した合格率", reported),
            ("指摘の件数", "、".join(f"{k} {a['counts'][k]}件" for k in SEVERITIES)))),
    ]
    if a["audit"]["reasons"]:
        lines += ["試験結果の判定の理由:", "", *(f"- {text(r)}" for r in a["audit"]["reasons"]), ""]
    open_items = [c for c in release["checklist"] if c["state"] in ("ng", "unknown")]
    lines += ["### 出荷条件", ""]
    if open_items:
        lines += table(("条件", "状態", "根拠", "担当"),
                       ((c["label"], STATE[c["state"]], c["evidence"], c["owner"]) for c in open_items))
    else:
        lines += [f"{len(release['checklist'])}条件とも成立している。", ""]
    if a["pmo"]["decisions"]:
        lines += ["### 決裁が必要な事項", "", *table(
            ("決めること", "決裁者", "推奨", "期限", "決めない場合"),
            ((d["title"], d["decider"], d["recommend"], d["due"], d["ifUndecided"]) for d in a["pmo"]["decisions"]))]
    rows = judged_findings(a)
    for severity in ("Critical", "High"):
        mine = [f for f in rows if f["severity"] == severity]
        if mine:
            lines += [f"### {severity}の指摘 {len(mine)}件", "", *table(
                ("指摘", "対象", "根拠", "是正", "担当"),
                ((f["title"], f["target"], f["evidence"], f["action"], f["owner"]) for f in mine))]
    rest = Counter(f["severity"] for f in rows if f["severity"] in ("Medium", "Low"))
    if rest:
        lines += [f"Medium {rest['Medium']}件とLow {rest['Low']}件の内容は、ブラウザ版の指摘一覧で確認する。", ""]
    return lines


def _thresholds(a: Data) -> list[str]:
    rows = a["thresholds"]["changed"]
    return ["### 既定値から変えたしきい値", "", *table(
        ("しきい値", "既定値", "判定に使った値", "変更者", "変更日", "理由", "扱い"),
        ((x["label"], f"{x['base']}{x['unit']}", f"{x['value']}{x['unit']}", x["by"], x["at"], x["reason"],
          "変更した値で判定" if x["accepted"] else f"既定値で判定（{x['why']}）") for x in rows))] if rows else []


def _warn(item: dict[str, Any]) -> list[str]:
    return [f"- **警告**: {text(w)}" for w in item["warnings"]]


def _brief(a: Data, ai: AiResult) -> list[str]:
    lines = ["## 2. AIの要約", ""]
    if ai.brief is None:
        why = next((f"{LEAD_NAME}が失敗した（{x.failure}）" for x in ai.agents if x.name == LEAD_NAME and x.failure),
                   ai.reason or "AIの分析が完了していない")
        return [*lines, f"なし。{text(why)}。", ""]
    lines += [f"AI: {text(ai.brief['headline'])}", ""]
    for n, d in enumerate(ai.brief["decisions"], 1):
        lines += [
            f"### 決裁事項{n}（AI）: {text(d['title'])}", "",
            *_warn(d),
            f"- 決裁者: {text(d['decider'])}",
            f"- 選択肢（AI）: {'／'.join(text(o) for o in d['options']) or '記載なし'}",
            f"- 推奨（AI）: {text(d['recommend'])}",
            f"- 決めない場合（AI）: {text(d['ifUndecided'])}",
            f"- 根拠: {refs_text(d['refs'])}", "",
        ]
    if not ai.brief["decisions"]:
        lines += ["AIが挙げ、根拠を照合できた決裁事項はない。", ""]
    return lines


def _ai_findings(basis: dict[str, Data], ai: AiResult) -> list[str]:
    lines = ["## 3. AIの所見", ""]
    if not ai.used:
        return [*lines, f"なし。{text(ai.reason)}。", ""]
    if not ai.findings:
        return [*lines, "根拠を照合できた所見はない。", ""]
    lines += ["人が採用を決めるまで、1章の件数に含めない。根拠は判定処理の所見、解釈以下はAIの文。", ""]
    for f in ai.findings:
        lines += [f"### {f['ruleId']} {text(f['title'])}（{f['severity']}、{text(f['target'])}）", "", *_warn(f), "- 根拠:"]
        lines += [f"  - {code(r)} {text(basis[r]['title'])}: {text(basis[r]['evidence'])}" for r in f["refs"]]
        lines += [
            f"- 解釈（AI）: {text(f['interpretation'])}",
            f"- 原因の仮説（AI）: {text(f['cause'])}",
            f"- 対策案（AI）: {text(f['action'])}",
            f"- 担当: {text(f['owner'])}（分析: {f['agent']}）",
            *([f"- 確認する質問（AI）: {text(f['question'])}"] if f["question"].strip() else []), "",
        ]
    return lines


def _unknowns(a: Data, ai: AiResult) -> list[str]:
    judged = [f"出荷条件「{text(c['label'])}」: {text(c['evidence'])}" for c in a["release"]["checklist"]
              if c["state"] == "unknown"]
    judged += [f"{text(f['target'])}: {text(f['title'])}" for f in judged_findings(a) if f["status"] == "不明"]
    judged += [f"{text(x['area'])}: 入力がない" for x in a["pmo"]["facts"] if x["fact"] == "入力なし"]
    judged += [f"{x['label']}の一覧: {text(x['evidence'])}" for x in a["registers"]["rows"] if x["state"] == "未確認"]
    if a["audit"]["unread"]["open"]:
        judged += [f"拒否の条件か読み取れなかった文 {a['audit']['unread']['open']}件。ブラウザ版の要求仕様レビューで選ぶ"]
    lines = ["## 4. 確認できていない事項", "", "判定処理:", "", *(f"- {x}" for x in judged or ["なし"]), ""]
    if ai.brief is not None and ai.brief["unknowns"]:
        lines += ["AIが挙げたもの:", "", *(f"- AI: {text(u)}" for u in ai.brief["unknowns"]), ""]
    if ai.unread:
        lines += [f"AIが読んでいない要求 {len(ai.unread)}件: {'、'.join(text(u) for u in ai.unread)}", ""]
    return lines


def _run(ai: AiResult) -> list[str]:
    lines = ["## 5. AIの実行結果", ""]
    if ai.status == "キー未設定":
        return [*lines, f"{ai.reason}。この報告書は判定処理だけで作った。", ""]
    if not ai.used:
        lines += [f"{text(ai.reason)}。AIの分析を中断し、この報告書は判定処理だけで作った。", ""]
    if ai.agents:
        order = [e.name for e in EXPERTS] + [LEAD_NAME]
        by_name = {x.name: x for x in ai.agents}
        lines += table(("担当", "結果"), (
            (n, f"失敗: {by_name[n].failure}" if by_name[n].failure else "完了") if n in by_name else (n, "未実行")
            for n in order))
    if ai.usage:
        lines += table(("担当", "呼出し", "入力トークン", "出力トークン", "金額"), table_rows(ai.usage))
        lines += [f"- {text(line)}" for line in screen_lines(ai.usage) if line.startswith("金額が不明")]
        lines += [f"- 応答したモデル: {'、'.join(text(m) for m in ai.models) or '不明'}"]
    if ai.reused:
        lines += [f"- 前回の途中経過を使った担当: {'、'.join(text(r) for r in ai.reused)}"]
    lines += [f"- API呼出し: {ai.calls}回、使用トークン: {ai.tokens}"]
    if ai.used:
        lines += [f"- 根拠を照合できず除外した所見・決裁事項: {len([x for x in ai.exclusions if x.reason != OVER_LIMIT])}件"]
        lines += [f"  - {source}: {reason} {n}件" for (source, reason), n in
                  Counter((x.source, x.reason) for x in ai.exclusions).items()]
        lines += [f"- 判定処理との食い違い・修正: {len(ai.warnings)}件", *(f"  - {text(w)}" for w in ai.warnings)]
    return [*lines, ""]


def _again(a: Data) -> list[str]:
    s = a["audit"]["summary"]
    return ["## 6. 判定処理の値（再掲）", "",
            f"勧告は「{text(a['release']['recommendation'])}」、必須試験の充足は{s['valid']}/{s['needed']}件。"
            "AIの文がこれと違うときは、この値を正とする。", ""]


def report_markdown(project: Data, analysis: Data, ai: AiResult, settings: Settings, now: datetime,
                    hidden: tuple[str, ...] | None = None) -> str:
    secrets = settings.secrets if hidden is None else hidden
    basis = {f["key"]: f for f in masked_findings(analysis, secrets)}
    # 記号を無効にする前に伏せる。後からでは、記号の前で鍵が途切れて残る
    project, analysis = redact_deep(project, secrets), redact_deep(analysis, secrets)
    lines = [*_header(project, ai, settings, now), *_judgement(analysis), *_thresholds(analysis), *_brief(analysis, ai),
             *_ai_findings(basis, ai), *_unknowns(analysis, ai), *_run(ai), *_again(analysis)]
    return "\n".join(redact(line, secrets) for line in lines).rstrip() + "\n"
