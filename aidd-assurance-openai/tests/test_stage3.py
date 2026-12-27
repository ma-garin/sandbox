"""第3段で足した計算と形式検査のうち、計算例にない境界を確かめる。"""

from __future__ import annotations

import copy
import json
import os
import subprocess
import sys
from pathlib import Path
from typing import Any

import pytest

from assurance import analyze, compute_metrics, diagnose_level, load_catalog, load_samples, prepare_cases
from assurance.project_io import load_project
from pmo_agents.views import build_view


def _cost(ai: Any) -> dict[str, Any]:
    before = {"accepted": 20, "prepH": 160, "reviewH": 40, "retestH": 20, "fixH": 20, "rate": 8000, "ai": None, "other": 0}
    after = {"accepted": 20, "prepH": 100, "reviewH": 60, "retestH": 30, "fixH": 30, "rate": 8000, "ai": ai, "other": 50000}
    return {"project": {"id": "P", "name": "案件"}, "metrics": {"cost": {"before": before, "after": after}}}


def test_roi_is_unknown_without_ai_fee() -> None:
    # 従来 240人時、AI利用 220人時。差 20人時×8,000円から、増えた費用 200,000円を引くと -40,000円
    assert compute_metrics(_cost(150000))["roi"]["roi"] == -20
    assert compute_metrics(_cost(None))["roi"]["roi"] is None


def test_public_helpers() -> None:
    assert diagnose_level({"premise": "単独"})["level"] is None
    assert prepare_cases({}, [{"id": "KB-1", "rules": ["TA-01"], "tags": ["費用"]}], [], [{"ruleId": "TA-01"}]) == []


@pytest.mark.parametrize(("path", "value"), [
    ("aiPolicy", {"allowedUsers": "dev-01"}), ("people", [{"id": "QA-1", "assess": {"R11": "単独"}}]),
    ("designs", [{"id": "D1", "text": ["内容"]}]),
])
def test_bad_shape_is_refused(tmp_path: Path, path: str, value: Any) -> None:
    project = copy.deepcopy(next(p for p in load_samples() if p["project"]["id"] == "PJ-LIB2"))
    file = tmp_path / "project.json"
    file.write_text(json.dumps({**project, path: value}, ensure_ascii=False), encoding="utf-8")
    with pytest.raises(ValueError, match=path):
        load_project(file)


def test_quality_agent_sees_design_review_and_rework() -> None:
    project = copy.deepcopy(next(p for p in load_samples() if p["project"]["id"] == "PJ-LIB2"))
    project["designs"][0]["text"] = "対象のデータを適切に処理する。"
    view = build_view(project, analyze(project, load_catalog()), "quality")
    assert view.judgement["設計の点検"] == {"total": 2, "read": 2, "findings": 1}
    assert [x["runs"] for x in view.judgement["生成の設定ごとの手戻り"]] == [2]
    assert any("設計レビュー" in f["key"] or f["target"] == project["designs"][0]["id"] for f in view.findings)


@pytest.mark.parametrize("encoding", ["cp1252", "cp932", "ascii"])
def test_output_does_not_stop_on_windows_encodings(tmp_path: Path, encoding: str) -> None:
    # Windows では、出力をファイルやほかの命令へ渡すと、画面と違う文字コードになる
    env = {**os.environ, "PYTHONIOENCODING": encoding, "PYTHONUTF8": "0", "PMO_NO_ENV_FILE": "1"}
    done = subprocess.run([sys.executable, "-m", "pmo_agents", "samples", "--out", str(tmp_path)],
                          cwd=Path(__file__).parents[1], env=env, capture_output=True, check=False)
    assert done.returncode == 0, done.stderr[-300:]
    assert "図書館" in done.stdout.decode("cp932" if encoding == "cp932" else "utf-8")
