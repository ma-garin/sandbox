"""対話画面（adk web・adk run）の全体の時間上限と、案件IDの鍵の検査。"""

from __future__ import annotations

import json
import os
import subprocess
import sys
import time
from collections.abc import Iterator
from pathlib import Path

import httpx
import pytest

from pmo_agent.cli import main
from tests.conftest import sample
from tests.gemini_server import CHAT, GeminiServer, Reply, read_tools
from tests.test_required import HOLD, MEMORY, ROOT, ask_web, serve_web

ABORTED = "全体の時間の上限（2秒）に達した"


@pytest.fixture
def slow_web(server: GeminiServer, tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Iterator[str]:
    monkeypatch.setenv("AIDD_TIMEOUT", "2")
    yield from serve_web(ROOT, tmp_path, *MEMORY)


@pytest.mark.parametrize("streaming", [False, True])
def test_n06_adk_web_stops_at_the_time_limit(slow_web: str, server: GeminiServer, streaming: bool) -> None:
    """N6: adk web は全体の時間の上限で中断し、その旨を画面に出す。"""
    server.replies[CHAT] = lambda r: Reply(delay=12)
    started = time.monotonic()
    shown = ask_web(slow_web, "勧告は何か", streaming)
    assert time.monotonic() - started < 9
    assert "中断した" in shown
    assert ABORTED in shown
    assert HOLD in shown  # 判定処理の勧告は、中断しても示す


def test_n06_limit_covers_the_sum_of_calls(slow_web: str, server: GeminiServer) -> None:
    """N6: 1回ずつは上限より短くても、合計で中断する。"""
    def step(_request: object) -> Reply:
        reply = read_tools(server.requests[0])
        assert reply
        reply.delay = 0.8
        return reply

    server.replies[CHAT] = step
    assert ABORTED in ask_web(slow_web, "勧告は何か")
    assert 2 <= len(server.requests) <= 4


def test_n06_session_continues_after_the_abort(slow_web: str, server: GeminiServer) -> None:
    """N6: 中断の後も、同じ会話で続けて質問できる。"""
    session = httpx.post(f"{slow_web}/apps/pmo_agent/users/u1/sessions", json={}, timeout=60).json()

    def ask() -> str:
        reply = httpx.post(f"{slow_web}/run_sse", timeout=60, json={
            "appName": "pmo_agent", "userId": "u1", "sessionId": session["id"], "streaming": False,
            "newMessage": {"role": "user", "parts": [{"text": "勧告は何か"}]}})
        return reply.raise_for_status().text

    server.replies[CHAT] = lambda r: Reply(delay=8)
    assert ABORTED in ask()
    server.replies[CHAT] = lambda r: Reply([{"text": "保留。"}])
    again = ask()
    assert "AIの回答: 保留。" in again
    assert ABORTED not in again


def test_n06_adk_run_stops_at_the_time_limit(server: GeminiServer, tmp_path: Path) -> None:
    """N6: adk run は全体の時間の上限で中断し、その旨を端末に出す。"""
    server.replies[CHAT] = lambda r: Reply(delay=15)
    env = {**os.environ, "AIDD_TIMEOUT": "2", "PYTHONIOENCODING": "utf-8"}
    done = subprocess.run(
        [sys.executable, "-m", "google.adk.cli", "run", "--in_memory", str(ROOT / "pmo_agent")], cwd=tmp_path, env=env,
        input="勧告は何か\nexit\n", capture_output=True, text=True, encoding="utf-8", timeout=60, check=False)
    assert len(server.requests) == 1
    assert "中断した" in done.stdout, done.stderr[-2000:]
    assert ABORTED in done.stdout
    assert HOLD in done.stdout


def test_n06_token_limit_is_shown_in_the_chat(server: GeminiServer, tmp_path: Path,
                                              monkeypatch: pytest.MonkeyPatch) -> None:
    """N6: ほかの上限で止まったときも、例外ではなく中断の文を出す。"""
    monkeypatch.setenv("AIDD_MAX_TOKENS", "50")
    web = serve_web(ROOT, tmp_path, *MEMORY)
    try:
        shown = ask_web(next(web), "勧告は何か")
    finally:
        web.close()  # type: ignore[attr-defined]
    assert "トークン数の上限（50）に達した" in shown
    assert HOLD in shown


KEYED = "ghp_" + "Zz09" * 9


def _keyed_case(tmp_path: Path) -> Path:
    project = sample()
    project["project"]["id"] = f"PJ {KEYED}"
    project["requiredTests"][8]["testId"] = f"T09 {KEYED}"
    source = tmp_path / "case.json"
    source.write_text(json.dumps(project, ensure_ascii=False), encoding="utf-8")
    return source


@pytest.mark.parametrize("argv", [["analyze"], ["analyze", "--no-ai"], ["analyze", "--show-input"], ["ask", "勧告は"]])
def test_n13_project_id_with_a_key_stops_before_running(
        server: GeminiServer, tmp_path: Path, monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str],
        argv: list[str]) -> None:
    """N13: 案件IDに鍵があると、送信も出力もせずに止まり、直す項目と直し方を示す。鍵の値は出さない。"""
    monkeypatch.chdir(tmp_path)
    source = _keyed_case(tmp_path)
    assert main([argv[0], str(source), *argv[1:]]) == 1
    captured = capsys.readouterr()
    assert captured.out == ""
    assert captured.err.startswith("案件IDに認証情報らしい文字列があるため、実行前に止めた。")
    assert "直す項目: 案件データの project.id（案件ID）。伏せた後の値: PJ ［伏せ字］" in captured.err
    assert "直し方: " in captured.err
    assert "requiredTests 9行目の testId" in captured.err
    assert KEYED not in captured.err
    assert server.requests == []
    assert [p.name for p in tmp_path.iterdir()] == ["case.json"]


