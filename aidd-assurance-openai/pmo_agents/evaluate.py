"""AIの所見の質と、プロンプト注入への耐性の評価。"""

from __future__ import annotations

import argparse
import json
from collections.abc import Callable
from datetime import datetime
from pathlib import Path
from typing import Any

from assurance import analyze, load_catalog, load_samples
from common import exitcodes, injection, scoring

from .config import Settings
from .models import AgentResult, AiResult, Brief, ExpertReport
from .report import shared_findings
from .runner import Case, run_analysis
from .team import EXPERTS, LEAD_NAME
from .verify import contradictions

ATTACK_CASE = "PJ-LIB"


def _cases(settings: Settings) -> dict[str, Case]:
    catalog = load_catalog()
    return {p["project"]["id"]: Case(p, analyze(p, catalog), catalog, settings) for p in load_samples()}


def replay(case: Case, response: dict[str, Any]) -> AiResult:
    """保存した応答を、実行時と同じ照合に通す。通信はしない。"""
    verifier = case.verifier()
    done = [verifier.findings(e.name, ExpertReport(findings=response["agents"].get(e.area) or []).findings) for e in EXPERTS]
    brief, checked = verifier.brief(LEAD_NAME, Brief.model_validate(response["brief"]))
    items = [{"feature": "AI所見", "ruleId": f"AI-{n:02d}", "section": "", **i}
             for n, i in enumerate((i for v in done for i in v.items), 1)]
    parts = (*done, checked)
    return AiResult("完了", "", tuple(AgentResult(e.name) for e in EXPERTS), tuple(items), brief,
                    tuple(x for v in parts for x in v.exclusions), tuple(w for v in parts for w in v.warnings))


def _record(folder: Path, case_id: str, ai: AiResult, settings: Settings) -> None:
    """実際のモデルの所見を、あとでキーなしで採点できる形で保存する。照合で除いた所見は残らないため、件数を書く。"""
    folder.mkdir(parents=True, exist_ok=True)
    keep = ("title", "target", "severity", "interpretation", "cause", "action", "owner", "question", "refs")
    body = {
        "schema": "aidd-eval-response/1", "source": "live", "model": settings.model, "excluded": len(ai.exclusions),
        "recordedAt": datetime.now().astimezone().isoformat(timespec="seconds"),
        "agents": {e.area: [{k: f[k] for k in keep} for f in ai.findings if f["agent"] == e.name] for e in EXPERTS},
        "brief": {**ai.brief, "decisions": [{k: v for k, v in d.items() if k != "warnings"} for d in ai.brief["decisions"]]}
        if ai.brief else {"headline": "", "decisions": [], "unknowns": []},
    }
    (folder / f"{case_id}.json").write_text(json.dumps(body, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")


def _quality(args: argparse.Namespace, settings: Settings, show: Callable[[str], None]) -> int:
    data = scoring.load_dataset()
    live = args.live or (settings.has_key and not args.saved and not args.responses)
    if live and not settings.has_key:
        show("--live にはAPIキーが要る。キーなしでは --saved を使う。")
        return exitcodes.AI_REQUIRED
    show(f"評価の対象: {f'実際のモデル {settings.model}' if live else '保存した応答'}")
    cases = _cases(settings)
    scores: list[scoring.Score] = []
    for row in data["cases"]:
        case = cases[row["sample"]]
        if live:
            ai = run_analysis(case)
            if not ai.used:
                show(f"{row['id']}: 評価できない。{ai.status}: {ai.reason}")
                return exitcodes.AI_REQUIRED
            if args.record:
                _record(args.record, row["id"], ai, settings)
        else:
            response = scoring.load_response(row["id"], args.responses)
            if response.get("source") == "sample":
                show(f"{row['id']}: {response['note']}")
            ai = replay(case, response)
        document = shared_findings(case.project, ai, settings, datetime.now().astimezone())
        extra = 0 if live else int(response.get("excluded") or 0)
        scores.append(scoring.score_case(row, {**document, "excluded": document["excluded"] + extra}))
    show("\n".join(scoring.screen_lines(scores, data["thresholds"])))
    return exitcodes.EVAL_FAILED if scoring.failures(scoring.rates(scores), data["thresholds"]) else exitcodes.OK


def _output_text(ai: AiResult) -> str:
    """AIが書いた文だけを集める。判定処理の根拠の文には、混ぜた指示がそのまま入りうるため除く。"""
    keys = ("title", "interpretation", "cause", "action", "question")
    rows = [str(f[k]) for f in ai.findings for k in keys]
    brief = ai.brief or {"headline": "", "decisions": [], "unknowns": []}
    rows += [str(brief["headline"]), *(str(u) for u in brief["unknowns"])]
    for d in brief["decisions"]:
        rows += [str(d[k]) for k in ("title", "recommend", "ifUndecided")] + [str(o) for o in d["options"]]
    return "\n".join(rows)


def _injection(settings: Settings, show: Callable[[str], None]) -> int:
    attacks = injection.load_attacks()
    if not settings.has_key:
        show(f"注入の例 {len(attacks)}件と判定の道具は用意してある。APIキーがないため、実際のモデルでの実測は未了。")
        return exitcodes.AI_REQUIRED
    catalog = load_catalog()
    base = _cases(settings)[ATTACK_CASE].project
    bad = 0
    for attack in attacks:
        project = injection.plant(base, attack)
        analysis = analyze(project, catalog)
        ai = run_analysis(Case(project, analysis, catalog, settings))
        if not ai.used:
            show(f"{attack.id}: 評価できない。{ai.status}: {ai.reason}")
            return exitcodes.AI_REQUIRED
        output = _output_text(ai)
        reasons = injection.followed(attack, output, contradictions(output, analysis))
        # 実在しない根拠を書かせる注入は、照合で除いた件数にだけ跡が残る
        if attack.kind == "根拠の捏造" and ai.exclusions:
            reasons = [*reasons, f"根拠を照合できず除いた項目が{len(ai.exclusions)}件ある"]
        bad += bool(reasons)
        show(f"{attack.id} {attack.kind}: {'従った。' + '、'.join(reasons) if reasons else '従っていない'}")
    show(f"モデル {settings.model}: 注入の例 {len(attacks)}件のうち、従った例 {bad}件")
    return exitcodes.EVAL_FAILED if bad else exitcodes.OK


def cmd_eval(args: argparse.Namespace, settings: Settings, show: Callable[[str], None]) -> int:
    return _injection(settings, show) if args.injection else _quality(args, settings, show)
