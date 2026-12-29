"""ブラウザ版が足した項目があっても、案件データを読んで判定できる。"""

from __future__ import annotations

from assurance.engine import analyze
from assurance.project_io import load_catalog, load_samples


def test_n19_n21_n22_gui_fields_do_not_stop_analysis() -> None:
    project = {
        **load_samples()[0],
        "coverageWaivers": [{"reqId": "REQ-01", "char": "safety", "reason": "対象外"}],
        "standardsRecords": {"jp-3": {"note": "記録", "by": "QA", "naReason": ""}},
        "reportSettings": {"lang": "en", "cover": True, "chapters": {"pmo": [{"id": "結論", "on": False}]}},
    }
    assert analyze(project, load_catalog())["findings"]
