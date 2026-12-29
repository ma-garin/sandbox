from __future__ import annotations

import json
import re
from collections.abc import Callable, Iterator
from dataclasses import dataclass
from pathlib import Path
from typing import Any

import pytest

from assurance.project_io import DATA_DIR
from pmo_agents.__main__ import main

from .mock_openai import MockOpenAI, serve

FAKE_KEY = "test-key-for-mock-server"
SAMPLES = DATA_DIR / "samples"


@dataclass(frozen=True)
class Outcome:
    code: int
    stdout: str
    stderr: str
    out: Path

    @property
    def report(self) -> str:
        return next(self.out.glob("*-report.md")).read_text(encoding="utf-8")

    @property
    def data(self) -> dict[str, Any]:
        loaded: dict[str, Any] = json.loads(next(self.out.glob("*-findings-openai.json")).read_text(encoding="utf-8"))
        return loaded

    def section(self, number: int) -> str:
        m = re.search(rf"^## {number}\. .*?(?=^## |\Z)", self.report, re.MULTILINE | re.DOTALL)
        assert m, f"報告書に{number}章がない"
        return m[0]


Cli = Callable[..., Outcome]


@pytest.fixture(autouse=True)
def clean_env(monkeypatch: pytest.MonkeyPatch, tmp_path: Path) -> None:
    import os

    for name in list(os.environ):
        if name.startswith(("OPENAI_", "PMO_")):
            monkeypatch.delenv(name)
    monkeypatch.setenv("PMO_NO_ENV_FILE", "1")  # 開発者の .env で実APIを呼ばない
    monkeypatch.setenv("PMO_LOG_DIR", str(tmp_path / "log"))  # 実行記録と途中経過をプロジェクトに残さない
    monkeypatch.setenv("NO_PROXY", "127.0.0.1")
    monkeypatch.setenv("no_proxy", "127.0.0.1")


@pytest.fixture
def mock() -> Iterator[MockOpenAI]:
    with serve() as server:
        yield server
        assert server.violations == [], "実APIなら拒否される要求を送った"


@pytest.fixture
def online(mock: MockOpenAI, monkeypatch: pytest.MonkeyPatch) -> MockOpenAI:
    """キーと接続先を模擬サーバーに向ける。再試行の待ち時間を避けるため、既定では再試行しない。"""
    monkeypatch.setenv("OPENAI_API_KEY", FAKE_KEY)
    monkeypatch.setenv("OPENAI_BASE_URL", mock.base_url)
    monkeypatch.setenv("PMO_MAX_RETRIES", "0")
    return mock


@pytest.fixture
def cli(tmp_path: Path, capsys: pytest.CaptureFixture[str]) -> Cli:
    """コマンドを実行し、終了コード・画面・出力ファイルを返す。"""

    def run(command: str, project: Path, *args: str) -> Outcome:
        out = tmp_path / "out"
        extra = ["--out", str(out)] if command == "analyze" else []
        capsys.readouterr()
        code = main([command, str(project), *args, *extra])
        captured = capsys.readouterr()
        return Outcome(code, captured.out, captured.err, out)

    return run


@pytest.fixture
def lib() -> Path:
    """出荷保留の案件。必須13件のうち有効な合格は9件（充足率69.2%）。"""
    return SAMPLES / "PJ-LIB.json"


@pytest.fixture
def edited(tmp_path: Path) -> Callable[[str, Callable[[dict[str, Any]], None]], Path]:
    """標本の写しを書き換えて保存する。"""

    def make(name: str, change: Callable[[dict[str, Any]], None]) -> Path:
        project = json.loads((SAMPLES / f"{name}.json").read_text(encoding="utf-8"))
        change(project)
        path = tmp_path / f"{name}-edited.json"
        path.write_text(json.dumps(project, ensure_ascii=False), encoding="utf-8")
        return path

    return make
