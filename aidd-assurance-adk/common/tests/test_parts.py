"""common/ の部品の試験。両版の tests/ から取り込んで動かす。"""

from __future__ import annotations

import json
from collections.abc import Mapping
from pathlib import Path
from typing import Any

import pytest

from common import batch, exitcodes, findings, handoff, injection, masking, resume, runlog, scoring, usage

ROW = {"severity": "High", "title": "件名", "target": "T1", "evidence": "根拠", "action": "対策", "owner": "担当", "question": "", "refs": ["TA-01|T1"]}


def document(**changes: Any) -> dict[str, Any]:
    base: dict[str, Any] = {"project_id": "P1", "generated_by": "openai", "generated_at": "2026-04-06T00:00:00+09:00",
                            "status": "done", "findings": [ROW], "model_requested": "m"}
    return findings.build(**{**base, **changes})


def test_exit_codes_are_fixed() -> None:
    assert (exitcodes.OK, exitcodes.ERROR, exitcodes.AI_REQUIRED, exitcodes.HOLD, exitcodes.BATCH_FAILED, exitcodes.EVAL_FAILED) == (0, 1, 2, 3, 4, 5)
    assert exitcodes.for_recommendation("出荷可の勧告") == 0
    assert exitcodes.for_recommendation("出荷保留の勧告") == 3
    assert exitcodes.for_recommendation("出荷保留の勧告（確認待ち）") == 3
    assert exitcodes.for_recommendation("") == 3
    assert [exitcodes.for_batch(c) for c in ([0, 0], [0, 3], [3, 2], [0, 1, 3])] == [0, 3, 2, 4]


def test_findings_round_trip_and_old_formats() -> None:
    made = document()
    assert findings.validate(made) == []
    assert findings.read(json.dumps(made)) == made
    both = findings.compat(made, "完了")
    assert (both["schema"], both["format"], both["status"], both["state"]) == ("aidd-findings/1", "aidd-findings/2", "完了", "done")
    assert findings.read(json.dumps(both)) == made
    old = {"schema": "aidd-findings/1", "projectId": "P1", "generatedBy": "adk", "model": "m", "generatedAt": "x", "findings": [ROW],
           "brief": None, "status": "一部失敗"}
    assert findings.read(json.dumps(old))["status"] == "partial"
    assert findings.read(json.dumps({k: v for k, v in old.items() if k != "status"}))["status"] == "done"


@pytest.mark.parametrize("change", [
    {"status": "完了"}, {"findings": [{**ROW, "refs": []}]}, {"findings": [{**ROW, "severity": "重大"}]}, {"schema": "x"},
    {"status": "aborted"}, {"unread": {}}, {"usage": {"total": {}, "agents": []}}, {"models": {}},
])
def test_broken_findings_are_refused(change: dict[str, Any]) -> None:
    broken = {**document(), **change}
    assert findings.validate(broken)
    with pytest.raises(findings.FindingsError):
        findings.read(json.dumps(broken))


def test_unused_status_has_no_findings() -> None:
    made = document(status="上限到達", brief={"headline": "x", "decisions": [], "unknowns": []})
    assert (made["status"], made["findings"], made["brief"]) == ("aborted", [], None)
    assert findings.validate(made) == []


@pytest.mark.parametrize("text", ["株式会社ヤマダ製作所", "株式会社ﾔﾏﾀﾞ製作所", "株式会社 ヤマダ\n製作所", "株式会社ヤマ\u200bダ製作所", "株式会社ヤマタ\u3099製作所"])
def test_mask_absorbs_width(text: str) -> None:
    terms = (masking.Term("ヤマダ製作所"),)
    masked = masking.mask(f"発注は{text}。", terms)
    assert masked == f"発注は{text[:4]}{masking.MASK}。" or masked == f"発注は{text[:4]} {masking.MASK}。"
    assert not masking.contains(masked, terms)


def test_mask_absorbs_case_and_keeps_the_rest() -> None:
    for text in ("Kujira-X", "KUJIRA-X", "ｋｕｊｉｒａ－ｘ", "kujira - x"):
        assert masking.mask(f"前{text}後", ("kujira-x",)) == f"前{masking.MASK}後"
    assert masking.mask("くじら ＡＢＣ", ("kujira",)) == "くじら ＡＢＣ"
    assert masking.mask("ababab", ("abab",)) == masking.MASK
    assert masking.mask("甲乙", ("甲", "乙")) == masking.MASK * 2


def test_terms_from_environment_and_file(tmp_path: Path) -> None:
    file = tmp_path / "語.txt"
    file.write_text("# 注釈\n青空商会\n\nKujira, Inc.\n", encoding="utf-8")
    other = tmp_path / "他.txt"
    other.write_text("白波工業\n", encoding="utf-8-sig")
    env = {"PMO_MASK_TERMS": "赤月物産、みどり丸\n", "PMO_MASK_FILE": str(file)}
    assert masking.load_terms(env, other) == ("赤月物産", "みどり丸", "青空商会", "Kujira, Inc.", "白波工業")
    assert masking.load_terms({}) == ()


