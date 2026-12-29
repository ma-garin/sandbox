"""案件データと同梱データの読み書き。"""

from __future__ import annotations

import json
import math
import re
from pathlib import Path
from typing import Any

from .jscompat import has, number, text

DATA_DIR = Path(__file__).resolve().parent / "data"
SCHEMA = "aidd-assurance/1"

_LIST_KEYS = ("requirements", "designs", "changes", "requiredTests", "testResults", "exemptions", "repeats", "defects",
              "aiRuns", "controls", "controlTests", "vendors", "people", "roleNeeds", "risks", "issues",
              "sourceFindings", "aiFindings")
_DICT_KEYS = ("diagnosis", "gates", "aiPolicy", "harness", "metrics", "trend", "capacity", "schedule", "budget",
              "release", "mutation", "findingStatus")
# ブラウザ版の取込みと同じ形式の決まり。* は行、または任意の項目名を指す
_ROW_LISTS = frozenset({
    "requirements", "designs", "changes", "requiredTests", "testResults", "exemptions", "repeats", "defects",
    "aiRuns", "controls", "controlTests", "risks", "issues", "vendors", "people", "roleNeeds", "sourceFindings",
    "aiFindings", "samples", "capacityTypes", "scheduleTypes", "wbs", "testSlots", "metrics.queue",
    "vendors.*.deliverables", "release.residualRisks", "release.decisions", "decisionLog", "aiBrief.decisions",
    "requiredBaseline.items", "requiredBaseline.log", "denyChoices", "aiQuality.evaluations", "aiQuality.evaluations.*.metrics",
})
_VALUE_LISTS = frozenset({
    "requiredBaseline.log.*.changes", "designs.*.reqIds", "changes.*.reqIds", "changes.*.aiRunIds",
    "mutation.criticalSurvived", "repeats.*.results", "aiPolicy.allowedTools", "aiPolicy.allowedModels",
    "aiPolicy.allowedOps", "aiPolicy.allowedDest", "aiPolicy.allowedData", "aiPolicy.allowedUsers",
    "aiPolicy.allowedCompanies", "metrics.leadTimes",
    "metrics.dora.leadHours", "metrics.dora.recoveryHours", "vendors.*.contract.tools",
    "vendors.*.contract.approvedSubs", "vendors.*.declared.tools", "vendors.*.subs", "people.*.assigned",
    "aiBrief.unknowns", "aiFindings.*.refs", "requirements.*.pairReqIds", "release.residualRisks.*.refs",
    "wbs.*.deps", "scheduleTypes.*.weekly",
})
_MAPS = frozenset({
    "project", "diagnosis", "diagnosis.answers", "gates", "gates.*", "harness", "harness.*", "metrics",
    "metrics.progress", "metrics.escaped", "metrics.cost", "metrics.cost.before", "metrics.cost.after",
    "metrics.aiCost", "metrics.breakeven", "metrics.dora", "release", "release.decision", "findingStatus",
    "findingStatus.*", "mutation", "aiPolicy", "trend", "trend.before", "trend.after", "capacity", "schedule",
    "budget", "aiBrief", "vendors.*.contract", "vendors.*.declared", "people.*.levels", "people.*.hours",
    "requiredBaseline", "vendors.*.actual", "metrics.slo", "metrics.expansion", "people.*.assess", "people.*.assess.*",
    "thresholds", "thresholds.*", "declarations", "declarations.*", "aiQuality",
})
_FREE_MAPS = frozenset({"gates", "harness", "findingStatus", "people.*.assess", "thresholds", "declarations"})
_NUMERIC = re.compile(
    r"mutation\.(planned|buildFail|equivalent|detected|survived|undetermined|threshold)"
    r"|metrics\.(queueOpening|queue\.\*\.(newReq|rereq|judged|cancelled)|(progress|escaped|cost\.(before|after)|breakeven|dora|aiCost)\.(?!unit$|leadHours$|recoveryHours$)\w+)"
    r"|(trend\.(before|after)|capacity|schedule|budget)\.(?!unit$)\w+"
    r"|aiPolicy\.max\w+"
    r"|risks\.\*\.(probability|avoidable|mitigation)"
    r"|aiRuns\.\*\.(minutes|cost)"
    r"|roleNeeds\.\*\.(requiredLevel|hours)"
    r"|samples\.\*\.(trials|failures|allowRate)"
    r"|capacityTypes\.\*\.(items|hoursPerItem|hours)"
    r"|scheduleTypes\.\*\.remaining"
    r"|wbs\.\*\.days"
    r"|testSlots\.\*\.(start|readyBy)"
    r"|people\.\*\.weeklyHours"
    r"|vendors\.\*\.(contract|actual)\.retentionDays"
    r"|people\.\*\.(levels|hours)\.\w+",
    re.ASCII,
)
# 行を特定する項目
_ROW_ID = {
    "requiredTests": "testId", "testResults": "testId", "requirements": "id", "designs": "id", "changes": "id",
    "defects": "id", "aiRuns": "id", "vendors": "id", "people": "id", "risks": "id", "issues": "id", "samples": "id",
    "capacityTypes": "name", "scheduleTypes": "name", "wbs": "id", "testSlots": "id",
}
MAX_DEPTH = 100


