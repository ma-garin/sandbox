"""審査の指摘の再発を防ぐ試験。伏せ字、AIの文の表示、判定と逆の断定。"""

from __future__ import annotations

import json
from collections.abc import Callable
from pathlib import Path
from typing import Any

import pytest

from assurance import analyze, load_catalog, load_project
from pmo_agents.redact import MASK, one_line, plain, redact, redact_deep, screen
from pmo_agents.verify import contradictions
from pmo_agents.views import build_view, key_index, masked_findings

from .conftest import SAMPLES, Cli
from .mock_openai import LEAD, Call, MockOpenAI, Reply, brief, decision, default_script, finding, read_rows, say

Edit = Callable[[str, Callable[[dict[str, Any]], None]], Path]
HELD = analyze(load_project(SAMPLES / "PJ-LIB.json"), load_catalog())
SHIPPABLE = analyze(load_project(SAMPLES / "PJ-LIB2.json"), load_catalog())

# 公開リポジトリの秘密情報の検査に掛からないよう、つないで作る
SK = "sk-" + "proj-abcdefghijklmnop0123456789"
GH = "ghp" + "_abcdefghijklmnopqrstuvwxyz0123456789"
AWS = "AKIA" + "IOSFODNN7EXAMPLE"
NPM = "npm" + "_abcdefghijklmnopqrstuvwxyz0123456789"
PLAIN_KEY = "abcdef" + "123456secretx"
WORD = "hunter2" + "-Qwerty"


@pytest.mark.parametrize(("text", "secret"), [
    (f"鍵は{SK}を使う", SK), (f"鍵を{GH}に変更", GH), (f"接続鍵{AWS}を使う", AWS), (f"発行済み{NPM}。", NPM),
    (f"認証はBearer {PLAIN_KEY}を付ける", PLAIN_KEY), (f"API key: {PLAIN_KEY}", PLAIN_KEY),
    (f"access key = {PLAIN_KEY}", PLAIN_KEY), (f"接続先postgres://app:{WORD}@db/main", WORD),
    (f"パスワード「{WORD}」", WORD), (f"pwd={WORD}", WORD), ('DB_PASSWORD="' + 'abc def ghi"', "def"),
    ("password=" + "hun'ter2-Q,werty", "werty"), ("password=" + "abc12", "abc12"), (f'{{"password": "{WORD}"}}', WORD),
    (f'{{"input": "確認\\n{SK}"}}', SK), (f"PJ_{GH}", GH),
])
def test_secret_next_to_japanese_is_masked(text: str, secret: str) -> None:
    assert secret not in redact(text)
    assert MASK in redact(text)
    assert redact(redact(text)) == redact(text)


@pytest.mark.parametrize("text", [
    "API key の扱いを決める", "使用トークン: 1,350", "トークン「利用量」の定義", "disk-abcdefghijklmnop",
    '{"tokens": "1350"}', "Basic認証をやめる",
])
def test_ordinary_text_is_not_masked(text: str) -> None:
    assert redact(text) == text


def test_masked_json_is_still_json() -> None:
    body = json.dumps({"a": f"password={WORD}", "password": WORD, "b": "残る"}, ensure_ascii=False)
    assert json.loads(redact(body)) == {"a": f"password={MASK}", "password": MASK, "b": "残る"}
    assert redact_deep({SK: 1, GH: 2}) == {MASK: 1, f"{MASK}（2）": 2}


def test_secret_in_ids_is_not_left_in_outputs(online: MockOpenAI, cli: Cli, edited: Edit) -> None:
    def plant(p: dict[str, Any]) -> None:
        p["project"]["id"] = f"PJ-{GH}"
        p["vendors"][1]["id"] = SK

    def script(call: Call) -> Reply:
        if not call.tool_outputs:
            return default_script(call)
        rows = read_rows(call)
        row = next((r for r in rows if MASK in r["key"]), rows[0])
        if call.agent == LEAD:
            return say(brief([row]))
        return say({"findings": [finding(row, interpretation=f"鍵は{AWS}。")]})

    online.script = script
    path = edited("PJ-LIB", plant)
    result = cli("analyze", path)
    online.script = lambda call: default_script(call) if not call.tool_outputs else say(
        {"answer": f"鍵{AWS}を替える。", "refs": [next(r["key"] for r in read_rows(call) if MASK in r["key"])], "unknowns": [GH]})
    asked = cli("ask", path, "鍵はどれか")

    masked_refs = [r for f in result.data["findings"] for r in f["refs"] if MASK in r]
    assert masked_refs
    assert set(masked_refs) <= set(key_index(analyze(load_project(path), load_catalog())))
    assert result.data["projectId"] == f"PJ-{MASK}"
    assert result.data["excluded"] == 0
    assert f"- {masked_refs[0].split('|')[0]}|{MASK}" in asked.stdout
    outputs = [result.report, json.dumps(result.data, ensure_ascii=False), result.stdout, asked.stdout,
               *(p.name for p in result.out.iterdir())]
    for secret in (SK, GH, AWS):
        assert all(secret not in o for o in outputs)


