"""ブラウザ版が足した、判定に使わない記録があっても、判定は変わらない。"""

from __future__ import annotations

import pytest

from assurance import engine
from assurance.engine import analyze
from assurance.project_io import load_catalog, load_samples

RECORDS = {
    "coverageWaivers": [{"reqId": "REQ-01", "char": "safety", "reason": "対象外"}],
    "standardsRecords": {"jp-3": {"note": "記録", "by": "QA", "naReason": ""}},
    "reportSettings": {"lang": "en", "cover": True, "chapters": {"pmo": [{"id": "結論", "on": False}]}},
    "history": {"log": [{"at": "2026-04-01", "by": "QA", "op": "変更", "path": ["issues"], "from": "", "to": "x", "h": "a"}]},
    "snapshots": [{"no": 1, "at": "2026-04-01", "found": [["a", 1, "題"]]}],
    "evidence": [{"id": "EV-01", "kind": "test", "ref": "T1", "name": "log.txt", "size": 1, "sha256": "ab"}],
    "meetings": [{"id": "MT-01", "date": "2026-04-01", "decisions": ["決めた"], "homework": [{"id": "MT-01-1", "text": "宿題"}]}],
}


@pytest.mark.parametrize("index", range(3))
def test_n19_n21_n22_gui_records_do_not_change_the_judgement(index: int) -> None:
    project, catalog = load_samples()[index], load_catalog()
    assert analyze({**project, **RECORDS}, catalog) == analyze(project, catalog)


def test_よく使われるAIの製品名は登録がなくてもAIの名前と読む() -> None:  # noqa: N802
    for name in ("Claude", "claude code", "ChatGPT", "GPT-5", "GPT5",
                 "Gemini 3 Pro", "GitHub Copilot", "Ｃｌａｕｄｅ", "Codex CLI", "ＡＩ"):
        assert engine.is_ai_name({}, name), name
    for name in ("Claude Martin", "佐藤", "Geminiani", "Clauder", "GPT担当の佐藤", "Ng"):
        assert not engine.is_ai_name({}, name), name


@pytest.mark.parametrize(("rule", "changed", "expected"), [
    ("ME-02", {}, ["High"]), ("ME-02", {"queueTimes": 3}, ["Medium"]),
    ("RP-17", {}, ["Medium"]), ("RP-17", {"escapedRise": 7}, []), ("RP-17", {"escapedRiseHigh": 6}, ["High"]),
    ("RP-18", {}, ["Medium"]), ("RP-18", {"hotspotRate": 70}, []),
])
def test_n17_thresholds_change_the_judgement(rule: str, changed: dict[str, int], expected: list[str]) -> None:
    project = {
        **load_samples()[0],
        "metrics": {"queueOpening": 10, "queue": [{"label": "W1", "newReq": 20, "judged": 6}]},
        "trend": {"before": {"escapedRate": 10}, "after": {"escapedRate": 16}},
        "defects": [{"id": f"B{i}", "title": "x", "severity": "Low", "status": "未対応", "reqId": r}
                    for i, r in enumerate(["R1", "R1", "R1", "R2", "R2"])],
        "thresholds": {k: {"value": v, "by": "佐藤", "at": "2026-04-01", "reason": "実績"} for k, v in changed.items()},
    }
    found = analyze(project, load_catalog())["findings"]
    assert [f["severity"] for f in found if f["ruleId"] == rule] == expected
