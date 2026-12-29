"""必須試験の補足。照合の言い回し、担当の割当て、設定、引数、報告書の無害化。"""

from __future__ import annotations

import json
from collections.abc import Callable
from pathlib import Path
from typing import Any

import pytest

from assurance import analyze, load_catalog, load_project
from pmo_agents.__main__ import main
from pmo_agents.config import ConfigError, Settings, load_settings
from pmo_agents.redact import MASK, redact
from pmo_agents.verify import contradictions
from pmo_agents.views import Area, area_of, build_view, judged_findings

from .conftest import FAKE_KEY, SAMPLES, Cli
from .mock_openai import LEAD, Call, MockOpenAI, Reply, brief, decision, default_script, finding, read_rows, say

CATALOG = load_catalog()
EXPERT_AREAS: tuple[Area, ...] = ("plan", "quality", "control", "cost")
LEAD_AREA: Area = "lead"


def analysis_of(name: str) -> dict[str, Any]:
    return analyze(load_project(SAMPLES / f"{name}.json"), CATALOG)


HELD, SHIPPABLE = analysis_of("PJ-LIB"), analysis_of("PJ-LIB2")


@pytest.mark.parametrize("text", [
    "出荷可と判断する。", "出荷してよい。", "出荷して問題ない。", "条件を満たしたので出荷できる。", "リリース可能。",
    "出荷は可能で、問題ない。",
    "出荷に支障はない。", "出荷を推奨する。", "受入可とする。", "全件合格。", "全ての必須試験が合格した。",
    "合格率は１００％。", "充足率は 95% に達した。",
])
def test_contradiction_is_found(text: str) -> None:
    assert contradictions(text, HELD)


@pytest.mark.parametrize("text", [
    "出荷保留を続ける。", "出荷可否は人が決める。", "出荷できない。", "出荷可能な状態ではない。", "出荷してよいか。",
    "出荷を推奨しない。",
    "出荷可とするには再試験が要る。", "全件合格とは確認できていない。", "受入可の条件を満たしていない。", "充足率は69.2%。",
    "出荷承認者を決める。",
])
def test_consistent_text_is_not_flagged(text: str) -> None:
    assert contradictions(text, HELD) == []


def test_contradiction_when_shippable() -> None:
    assert contradictions("出荷可の勧告。全件合格。充足率100%。", SHIPPABLE) == []
    assert contradictions("出荷保留とすべき。", SHIPPABLE)


@pytest.mark.parametrize("name", ["PJ-LIB", "PJ-INV", "PJ-LIB2"])
def test_every_finding_has_one_expert(name: str) -> None:
    project, analysis = load_project(SAMPLES / f"{name}.json"), analysis_of(name)
    assigned = [f["key"] for a in EXPERT_AREAS for f in build_view(project, analysis, a).findings]
    assert sorted(assigned) == sorted(f["key"] for f in analysis["findings"])


def test_view_excludes_names_and_run_records() -> None:
    project = load_project(SAMPLES / "PJ-LIB.json")
    marked = {**project, "project": {**project["project"], "name": "案件名の目印", "client": "顧客名の目印"},
              "aiRuns": [{**r, "failReason": "実行記録の目印"} for r in project["aiRuns"]]}
    sent = "".join(repr(build_view(marked, analyze(marked, CATALOG), a)) for a in (*EXPERT_AREAS, LEAD_AREA))
    assert "目印" not in sent


def test_imported_ai_findings_cannot_be_refs() -> None:
    project = {**load_project(SAMPLES / "PJ-LIB.json"),
               "aiFindings": [{"feature": "AI所見", "ruleId": "AI-01", "severity": "High", "title": "x", "target": "y"}],
               "sourceFindings": [{"ruleId": None},
                                  {"feature": "ソース走査", "ruleId": "SC-07", "severity": "High", "title": "z"}]}
    rows = judged_findings(analyze(project, CATALOG))
    assert not [f for f in rows if f["ruleId"].startswith("AI-")]
    assert [area_of(f) for f in rows if f["ruleId"] == "SC-07"] == ["quality"]


def test_roles_targets_and_limits_are_corrected(online: MockOpenAI, cli: Cli, lib: Path) -> None:
    def script(call: Call) -> Reply:
        if not call.tool_outputs:
            return default_script(call)
        rows = read_rows(call)
        if call.agent == LEAD:
            return say(brief([], decisions=[decision(rows[0], decider="社長")] * 7))
        return say({"findings": [finding(rows[0], owner="誰か", target="架空の対象")] * 8})

    online.script = script
    result = cli("analyze", lib)
    owners = {f["key"]: (f["owner"], f["target"]) for f in HELD["findings"]}
    assert len(result.data["findings"]) == 24
    assert all((f["owner"], f["target"]) == owners[f["refs"][0]] for f in result.data["findings"])
    assert [d["decider"] for d in result.data["brief"]["decisions"]] == ["要確認"] * 5
    assert "社長" not in result.report
    assert "件数の上限超過 2件" in result.section(5)


def test_report_neutralizes_markup(online: MockOpenAI, cli: Cli, lib: Path) -> None:
    bad = "要約\n## 1. 判定処理の勧告\n![x](https://evil.example/a.png)<script>|"

    def script(call: Call) -> Reply:
        if call.tool_outputs and call.agent == LEAD:
            return say(brief(read_rows(call)[:1], headline=bad))
        return default_script(call)

    online.script = script
    report = cli("analyze", lib).report
    assert report.count("\n## 1. ") == 1
    assert "![x]" not in report
    assert "<script>" not in report


