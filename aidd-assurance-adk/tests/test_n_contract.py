"""2つのPython版の共通の試験（common/tests/）を、この版で動かす。"""

from __future__ import annotations

import os
import subprocess
import sys
from dataclasses import dataclass
from pathlib import Path

import pytest

from common.tests.contract import *
from common.tests.test_parts import *
from tests.conftest import FAKE_KEY
from tests.gemini_server import GeminiServer

ROOT = Path(__file__).resolve().parent.parent


@dataclass(frozen=True)
class Done:
    code: int
    stdout: str
    stderr: str


class AdkEdition:
    name = "adk"

    def __init__(self, server: GeminiServer, folder: Path) -> None:
        self._server = server
        self._folder = folder

    def run(self, *args: str, env: dict[str, str] | None = None) -> Done:
        kept = {k: v for k, v in os.environ.items() if not k.startswith(("GOOGLE_", "GEMINI_"))}
        done = subprocess.run(
            [sys.executable, "-m", "pmo_agent", *args], cwd=self._folder, capture_output=True, text=True, encoding="utf-8",
            env={**kept, "PYTHONPATH": str(ROOT), "PYTHONIOENCODING": "utf-8", **(env or {})}, timeout=170, check=False)
        return Done(done.returncode, done.stdout, done.stderr)

    def online(self) -> dict[str, str]:
        return {"GOOGLE_GEMINI_BASE_URL": self._server.url, "GOOGLE_API_KEY": FAKE_KEY}

    def sent(self) -> list[str]:
        return [r.path + r.text for r in self._server.requests]


@pytest.fixture
def edition(server: GeminiServer, tmp_path_factory: pytest.TempPathFactory) -> AdkEdition:
    return AdkEdition(server, tmp_path_factory.mktemp("work"))