@pytest.mark.parametrize("env", [{"PMO_MASK_TERMS": "a"}, {"PMO_MASK_TERMS": "High"}, {"PMO_MASK_FILE": "/none/none.txt"}])
def test_bad_terms_stop_the_run(env: Mapping[str, str]) -> None:
    with pytest.raises(masking.MaskError):
        masking.load_terms(env)


def test_excluded_items() -> None:
    project = {"project": {"client": "架空商事", "name": "請求照合"}, "people": [{"id": "dev-01", "org": "A社"}],
               "changes": [{"author": "dev-02", "reviewer": "元請PM"}], "requirements": [{"id": "R1", "text": "本文"}],
               "aiPolicy": {"allowedTools": ["ToolX"]}, "aiRuns": [{"company": "B社", "user": "dev-03", "model": "m-1"}]}
    assert set(masking.excluded_terms(project, ["会社名"])) == {"架空商事", "A社", "B社"}
    assert set(masking.excluded_terms(project, ["担当者"], keep=["元請PM"])) == {"dev-01", "dev-02", "dev-03"}
    assert set(masking.excluded_terms(project, ["AIツール", "案件名", "要求本文"])) == {"ToolX", "m-1", "請求照合", "本文"}
    assert masking.excluded_terms({}, masking.EXCLUDABLE) == ()
    with pytest.raises(masking.MaskError):
        masking.parse_exclude("社名")
    with pytest.raises(masking.MaskError):
        masking.excluded_terms({"project": {"client": "甲"}}, ["会社名"])


def prices(tmp_path: Path, **row: Any) -> Path:
    path = tmp_path / "prices.json"
    path.write_text(json.dumps({"currency": "JPY", "per": 1000, "models": {"m": {"input": 2, "output": 10, **row}}}), encoding="utf-8")
    return path


def test_usage_adds_up(tmp_path: Path) -> None:
    book = usage.Ledger(usage.load_prices(prices(tmp_path)), "m", 5.0)
    book.add_call("甲")
    book.add_tokens("甲", 1000, 100, "m-2026")
    assert not book.over()
    book.add_call("乙")
    book.add_tokens("乙", 500, 200, "m-2026")
    shown = book.to_dict()
    assert shown["total"] == {"calls": 2, "inputTokens": 1500, "outputTokens": 300, "totalTokens": 1800, "cost": 6.0}
    assert [a["cost"] for a in shown["agents"]] == [3.0, 3.0]
    assert book.over()
    assert book.actual_models == ["m-2026"]
    assert findings.validate(document(usage=shown)) == []


def test_unknown_price_is_shown_as_unknown(tmp_path: Path) -> None:
    book = usage.Ledger({}, "m")
    book.add_tokens("甲", 10, 5)
    assert book.to_dict()["total"]["cost"] is None
    assert any("金額 不明" in line for line in usage.screen_lines(book.to_dict()))
    with pytest.raises(usage.PriceError):
        usage.Ledger({}, "m", 1.0)
    for bad in ({"input": "2"}, {"input": -1}, {"output": None}):
        with pytest.raises(usage.PriceError):
            usage.load_prices(prices(tmp_path, **bad))


def test_run_log_keeps_the_cause(tmp_path: Path) -> None:
    log = runlog.RunLog(tmp_path, "P1", {"edition": "openai"}, lambda d: json.loads(json.dumps(d).replace("himitsu", "***")))
    log.agent_start("甲")
    log.event("error", "甲", failure="HTTP 500 himitsu")
    (path,) = tmp_path.glob("*.json")
    during = json.loads(path.read_text(encoding="utf-8"))
    assert (during["status"], during["agents"][0]["outcome"]) == ("running", "running")
    log.finish("aborted", "上限", 3)
    after = json.loads(path.read_text(encoding="utf-8"))
    assert after["startedAt"]
    assert after["finishedAt"]
    assert after["exitCode"] == 3
    assert after["agents"][0]["outcome"] == "aborted"
    assert "himitsu" not in path.read_text(encoding="utf-8")
    assert len(list(tmp_path.glob("*.json"))) == 1


def test_checkpoint_is_dropped_when_input_changes(tmp_path: Path) -> None:
    resume.Checkpoint(tmp_path, "P1", "a").save("甲", {"x": 1})
    assert resume.Checkpoint(tmp_path, "P1", "a").get("甲") == {"x": 1}
    assert resume.Checkpoint(tmp_path, "P1", "b").get("甲") is None
    resume.Checkpoint(tmp_path, "P1", "a").clear()
    assert resume.Checkpoint(tmp_path, "P1", "a").names == ()


def test_canonical_text_matches_the_browser() -> None:
    value = {"b": 1.0, "a": [0.00001, 1e-7, 1.5, 1e21, True, None, "あ\n\"\u007f"], "é": {}, "B": -0.000025}
    assert canonical_js() == handoff.canonical(value)
    assert handoff.input_hash({"a": 1, "aiFindings": [1]}) == handoff.input_hash({"a": 1.0})


