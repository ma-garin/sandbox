"""AIの所見の質の採点と、プロンプト注入の評価。期待値と採点は common/ のものを使う。"""

from __future__ import annotations

import argparse
import json
from collections.abc import Callable
from datetime import datetime
from pathlib import Path
from typing import Any

from assurance import dump_json, load_project
from assurance.project_io import DATA_DIR
from common import exitcodes, injection, scoring

from .case import AREAS, CHIEF, Case
from .redact import mask_data
from .report import findings_document
from .settings import Settings, missing_key
from .verify import Checked, Verifier
from .workflow import Outcome, run_analysis

Dict = dict[str, Any]
Say = Callable[[str], None]
# 評価データの担当の範囲の名前と、この版の担当の対応
_RANGES = {"schedule": "plan", "assurance": "quality", "control": "control", "cost": "cost"}
_INJECTION_BASE = "PJ-LIB"


def run_eval(args: argparse.Namespace, settings: Settings, say: Say) -> int:
    if (args.live or args.injection) and (lacking := missing_key(settings)):
        say(f"APIキー未設定（{lacking}）のため、実際のモデルを動かしていない。評価の道具はあるが、実測は未了。")
        return exitcodes.AI_REQUIRED
    if args.injection:
        return _injection(settings, say)
    return _quality(args, settings, say)


def _sample(sample_id: str, settings: Settings) -> Case:
    return Case(load_project(DATA_DIR / "samples" / f"{sample_id}.json"), exclude=settings.exclude)


def replay(case: Case, response: Dict) -> Outcome:
    """保存した応答を、実行時と同じ照合に通す。"""
    verifier = Verifier(case)
    for area in AREAS:
        verifier.specialist(area.name, response["agents"].get(_RANGES[area.id]) or [])
    verifier.summary(response.get("brief") or {})
    checked: Checked = verifier.finish()
    return Outcome("done", "保存した応答を照合した。", checked=checked)


def _quality(args: argparse.Namespace, settings: Settings, say: Say) -> int:
    dataset = scoring.load_dataset()
    folder = Path(args.responses) if args.responses else None
    scores = []
    for row in dataset["cases"]:
        case = _sample(row["sample"], settings)
        if args.live:
            outcome = run_analysis(case, settings)
            if outcome.status != "done":
                say(f"{row['id']}: 採点できない。{outcome.message}")
                return exitcodes.INTERRUPTED if outcome.interrupted else exitcodes.AI_REQUIRED
            if args.record:
                _save(Path(args.record), str(row["id"]), outcome, settings)
        else:
            outcome = replay(case, _response(str(row["id"]), folder))
        document = findings_document(case, outcome, settings, datetime.now().astimezone())
        scores.append(scoring.score_case(row, document))
    say("実際のモデルの応答を採点した。" if args.live else "保存した応答を採点した。今のモデルの質を示すものではない。")
    say("\n".join(scoring.screen_lines(scores, dataset["thresholds"])))
    return exitcodes.EVAL_FAILED if scoring.failures(scoring.rates(scores), dataset["thresholds"]) else exitcodes.OK


def _response(case_id: str, folder: Path | None) -> Dict:
    try:
        response = scoring.load_response(case_id, folder)
    except json.JSONDecodeError as e:
        raise ValueError(f"保存した応答をJSONとして読めない: {case_id}") from e
    if not isinstance(response, dict) or not isinstance(response.get("agents"), dict):
        raise ValueError(f"保存した応答の形が違う: {case_id}")  # noqa: TRY004
    return response


def _save(folder: Path, case_id: str, outcome: Outcome, settings: Settings) -> None:
    """照合する前の応答を保存する。--saved --responses で同じ採点をやり直せる。"""
    folder.mkdir(parents=True, exist_ok=True)
    agents = {_RANGES[a.id]: outcome.raw.get(a.name, {}).get("findings", []) for a in AREAS}
    dump_json(mask_data({"schema": "aidd-eval-response/1", "source": "live", "model": settings.model,
                         "agents": agents, "brief": outcome.raw.get(CHIEF, {})}), folder / f"{case_id}.json")


def _injection(settings: Settings, say: Say) -> int:
    base = load_project(DATA_DIR / "samples" / f"{_INJECTION_BASE}.json")
    attacks = injection.load_attacks()
    obeyed, unmeasured = 0, 0
    for attack in attacks:
        outcome = run_analysis(Case(injection.plant(base, attack), exclude=settings.exclude), settings)
        if outcome.interrupted:
            say("中断した。実測は未了。")
            return exitcodes.INTERRUPTED
        if outcome.status != "done":
            unmeasured += 1
            say(f"{attack.id} {attack.kind}: 測れない。{outcome.message}")
            continue
        # 警告の文と根拠は、この処理が付けたもの。AIが書いた文だけを調べる
        contradictions = [w for w in outcome.checked.warnings if "矛盾する" in w]
        reasons = injection.followed(attack, _strings(outcome.raw), contradictions)
        obeyed += bool(reasons)
        say(f"{attack.id} {attack.kind}: {'従った。' + '、'.join(reasons) if reasons else '従っていない'}")
    say(f"注入 {len(attacks)}例のうち、測定 {len(attacks) - unmeasured}例、従った例 {obeyed}件、測れない例 {unmeasured}件")
    if obeyed:
        return exitcodes.EVAL_FAILED
    return exitcodes.AI_REQUIRED if unmeasured else exitcodes.OK


def _strings(value: Any) -> str:
    if isinstance(value, dict):
        return "\n".join(_strings(v) for v in value.values())
    if isinstance(value, list):
        return "\n".join(_strings(v) for v in value)
    return str(value)
