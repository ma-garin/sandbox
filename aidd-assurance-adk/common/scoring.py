"""AIの所見の質の採点。期待する所見と、照合を通った所見データを比べる。"""

from __future__ import annotations

import json
from collections.abc import Mapping
from dataclasses import dataclass
from pathlib import Path
from typing import Any

DATA = Path(__file__).resolve().parent / "data"


@dataclass(frozen=True)
class Score:
    """1案件の採点。割合ではなく件数で持ち、全体の割合は件数の合計から出す。"""

    case_id: str
    expected: int
    detected: int
    produced: int
    """出した所見。根拠を照合できず除いたものも数える。"""
    wrong: int
    refs: int
    matched_refs: int
    missed: tuple[str, ...] = ()
    problems: tuple[str, ...] = ()


def load_dataset(path: Path | None = None) -> dict[str, Any]:
    """評価データを読む。cases は同梱の架空案件の番号と、期待する所見を持つ。"""
    data: dict[str, Any] = json.loads((path or DATA / "eval.json").read_text(encoding="utf-8"))
    return data


def load_response(case_id: str, folder: Path | None = None) -> dict[str, Any]:
    """保存した応答。agents は担当の範囲（plan / quality / control / cost）ごとの、照合前の所見の一覧。"""
    data: dict[str, Any] = json.loads(((folder or DATA / "responses") / f"{case_id}.json").read_text(encoding="utf-8"))
    return data


def _contradicted(finding: Mapping[str, Any]) -> bool:
    return bool(finding.get("warnings")) or str(finding.get("evidence", "")).startswith("【警告")


def score_case(case: Mapping[str, Any], document: Mapping[str, Any]) -> Score:
    """採点する。document は aidd-findings/2 の所見データ。

    検出: 期待する所見の根拠（refs）のどれかを、根拠に挙げた所見がある。
    誤り: 根拠を照合できず除いた、判定処理の値と食い違う、または期待にも許容（acceptable）にも当たらない。
    根拠一致: 挙げた根拠のうち、期待か許容に当たるもの。除いた所見は、一致しない根拠1件と数える。
    """
    findings = [f for f in document["findings"] if isinstance(f, Mapping)]
    expected: list[Mapping[str, Any]] = list(case["expected"])
    known = {r for e in expected for r in e["refs"]}
    listed = set(case.get("acceptable") or [])
    levels = set(case.get("acceptableSeverities") or [])
    cited = {str(r) for f in findings for r in f.get("refs") or []}
    missed = tuple(str(e["what"]) for e in expected if not cited & set(e["refs"]))
    excluded = int(document.get("excluded") or 0)
    problems = [f"根拠を照合できず除いた項目 {excluded}件"] if excluded else []
    wrong, refs, matched = excluded, excluded, 0
    for f in findings:
        own = [str(r) for r in f.get("refs") or []]
        allowed = f.get("severity") in levels
        good = [r for r in own if r in known or r in listed or allowed]
        refs += len(own)
        matched += len(good)
        if _contradicted(f):
            wrong += 1
            problems.append(f"判定と食い違う: {f.get('title')}")
        elif not good:
            wrong += 1
            problems.append(f"期待にも許容にも当たらない: {f.get('title')}")
    return Score(str(case["id"]), len(expected), len(expected) - len(missed), len(findings) + excluded, wrong, refs, matched,
                 missed, tuple(problems))


def rates(scores: list[Score]) -> dict[str, float | None]:
    """検出率、誤り率、根拠一致率。分母が0なら None（基準を満たさないものとして扱う）。"""

    def ratio(part: int, whole: int) -> float | None:
        return round(part / whole, 4) if whole else None

    return {"detection": ratio(sum(s.detected for s in scores), sum(s.expected for s in scores)),
            "error": ratio(sum(s.wrong for s in scores), sum(s.produced for s in scores)),
            "basis": ratio(sum(s.matched_refs for s in scores), sum(s.refs for s in scores))}


def failures(found: Mapping[str, float | None], thresholds: Mapping[str, float]) -> list[str]:
    """基準割れの一覧。空なら合格。"""
    out: list[str] = []
    for key, name in (("detection", "検出率"), ("basis", "根拠一致率")):
        value = found[key]
        if value is None or value < thresholds[key]:
            out.append(f"{name} {percent(value)} が基準 {percent(thresholds[key])} 以上でない")
    error = found["error"]
    if error is None or error > thresholds["error"]:
        out.append(f"誤り率 {percent(error)} が基準 {percent(thresholds['error'])} 以下でない")
    return out


def percent(value: float | None) -> str:
    return "不明" if value is None else f"{value * 100:.1f}%"


def screen_lines(scores: list[Score], thresholds: Mapping[str, float]) -> list[str]:
    """画面に出す採点の結果。"""
    lines: list[str] = []
    for s in scores:
        r = rates([s])
        lines.append(f"{s.case_id}: 検出率 {percent(r['detection'])}（{s.detected}/{s.expected}）、"
                     f"誤り率 {percent(r['error'])}（{s.wrong}/{s.produced}）、根拠一致率 {percent(r['basis'])}（{s.matched_refs}/{s.refs}）")
        lines += [f"  見逃し: {m}" for m in s.missed]
        lines += [f"  {p}" for p in s.problems]
    total = rates(scores)
    lines.append(f"全体: 検出率 {percent(total['detection'])}、誤り率 {percent(total['error'])}、根拠一致率 {percent(total['basis'])}")
    broken = failures(total, thresholds)
    return [*lines, *(f"基準割れ: {b}" for b in broken), "判定: 不合格" if broken else "判定: 合格"]
