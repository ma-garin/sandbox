"""共通の準備。実APIには接続せず、鍵は模擬の値だけを使う。"""

from __future__ import annotations

import copy
import json
import os
from collections.abc import Callable, Iterator
from dataclasses import dataclass
from pathlib import Path
from typing import Any

import pytest

from assurance.project_io import DATA_DIR
from pmo_agent.cli import main
from tests.gemini_server import GeminiServer

FAKE_KEY = "mock-key-for-local-server"


@pytest.fixture(autouse=True)
def clean_env(monkeypatch: pytest.MonkeyPatch) -> None:
    """利用者の環境の鍵・設定・.env が試験に入らないようにする。"""
    for name in list(os.environ):
        if name.startswith(("AIDD_", "PMO_", "ADK_", "GOOGLE_", "GEMINI_", "OPENAI_")):
            monkeypatch.delenv(name)
    monkeypatch.setenv("ADK_DISABLE_LOAD_DOTENV", "1")


@pytest.fixture
def server(monkeypatch: pytest.MonkeyPatch) -> Iterator[GeminiServer]:
    mock = GeminiServer()
    monkeypatch.setenv("GOOGLE_GEMINI_BASE_URL", mock.url)
    monkeypatch.setenv("GOOGLE_API_KEY", FAKE_KEY)
    monkeypatch.setenv("AIDD_HTTP_ATTEMPTS", "1")
    yield mock
    mock.close()


def sample(sample_id: str = "PJ-LIB") -> dict[str, Any]:
    data: dict[str, Any] = json.loads((DATA_DIR / "samples" / f"{sample_id}.json").read_text(encoding="utf-8"))
    return copy.deepcopy(data)


@dataclass
class Run:
    """CLI の実行結果。出力ファイルから読み直す。"""

    code: int
    out: str
    err: str
    report: str
    findings: dict[str, Any]


@pytest.fixture
def analyze_cli(tmp_path: Path, capsys: pytest.CaptureFixture[str]) -> Callable[..., Run]:
    """案件を書き出して CLI を実行する。"""

    def run(project: dict[str, Any], *options: str) -> Run:
        source = tmp_path / "case.json"
        source.write_text(json.dumps(project, ensure_ascii=False), encoding="utf-8")
        folder = tmp_path / "out"
        code = main(["analyze", str(source), "--out", str(folder), *options])
        captured = capsys.readouterr()
        return Run(code, captured.out, captured.err, (folder / "report.md").read_text(encoding="utf-8"),
                   json.loads((folder / "findings.json").read_text(encoding="utf-8")))

    return run
