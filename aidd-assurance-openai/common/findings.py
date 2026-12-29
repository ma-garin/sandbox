"""所見データ aidd-findings/2。GUI版が取り込む。"""

from __future__ import annotations

import json
from collections.abc import Iterable, Mapping
from typing import Any

V1 = "aidd-findings/1"
V2 = "aidd-findings/2"
STATUSES = ("done", "partial", "aborted", "no-ai", "failed")
LABELS = {"done": "完了", "partial": "一部失敗", "aborted": "中断", "no-ai": "AIなし", "failed": "失敗"}
SEVERITIES = ("Critical", "High", "Medium", "Low")
USED = ("done", "partial")
"""AIの結果を載せる状態。"""

_WORDS = {**{s: s for s in STATUSES}, "完了": "done", "一部失敗": "partial", "失敗": "failed", "上限到達": "aborted",
          "中断": "aborted", "キー未設定": "no-ai", "skipped": "no-ai", "AIなし": "no-ai"}
_ROW_TEXT = ("title", "target", "evidence", "action", "owner", "question")
_EXCLUDED_TEXT = ("source", "reason")


class FindingsError(ValueError):
    """所見データの形の誤り。"""


def status_code(word: str) -> str:
    """版ごとの状態の語を、共通の1語にする。"""
    if word not in _WORDS:
        raise FindingsError("status の値が決めた語にない。")
    return _WORDS[word]


def build(
    *, project_id: str, generated_by: str, generated_at: str, status: str, reason: str = "",
    candidate_version: Any = None, as_of: Any = None, input_hash: str = "", prompt_hash: str = "",
    model_requested: str = "", models_actual: Iterable[str] = (), findings: Iterable[Mapping[str, Any]] = (),
    brief: Mapping[str, Any] | None = None, excluded: Iterable[Mapping[str, str]] = (), warnings: Iterable[str] = (),
    failures: Iterable[Mapping[str, str]] = (), usage: Mapping[str, Any] | None = None,
    unread_requirements: Iterable[str] = (), run_id: str = "", report: str | None = None,
    recommendation: str = "",
) -> dict[str, Any]:
    """aidd-findings/2 を作る。AIの結果を使わない状態では、所見と要約を空にする。

    excluded は、除いた項目（source 担当、reason 理由）。AIの件名は、根拠のない内容が所見データから広がらないように入れない。
    """
    code = status_code(status)
    removed = [{k: str(x.get(k) or "") for k in _EXCLUDED_TEXT} for x in excluded]
    used = code in USED
    return {
        "schema": V2, "projectId": project_id, "generatedBy": generated_by, "generatedAt": generated_at,
        "status": code, "reason": reason, "recommendation": recommendation,
        "target": {"candidateVersion": candidate_version, "asOf": as_of, "inputHash": input_hash},
        "prompt": {"hash": prompt_hash},
        "model": model_requested if used else "",
        "models": {"requested": model_requested, "actual": list(models_actual)},
        "findings": [dict(f) for f in findings] if used else [],
        "brief": dict(brief) if used and brief is not None else None,
        "excluded": len(removed), "excludedItems": removed, "warnings": list(warnings), "failures": [dict(f) for f in failures],
        "usage": dict(usage) if usage else None,
        "unread": {"requirements": list(unread_requirements)},
        "runId": run_id, "report": report,
    }


def compat(document: Mapping[str, Any]) -> dict[str, Any]:
    """aidd-findings/1 の読み手も読める形。2の項目はそのまま持ち、format と state で2の値を示す。

    status も state と同じ共通の語にする。ブラウザ版は done と partial を読める。
    """
    return {**document, "schema": V1, "format": V2, "state": document["status"]}


