"""敵対的な審査の4回目で見つかった不具合の回帰試験。"""

from __future__ import annotations

import asyncio
import json
import re
import time
from collections.abc import Callable
from pathlib import Path
from typing import Any

import pytest
from google.adk.runners import InMemoryRunner
from google.genai import types

from assurance import load_project
from assurance.project_io import DATA_DIR
from pmo_agent.agent import build_root_agent
from pmo_agent.case import Case
from pmo_agent.cli import main
from pmo_agent.redact import MASK, mask_text
from pmo_agent.settings import load_settings
from tests.conftest import Run, sample
from tests.gemini_server import GeminiServer

Analyze = Callable[..., Run]


def case_file(tmp_path: Path, name: str, **changes: Any) -> Path:
    """標本の一部を差し替えて保存する。"""
    project = json.loads((DATA_DIR / "samples" / f"{name}.json").read_text(encoding="utf-8"))
    path = tmp_path / "case.json"
    path.write_text(json.dumps({**project, **changes}, ensure_ascii=False), encoding="utf-8")
    return path


# ---- 案件データの形式 ----

def nested(depth: int) -> str:
    return ('{"schema": "aidd-assurance/1", "project": {"id": "a", "name": "b"}, "x": '
            + "[" * depth + "]" * depth + "}")


@pytest.mark.parametrize("body", ["[" * 200_000, nested(100_000), nested(3_000)])
def test_deep_json_is_refused_in_one_line(tmp_path: Path, capsys: pytest.CaptureFixture[str], body: str) -> None:
    path = tmp_path / "deep.json"
    path.write_text(body, encoding="utf-8")
    assert main(["analyze", str(path), "--out", str(tmp_path / "out")]) == 1
    err = capsys.readouterr().err
    assert err.startswith("エラー: JSON の入れ子が深すぎる")
    assert len(err.splitlines()) == 1


@pytest.mark.parametrize("survived", ["認可条件の反転を検出できない", 1, "不明", {"a": 1}, [["入れ子"]]])
def test_malformed_critical_survivors_do_not_pass(tmp_path: Path, capsys: pytest.CaptureFixture[str],
                                                  survived: Any) -> None:
    path = case_file(tmp_path, "PJ-LIB2", mutation={"planned": 1, "criticalSurvived": survived})
    assert main(["analyze", str(path), "--out", str(tmp_path / "out")]) == 1
    captured = capsys.readouterr()
    assert captured.err == "エラー: 案件データの mutation.criticalSurvived が値の一覧になっていない。\n"
    assert "出荷可" not in captured.out


@pytest.mark.parametrize(("changes", "message"), [
    ({"testResults": [{"testId": "T1"}, None]}, "testResults の 2行目が空か、形式が違う。"),
    ({"testResults": [{"testId": "T1"}, {"testId": " "}]}, "testResults 2行目に testId がない。"),
    ({"changes": [{"id": "C1", "reqIds": "REQ-1"}]}, "changes 1行目の reqIds が値の一覧になっていない。"),
    ({"defects": [{"id": "D1", "severity": ["Critical"]}]}, "defects 1行目の severity は1つの値で書く。"),
    ({"metrics": {"queue": {}}}, "metrics.queue が一覧の形式になっていない。"),
    ({"release": {"decision": "承認"}}, "release.decision の形式が違う。"),
    ({"gates": {"G1": "済"}}, "gates.G1 の形式が違う。"),
    ({"budget": {"limit": "三千"}}, "budget.limit が数値ではない（三千）。"),
    ({"vendors": [{"id": "V1", "contract": {"tools": "x"}}]}, "vendors 1行目の contract.tools が値の一覧になっていない。"),
])
def test_malformed_records_are_refused_with_the_place(tmp_path: Path, changes: dict[str, Any], message: str) -> None:
    with pytest.raises(ValueError, match=re.escape(f"案件データの {message}")):
        load_project(case_file(tmp_path, "PJ-LIB2", **changes))


@pytest.mark.parametrize("name", ["PJ-LIB", "PJ-LIB2", "PJ-INV"])
def test_samples_and_numeric_strings_are_accepted(tmp_path: Path, name: str) -> None:
    budget = {"limit": "3000", "actual": "", "forecast": None, "unit": "万円"}
    assert load_project(case_file(tmp_path, name, budget=budget))["budget"] == budget


# ---- 伏せ字の時間 ----

@pytest.mark.parametrize("unit", ["a", "QUJD", "a1-_", "eyJ"])
def test_redaction_of_long_text_is_fast(unit: str) -> None:
    value = (unit * 20_000)[:20_000]
    start = time.perf_counter()
    assert mask_text(value) == value
    assert time.perf_counter() - start < 1


