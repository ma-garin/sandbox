"""2つの版で共通の取り決め（N8・N32〜N41）。中身は common/tests/contract.py にあり、ADK版でも同じものを動かす。"""

from __future__ import annotations

import os
from dataclasses import dataclass

import pytest

from common.tests.contract import *  # noqa: F403
from pmo_agents.__main__ import main

from .conftest import FAKE_KEY
from .mock_openai import MockOpenAI


@dataclass(frozen=True)
class Done:
    code: int
    stdout: str
    stderr: str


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


@pytest.fixture
def edition(mock: MockOpenAI, capsys: pytest.CaptureFixture[str], monkeypatch: pytest.MonkeyPatch,
            tmp_path: object) -> OpenAIEdition:
    monkeypatch.chdir(str(tmp_path))  # 既定の出力先と記録を、試験用のフォルダに置く
    return OpenAIEdition(mock, capsys, monkeypatch)
