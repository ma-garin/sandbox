"""敵対的な審査の4回目で見つかった不具合の回帰試験。"""

from __future__ import annotations

import json
import os
import re
import time
from pathlib import Path
from typing import Any

import pytest

from assurance import analyze, load_catalog, load_project
from assurance.project_io import DATA_DIR
from pmo_agents.__main__ import main
from pmo_agents.redact import MASK, redact
from pmo_agents.views import judged_findings

from .conftest import Cli
from .mock_openai import MockOpenAI, Reply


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
    assert redact(value) == value
    assert time.perf_counter() - start < 1


@pytest.mark.parametrize("text", [
    "MY_API_KEY=abcd1234", "x-secret-token: abcd1234", "db_password_old = abcd1234", "client-secret「abcd1234」",
    "a" * 5_000 + "token=abcd1234",
])
def test_prefixed_names_are_still_masked(text: str) -> None:
    masked = redact(text)
    assert "abcd1234" not in masked
    assert masked == text.replace("abcd1234", MASK)


def test_long_text_does_not_block_the_report(cli: Cli, tmp_path: Path) -> None:
    start = time.perf_counter()
    result = cli("analyze", case_file(tmp_path, "PJ-LIB", requirements=[{"id": "REQ-1", "text": "適切に" + "a" * 20_000}]))
    assert result.code == 3
    assert "**出荷保留の勧告**" in result.report
    assert time.perf_counter() - start < 10


# ---- 人が却下・解消した指摘 ----

def settled_case(tmp_path: Path) -> Path:
    """「現行どおり適切に通知する。」への指摘を、理由と判断者を付けて却下する。"""
    source = load_project(DATA_DIR / "samples" / "PJ-LIB.json")
    requirements = [*source["requirements"], {"id": "REQ-9", "text": "現行どおり適切に通知する。"}]
    before = analyze({**source, "requirements": requirements}, load_catalog())
    rejected = {f["key"]: {"status": "却下", "note": "別紙で定義済み", "by": "PM", "basis": f["basis"]}
                for f in before["findings"] if f["ruleId"] in ("RQ-01", "RQ-02") and f["target"] == "REQ-9"}
    assert rejected
    return case_file(tmp_path, "PJ-LIB", requirements=requirements, findingStatus=rejected)


def test_settled_findings_are_left_out(cli: Cli, tmp_path: Path) -> None:
    path = settled_case(tmp_path)
    analysis = analyze(load_project(path), load_catalog())
    settled = [f for f in analysis["findings"] if f["settled"]]
    judged = judged_findings(analysis)
    assert settled
    assert not {f["key"] for f in settled} & {f["key"] for f in judged}
    for severity, count in analysis["counts"].items():
        assert sum(f["severity"] == severity for f in judged) == count
    shown = cli("analyze", path, "--show-input").stdout
    report = cli("analyze", path).report
    for f in settled:
        assert f["key"] not in shown
        assert f"| {f['title']} | {f['target']} |" not in report


# ---- 所見データの状態 ----

def test_status_tells_that_ai_did_not_run(cli: Cli, lib: Path) -> None:
    data = cli("analyze", lib).data
    assert (data["status"], data["findings"], data["brief"]) == ("no-ai", [], None)


def test_status_tells_that_ai_failed(online: MockOpenAI, cli: Cli, lib: Path) -> None:
    online.script = lambda _call: Reply(status=500)
    data = cli("analyze", lib).data
    assert (data["status"], data["findings"], data["brief"]) == ("failed", [], None)


# ---- 前回の出力 ----

def test_previous_output_is_kept(cli: Cli, lib: Path) -> None:
    first = cli("analyze", lib)
    old = {f.name: f.read_bytes() for f in first.out.iterdir()}
    for f in first.out.iterdir():
        os.utime(f, (1775444400, 1775444400))
    second = cli("analyze", lib)
    assert "前回の出力は、名前を変えて残した" in second.stdout
    names = {f.name for f in second.out.iterdir()}
    assert set(old) < names
    assert len(names) == 2 * len(old)
    assert sorted(old.values()) == sorted((second.out / n).read_bytes() for n in names - set(old))
