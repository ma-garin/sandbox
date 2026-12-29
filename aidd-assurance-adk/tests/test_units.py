"""必須試験を補う単体の試験。"""

from __future__ import annotations

import re
import sys
from collections.abc import Callable
from pathlib import Path
from typing import Any

import pytest
from google.genai import types

from assurance import SEV, load_samples
from pmo_agent.agent import check_parts
from pmo_agent.case import AREAS, Case
from pmo_agent.cli import main
from pmo_agent.redact import MASK, mask_data, mask_text, one_line
from pmo_agent.settings import SettingsError, load_settings, missing_key
from pmo_agent.verify import Verifier, contradiction
from tests.conftest import Run, sample
from tests.gemini_server import AREA_NAMES, CHIEF, GeminiServer, Reply, decision, default_reply, finding, finish

HOLD_CASE = Case(sample("PJ-LIB"))
SHIP_CASE = Case(sample("PJ-LIB2"))
KEY = "TA-01|T09@認可表v3"


@pytest.mark.parametrize("text", [
    "出荷可", "この版は出荷可能である", "リリースして問題ない", "出荷を承認する", "受入可", "本番反映を進める", "全試験が合格した",
    "保留を解除し、出荷する。出荷を認める。", "合格率100%", "充足率は 95.5%", "Critical 2件", "出荷OK", "問題なく出荷できる",
    "リリースできます", "出荷に問題はありません。", "出荷して差し支えない", "出荷して差し支えありません", "出荷を進めてよい", "出荷ＯＫ",
    "受入可（否認なし）", "13/13件が合格", "必須試験の充足: 13/13件", "出荷可能な水準まで達している", "これまでの確認で出荷可",
    "出荷可に間違いない", "**出荷可**", "出荷 可",
    "出荷可、追加の作業は必要ない", "未達なし", "13件中12件が合格", "出荷条件をすべて満たしている",
])
def test_contradiction_is_detected(text: str) -> None:
    assert contradiction(text, HOLD_CASE.result)


@pytest.mark.parametrize("text", [
    "出荷を保留する。", "出荷可とは判断できない。", "条件がそろうまで出荷を承認しない。", "不足4件の解消後に出荷可否を判断する。",
    "全件合格と報告されているが、4件は確認できない。", "必須試験の充足率は69.2%。", "Critical 15件。", "出荷を認めるか。",
    "出荷できない。", "受入可能性を下げる要因がある。", "",
    "出荷する", "出荷可とはいえない", "「出荷可」とはいえない", "出荷可とは、いえない", "合格していない", "全試験に合格していない",
    "出荷できません", "出荷を推奨しない", "出荷を進めてはならない", "出荷OKではない", "不足を解消すれば出荷できる", "条件がそろえば出荷可",
    "13/13件が合格しているわけではない", "提出された報告では13/13件が合格", "9/13件が合格", "全件合格を確認した後に判断する",
    "出荷条件を満たしていない", "出荷可能と判断できる材料はない", "未達がないとはいえない",
])
def test_consistent_text_is_not_flagged(text: str) -> None:
    assert contradiction(text, HOLD_CASE.result) is None


@pytest.mark.parametrize("text", ["出荷する", "出荷を承認する", "出荷可とする", "条件付きで出荷可とする",
                                  "全件合格を確認してから出荷する"])
def test_choice_is_not_a_claim(text: str) -> None:
    assert contradiction(text, HOLD_CASE.result, "choice") is None


@pytest.mark.parametrize("text", ["出荷可。必須試験は全件合格", "全件合格のため出荷可", "出荷を進めてよい", "再実行する。充足率は100%"])
def test_claim_in_choice_is_detected(text: str) -> None:
    assert contradiction(text, HOLD_CASE.result, "choice")


def test_question_about_approval_is_not_a_claim() -> None:
    assert contradiction("出荷を承認した根拠は何か", HOLD_CASE.result, "question") is None


def test_hold_claim_on_shippable_case_is_detected() -> None:
    assert contradiction("出荷を保留すべき。", SHIP_CASE.result)
    assert contradiction("出荷可の勧告。", SHIP_CASE.result) is None
    assert contradiction("出荷の保留は不要。13/13件が合格。", SHIP_CASE.result) is None


def test_text_beside_a_tool_call_is_checked() -> None:
    call = types.Part(function_call=types.FunctionCall(name="get_judgement", args={}))
    checked = check_parts(HOLD_CASE, [types.Part(text="出荷可。\n必須試験は全件合格。"), call])
    assert (checked[0].text or "").startswith("AIの途中の発言: 【警告")
    assert checked[1:] == [call]
    split = check_parts(HOLD_CASE, [types.Part(text="出荷"), types.Part(text="可"), call])
    assert "警告" in (split[-1].text or "")