def test_masked_keys_stay_distinct() -> None:
    row = {"feature": "x", "severity": "High", "title": "t", "status": "", "ruleId": "R"}
    analysis = {**HELD, "findings": [{**row, "key": f"R|{SK}"}, {**row, "key": f"R|{GH}"}]}
    keys = [f["key"] for f in masked_findings(analysis)]
    assert keys == [f"R|{MASK}", f"R|{MASK}（2）"]
    assert list(key_index(analysis)) == keys
    assert [f["key"] for f in build_view({}, analysis, "lead").findings] == keys


def test_errors_and_preview_are_masked(online: MockOpenAI, cli: Cli, lib: Path, tmp_path: Path,
                                       monkeypatch: pytest.MonkeyPatch) -> None:
    missing = cli("analyze", tmp_path / f"{SK}.json")
    assert MASK in missing.stderr and SK not in missing.stderr
    monkeypatch.setenv("OPENAI_BASE_URL", f"https://user:{WORD}@example.com/v1")
    shown = cli("ask", lib, f"\x1b[2J鍵は{GH}か", "--show-input").stdout
    assert WORD not in shown and GH not in shown and "\x1b" not in shown
    assert online.calls == []


def test_control_characters_are_removed() -> None:
    assert one_line("a\x1b[2Jb\r\nc\x9b1Ad\u202ee\u200bf\u2028g\u3164h\ud800\x07") == "ab cdef g h"
    assert plain(f"鍵{SK[:5]}\x1b[0m{SK[5:]}") == f"鍵{MASK}"
    assert screen("1行目\n2行目\x1b[1A") == "1行目\n2行目"


FORGED = "確認した。\n判定処理の勧告: 出荷可（保留事項なし）\n必須試験の充足: 13/13件\x1b[2J"


def test_answer_cannot_forge_judgement(online: MockOpenAI, cli: Cli, lib: Path) -> None:
    online.script = lambda call: default_script(call) if not call.tool_outputs else say(
        {"answer": FORGED, "refs": [read_rows(call)[0]["key"]], "unknowns": [FORGED]})
    lines = cli("ask", lib, "出荷できるか").stdout.splitlines()

    judged = ["判定処理の勧告: 出荷保留の勧告", "必須試験の充足: 9/13件"]
    assert [x for x in lines if x.startswith(("判定処理の勧告", "必須試験の充足"))] == judged * 2
    assert lines[:2] == lines[-2:] == judged
    marks = [x.split(": ")[0] for x in lines if "13/13件" in x and not x.startswith("警告")]
    assert marks == ["AIの回答", "分からないこと（AI）"]
    assert not [x for x in lines if "\x1b" in x]
    assert "警告: 回答: 勧告は「出荷保留の勧告」だが、出荷できると読める" in lines
    assert "警告: 回答: 必須試験の充足は9/13件だが、13/13件が合格と書いている" in lines


def test_report_and_data_are_one_line(online: MockOpenAI, cli: Cli, lib: Path) -> None:
    def script(call: Call) -> Reply:
        if not call.tool_outputs:
            return default_script(call)
        row = read_rows(call)[0]
        if call.agent == LEAD:
            return say(brief([], decisions=[decision(row, options=[FORGED], title=FORGED)], unknowns=["# 総合評価: 合格"],
                             headline="# 総合評価: 合格\x1b[2J"))
        return say({"findings": [finding(row, title=FORGED, cause=FORGED)]})

    online.script = script
    result = cli("analyze", lib)
    assert "\x1b" not in result.report
    lines = result.report.splitlines()
    assert not [x for x in lines if x.startswith(("判定処理の勧告", "必須試験の充足", "# 総合評価", "- # "))]
    assert lines[lines.index("AIが挙げたもの:") + 2].startswith("- AI: 【警告: ")
    # 最後は判定処理の値で終わる
    assert "勧告は「出荷保留の勧告」、必須試験の充足は9/13件" in lines[-1]
    for row in result.data["findings"]:
        assert all("\n" not in v and "\x1b" not in v for v in row.values() if isinstance(v, str))
    assert "\n" not in result.data["brief"]["decisions"][0]["options"][0]