def test_redaction_of_repeated_names_is_fast() -> None:
    start = time.perf_counter()
    mask_text("token" * 2_000)
    assert time.perf_counter() - start < 1


@pytest.mark.parametrize("text", ["MY_API_KEY=abcd1234", "token_old: abcd1234", "token is abcd1234", "tokenis abcd1234"])
def test_named_values_are_still_masked(text: str) -> None:
    assert mask_text(text) == text.replace("abcd1234", MASK)


# ---- キーがないときの対話 ----

def chat(question: str) -> str:
    agent = build_root_agent(Case(sample()), load_settings())

    async def run() -> str:
        runner = InMemoryRunner(agent=agent, app_name="chat")
        session = await runner.session_service.create_session(app_name="chat", user_id="u")
        message = types.Content(role="user", parts=[types.Part(text=question)])
        texts = [p.text or "" async for e in runner.run_async(user_id="u", session_id=session.id, new_message=message)
                 for p in (e.content.parts or [] if e.content else [])]
        await runner.close()
        return "".join(texts)

    return asyncio.run(run())


def test_chat_without_key_answers_in_japanese() -> None:
    reply = chat("出荷できるか")
    assert "APIキー未設定" in reply
    assert "GOOGLE_API_KEY" in reply
    assert "判定処理の勧告: 出荷保留の勧告、必須試験の充足 9/13件" in reply


def test_chat_with_key_asks_the_model(server: GeminiServer) -> None:
    assert "APIキー未設定" not in chat("出荷できるか")
    assert server.requests


# ---- 引数の誤り ----

@pytest.mark.parametrize("argv", [[], ["foo"], ["analyze"], ["analyze", "PJ-LIB", "--bogus"], ["ask", "PJ-LIB"]])
def test_wrong_arguments_exit_1(argv: list[str], capsys: pytest.CaptureFixture[str]) -> None:
    with pytest.raises(SystemExit) as e:
        main(argv)
    assert e.value.code == 1
    assert "引数の誤り: " in capsys.readouterr().err


# ---- 所見データ ----

def test_status_tells_that_ai_did_not_run(analyze_cli: Analyze) -> None:
    assert analyze_cli(sample()).findings["status"] == "skipped"


def test_no_ai_option_is_recorded(server: GeminiServer, analyze_cli: Analyze) -> None:
    findings = analyze_cli(sample(), "--no-ai").findings
    assert (findings["status"], findings["findings"], server.requests) == ("skipped", [], [])


def test_evidence_carries_interpretation_and_cause(server: GeminiServer, analyze_cli: Analyze) -> None:
    findings = analyze_cli(sample()).findings["findings"]
    assert findings
    for f in findings:
        assert f["evidence"].startswith("判定処理の根拠: ")
        assert f["evidence"].endswith(f"／AIの解釈: {f['interpretation']}／AIが考えた原因（仮説）: {f['cause']}")


# ---- 前回の出力 ----

def test_previous_output_is_kept(tmp_path: Path, capsys: pytest.CaptureFixture[str]) -> None:
    out = tmp_path / "out"
    argv = ["analyze", "PJ-LIB", "--no-ai", "--out", str(out)]
    assert main(argv) == 0
    old = {**json.loads((out / "findings.json").read_text(encoding="utf-8")), "generatedAt": "2026-04-06T12:00:00+09:00"}
    (out / "findings.json").write_text(json.dumps(old), encoding="utf-8")
    (out / "report.md").write_text("前回の報告書", encoding="utf-8")
    assert main(argv) == 0
    assert json.loads((out / "findings-20260406120000.json").read_text(encoding="utf-8")) == old
    assert (out / "report-20260406120000.md").read_text(encoding="utf-8") == "前回の報告書"
    assert "20260406120000" in capsys.readouterr().out


@pytest.mark.parametrize("content", [None, "{", "[]"])
def test_output_of_another_project_is_not_overwritten(tmp_path: Path, capsys: pytest.CaptureFixture[str],
                                                      content: str | None) -> None:
    out = tmp_path / "out"
    assert main(["analyze", "PJ-LIB", "--no-ai", "--out", str(out)]) == 0
    if content is not None:
        (out / "findings.json").write_text(content, encoding="utf-8")
    before = {f.name: f.read_bytes() for f in out.iterdir()}
    assert main(["analyze", "PJ-LIB2", "--no-ai", "--out", str(out)]) == 1
    assert "ほかの案件の出力がある" in capsys.readouterr().err
    assert {f.name: f.read_bytes() for f in out.iterdir()} == before