def _read_json(path: Path) -> Any:
    try:
        data = json.loads(path.read_text(encoding="utf-8-sig"))
    except FileNotFoundError as e:
        raise FileNotFoundError(f"ファイルがありません: {path}") from e
    except OSError as e:
        raise OSError(f"ファイルを読めません: {path}（{e.strerror}）") from e
    except UnicodeDecodeError as e:
        raise ValueError(f"UTF-8 で読めません: {path}") from e
    except json.JSONDecodeError as e:
        raise ValueError(f"JSON の形式が正しくありません: {path}（{e.lineno}行目）") from e
    except RecursionError:
        raise ValueError(f"JSON の入れ子が深すぎる: {path}") from None
    if _too_deep(data):
        raise ValueError(f"JSON の入れ子が深すぎる: {path}（{MAX_DEPTH}段まで）")
    return data


def _too_deep(data: Any) -> bool:
    """入れ子が MAX_DEPTH を超えるか。再帰で調べると、深い入力で止まる。"""
    level = [data]
    for _ in range(MAX_DEPTH):
        level = [v for x in level if isinstance(x, (dict, list)) for v in (x.values() if isinstance(x, dict) else x)]
        if not level:
            return False
    return any(isinstance(x, (dict, list)) for x in level)


def _check_shape(value: Any, key: str, label: str) -> None:
    """形式の違う値を断る。黙って空とみなすと、不合格の記録が消えて合格に見えるため。"""

    def bad(why: str) -> ValueError:
        return ValueError(f"案件データの {label} {why}")

    if value is None:
        return
    if key in _ROW_LISTS:
        if not isinstance(value, list):
            raise bad("が一覧の形式になっていない。")
        for n, row in enumerate(value, 1):
            if not isinstance(row, dict):
                raise bad(f"の {n}行目が空か、形式が違う。")
            for k, v in row.items():
                _check_shape(v, f"{key}.*.{k}", f"{label} {n}行目の {k}")
    elif key in _VALUE_LISTS:
        if not isinstance(value, list) or any(isinstance(v, (dict, list)) for v in value):
            raise bad("が値の一覧になっていない。")
    elif key in _MAPS:
        if not isinstance(value, dict):
            raise bad("の形式が違う。")
        for k, v in value.items():
            _check_shape(v, f"{key}.*" if key in _FREE_MAPS else f"{key}.{k}", f"{label}.{k}")
    elif isinstance(value, (dict, list)):
        raise bad("は1つの値で書く。")
    elif _NUMERIC.fullmatch(key) and value != "" and not math.isfinite(number(value)):
        raise bad(f"が数値ではない（{str(value)[:20]}）。")


def _check_project(data: dict[str, Any]) -> None:
    for key, value in data.items():
        if key in _ROW_LISTS or key in _MAPS:
            _check_shape(value, key, key)
    for key, name in _ROW_ID.items():
        for n, row in enumerate(data.get(key) or [], 1):
            if not has(row.get(name)):
                raise ValueError(f"案件データの {key} {n}行目に {name} がない。")


def load_catalog() -> dict[str, Any]:
    catalog: dict[str, Any] = _read_json(DATA_DIR / "catalog.json")
    return catalog


def load_project(path: str | Path) -> dict[str, Any]:
    """案件データを読み、schema・必須キー・入れ子の形式を検査する。"""
    data = _read_json(Path(path))
    if not isinstance(data, dict):
        raise ValueError("案件データの最上位はオブジェクトにしてください。")  # noqa: TRY004
    if data.get("schema") != SCHEMA:
        raise ValueError(f'schema が "{SCHEMA}" ではありません: {data.get("schema")!r}')
    project = data.get("project")
    if not isinstance(project, dict):
        raise ValueError("必須キー project がありません。")  # noqa: TRY004
    # 番号だけの案件IDは、数値で書かれることがある
    project = {k: text(v) if k in ("id", "name") and isinstance(v, (int, float)) and not isinstance(v, bool) else v
               for k, v in project.items()}
    data = {**data, "project": project}
    for key in ("id", "name"):
        if not has(project.get(key)):
            raise ValueError(f"必須キー project.{key} がありません。")
        if not isinstance(project[key], str):
            raise ValueError(f"project.{key} は文字列で書いてください。")  # noqa: TRY004
    for keys, kind, label in ((_LIST_KEYS, list, "配列"), (_DICT_KEYS, dict, "オブジェクト")):
        for key in keys:
            if data.get(key) is not None and not isinstance(data[key], kind):
                raise ValueError(f"{key} は{label}にしてください。")
    _check_project(data)
    return data


def load_samples() -> list[dict[str, Any]]:
    """同梱の架空案件を読む。"""
    return [load_project(path) for path in sorted((DATA_DIR / "samples").glob("*.json"))]


def dump_json(data: Any, path: str | Path | None = None) -> str:
    """JSON 文字列にする。path を指定すれば書き出す。"""
    body = json.dumps(data, ensure_ascii=False, indent=2, allow_nan=False) + "\n"
    if path is not None:
        try:
            Path(path).write_text(body, encoding="utf-8")
        except OSError as e:
            raise OSError(f"書き出せません: {path}（{e.strerror}）") from e
    return body
