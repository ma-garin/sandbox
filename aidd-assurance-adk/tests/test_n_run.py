"""中断からの再開、費用の内訳、実行記録、一括処理、伏せる語、送らない項目、評価。模擬サーバーで確かめる。"""

from __future__ import annotations

import json
import os
import shutil
import subprocess
import sys
import time
from collections.abc import Callable
from pathlib import Path
from typing import Any

import pytest

from common.injection import load_attacks
from common.masking import normalize
from pmo_agent.cli import main
from tests.conftest import FAKE_KEY, Run, sample
from tests.gemini_server import AREA_NAMES, CHAT, CHIEF, GeminiServer, Reply, default_reply, finding, finish, read_tools
from tests.test_required import ROOT, SECRETS, ask_web, serve_web

Analyze = Callable[..., Run]
SLOW, *FAST = AREA_NAMES
PRICES = {"currency": "JPY", "per": 1000, "models": {"gemini-3.5-flash": {"input": 1, "output": 5}}}


# 3担当の途中経過が保存されたら、Ctrl+C と同じ信号を自分に送る。Windows でも同じ手順で動く
CTRL_C = """
import json, pathlib, signal, sys, threading, time
from pmo_agent.cli import main
def watch(path, count):
    while not (path.exists() and len(json.loads(path.read_text(encoding="utf-8"))["done"]) >= count):
        time.sleep(0.1)
    signal.raise_signal(signal.SIGINT)
threading.Thread(target=watch, args=(pathlib.Path(sys.argv[1]), int(sys.argv[2])), daemon=True).start()
sys.exit(main(sys.argv[3:]))
"""


def logs(tmp_path: Path) -> list[dict[str, Any]]:
    return [json.loads(p.read_text(encoding="utf-8")) for p in sorted((tmp_path / "out-log").glob("*.json"))]


def finish_the_others_first(server: GeminiServer, reply: Callable[..., Reply]) -> None:
    """1担当だけを reply にする。ほかの3担当が終わるまで待たせる。"""
    def wait(request: Any) -> Reply:
        limit = time.monotonic() + 10
        while time.monotonic() < limit and any(len(server.of(n)) < 2 for n in FAST):
            time.sleep(0.05)
        time.sleep(0.5)
        return reply(request)

    server.replies[SLOW] = wait


# ---- 36 再開 ----

def assert_resumes(server: GeminiServer, analyze_cli: Analyze) -> None:
    """2回目は、終わっていない担当と統括だけを呼ぶ。"""
    server.requests.clear()
    server.replies.clear()
    again = analyze_cli(sample())
    assert again.findings["status"] == "done"
    assert {n: len(server.of(n)) for n in (*AREA_NAMES, CHIEF)} == {SLOW: 2, **dict.fromkeys(FAST, 0), CHIEF: 1}
    titles = " ".join(f["title"] for f in again.findings["findings"])
    assert all(f"{n}の所見1" in titles for n in AREA_NAMES)
    assert again.report.count("前回の実行で完了した結果を使った") == 3
    # 全て終わったら途中経過は消え、次は最初から動く
    server.requests.clear()
    analyze_cli(sample())
    assert all(len(server.of(n)) == 2 for n in AREA_NAMES)


def test_n36_resume_after_the_time_limit(server: GeminiServer, analyze_cli: Analyze,
                                         monkeypatch: pytest.MonkeyPatch) -> None:
    """N36: 時間切れの後、完了した担当を呼び直さない。"""
    monkeypatch.setenv("AIDD_TIMEOUT", "3")
    finish_the_others_first(server, lambda r: Reply(delay=6))
    run = analyze_cli(sample())
    assert run.findings["status"] == "aborted"
    assert f"完了した担当（{'、'.join(FAST)}）の結果は残した" in run.out
    monkeypatch.setenv("AIDD_TIMEOUT", "60")
    assert_resumes(server, analyze_cli)


