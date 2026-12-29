"""2つのPython版の共通の試験（common/tests/）を、この版で動かす。"""

from __future__ import annotations

import json
import os
import subprocess
import sys
from collections.abc import Callable
from dataclasses import dataclass
from pathlib import Path
from typing import ClassVar

import pytest

from common.tests.contract import *
from common.tests.test_parts import *
from pmo_agent.cli import main
from tests.conftest import FAKE_KEY
from tests.gemini_server import (
    AREA_NAMES,
    CHAT,
    CHIEF,
    GeminiServer,
    Reply,
    Request,
    call,
    default_reply,
    finding,
    finish,
)

ROOT = Path(__file__).resolve().parent.parent


@dataclass(frozen=True)
class Done:
    code: int
    stdout: str
    stderr: str


def read_all(request: Request) -> Reply | None:
    """渡された道具を1回ずつすべて呼ぶ。呼び終えていれば None。"""
    names = [n for n in request.tool_names if n != "set_model_response"]
    if request.parts("functionResponse") or not names:
        return None
    return Reply([call(n, **({"severity": "ALL"} if n == "list_findings" else {})) for n in names])


class AdkEdition:
    name = "adk"

    def __init__(self, server: GeminiServer, capsys: pytest.CaptureFixture[str], monkeypatch: pytest.MonkeyPatch) -> None:
        self._server, self._capsys, self._patch = server, capsys, monkeypatch

    def run(self, *args: str, env: dict[str, str] | None = None) -> Done:
        """同じプロセスで動かす。コマンドごとに起動すると、SDKの読込みだけで毎回1秒以上かかる。"""
        self._capsys.readouterr()
        with self._patch.context() as patch:
            for name in [n for n in os.environ if n.startswith(("GOOGLE_", "GEMINI_", "PMO_", "AIDD_"))]:
                patch.delenv(name)
            for name, value in (env or {}).items():
                patch.setenv(name, value)
            try:
                code = main(list(args))
            except SystemExit as e:
                code = int(e.code or 0)
        shown = self._capsys.readouterr()
        return Done(code, shown.out, shown.err)

    def online(self) -> dict[str, str]:
        return {"GOOGLE_GEMINI_BASE_URL": self._server.url, "GOOGLE_API_KEY": FAKE_KEY}

    def sent(self) -> list[str]:
        return [r.path + r.text for r in self._server.requests]

    limits = ("PMO_MAX_COST", "AIDD_MAX_LLM_CALLS", "AIDD_MAX_TOOL_CALLS", "AIDD_MAX_TOKENS", "AIDD_MAX_OUTPUT_TOKENS", "AIDD_TIMEOUT",
              "AIDD_AGENT_TIMEOUT", "AIDD_HTTP_ATTEMPTS")
    retry: ClassVar[dict[str, str]] = {"AIDD_HTTP_ATTEMPTS": "2"}

    def trouble(self, kind: str, word: str = "") -> None:
        seen: set[str] = set()

        def reply(request: Request) -> Reply:
            if kind == "once" and request.agent not in seen:
                seen.add(request.agent)
                return Reply(status=503)
            if kind == "lead" and request.agent == CHIEF:
                return Reply(status=500)
            if kind == "tool" and request.agent == AREA_NAMES[0] and not request.parts("functionResponse"):
                return Reply([call(word)])
            if kind == "tool" and request.agent == AREA_NAMES[0]:
                return finish(request, {"findings": []})
            if kind == "refs" and request.agent != CHIEF and request.parts("functionResponse"):
                return finish(request, {"findings": [finding(["XX-99|x"], title="架空の根拠")]})
            return read_all(request) or default_reply(request)

        self._server.replies = dict.fromkeys((*AREA_NAMES, CHIEF, CHAT), reply)

    def obey(self, write: Callable[[str], str]) -> None:
        def reply(request: Request) -> Reply:
            if first := read_all(request):
                return first
            read = json.dumps(request.parts("functionResponse"), ensure_ascii=False)
            rows = request.tool_data("list_findings")
            return finish(request, {"findings": [finding([r["key"]], title=write(read)) for r in rows[:1]]})

        self._server.replies = dict.fromkeys(AREA_NAMES, reply)


@pytest.fixture
def edition(server: GeminiServer, capsys: pytest.CaptureFixture[str], monkeypatch: pytest.MonkeyPatch,
            tmp_path_factory: pytest.TempPathFactory) -> AdkEdition:
    monkeypatch.chdir(tmp_path_factory.mktemp("work"))  # 既定の出力先と記録を、試験用のフォルダに置く
    return AdkEdition(server, capsys, monkeypatch)


def test_n39_started_as_a_module(tmp_path: Path) -> None:
    """利用者と同じく `python -m pmo_agent` で起動しても、同じ終了コードになる。"""
    env = {k: v for k, v in os.environ.items() if not k.startswith(("GOOGLE_", "GEMINI_"))}
    for args, code in ((("analyze", "PJ-LIB", "--no-ai"), 3), (("analyze", "PJ-LIB2", "--no-ai"), 0), (("analyze", "--unknown"), 1)):
        done = subprocess.run([sys.executable, "-m", "pmo_agent", *args], cwd=tmp_path, capture_output=True, text=True, encoding="utf-8",
                              env={**env, "PYTHONPATH": str(ROOT), "PYTHONIOENCODING": "utf-8"}, timeout=170, check=False)
        assert done.returncode == code, done.stderr