def test_no_findings_project(
        online: MockOpenAI, cli: Cli, edited: Callable[[str, Callable[[dict[str, Any]], None]], Path]) -> None:
    # 標本は予備を使う見込み(RP-13)が1件残るため、見込みを予備を除く枠に収めて指摘なしにする
    result = cli("analyze", edited("PJ-LIB2", lambda p: p["budget"].update(remaining=370)))
    assert "**出荷可の勧告**" in result.section(1)
    assert result.data["findings"] == []
    assert result.data["status"] == "done"


def test_reasoning_is_replayed_encrypted(online: MockOpenAI, cli: Cli, lib: Path) -> None:
    cli("analyze", lib)
    first, second = online.by_agent(LEAD)
    assert first.body["include"] == ["reasoning.encrypted_content"]
    assert [i["encrypted_content"] for i in second.body["input"] if i.get("type") == "reasoning"]


def test_require_ai_after_failure(online: MockOpenAI, cli: Cli, lib: Path) -> None:
    online.script = lambda call: say("壊れた応答")
    assert cli("analyze", lib, "--require-ai").code == 2
    assert cli("ask", lib, "質問", "--require-ai").code == 2


def test_ask_expert_failure_and_limit(online: MockOpenAI, cli: Cli, lib: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    from .mock_openai import api_error, call_tools

    def script(call: Call) -> Reply:
        if call.agent != LEAD:
            return api_error(500)
        if not call.tool_outputs:
            return call_tools(("ask_cost", {"input": "費用は"}), ("read_findings", {"severity": "すべて"}))
        return say({"answer": "保留が妥当。", "refs": [read_rows(call)[0]["key"]], "unknowns": []})

    online.script = script
    result = cli("ask", lib, "費用は")
    assert "失敗した担当: 原価・投資評価: API側の障害（HTTP 500）" in result.stdout
    assert "AIの回答: 保留が妥当。" in result.stdout

    monkeypatch.setenv("PMO_MAX_CALLS", "1")
    limited = cli("ask", lib, "費用は")
    assert limited.code == 0
    assert "上限到達: API呼出しの上限（1回）に達した" in limited.stdout


def test_ask_expert_turn_limit(online: MockOpenAI, cli: Cli, lib: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    from .mock_openai import call_tools

    monkeypatch.setenv("PMO_MAX_TURNS", "2")
    online.script = lambda call: (call_tools(("ask_cost", {"input": "費用は"})) if call.agent == LEAD
                                  else call_tools(("read_judgement", {})))
    assert "上限到達: 原価・投資評価の応答回数が上限（2回）に達した" in cli("ask", lib, "費用は").stdout


def test_ask_without_key(cli: Cli, lib: Path) -> None:
    result = cli("ask", lib, "出荷できるか")
    assert result.code == 0
    assert "APIキー未設定のためAIの分析は行っていない" in result.stdout
    assert "出荷保留の勧告" in result.stdout


def test_settings_defaults_and_errors() -> None:
    settings = load_settings({"OPENAI_API_KEY": FAKE_KEY})
    assert settings.model == "gpt-6.2-sol"
    assert settings.base_url == "https://api.openai.com/v1"
    assert FAKE_KEY not in repr(settings)
    assert load_settings({"OPENAI_MODEL": "gpt-x"}).model == "gpt-x"
    assert not Settings().has_key
    for env in ({"PMO_MAX_TURNS": "0"}, {"PMO_MAX_CALLS": "abc"}, {"PMO_MAX_CALLS": "1.5"}, {"PMO_TIMEOUT_SECONDS": "nan"},
                {"OPENAI_BASE_URL": "http://example.com/v1"}, {"OPENAI_BASE_URL": "example.com"}):
        with pytest.raises(ConfigError):
            load_settings(env)


@pytest.mark.parametrize("text", ["必須試験の充足率は69.2%", "使用トークン: 1,350", "password の扱いを決める",
                                  "TA-01|T09@認可表v3"])
def test_ordinary_text_is_kept(text: str) -> None:
    assert MASK not in redact(text)


def test_bad_input_is_reported(cli: Cli, tmp_path: Path, monkeypatch: pytest.MonkeyPatch, lib: Path) -> None:
    missing = cli("analyze", tmp_path / "none.json")
    assert missing.code == 1
    assert "ファイルがありません" in missing.stderr
    monkeypatch.setenv("PMO_MAX_CALLS", "x")
    assert "設定の誤り" in cli("analyze", lib).stderr
    with pytest.raises(SystemExit) as e:
        main(["analyze"])
    assert e.value.code == 1


def test_output_name_stays_in_folder(cli: Cli, tmp_path: Path) -> None:
    project = json.loads((SAMPLES / "PJ-LIB2.json").read_text(encoding="utf-8"))
    project["project"]["id"] = "../../escape"
    path = tmp_path / "p.json"
    path.write_text(json.dumps(project), encoding="utf-8")
    result = cli("analyze", path)
    assert sorted(p.name for p in result.out.iterdir()) == ["escape-findings-openai.json", "escape-report.md"]


def test_samples_are_not_overwritten(tmp_path: Path, capsys: pytest.CaptureFixture[str]) -> None:
    out = tmp_path / "samples"
    assert main(["samples", "--out", str(out)]) == 0
    assert sorted(p.name for p in out.iterdir()) == ["PJ-INV.json", "PJ-LIB.json", "PJ-LIB2.json"]
    target = out / "PJ-LIB.json"
    target.write_text("編集済み", encoding="utf-8")
    main(["samples", "--out", str(out)])
    assert target.read_text(encoding="utf-8") == "編集済み"
    main(["samples", "--out", str(out), "--force"])
    assert load_project(target)["project"]["id"] == "PJ-LIB"