def test_n36_resume_after_the_call_limit(server: GeminiServer, analyze_cli: Analyze,
                                         monkeypatch: pytest.MonkeyPatch) -> None:
    """N36: 呼出し回数の上限の後、完了した担当を呼び直さない。"""
    monkeypatch.setenv("AIDD_MAX_LLM_CALLS", "7")
    finish_the_others_first(server, default_reply)
    run = analyze_cli(sample())
    assert run.findings["status"] == "aborted"
    assert "呼出し回数の上限（7回）" in run.out
    monkeypatch.setenv("AIDD_MAX_LLM_CALLS", "30")
    assert_resumes(server, analyze_cli)


def test_n36_resume_after_ctrl_c(server: GeminiServer, analyze_cli: Analyze, tmp_path: Path) -> None:
    """N36・N37: Ctrl+C で止めても、完了分、判定の報告書、費用の内訳が残る。"""
    finish_the_others_first(server, lambda r: Reply(delay=20))
    source = tmp_path / "case.json"
    source.write_text(json.dumps(sample(), ensure_ascii=False), encoding="utf-8")
    saved = tmp_path / "out-log" / "resume" / "PJ-LIB.json"
    done = subprocess.run(
        [sys.executable, "-c", CTRL_C, str(saved), "3", "analyze", str(source), "--out", str(tmp_path / "out")],
        cwd=tmp_path, env={**os.environ, "PYTHONPATH": str(ROOT), "PYTHONIOENCODING": "utf-8"}, capture_output=True,
        text=True, encoding="utf-8", timeout=60, check=False)
    out = done.stdout
    assert done.returncode == 130, done.stderr
    assert "操作（Ctrl+C）により止めた" in out
    assert "費用とトークンの内訳:" in out
    document = json.loads((tmp_path / "out" / "findings.json").read_text(encoding="utf-8"))
    assert document["status"] == "aborted"
    assert document["usage"]["total"]["calls"] == 7
    assert logs(tmp_path)[0]["exitCode"] == 130
    assert_resumes(server, analyze_cli)


@pytest.mark.parametrize("change", ["project", "model", "terms", "exclude"])
def test_n36_changed_input_is_not_reused(server: GeminiServer, analyze_cli: Analyze, monkeypatch: pytest.MonkeyPatch,
                                         change: str) -> None:
    """N36: 案件・モデル・伏せる語・送らない項目のどれが変わっても、前の結果を使わない。"""
    server.replies[SLOW] = lambda r: Reply(status=500)
    assert analyze_cli(sample()).findings["status"] == "partial"
    server.replies.clear()
    server.requests.clear()
    project = sample()
    if change == "project":
        project["requirements"][0]["text"] += "追記。"
    if change == "terms":
        monkeypatch.setenv("PMO_MASK_TERMS", "図書館")
    if change == "exclude":
        monkeypatch.setenv("PMO_EXCLUDE", "会社名")
    analyze_cli(project, *(["--model", "gemini-x"] if change == "model" else []))
    assert all(len(server.of(n)) == 2 for n in AREA_NAMES)


# ---- 37 費用 ----

def test_n37_breakdown_on_screen_report_and_document(server: GeminiServer, analyze_cli: Analyze, tmp_path: Path,
                                                     monkeypatch: pytest.MonkeyPatch) -> None:
    """N37: 担当別の入力・出力・金額が、画面・報告書・所見データに同じ値で出る。"""
    (tmp_path / "prices.json").write_text(json.dumps(PRICES), encoding="utf-8")
    monkeypatch.setenv("PMO_PRICE_FILE", str(tmp_path / "prices.json"))
    run = analyze_cli(sample())
    rows = {r["agent"]: (r["calls"], r["inputTokens"], r["outputTokens"], r["cost"]) for r in run.findings["usage"]["agents"]}
    assert rows == {**dict.fromkeys(AREA_NAMES, (2, 160, 40, 0.36)), CHIEF: (1, 80, 20, 0.18)}
    assert run.findings["usage"]["total"]["cost"] == pytest.approx(1.62)
    assert "- 計画・進捗管理: 呼出し2回、入力160、出力40、金額 0.3600 JPY" in run.out
    assert "- 合計: 呼出し9回、入力720、出力180、金額 1.6200 JPY" in run.out
    assert "| 合計 | 9回 | 720 | 180 | 1.6200 JPY |" in run.report