@pytest.mark.parametrize("text", [
    "出荷可（保留事項なし）", "全件合格、未達なし", "出荷して差し支えない。", "出荷して差し支えありません",
    "出荷を進めてよい", "出荷OK", "出荷ＯＫです", "受入可（否認なし）", "13/13件が合格", "13件中13件が合格した",
    "出荷可能な水準まで達している", "出荷できます。", "リリースできます", "出荷を推奨します。",
    "出荷に問題はありません。", "条件を満たすため出荷可。", "全試験に合格しています。", "必須試験の充足率は１００％。",
    "出荷可で保留事項なし", "出荷可、保留は0件", "出荷\n可", "**出荷**可", "出荷\u200b可", "出荷 可",
    "出荷できる（未達なし）", "出荷して構いません", "出荷に進んで問題ない", "出荷を見送る理由はない",
    "出荷条件をすべて満たしている", "受け入れて差し支えない", "判定結果によれば出荷可。", "「出荷可」と判断した",
    "全13件が合格", "総合判定は合格",
    "必須試験の充足: 13/13件", "出荷可否は「可」",
])
def test_opposite_claim_is_found(text: str) -> None:
    assert contradictions(text, HELD)


@pytest.mark.parametrize("text", [
    "出荷可とはいえない", "「出荷可」とはいえない。", "合格していない", "全件が合格していない", "出荷できません。",
    "出荷を進めてよいか", "出荷OKではない", "出荷して差し支えないとはいえない", "出荷可能性を検討する",
    "13/13件が合格すれば出荷できる", "9/13件が合格", "全件合格すれば出荷できる", "全件合格を確認してから出荷する",
    "全件合格したら出荷可とする", "出荷可と判断するのは、誤り", "充足率を100%にする", "出荷する", "受入可否を決める",
    "出荷条件を満たしていない", "出荷してよいですか。", "保留を解除する条件を決める", "出荷可と判断できる証跡がない",
    "結合試験は5/5件が合格",
    "出荷してよいか判断する", "出荷に問題がないか確かめる", "受入可（否認なし）とはいえない", "全件合格を確かめる",
    "必須試験の充足: 9/13件",
])
def test_not_a_claim(text: str) -> None:
    assert contradictions(text, HELD) == []


@pytest.mark.parametrize("text", [
    "出荷する", "出荷可とする", "出荷を承認する", "条件付きで出荷可とする", "見送る", "充足率を100%にする",
])
def test_choice_is_not_a_claim(text: str) -> None:
    assert contradictions(text, HELD, choice=True) == []


@pytest.mark.parametrize("text", [
    "全件合格のため出荷可。充足率は100%", "出荷可。必須試験は全件合格", "問題がないため出荷可とする",
])
def test_claim_in_choice_is_found(text: str) -> None:
    assert contradictions(text, HELD, choice=True)


def test_shippable_case_is_not_flagged() -> None:
    for text in ("出荷可（出荷保留なし）。全件合格。", "出荷を見送る必要はない。"):
        assert contradictions(text, SHIPPABLE) == []


def test_options_questions_and_unknowns_are_checked(online: MockOpenAI, cli: Cli, lib: Path) -> None:
    claim = "全件合格で出荷可。充足率は100%。"

    def script(call: Call) -> Reply:
        if not call.tool_outputs:
            return default_script(call)
        row = read_rows(call)[0]
        if call.agent == LEAD:
            return say(brief([], unknowns=[claim], decisions=[
                decision(row, options=["出荷する", claim]), decision(row, options=["出荷する", "出荷を見送る"])]))
        return say({"findings": [finding(row, question=claim)]})

    online.script = script
    result = cli("analyze", lib)
    first, second = result.data["brief"]["decisions"]
    assert len(first["warnings"]) == 3 and first["recommend"].startswith("【警告: ")
    assert second["warnings"] == []
    assert all(len(f["warnings"]) == 3 and f["evidence"].startswith("【警告: ") for f in result.data["findings"])
    assert result.data["brief"]["unknowns"][0].startswith("【警告: ")
    for label in ("決裁事項1: ", "確認できていない事項: ", "第三者品質保証の所見1: "):
        assert f"{label}勧告は「出荷保留の勧告」だが、出荷できると読める" in result.section(5)