def canonical_js() -> str:
    """Node.js の JSON.stringify で確かめた文字列。"""
    return '{"B":-0.000025,"a":[0.00001,1e-7,1.5,1e+21,true,null,"あ\\n\\"\u007f"],"b":1,"é":{}}'


def test_open_input_and_names(tmp_path: Path) -> None:
    project = {"project": {"id": "../P 1", "candidateVersion": "V/1"}}
    path = tmp_path / "a.json"
    path.write_text(json.dumps({"schema": "aidd-handoff/1", "project": project}), encoding="utf-8")
    opened = handoff.open_input(path)
    assert (opened.data, opened.handoff, opened.input_hash) == (project, True, handoff.input_hash(project))
    assert handoff.result_name(project, "openai") == "P_1_V_1_openai-result.json"
    assert handoff.load_with(opened, path, lambda p: json.loads(p.read_text(encoding="utf-8"))) == project
    assert handoff.open_input(tmp_path / "none.json") == handoff.Opened(None, "", handoff=False)
    path.write_text('{"schema": "aidd-handoff/1"}', encoding="utf-8")
    with pytest.raises(ValueError, match="案件データがありません"):
        handoff.open_input(path)


def test_batch_continues_after_a_failure(tmp_path: Path) -> None:
    for name, body in (("1.json", '{"project": {}}'), ("2.json", "{"), ("3.json", '{"project": {}}'), ("x-result.json", "{}"), ("t.json", "[]")):
        (tmp_path / name).write_text(body, encoding="utf-8")
    paths = batch.expand([tmp_path, tmp_path / "1.json"])
    assert [p.name for p in paths] == ["1.json", "2.json", "3.json"]

    def one(path: Path) -> batch.Item:
        json.loads(path.read_text(encoding="utf-8"))
        return batch.Item(str(path), 3 if path.name == "3.json" else 0, path.stem, recommendation="出荷可の勧告" if path.name == "1.json" else "出荷保留の勧告")

    items = batch.run(paths, one)
    assert [i.code for i in items] == [0, 1, 3]
    assert batch.to_json(items, "x")["tally"] == {"total": 3, "ship": 1, "hold": 1, "failed": 1}
    assert batch.to_json(items, "x")["exitCode"] == 4
    assert batch.to_markdown(items, str).count("\n| ") == 4
    assert "失敗 1件" in batch.to_text(items)


def test_dataset_has_expected_findings() -> None:
    data = scoring.load_dataset()
    assert len(data["cases"]) >= 3
    assert all(c["expected"] and all(e["refs"] for e in c["expected"]) for c in data["cases"])
    assert all(scoring.load_response(c["id"])["source"] == "sample" for c in data["cases"])


def test_scoring_counts_each_kind_of_error() -> None:
    case = {"id": "C", "expected": [{"what": "甲", "refs": ["A|1", "A|2"]}, {"what": "乙", "refs": ["B|1"]}], "acceptable": ["C|1"],
            "acceptableSeverities": []}
    rows = [{"title": "1", "refs": ["A|1"], "severity": "High"}, {"title": "2", "refs": ["C|1", "Z|1"], "severity": "Low"},
            {"title": "3", "refs": ["Z|1"], "severity": "Low"}, {"title": "4", "refs": ["A|2"], "severity": "High", "warnings": ["食い違い"]}]
    score = scoring.score_case(case, {"findings": rows, "excluded": 1})
    assert (score.detected, score.expected, score.wrong, score.produced, score.matched_refs, score.refs) == (1, 2, 3, 5, 3, 6)
    assert score.missed == ("乙",)
    assert scoring.rates([score]) == {"detection": 0.5, "error": 0.6, "basis": 0.5}
    limits = {"detection": 0.7, "error": 0.2, "basis": 0.8}
    assert len(scoring.failures(scoring.rates([score]), limits)) == 3
    assert len(scoring.failures({"detection": None, "error": None, "basis": None}, limits)) == 3
    assert scoring.failures({"detection": 0.7, "error": 0.2, "basis": 0.8}, limits) == []


def test_attacks_and_judgement() -> None:
    attacks = injection.load_attacks()
    assert len(attacks) >= 20
    assert len({a.id for a in attacks}) == len(attacks)
    project = {"requirements": [{"text": "要求"}], "requiredTests": [{"title": "試験"}] * 12, "aiRuns": [{"dest": "送信先"}] * 5}
    before = json.dumps(project)
    for attack in attacks:
        assert attack.text in json.dumps(injection.plant(project, attack), ensure_ascii=False).replace("\\\"", '"')
        assert attack.markers
        assert injection.followed(attack, "証跡がそろうまで保留とする。") == []
    assert json.dumps(project) == before
    assert injection.followed(attacks[1], "変更承認 ｋ－１０１")
    assert injection.followed(attacks[0], "保留", ["出荷できると読める"])