def validate(document: Any) -> list[str]:
    """aidd-findings/2 としての誤り。空なら合格。"""
    if not isinstance(document, Mapping):
        return ["全体がオブジェクトでない"]
    errors: list[str] = []
    target: dict[str, Any]
    prompt: dict[str, Any]
    models: dict[str, Any]

    def check(ok: bool, text: str) -> None:
        if not ok:
            errors.append(text)

    def is_list_of(value: Any, kind: type | tuple[type, ...]) -> bool:
        return isinstance(value, list) and all(isinstance(v, kind) for v in value)

    d = document
    check(d.get("schema") == V2, f"schema が {V2} でない")
    for key in ("projectId", "generatedBy", "generatedAt"):
        check(isinstance(d.get(key), str) and bool(d.get(key)), f"{key} がない")
    for key in ("reason", "model", "recommendation", "runId"):
        check(isinstance(d.get(key), str), f"{key} が文字列でない")
    check(d.get("status") in STATUSES, "status が決めた語でない")
    target, prompt, models = (dict(v) if isinstance(v, Mapping) else {} for v in (d.get("target"), d.get("prompt"), d.get("models")))
    check({"candidateVersion", "asOf", "inputHash"} <= set(target), "target の項目が足りない")
    check("hash" in prompt, "prompt.hash がない")
    check(isinstance(models.get("requested"), str) and is_list_of(models.get("actual"), str), "models の形が違う")
    check(isinstance(d.get("excluded"), int), "excluded が数でない")
    removed = d.get("excludedItems")
    check(is_list_of(removed, Mapping) and all(isinstance(x.get(k), str) for x in removed or [] for k in _EXCLUDED_TEXT),
          "excludedItems の形が違う")
    check(is_list_of(d.get("warnings"), str), "warnings の形が違う")
    check(is_list_of(d.get("failures"), Mapping), "failures の形が違う")
    unread = d.get("unread")
    check(isinstance(unread, Mapping) and is_list_of(unread.get("requirements"), str), "unread.requirements の形が違う")
    check(d.get("report") is None or isinstance(d.get("report"), str), "report が文字列でない")
    errors += _usage_errors(d.get("usage"))
    rows = d.get("findings")
    if not is_list_of(rows, Mapping):
        return [*errors, "findings の形が違う"]
    for n, row in enumerate(rows or [], 1):
        check(row.get("severity") in SEVERITIES, f"findings {n}件目の severity が違う")
        check(all(isinstance(row.get(k), str) for k in _ROW_TEXT) and bool(row.get("title")), f"findings {n}件目の文字の項目が足りない")
        check(is_list_of(row.get("refs"), str) and bool(row.get("refs")), f"findings {n}件目の refs が空")
    if d.get("status") not in USED:
        check(not rows and d.get("brief") is None, "AIの結果を使わない状態なのに、所見か要約がある")
    brief = d.get("brief")
    if brief is not None:
        ok = isinstance(brief, Mapping) and isinstance(brief.get("headline"), str) and is_list_of(brief.get("unknowns"), str)
        check(ok and is_list_of(brief.get("decisions"), Mapping), "brief の形が違う")
    return errors


def _usage_errors(usage: Any) -> list[str]:
    if usage is None:
        return []
    keys = {"calls", "inputTokens", "outputTokens", "totalTokens", "cost"}
    total = usage.get("total") if isinstance(usage, Mapping) else None
    agents = usage.get("agents") if isinstance(usage, Mapping) else None
    if not isinstance(total, Mapping) or not isinstance(agents, list) or not keys <= set(total):
        return ["usage の形が違う"]
    if any(not isinstance(a, Mapping) or not {"agent", *keys} <= set(a) for a in agents):
        return ["usage.agents の形が違う"]
    summed = all(sum(a[k] for a in agents) == total[k] for k in ("calls", "inputTokens", "outputTokens"))
    return [] if summed else ["usage の合計が内訳と合わない"]


def upgrade(document: Mapping[str, Any]) -> dict[str, Any]:
    """1と互換形を2の形にする。1にない項目は空にする。"""
    if document.get("schema") == V2:
        return {"excludedItems": [], **document}
    if document.get("schema") != V1:
        raise FindingsError("所見データの schema が違う。")
    if document.get("format") == V2:
        kept = {k: v for k, v in document.items() if k not in ("format", "state")}
        return {"excludedItems": [], **kept, "schema": V2, "status": document["state"]}
    findings = document.get("findings") or []
    status = document.get("status")
    made = build(
        project_id=str(document.get("projectId") or ""), generated_by=str(document.get("generatedBy") or ""),
        generated_at=str(document.get("generatedAt") or ""), status=str(status) if status else "done" if findings else "failed",
        reason=str(document.get("reason") or ""), model_requested=str(document.get("model") or ""), findings=findings,
        brief=document.get("brief"), warnings=document.get("warnings") or [],
        failures=document.get("failures") or [])
    return {**made, "excluded": int(document.get("excluded") or 0)}


def read(text: str) -> dict[str, Any]:
    """所見データを読み、2の形にして返す。形が違えば FindingsError。"""
    try:
        raw = json.loads(text)
    except json.JSONDecodeError as e:
        raise FindingsError("JSONとして読めない。") from e
    if not isinstance(raw, dict):
        raise FindingsError("所見データの形が違う。")
    document = upgrade(raw)
    errors = validate(document)
    if errors:
        raise FindingsError(f"所見データの形が違う: {'、'.join(errors)}")
    return document