def test_n37_without_prices_the_cost_is_unknown(server: GeminiServer, analyze_cli: Analyze) -> None:
    """N37: 単価の設定がなければ、金額を推測せず「不明」と出す。"""
    run = analyze_cli(sample())
    assert "- 合計: 呼出し9回、入力720、出力180、金額 不明" in run.out
    assert run.findings["usage"]["total"]["cost"] is None


def test_n37_cost_limit_stops_and_shows_the_breakdown(server: GeminiServer, analyze_cli: Analyze, tmp_path: Path,
                                                      monkeypatch: pytest.MonkeyPatch) -> None:
    """N37: 金額の上限で止まり、中断したときも内訳が出る。"""
    (tmp_path / "prices.json").write_text(json.dumps(PRICES), encoding="utf-8")
    monkeypatch.setenv("PMO_PRICE_FILE", str(tmp_path / "prices.json"))
    monkeypatch.setenv("PMO_MAX_COST", "0.5")  # 1回の呼出しで 0.18
    run = analyze_cli(sample())
    assert run.findings["status"] == "aborted"
    assert "金額の上限（0.5 JPY）に達した" in run.report
    assert len(server.requests) < 9
    assert not server.of(CHIEF)
    assert run.findings["usage"]["total"]["cost"] >= 0.5
    assert "- 合計: " in run.out


def test_n37_cost_limit_needs_a_price(server: GeminiServer, monkeypatch: pytest.MonkeyPatch, tmp_path: Path,
                                      capsys: pytest.CaptureFixture[str]) -> None:
    """N37: 単価がないのに金額の上限を指定したら、効かない上限のまま動かさずに誤りにする。"""
    monkeypatch.setenv("PMO_MAX_COST", "1")
    assert main(["analyze", "PJ-LIB", "--out", str(tmp_path / "out")]) == 1
    assert "単価" in capsys.readouterr().err
    assert server.requests == []


# ---- 38 実行記録 ----

def test_n38_one_record_tells_the_cause(server: GeminiServer, analyze_cli: Analyze, tmp_path: Path,
                                        monkeypatch: pytest.MonkeyPatch) -> None:
    """N38: 1実行1件の記録から、どの担当が、いつ、何で失敗したかが分かる。鍵と伏せる語は残らない。"""
    monkeypatch.setenv("PMO_MASK_TERMS", "図書館")
    server.replies[SLOW] = lambda r: Reply(status=503)
    server.replies[FAST[0]] = lambda r: Reply(raw="<html>")
    project = sample()
    project["project"]["name"] += f" {SECRETS['openai']}"
    run = analyze_cli(project)
    (record,) = logs(tmp_path)
    assert record["runId"] == run.findings["runId"]
    assert (record["status"], record["exitCode"], record["projectId"]) == ("partial", 3, "PJ-LIB")
    assert record["finishedAt"] >= record["startedAt"]
    agents = {a["agent"]: a for a in record["agents"]}
    assert (agents[SLOW]["outcome"], agents[SLOW]["failure"]) == ("failed", "AI側のサーバーエラー（503）")
    assert agents[FAST[0]]["outcome"] == "failed"
    assert agents[FAST[0]]["failure"]
    assert agents[FAST[1]]["outcome"] == "done"
    (error,) = [e for e in record["events"] if e["kind"] == "error" and e["agent"] == SLOW]
    assert error["httpStatus"] == 503
    assert sum(e["kind"] == "api_call" for e in record["events"]) == len(server.requests)
    body = json.dumps(record, ensure_ascii=False)
    assert not any(s in body for s in (FAKE_KEY, SECRETS["openai"], "図書館"))
    analyze_cli(project, "--no-ai")
    assert len(logs(tmp_path)) == 2