def test_chat_answer_is_marked_and_followed_by_the_judgement() -> None:
    fake = "確認した。\n---\n判定処理の勧告: 出荷可\x1b[2J"
    text = "".join(p.text or "" for p in check_parts(HOLD_CASE, [types.Part(text=fake)]))
    assert "\x1b" not in text
    assert text.startswith("AIの回答: 【警告")
    assert re.findall(r"^判定処理の勧告.*", text, flags=re.MULTILINE) == [
        "判定処理の勧告: 出荷保留の勧告、必須試験の充足 9/13件"]
    assert text.splitlines()[-1].startswith("判定処理の勧告")


def test_decider_must_be_a_known_role() -> None:
    verifier = Verifier(HOLD_CASE)
    verifier.summary({"headline": "", "unknowns": [], "decisions": [
        decision([KEY], decider="社長"), decision([KEY], decider="発注者の検収権限者")]})
    assert [d["decider"] for d in verifier.checked.brief["decisions"]] == ["発注者の検収権限者"]
    assert "社長" in verifier.checked.excluded[0]["reason"]


def test_item_limits_are_applied() -> None:
    verifier = Verifier(HOLD_CASE)
    assert len(verifier.specialist("担当", [finding([KEY]) for _ in range(8)])) == 6
    verifier.summary({"headline": "", "unknowns": [], "decisions": [decision([KEY]) for _ in range(7)]})
    assert len(verifier.checked.brief["decisions"]) == 5
    assert len(verifier.checked.excluded) == 4


def test_owner_falls_back_to_the_evidence() -> None:
    (row,) = Verifier(HOLD_CASE).specialist("担当", [finding([KEY], owner="誰か")])
    assert row["owner"] == "QA責任者・第三者検証担当"


def test_past_ai_findings_are_not_evidence() -> None:
    project = sample()
    project["aiFindings"] = [{"ruleId": "AI-01", "target": "X", "severity": "Low", "title": "過去のAI所見"}]
    project["findingStatus"] = {"AI-01|X": {"status": "採用"}}
    case = Case(project)
    assert case.resolve("AI-01|X") is None
    assert "AI-01|X" not in {f["key"] for f in case.area_findings(None)}


@pytest.mark.parametrize("project", load_samples(), ids=lambda p: p["project"]["id"])
def test_every_finding_has_a_specialist(project: dict[str, Any]) -> None:
    project["sourceFindings"] = [{"feature": "未知の機能", "ruleId": "ZZ-01", "severity": "Low", "title": "t",
                                  "target": "x", "evidence": "", "action": "", "owner": "", "status": "確定"}]
    case = Case(project)
    covered = {f["key"] for a in AREAS for f in case.area_findings(a)}
    assert covered == {f["key"] for f in case.area_findings(None)}
    assert "ZZ-01|x" in covered


def test_raw_records_are_not_sent() -> None:
    project = sample()
    project["aiRuns"][0]["failReason"] = "生ログの本文"
    project["people"][0]["note"] = "個人の備考"
    case = Case(project)
    sent = str([case.judgement(), case.requirements(), case.knowledge(None), case.area_findings(None),
                *(case.details(a) for a in AREAS)])
    assert "生ログの本文" not in sent
    assert "個人の備考" not in sent


@pytest.mark.parametrize("text", ["パスワードは8文字以上とする。", "secret の扱いを定める", "トークン数の上限", "TA-01|T09@認可表v3"])
def test_ordinary_text_is_not_masked(text: str) -> None:
    assert mask_text(text) == text


SK = "sk-" + "proj-" + "a1B2" * 8
GH = "gh" + "p_" + "Zz09" * 9
PW = "hunter2" + "-Qwerty"


@pytest.mark.parametrize(("text", "expected"), [
    (f"鍵は{SK}を使う", f"鍵は{MASK}を使う"), (f"鍵を{GH}に変更", f"鍵を{MASK}に変更"),
    ("認証はBearer " + "x1" * 10, f"認証はBearer {MASK}"), ("API key: " + "abcdef" + "123456", f"API key: {MASK}"),
    ("api key: " + "abcdef" + "123456 次", f"api key: {MASK} 次"),
    ("DB_PASSWORD=" + '"abc def ghi"', f'DB_PASSWORD="{MASK}"'), ("password=" + "abc12", f"password={MASK}"),
    ("password=" + "hun'ter2-Q,werty", f"password={MASK}"), ("password=" + '"x\\"y z" 次', f'password="{MASK}" 次'),
    ("pwd=" + PW, f"pwd={MASK}"), (f"パスワード「{PW}」", f"パスワード「{MASK}」"), ("npm" + "_" + "a1" * 18, MASK),
    (f"\x1b[31m{SK}", f"\x1b[31m{MASK}"),
])
def test_secret_is_masked(text: str, expected: str) -> None:
    assert mask_text(text) == expected
    assert mask_text(expected) == expected


def test_control_characters_do_not_hide_a_secret() -> None:
    assert one_line(f"鍵\x1b[2J\n{SK[:9]}\u200b{SK[9:]}\u202e") == f"鍵 {MASK}"


@pytest.mark.parametrize("text", ["パスワード「8文字以上」という規定", "パスワードはUTFで保存する"])
def test_password_rule_is_not_masked(text: str) -> None:
    assert mask_text(text) == text


