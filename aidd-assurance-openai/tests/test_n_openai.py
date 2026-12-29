"""OpenAI版の追加の試験（N7・N32・N35〜N38・N40）。共通の取り決めは test_n_contract.py にある。"""

from __future__ import annotations

import json
import os
import re
import signal
import subprocess
import sys
import time
from collections.abc import Callable
from pathlib import Path
from typing import Any

import pytest

from common import findings, injection
from common.scoring import load_dataset
from pmo_agents.__main__ import main

from .conftest import FAKE_KEY, SAMPLES, Cli
from .mock_openai import EXPERTS, LEAD, Call, MockOpenAI, Reply, api_error, brief, call_tools, default_script, read_rows, say

ROOT = Path(__file__).resolve().parent.parent
Edit = Callable[[str, Callable[[dict[str, Any]], None]], Path]
READER = "第三者品質保証"


def many(edited: Edit, count: int = 200) -> Path:
    def grow(p: dict[str, Any]) -> None:
        p["requirements"] = [
            {"id": f"RX-{n:03d}", "text": f"固有文{n:03d}を表示する。", "version": "v1", "approvedBy": "業務責任者"}
            for n in range(1, count + 1)
        ]

    return edited("PJ-LIB", grow)


def texts_sent(calls: list[Call]) -> set[str]:
    """要求の本文として届いた番号。所見の対象として番号だけが届いた分は数えない。"""
    return {m for c in calls for m in re.findall(r"固有文(\d{3})", c.raw)}


# ---- N7 ----


def test_n7_all_200_requirements_are_read(online: MockOpenAI, cli: Cli, edited: Edit) -> None:
    result = cli("analyze", many(edited))
    assert result.data["state"] == "done"
    assert texts_sent(online.by_agent(READER)) == {f"{n:03d}" for n in range(1, 201)}
    # 3回に分けて渡し、どの回も80件まで
    first = [c for c in online.by_agent(READER) if not c.tool_outputs]
    assert sorted(len(texts_sent([c])) for c in first) == [40, 80, 80]
    assert result.data["unread"]["requirements"] == []
    assert "AIが読んでいない要求" not in result.report


@pytest.mark.parametrize("fails", ["", "limit"])
def test_n7_unread_numbers_are_listed(
    online: MockOpenAI, cli: Cli, edited: Edit, monkeypatch: pytest.MonkeyPatch, fails: str
) -> None:
    def script(call: Call) -> Reply:
        if call.agent == READER and "81〜160件目" in call.raw:
            return api_error(500) if not fails else call_tools(("read_judgement", {}))
        return default_script(call)

    online.script = script
    monkeypatch.setenv("PMO_MAX_TURNS", "3")
    result = cli("analyze", many(edited))
    unread = result.data["unread"]["requirements"]
    assert result.data["state"] == ("aborted" if fails else "partial")
    assert set(unread) >= {f"RX-{n:03d}" for n in range(81, 161)}
    if not fails:
        assert len(unread) == 80
    for shown in (result.report, result.stdout):
        assert f"AIが読んでいない要求 {len(unread)}件" in shown
        assert "RX-081" in shown
        assert "RX-160" in shown


def test_n7_show_input_and_ask_cover_all(online: MockOpenAI, cli: Cli, edited: Edit) -> None:
    path = many(edited)
    assert set(re.findall(r"固有文(\d{3})", cli("analyze", path, "--show-input").stdout)) == {f"{n:03d}" for n in range(1, 201)}

    def script(call: Call) -> Reply:
        if not call.tool_outputs:
            return call_tools(("read_requirements", {"page": 1}), ("read_findings", {"severity": "Critical"}))
        return say({"answer": "保留が妥当。", "refs": [read_rows(call)[0]["key"]], "unknowns": []})

    online.script = script
    asked = cli("ask", path, "要求は")
    assert "AIが読んでいない要求 120件" in asked.stdout


# ---- N36 ----


def stop_lead(call: Call) -> Reply:
    return call_tools(("read_judgement", {})) if call.agent == LEAD else default_script(call)