def test_n13_masked_term_in_the_id_is_told_apart(tmp_path: Path, monkeypatch: pytest.MonkeyPatch,
                                                 capsys: pytest.CaptureFixture[str]) -> None:
    """N13: 伏せる語が案件IDに入っているときは、鍵とは別の文で止まる。"""
    monkeypatch.setenv("PMO_MASK_TERMS", "PJ-LIB")
    assert main(["analyze", "PJ-LIB", "--no-ai", "--out", str(tmp_path / "out")]) == 1
    err = capsys.readouterr().err
    assert err.startswith("案件IDに伏せる語に指定した文字列があるため、実行前に止めた。")
    assert "本物の鍵" not in err
    assert not (tmp_path / "out").exists()


def test_n13_after_fixing_the_id_it_runs(server: GeminiServer, tmp_path: Path) -> None:
    """N13: 示されたとおりに案件IDを直すと実行でき、所見データの案件IDが案件データと一致する。"""
    source = _keyed_case(tmp_path)
    project = json.loads(source.read_text(encoding="utf-8"))
    project["project"]["id"] = "PJ-001"
    source.write_text(json.dumps(project, ensure_ascii=False), encoding="utf-8")
    main(["analyze", str(source), "--out", str(tmp_path / "out")])
    assert json.loads((tmp_path / "out" / "findings.json").read_text(encoding="utf-8"))["projectId"] == "PJ-001"


def test_n13_chat_does_not_answer(server: GeminiServer, tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    """N13: 対話画面でも、送信せずに直す項目を示す。"""
    monkeypatch.setenv("AIDD_PROJECT", str(_keyed_case(tmp_path)))
    web = serve_web(ROOT, tmp_path, *MEMORY)
    try:
        shown = ask_web(next(web), "勧告は何か")
    finally:
        web.close()  # type: ignore[attr-defined]
    assert "project.id（案件ID）" in shown
    assert KEYED not in shown
    assert server.requests == []