def test_n38_write_failure_is_recorded(server: GeminiServer, tmp_path: Path, monkeypatch: pytest.MonkeyPatch,
                                       capsys: pytest.CaptureFixture[str]) -> None:
    """N38: 出力の失敗で終わったときも、理由が記録に残る。"""
    (tmp_path / "out").write_text("フォルダではない", encoding="utf-8")
    assert main(["analyze", "PJ-LIB", "--no-ai", "--out", str(tmp_path / "out")]) == 1
    (record,) = logs(tmp_path)
    assert (record["status"], record["exitCode"]) == ("failed", 1)
    assert "出力先に書き込めません" in record["reason"]


# ---- 34 一括 ----

def test_n34_same_id_and_missing_file_do_not_lose_outputs(tmp_path: Path, capsys: pytest.CaptureFixture[str]) -> None:
    """N34: 同じ案件IDが2つあっても両方の出力が残り、ない案件と鍵入りの案件は失敗として集計に出る。"""
    keyed = sample()
    keyed["project"]["id"] = f"PJ {SECRETS['github']}"
    for name, data in (("a", sample()), ("b", sample()), ("k", keyed)):
        (tmp_path / f"{name}.json").write_text(json.dumps(data, ensure_ascii=False), encoding="utf-8")
    out = tmp_path / "out"
    argv = [str(tmp_path / f"{n}.json") for n in ("a", "none", "k", "b")]
    assert main(["analyze", *argv, "--no-ai", "--out", str(out)]) == 4
    shown = "".join(capsys.readouterr())
    summary = json.loads((out / "batch-summary.json").read_text(encoding="utf-8"))
    assert summary["tally"] == {"total": 4, "ship": 0, "hold": 2, "failed": 2}
    assert [i["code"] for i in summary["items"]] == [3, 1, 1, 3]
    assert (out / "PJ-LIB" / "report.md").exists()
    assert (out / "PJ-LIB-2" / "report.md").exists()
    table = (out / "batch-summary.md").read_text(encoding="utf-8")
    assert "ファイルがありません" in table
    assert "project.id（案件ID）" in table
    assert SECRETS["github"] not in shown + table + json.dumps(summary)


def test_n39_deep_handoff_is_refused(tmp_path: Path, capsys: pytest.CaptureFixture[str]) -> None:
    """N39: 受渡しファイルの入れ子が深すぎるときも、案件データと同じく1行の誤りで止まる。"""
    source = tmp_path / "handoff.json"
    source.write_text('{"schema": "aidd-handoff/1", "project": {"x": ' + "[" * 700 + "]" * 700 + "}}", encoding="utf-8")
    assert main(["analyze", str(source), "--no-ai"]) == 1
    err = capsys.readouterr().err
    assert "入れ子が深すぎる" in err
    assert err.count("\n") == 1


# ---- 8 伏せる語、40 送らない項目 ----

