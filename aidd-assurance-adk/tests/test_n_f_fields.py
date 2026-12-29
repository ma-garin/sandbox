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
