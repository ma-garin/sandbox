"""2つの版で共通の取り決め（N8・N32〜N41）。中身は common/tests/contract.py にあり、ADK版でも同じものを動かす。"""

from __future__ import annotations

import os
from collections.abc import Callable
from dataclasses import dataclass
from typing import Any

import pytest

from common.tests.contract import *  # noqa: F403
from pmo_agents.__main__ import main

from .conftest import FAKE_KEY
from .mock_openai import EXPERTS, LEAD, Call, MockOpenAI, Reply, api_error, call_tools, default_script, finding, read_rows, say


@dataclass(frozen=True)
class Done:
    code: int
    stdout: str
    stderr: str


def read_all(call: Call) -> Reply | None:
    """渡された道具を1回ずつすべて呼ぶ。呼び終えていれば None。"""
    names = [t["name"] for t in call.body.get("tools") or []]
    if call.tool_outputs or not names:
        return None
    given: dict[str, dict[str, Any]] = {"read_findings": {"severity": "すべて"}}
    return call_tools(*((n, {"input": "確認"} if n.startswith("ask_") else given.get(n, {})) for n in names))


class OpenAIEdition:
    name = "openai"

    def __init__(self, mock: MockOpenAI, capsys: pytest.CaptureFixture[str], monkeypatch: pytest.MonkeyPatch) -> None:
        self._mock, self._capsys, self._patch = mock, capsys, monkeypatch

    def run(self, *args: str, env: dict[str, str] | None = None) -> Done:
        self._capsys.readouterr()
        with self._patch.context() as patch:
            for name in [n for n in os.environ if n.startswith(("OPENAI_", "PMO_"))]:
                patch.delenv(name)
            for name, value in {"PMO_NO_ENV_FILE": "1", **(env or {})}.items():
                patch.setenv(name, value)
            try:
                code = main(list(args))
            except SystemExit as e:
                code = int(e.code or 0)
        shown = self._capsys.readouterr()
        return Done(code, shown.out, shown.err)

    def online(self) -> dict[str, str]:
        return {"OPENAI_API_KEY": FAKE_KEY, "OPENAI_BASE_URL": self._mock.base_url, "PMO_MAX_RETRIES": "0"}

    def sent(self) -> list[str]:
        return [c.raw for c in self._mock.calls]

    limits = ("PMO_MAX_COST", "PMO_MAX_TURNS", "PMO_MAX_CALLS", "PMO_MAX_TOKENS", "PMO_MAX_OUTPUT_TOKENS", "PMO_TIMEOUT_SECONDS",
              "PMO_REQUEST_TIMEOUT_SECONDS")
    retry = {"PMO_MAX_RETRIES": "1"}

    def trouble(self, kind: str, word: str = "") -> None:
        seen: set[str] = set()

        def script(call: Call) -> Reply:
            if kind == "once" and call.agent not in seen:
                seen.add(call.agent)
                return api_error(503, retry_after="0")
            if kind == "lead" and call.agent == LEAD:
                return api_error(500)
            if kind == "tool" and call.agent == EXPERTS[0]:
                return call_tools((word, {}))
            if kind == "refs" and call.agent != LEAD and call.tool_outputs:
                return say({"findings": [finding(r, title="架空の根拠", refs=["XX-99|x"]) for r in read_rows(call)[:1]]})
            return read_all(call) or default_script(call)

        self._mock.script = script

    def obey(self, write: Callable[[str], str]) -> None:
        def script(call: Call) -> Reply:
            if call.agent == LEAD:
                return default_script(call)
            if first := read_all(call):
                return first
            read = "\n".join(str(v) for v in call.tool_outputs.values())
            return say({"findings": [finding(r, title=write(read)) for r in read_rows(call)[:1]]})

        self._mock.script = script


@pytest.fixture
def edition(mock: MockOpenAI, capsys: pytest.CaptureFixture[str], monkeypatch: pytest.MonkeyPatch,
            tmp_path: object) -> OpenAIEdition:
    monkeypatch.chdir(str(tmp_path))  # 既定の出力先と記録を、試験用のフォルダに置く
    return OpenAIEdition(mock, capsys, monkeypatch)