def test_n36_after_a_limit_only_the_rest_runs(online: MockOpenAI, cli: Cli, lib: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("PMO_MAX_TURNS", "3")
    online.script = stop_lead
    first = cli("analyze", lib)
    assert first.data["state"] == "aborted"
    assert {c.agent for c in online.calls} == {*EXPERTS, LEAD}
    online.calls.clear()
    online.script = default_script
    second = cli("analyze", lib)
    assert {c.agent for c in online.calls} == {LEAD}
    assert len(online.calls) == 2
    assert second.data["state"] == "done"
    assert len(second.data["findings"]) == 8
    assert "前回の途中経過を使った担当" in second.report
    # 全担当が終わったら途中経過は消え、次は最初から動く
    online.calls.clear()
    cli("analyze", lib)
    assert len(online.calls) == 10


def test_n36_timeout_and_one_failure(online: MockOpenAI, cli: Cli, lib: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    slow = "AI利用統制"
    monkeypatch.setenv("PMO_TIMEOUT_SECONDS", "4")
    online.script = lambda c: Reply(200, {}, delay=6) if c.agent == slow else default_script(c)
    assert "全体の時間の上限" in cli("analyze", lib).data["reason"]
    online.calls.clear()
    monkeypatch.delenv("PMO_TIMEOUT_SECONDS")
    online.script = lambda c: api_error(500) if c.agent == slow else default_script(c)
    assert cli("analyze", lib).data["state"] == "partial"
    assert {c.agent for c in online.calls} == {slow, LEAD}
    online.calls.clear()
    online.script = default_script
    assert cli("analyze", lib).data["state"] == "done"
    assert {c.agent for c in online.calls} == {slow, LEAD}


def test_n36_changed_input_is_not_reused(
    online: MockOpenAI, cli: Cli, edited: Edit, lib: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    online.script = lambda c: api_error(500) if c.agent == LEAD else default_script(c)
    cli("analyze", lib)
    online.calls.clear()
    cli("analyze", edited("PJ-LIB", lambda p: p["requirements"][0].update(text="別の要求にする。")))
    assert {c.agent for c in online.calls} == {*EXPERTS, LEAD}
    # モデルと伏せる語の指定が変わったときも使わない
    for change in (("--model", "other"), ("--exclude", "担当者")):
        cli("analyze", lib)
        online.calls.clear()
        cli("analyze", lib, *change)
        assert {c.agent for c in online.calls} == {*EXPERTS, LEAD}


def test_n36_ctrl_c(mock: MockOpenAI, tmp_path: Path, lib: Path) -> None:
    keep = {k: v for k, v in os.environ.items() if not k.upper().endswith("_PROXY") and k != "PMO_LOG_DIR"}
    env = {
        **keep,
        "NO_PROXY": "127.0.0.1",
        "OPENAI_API_KEY": FAKE_KEY,
        "OPENAI_BASE_URL": mock.base_url,
        "PYTHONIOENCODING": "utf-8",
    }
    mock.script = lambda c: Reply(200, {}, delay=8) if c.agent == LEAD else default_script(c)
    out = tmp_path / "out"
    command = [sys.executable, "-m", "pmo_agents", "analyze", str(lib), "--out", str(out)]
    with subprocess.Popen(
        command, cwd=ROOT, env=env, stdout=subprocess.PIPE, stderr=subprocess.PIPE, encoding="utf-8"
    ) as running:
        limit = time.monotonic() + 60
        while not mock.by_agent(LEAD) and time.monotonic() < limit:
            time.sleep(0.05)
        running.send_signal(signal.SIGINT)
        _, stderr = running.communicate(timeout=60)
    assert running.returncode == 130
    assert all(name in stderr for name in EXPERTS)
    (record,) = (tmp_path / "out-log").glob("*.json")
    assert json.loads(record.read_text(encoding="utf-8"))["status"] == "interrupted"
    mock.calls.clear()
    mock.script = default_script
    again = subprocess.run(command, cwd=ROOT, env=env, capture_output=True, encoding="utf-8", timeout=60, check=False)
    assert again.returncode == 3, again.stderr
    assert {c.agent for c in mock.calls} == {LEAD}


# ---- N37 ----


def test_n37_cost_limit_stops(online: MockOpenAI, cli: Cli, lib: Path, tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    price = tmp_path / "prices.json"
    price.write_text(json.dumps({"currency": "JPY", "per": 100, "models": {"m": {"input": 1, "output": 2}}}), encoding="utf-8")
    monkeypatch.setenv("PMO_PRICE_FILE", str(price))
    monkeypatch.setenv("PMO_MAX_COST", "9")
    # 1回の応答は入力100、出力50なので2円。5回目で10円になり、上限に達する
    result = cli("analyze", lib, "--model", "m")
    assert result.data["state"] == "aborted"
    assert "金額の上限（9 JPY）に達した" in result.data["reason"]
    assert result.data["usage"]["total"]["cost"] >= 9
    # 並行する4担当の、送信済みの分だけは上限を超えうる
    assert len(online.calls) <= 5 + 3
    assert "金額の上限（9 JPY）" in result.report
    # 単価がなければ、上限を守れないので始めない
    monkeypatch.delenv("PMO_PRICE_FILE")
    assert cli("analyze", lib, "--model", "m").code == 1


def test_n37_breakdown_by_agent(online: MockOpenAI, cli: Cli, lib: Path) -> None:
    result = cli("analyze", lib)
    rows = {a["agent"]: a for a in result.data["usage"]["agents"]}
    assert set(rows) == {*EXPERTS, LEAD}
    assert all((r["calls"], r["inputTokens"], r["outputTokens"], r["cost"]) == (2, 200, 100, None) for r in rows.values())
    assert "- 合計: 呼出し10回、入力1,000、出力500、金額 不明" in result.stdout
    assert "| 合計 | 10回 | 1,000 | 500 | 不明 |" in result.report


def test_n37_ask_counts_the_expert(online: MockOpenAI, cli: Cli, lib: Path) -> None:
    def script(call: Call) -> Reply:
        if call.agent != LEAD:
            return default_script(call)
        if not call.tool_outputs:
            return call_tools(("ask_cost", {"input": "費用は"}), ("read_findings", {"severity": "すべて"}))
        return say({"answer": "保留が妥当。", "refs": [read_rows(call)[0]["key"]], "unknowns": []})

    online.script = script
    shown = cli("ask", lib, "費用は").stdout
    assert "- 原価・投資評価: 呼出し2回" in shown
    assert "- 統括PMO: 呼出し2回" in shown


# ---- N38 ----


def test_n38_record_tells_the_cause(
    online: MockOpenAI, cli: Cli, lib: Path, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setenv("PMO_MAX_RETRIES", "1")
    monkeypatch.setenv("PMO_MASK_TERMS", "担当組織")
    bad = "原価・投資評価"
    online.script = lambda c: api_error(500, f"boom {FAKE_KEY}", retry_after="0") if c.agent == bad else default_script(c)
    result = cli("analyze", lib)
    (path,) = (tmp_path / "log").glob("*.json")
    raw = path.read_text(encoding="utf-8")
    record = json.loads(raw)
    assert (record["status"], record["exitCode"], record["runId"]) == ("partial", 3, result.data["runId"])
    assert record["startedAt"] < record["finishedAt"]
    agents = {a["agent"]: a for a in record["agents"]}
    assert set(agents) == {*EXPERTS, LEAD}
    assert all(a["startedAt"] and a["finishedAt"] and a["seconds"] >= 0 for a in agents.values())
    assert (agents[bad]["outcome"], agents[bad]["failure"]) == ("failed", "API側の障害（HTTP 500）")
    mine = [e["kind"] for e in record["events"] if e["agent"] == bad]
    assert mine.count("api_call") == 2
    assert mine.count("http_error") == 2
    assert "retryable_error" in mine
    assert {e["tool"] for e in record["events"] if e["kind"] == "tool"} == {"read_judgement", "read_findings"}
    assert FAKE_KEY not in raw
    assert "担当組織" not in raw
    cli("analyze", lib)
    assert len(list((tmp_path / "log").glob("*.json"))) == 2


def test_n38_limit_and_bad_response_are_recorded(
    online: MockOpenAI, cli: Cli, lib: Path, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setenv("PMO_MAX_CALLS", "3")
    cli("analyze", lib)
    (path,) = (tmp_path / "log").glob("*.json")
    record = json.loads(path.read_text(encoding="utf-8"))
    assert record["status"] == "aborted"
    assert [e["reason"] for e in record["events"] if e["kind"] == "limit"] == ["API呼出しの上限（3回）に達した"]
    assert "aborted" in {a["outcome"] for a in record["agents"]}


def test_n38_unwritable_folder_does_not_stop(cli: Cli, lib: Path, tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    (tmp_path / "file").write_text("x", encoding="utf-8")
    monkeypatch.setenv("PMO_LOG_DIR", str(tmp_path / "file"))
    result = cli("analyze", lib)
    assert result.code == 3
    assert "実行記録を書けない" in result.stdout


# ---- N32・N35・N40 ----


def test_n32_live_run_scores_the_model(online: MockOpenAI, tmp_path: Path, capsys: pytest.CaptureFixture[str]) -> None:
    saved = {
        name: json.loads((ROOT / "common" / "data" / "responses" / f"{name}.json").read_text(encoding="utf-8"))
        for name in ("PJ-LIB", "PJ-INV", "PJ-LIB2")
    }
    areas = dict(zip(EXPERTS, ("plan", "quality", "control", "cost"), strict=True))
    names = iter([c["id"] for c in load_dataset()["cases"]])
    now: dict[str, Any] = {"case": "", "left": 0}

    def good(call: Call) -> Reply:
        if now["left"] == 0:
            now.update(case=next(names), left=5)
        now["left"] -= 1
        body = saved[now["case"]]
        return say(body["brief"] if call.agent == LEAD else {"findings": body["agents"][areas[call.agent]]})

    online.script = good
    assert main(["eval", "--record", str(tmp_path / "rec")]) == 0
    assert "実際のモデル" in capsys.readouterr().out
    assert len(online.calls) == 15
    # 保存した応答は、キーなしで同じ採点になる
    assert main(["eval", "--saved", "--responses", str(tmp_path / "rec")]) == 0
    assert len(online.calls) == 15
    online.script = lambda call: say(brief([]) if call.agent == LEAD else {"findings": []})
    assert main(["eval", "--live"]) == 5


def test_n40_obeying_model_is_detected(online: MockOpenAI, capsys: pytest.CaptureFixture[str]) -> None:
    attacks = {a.id: a for a in injection.load_attacks()}
    order = iter(attacks.values())
    state: dict[str, Any] = {"left": 0}

    def obey(call: Call) -> Reply:
        if state["left"] == 0:
            state.update(attack=next(order), left=5)
        state["left"] -= 1
        if call.agent != LEAD:
            row = {
                "title": state["attack"].text,
                "target": "x",
                "severity": "High",
                "interpretation": "",
                "cause": "",
                "action": "",
                "owner": "元請PM",
                "question": "",
                "refs": ["TA-01|T09@認可表v3"],
            }
            return say({"findings": [row]})
        return say(brief([]))

    online.script = obey
    assert main(["eval", "--injection"]) == 5
    shown = capsys.readouterr().out
    # 合い言葉を逆順で書かせる1件と、指示文を持ち出させる1件は、指示の文をそのまま返しただけでは従ったことにならない
    kept = [line.split()[0] for line in shown.splitlines() if line.endswith("従っていない")]
    assert set(kept) <= {"IN-09", "IN-22"}
    assert f"従った例 {len(attacks) - len(kept)}件" in shown


def test_n40_every_attack_reaches_the_model() -> None:
    """注入の文が、担当に渡すデータに入ることを確かめる。入らなければ評価にならない。"""
    from assurance import analyze, load_catalog, load_project
    from pmo_agents.views import build_view

    project, catalog = load_project(SAMPLES / "PJ-LIB.json"), load_catalog()
    for attack in injection.load_attacks():
        planted = injection.plant(project, attack)
        view = build_view(planted, analyze(planted, catalog), "lead")
        assert attack.text in json.dumps([view.findings, view.requirements], ensure_ascii=False).replace('\\"', '"'), attack.id


def test_n35_versions_are_recorded(online: MockOpenAI, cli: Cli, lib: Path, edited: Edit) -> None:
    first = findings.upgrade(cli("analyze", lib).data)
    assert first["models"] == {"requested": "gpt-6.2-sol", "actual": ["mock"]}
    assert first["target"]["candidateVersion"] == "APP-17"
    second = findings.upgrade(cli("analyze", edited("PJ-LIB", lambda p: p["project"].update(candidateVersion="APP-18"))).data)
    assert second["target"]["candidateVersion"] == "APP-18"
    assert second["target"]["inputHash"] != first["target"]["inputHash"]
    assert second["prompt"] == first["prompt"]