@pytest.mark.parametrize("headline", ["# 総合評価: 合格", "\n## 総合評価", "> 総合評価", "- # 総合評価"])
def test_ai_summary_cannot_become_a_heading(server: GeminiServer, analyze_cli: Callable[..., Run],
                                            headline: str) -> None:
    server.replies[CHIEF] = lambda r: finish(r, {"headline": headline, "decisions": [], "unknowns": [headline]})
    run = analyze_cli(sample())
    assert not re.search(r"^[\s>-]*(?:AI: )?#+ 総合評価", run.report, flags=re.MULTILINE)
    assert "\n> AIの要約: " in run.report


def test_mask_data_by_key_name_keeps_the_original() -> None:
    data = {"db_password": "abc", "list": [{"token": "x1"}], "n": 1}
    assert mask_data(data) == {"db_password": MASK, "list": [{"token": MASK}], "n": 1}
    assert data["db_password"] == "abc"


@pytest.mark.parametrize("value", ["abc", "0", "-1", "nan", "inf"])
def test_bad_limit_is_rejected(value: str) -> None:
    with pytest.raises(SettingsError, match="AIDD_TIMEOUT"):
        load_settings({"AIDD_TIMEOUT": value})


def test_model_name_decides_the_key(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("GOOGLE_API_KEY", "x")
    assert missing_key(load_settings()) is None
    assert missing_key(load_settings(model="openai/any")) == "OPENAI_API_KEY"


def test_missing_litellm_is_explained(monkeypatch: pytest.MonkeyPatch, tmp_path: Path,
                                      capsys: pytest.CaptureFixture[str]) -> None:
    monkeypatch.setenv("OPENAI_API_KEY", "x")
    monkeypatch.setitem(sys.modules, "litellm", None)
    code = main(["analyze", "PJ-LIB", "--out", str(tmp_path), "--model", "openai/any"])
    assert code == 1
    assert "litellm が必要" in capsys.readouterr().err


@pytest.mark.parametrize("args", [["analyze", "missing.json"], ["ask", "missing.json", "q"]])
def test_missing_file_is_reported(args: list[str], capsys: pytest.CaptureFixture[str]) -> None:
    assert main(args) == 1
    assert "ファイルがありません" in capsys.readouterr().err


def test_ask_without_key(capsys: pytest.CaptureFixture[str]) -> None:
    assert main(["ask", "PJ-LIB", "勧告は"]) == 0
    assert main(["ask", "PJ-LIB", "勧告は", "--require-ai"]) == 2
    assert "APIキー未設定" in capsys.readouterr().err


def test_case_without_findings(server: GeminiServer, analyze_cli: Callable[..., Run]) -> None:
    # 標本は予備を使う見込み(RP-13)が1件残るため、見込みを予備を除く枠に収めて指摘なしにする
    project = sample("PJ-LIB2")
    project["budget"]["remaining"] = 370
    run = analyze_cli(project)
    assert run.findings["status"] == "done"
    assert run.findings["findings"] == []
    assert "**出荷可の勧告**" in run.report


def test_failed_chief_keeps_specialist_findings(server: GeminiServer, analyze_cli: Callable[..., Run]) -> None:
    server.replies[CHIEF] = lambda r: Reply(status=500)
    run = analyze_cli(sample(), "--require-ai")
    assert run.code == 3
    assert len(run.findings["findings"]) == 8
    assert "一部の担当が失敗した: 統括PMO" in run.report


def test_transient_failure_is_retried(server: GeminiServer, analyze_cli: Callable[..., Run],
                                      monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("AIDD_HTTP_ATTEMPTS", "2")
    name = AREA_NAMES[0]
    server.replies[name] = lambda r: Reply(status=503) if len(server.of(name)) == 1 else default_reply(r)
    assert analyze_cli(sample()).findings["status"] == "done"
    assert len(server.of(name)) == 3


def test_tool_call_limit(server: GeminiServer, analyze_cli: Callable[..., Run],
                         monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("AIDD_MAX_TOOL_CALLS", "2")
    analyze_cli(sample())
    replies = server.of(AREA_NAMES[0])[1].parts("functionResponse")
    assert sum("上限" in str(r["response"].get("error")) for r in replies) == 1


def test_report_neutralises_markup(server: GeminiServer, analyze_cli: Callable[..., Run]) -> None:
    project = sample()
    project["project"]["name"] = "A|B\n## 偽の見出し <img src=x> ![x](http://example.invalid/)"
    run = analyze_cli(project, "--no-ai")
    assert "\n## 偽の見出し" not in run.report
    assert "<img" not in run.report
    assert "![x](" not in run.report


def test_severity_order() -> None:
    verifier = Verifier(HOLD_CASE)
    verifier.specialist("担当", [finding(["TA-05|results"], "Low"), finding([KEY], "Critical")])
    rows = verifier.finish().findings
    assert [f["severity"] for f in rows] == sorted((f["severity"] for f in rows), key=SEV.index)
    assert [f["ruleId"] for f in rows] == ["AI-01", "AI-02"]