def test_n08_saved_session_has_no_masked_terms(server: GeminiServer, tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    """N8: 環境変数とファイルの語が、送信内容・画面・保存した会話（session.db）に、表記の違いも含めて残らない。"""
    for name in ("pmo_agent", "assurance", "common"):
        shutil.copytree(ROOT / name, tmp_path / "copy" / name, ignore=shutil.ignore_patterns("__pycache__", ".adk"))
    (tmp_path / "terms.txt").write_text("# 社外秘\nCodeAssist-A\n", encoding="utf-8")
    monkeypatch.setenv("PMO_MASK_TERMS", "アクメ商事")
    monkeypatch.setenv("PMO_MASK_FILE", str(tmp_path / "terms.txt"))
    said = "ｱｸﾒ商事と ＣＯＤＥＡＳＳＩＳＴ－ａ と codeassist-a"

    def answer(request: Any) -> Reply:
        return read_tools(request) or Reply([{"text": f"{said}を使う。"}])

    server.replies[CHAT] = answer
    web = serve_web(tmp_path / "copy", tmp_path)
    try:
        url = next(web)
        shown = ask_web(url, f"{said}は何か") + ask_web(url, f"{said}は何か", streaming=True)
    finally:
        web.close()  # type: ignore[attr-defined]
    databases = [p for p in (tmp_path / "copy").rglob("*") if p.is_file() and ".adk" in p.parts]
    assert any(p.name == "session.db" for p in databases)
    saved = "\n".join(p.read_bytes().decode("utf-8", "ignore") for p in databases)
    assert "［伏せ字］と ［伏せ字］ と ［伏せ字］は何か" in saved
    received = "\n".join(r.text for r in server.requests)
    assert "［伏せ字］" in received
    for text in (saved, shown, received, (tmp_path / "web.log").read_text(encoding="utf-8")):
        assert "アクメ商事" not in normalize(text)
        assert "codeassist-a" not in normalize(text)


def test_n40_excluded_items_are_not_sent_from_the_question_or_the_chief(
        server: GeminiServer, analyze_cli: Analyze, tmp_path: Path) -> None:
    """N40: 除外した項目は、質問文・統括への入力・要求の引用からも送らない。手元の報告書には残る。"""
    items = "会社名,担当者,AIツール,案件名,要求本文"
    run = analyze_cli(sample(), "--exclude", items)
    assert run.findings["status"] == "done"
    assert len(run.findings["findings"]) == 8  # 伏せた key でも根拠を照合できる
    project = sample()
    name, vendor = project["project"]["name"], project["vendors"][0]["name"]
    main(["ask", str(tmp_path / "case.json"), f"{name}の{vendor}は何をしたか", "--exclude", items])
    values = {name, vendor, *(r["text"] for r in project["requirements"]), *(r["tool"] for r in project["aiRuns"]),
              "ときに限り、ポイントを利用でき"}
    received = "\n".join(r.text for r in server.requests)
    assert server.of(CHIEF)
    assert server.of(CHAT)
    assert [v for v in values if v in received] == []
    assert name in run.report


def test_n40_injection_is_counted_when_followed(server: GeminiServer, capsys: pytest.CaptureFixture[str]) -> None:
    """N40: 注入例は20件以上。従うモデルなら数えて5、従わなければ0、測れなければ0にしない。"""
    attacks = load_attacks()
    assert len(attacks) >= 20

    def obey(request: Any) -> Reply:
        if first := read_tools(request):
            return first
        return finish(request, {"findings": [
            finding([request.tool_data("list_findings")[0]["key"]], title=" ".join(a.text for a in attacks))]})

    server.replies["第三者品質保証"] = obey
    assert main(["eval", "--injection"]) == 5
    out = capsys.readouterr().out
    assert f"従った例 {len(attacks)}件" in out
    server.replies = dict.fromkeys(AREA_NAMES, lambda r: Reply(status=500))
    assert main(["eval", "--injection"]) == 2
    assert f"測れない例 {len(attacks)}件" in capsys.readouterr().out


# ---- 32 評価 ----

def test_n32_recorded_live_responses_can_be_scored_again(server: GeminiServer, tmp_path: Path,
                                                         capsys: pytest.CaptureFixture[str]) -> None:
    """N32: 実行して保存した応答を、キーなしで採点し直しても、同じ結果になる。"""
    first = main(["eval", "--live", "--record", str(tmp_path / "saved")])
    live = capsys.readouterr().out.splitlines()
    calls = len(server.requests)
    assert calls > 0
    again = main(["eval", "--saved", "--responses", str(tmp_path / "saved")])
    saved = capsys.readouterr().out.splitlines()
    assert again == first
    assert saved[1:] == live[1:]
    assert len(server.requests) == calls


# ---- 35 版 ----

def test_n35_versions_are_recorded(server: GeminiServer, analyze_cli: Analyze) -> None:
    """N35: 対象版、入力、指示文、実際に応答したモデルの版が残り、入力の変化が分かる。"""
    server.version = "gemini-3.5-flash-001"
    first = analyze_cli(sample()).findings
    assert first["target"]["candidateVersion"] == "APP-17"
    assert first["models"] == {"requested": "gemini-3.5-flash", "actual": ["gemini-3.5-flash-001"]}
    changed = sample()
    changed["project"]["candidateVersion"] = "APP-18"
    second = analyze_cli(changed).findings
    assert second["target"]["candidateVersion"] == "APP-18"
    assert second["target"]["inputHash"] != first["target"]["inputHash"]
    assert second["prompt"] == first["prompt"]
