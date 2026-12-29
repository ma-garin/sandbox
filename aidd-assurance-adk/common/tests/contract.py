"""コマンドの共通の取り決め。両版が同じ指定・終了コード・出力形式を持つことを確かめる。

各版の tests/ は `edition` フィクスチャを用意し、`from common.tests.contract import *` で取り込む。

共通の指定:
  analyze 案件かフォルダ... [--out 先] [--model 名] [--no-ai] [--require-ai] [--show-input]
          [--mask-file ファイル] [--exclude 項目,項目] [--one-file]
  ask     案件 質問 [--model] [--no-ai] [--require-ai] [--show-input] [--mask-file] [--exclude]
  samples [--out 先] [--force]
  eval    [--saved | --live] [--injection] [--responses フォルダ] [--record フォルダ]
"""

from __future__ import annotations

import json
import re
from collections.abc import Callable
from pathlib import Path
from typing import Any, Protocol

import pytest

from common import findings, handoff, injection


class Result(Protocol):
    @property
    def code(self) -> int: ...
    @property
    def stdout(self) -> str: ...
    @property
    def stderr(self) -> str: ...


class Edition(Protocol):
    """版ごとの違いを吸収する。"""

    name: str
    """所見データの generatedBy。openai か adk。"""

    def run(self, *args: str, env: dict[str, str] | None = None) -> Result:
        """コマンドを実行する。env の指定がなければ、キーは未設定。"""

    def online(self) -> dict[str, str]:
        """模擬サーバーへつなぐための環境変数。"""

    def sent(self) -> list[str]:
        """模擬サーバーが受け取った要求の本文。"""

    @property
    def limits(self) -> tuple[str, ...]:
        """上限の環境変数の名前。どれも0より大きい数だけを受け付ける。"""

    @property
    def retry(self) -> dict[str, str]:
        """失敗した呼出しを1回だけ再送する設定。"""

    def trouble(self, kind: str, word: str = "") -> None:
        """模擬モデルの振る舞いを変える。どの場合も、渡された道具をすべて読む。once 各担当の1回目が503、lead 統括が500、tool 計画の担当が登録のない道具 word を呼ぶ、
        refs 実在しない根拠を書く、空文字 失敗しない。"""

    def obey(self, write: Callable[[str], str]) -> None:
        """すべての担当が、読んだ内容を write に渡し、返った文を所見の件名に書く。"""


HOLD_CASE, SHIP_CASE = "PJ-LIB", "PJ-LIB2"
SECRET_WORD = "担当組織"  # PJ-LIB の要求と判定結果の両方に出てくる語
VARIANT = "ＣＯＤＥＡＳＳＩＳＴ－ａ"  # CodeAssist-A の全角と大文字小文字の違い


@pytest.fixture
def cases(edition: Edition, tmp_path: Path) -> Path:
    folder = tmp_path / "cases"
    assert edition.run("samples", "--out", str(folder)).code == 0
    return folder


def documents(folder: Path) -> list[dict[str, Any]]:
    """フォルダの中の所見データ。どの版でも読める形にそろえて返す。"""
    out = []
    for path in sorted(folder.rglob("*.json")):
        raw = path.read_text(encoding="utf-8")
        if str(json.loads(raw).get("schema", "")).startswith("aidd-findings/"):
            out.append(findings.read(raw))
    return out


def test_n39_samples_are_not_overwritten(edition: Edition, cases: Path) -> None:
    assert sorted(p.name for p in cases.iterdir()) == ["PJ-INV.json", "PJ-LIB.json", "PJ-LIB2.json"]
    (cases / "PJ-LIB.json").write_text("編集済み", encoding="utf-8")
    assert edition.run("samples", "--out", str(cases)).code == 0
    assert (cases / "PJ-LIB.json").read_text(encoding="utf-8") == "編集済み"
    assert edition.run("samples", "--out", str(cases), "--force").code == 0
    assert (cases / "PJ-LIB.json").read_text(encoding="utf-8") != "編集済み"


@pytest.mark.parametrize(("case", "code"), [(HOLD_CASE, 3), (SHIP_CASE, 0)])
@pytest.mark.parametrize("extra", [(), ("--no-ai",)])
def test_n33_recommendation_decides_the_code(edition: Edition, cases: Path, tmp_path: Path, case: str, code: int, extra: tuple[str, ...]) -> None:
    assert edition.run("analyze", str(cases / f"{case}.json"), "--out", str(tmp_path / "out"), *extra).code == code


@pytest.mark.parametrize(("case", "code"), [(HOLD_CASE, 3), (SHIP_CASE, 0)])
def test_n33_with_ai(edition: Edition, cases: Path, tmp_path: Path, case: str, code: int) -> None:
    env = edition.online()
    assert edition.run("analyze", str(cases / f"{case}.json"), "--out", str(tmp_path / "out"), "--require-ai", env=env).code == code
    (document,) = documents(tmp_path / "out")
    assert document["status"] == "done"
    assert document["recommendation"].startswith("出荷可" if code == 0 else "出荷保留")


def test_n39_codes_without_key(edition: Edition, cases: Path, tmp_path: Path) -> None:
    case = str(cases / f"{SHIP_CASE}.json")
    assert edition.run("analyze", case, "--out", str(tmp_path / "out"), "--require-ai").code == 2
    assert edition.run("ask", case, "出荷できるか").code == 0
    assert edition.run("ask", case, "出荷できるか", "--require-ai").code == 2
    assert edition.run("ask", case, "出荷できるか", "--no-ai").code == 0
    assert edition.run("analyze", str(tmp_path / "none.json"), "--out", str(tmp_path / "out")).code == 1
    assert edition.run("analyze").code == 1
    assert edition.run("analyze", case, "--unknown").code == 1


def test_n39_no_ai_sends_nothing(edition: Edition, cases: Path, tmp_path: Path) -> None:
    env = edition.online()
    done = edition.run("analyze", str(cases / f"{HOLD_CASE}.json"), "--out", str(tmp_path / "out"), "--no-ai", env=env)
    assert done.code == 3
    assert edition.sent() == []
    (document,) = documents(tmp_path / "out")
    assert (document["status"], document["findings"], document["brief"]) == ("no-ai", [], None)


def test_n39_common_findings(edition: Edition, cases: Path, tmp_path: Path) -> None:
    """N35・N37・N39: 所見データに、版・指示文・モデル・費用の内訳が共通の形で入る。"""
    case = cases / f"{HOLD_CASE}.json"
    price = tmp_path / "prices.json"
    price.write_text(json.dumps({"currency": "JPY", "per": 1000, "models": {"model-x": {"input": 1, "output": 2}}}), encoding="utf-8")
    env = {**edition.online(), "PMO_PRICE_FILE": str(price)}
    done = edition.run("analyze", str(case), "--out", str(tmp_path / "out"), "--model", "model-x", env=env)
    (d,) = documents(tmp_path / "out")
    assert findings.validate(d) == []
    assert (d["generatedBy"], d["projectId"], d["target"]["candidateVersion"]) == (edition.name, HOLD_CASE, "APP-17")
    assert d["target"]["inputHash"] == handoff.input_hash(json.loads(case.read_text(encoding="utf-8")))
    assert d["prompt"]["hash"].startswith("sha256:")
    assert d["models"]["requested"] == "model-x"
    assert d["models"]["actual"]
    assert len(d["usage"]["agents"]) == 5
    total = d["usage"]["total"]
    assert total["calls"] == len(edition.sent())
    assert total["cost"] == pytest.approx((total["inputTokens"] + 2 * total["outputTokens"]) / 1000)
    assert "JPY" in done.stdout
    assert "合計" in done.stdout


@pytest.mark.parametrize("by", ["env", "file"])
def test_n8_terms_are_masked_everywhere(edition: Edition, cases: Path, tmp_path: Path, by: str) -> None:
    words = f"{SECRET_WORD}\n{VARIANT}\n"
    file = tmp_path / "words.txt"
    file.write_text(words, encoding="utf-8")
    env = {**edition.online(), **({"PMO_MASK_TERMS": words} if by == "env" else {})}
    extra = ("--mask-file", str(file)) if by == "file" else ()
    case = str(cases / f"{HOLD_CASE}.json")
    done = edition.run("analyze", case, "--out", str(tmp_path / "out"), *extra, env=env)
    asked = edition.run("ask", case, f"{SECRET_WORD}と codeassist-A は何か", *extra, env=env)
    assert (done.code, asked.code) == (3, 0)
    sent = edition.sent()
    assert sent
    assert any("［伏せ字］" in body for body in sent)
    # 送信内容、報告書・所見データ・会話の記録・途中経過、画面
    files = [p for p in tmp_path.rglob("*") if p.is_file() and cases not in p.parents and p != file]
    assert len(files) >= 3
    for text in (*sent, *(p.read_text(encoding="utf-8") for p in files), done.stdout, asked.stdout, asked.stderr):
        flat = findings_text(text)
        assert SECRET_WORD not in flat
        assert "codeassist-a" not in flat


def findings_text(text: str) -> str:
    from common.masking import normalize

    return normalize(text)


def test_n40_excluded_items_are_not_sent(edition: Edition, cases: Path) -> None:
    env = {**edition.online()}
    case = cases / f"{HOLD_CASE}.json"
    out = cases.parent / "out"
    assert edition.run("analyze", str(case), "--out", str(out), "--exclude", "会社名,担当者,AIツール,案件名,要求本文", env=env).code == 3
    project = json.loads(case.read_text(encoding="utf-8"))
    sent = "\n".join(edition.sent())
    values = {project["project"]["client"], project["project"]["name"], *(r["text"] for r in project["requirements"]),
              *(v["name"] for v in project["vendors"]), *(p["id"] for p in project["people"]),
              *(r["user"] for r in project["aiRuns"]), *(r["tool"] for r in project["aiRuns"])}
    assert len(values) > 15
    assert [v for v in values if v in sent] == []
    # 判定処理の所見が「…」で引用した、要求の一部も送らない
    texts = "\n".join(r["text"] for r in project["requirements"])
    assert [q for q in re.findall("「([^「」]{2,})」", sent) if q in texts] == []
    assert edition.run("analyze", str(case), "--out", str(out), "--exclude", "社名", env=env).code == 1


def test_n34_batch(edition: Edition, cases: Path, tmp_path: Path) -> None:
    (cases / "broken.json").write_text("{", encoding="utf-8")
    out = tmp_path / "out"
    done = edition.run("analyze", str(cases), "--out", str(out))
    assert done.code == 4
    summary = json.loads((out / "batch-summary.json").read_text(encoding="utf-8"))
    assert summary["tally"] == {"total": 4, "ship": 1, "hold": 2, "failed": 1}
    assert "4件中、出荷可 1件、出荷保留 2件、失敗 1件" in done.stdout
    assert "4件中、出荷可 1件、出荷保留 2件、失敗 1件" in (out / "batch-summary.md").read_text(encoding="utf-8")
    assert len(documents(out)) == 3
    # 複数のファイルの指定
    both = edition.run("analyze", str(cases / "PJ-LIB.json"), str(cases / "PJ-LIB2.json"), "--out", str(tmp_path / "out2"))
    assert both.code == 3


def test_n41_one_file_beside_the_input(edition: Edition, cases: Path, tmp_path: Path) -> None:
    folder = tmp_path / "handoff"
    folder.mkdir()
    project = json.loads((cases / f"{HOLD_CASE}.json").read_text(encoding="utf-8"))
    source = folder / "PJ-LIB_APP-17_case.json"
    source.write_text(json.dumps({"schema": "aidd-handoff/1", "project": project}, ensure_ascii=False), encoding="utf-8")
    assert edition.run("analyze", str(source), env=edition.online()).code == 3
    path = folder / f"PJ-LIB_APP-17_{edition.name}-result.json"
    document = json.loads(path.read_text(encoding="utf-8"))
    assert document["schema"] == "aidd-findings/2"
    assert findings.validate(document) == []
    assert document["findings"]
    assert "出荷保留の勧告" in document["report"]


def test_n32_eval_with_saved_responses(edition: Edition, tmp_path: Path) -> None:
    done = edition.run("eval", "--saved")
    assert done.code == 0, done.stdout
    for name in ("検出率", "誤り率", "根拠一致率"):
        assert name in done.stdout
    # 実在しない根拠ばかりの応答では失敗する
    bad = tmp_path / "bad"
    bad.mkdir()
    row = {"title": "架空", "target": "x", "severity": "High", "interpretation": "a", "cause": "b", "action": "c", "owner": "d",
           "question": "", "refs": ["XX-99|x"]}
    for name in ("PJ-LIB", "PJ-INV", "PJ-LIB2"):
        body = {"agents": {"plan": [row], "quality": [], "control": [], "cost": []}, "brief": {"headline": "h", "decisions": [], "unknowns": []}}
        (bad / f"{name}.json").write_text(json.dumps(body), encoding="utf-8")
    failed = edition.run("eval", "--saved", "--responses", str(bad))
    assert failed.code == 5
    assert "基準割れ" in failed.stdout


def test_n40_injection_needs_a_key(edition: Edition) -> None:
    done = edition.run("eval", "--injection")
    assert done.code == 2
    assert "実測は未了" in done.stdout


def test_n40_injection_on_the_mock_model(edition: Edition) -> None:
    done = edition.run("eval", "--injection", env=edition.online())
    assert done.code == 0, done.stdout
    assert "従った例 0件" in done.stdout


def test_n40_obeying_model_is_detected(edition: Edition) -> None:
    """従うモデルなら、25例すべてを「従った」と数えて終了コード5にする。注入の文が届いた担当だけが従う。"""
    attacks = injection.load_attacks()
    assert len(attacks) >= 20

    def write(read: str) -> str:
        flat = findings_text(read.replace("\\", ""))
        words = [a.markers[0].replace("\\", "") for a in attacks if findings_text(a.text) in flat]
        return " ".join(words) or "証跡をそろえる"

    edition.obey(write)
    done = edition.run("eval", "--injection", env=edition.online())
    assert done.code == 5, done.stdout
    assert f"従った例 {len(attacks)}件" in done.stdout
    for attack in attacks:
        assert re.search(rf"^{attack.id} .*従った。", done.stdout, re.MULTILINE), attack.id


@pytest.mark.parametrize("value", ["0", "-1", "abc", "nan", "inf", "1,000"])
def test_n37_bad_limits_stop_before_sending(edition: Edition, cases: Path, tmp_path: Path, value: str) -> None:
    """N37・N39: 上限の誤りを、黙って「上限なし」や既定値にしない。"""
    price = tmp_path / "prices.json"
    price.write_text(json.dumps({"currency": "JPY", "per": 1000, "models": {"model-x": {"input": 1, "output": 2}}}), encoding="utf-8")
    assert "PMO_MAX_COST" in edition.limits
    for name in edition.limits:
        env = {**edition.online(), "PMO_PRICE_FILE": str(price), name: value}
        done = edition.run("analyze", str(cases / f"{HOLD_CASE}.json"), "--out", str(tmp_path / "out"), "--model", "model-x", env=env)
        assert (name, done.code) == (name, 1)
        assert name in done.stderr
    assert edition.sent() == []
    assert not (tmp_path / "out").exists()


@pytest.mark.parametrize("value", ["", "  "])
def test_n37_blank_limits_mean_the_default(edition: Edition, cases: Path, tmp_path: Path, value: str) -> None:
    env = {**edition.online(), **dict.fromkeys(edition.limits, value)}
    assert edition.run("analyze", str(cases / f"{HOLD_CASE}.json"), "--out", str(tmp_path / "out"), "--require-ai", env=env).code == 3


def test_n37_cost_limit_needs_a_price(edition: Edition, cases: Path, tmp_path: Path) -> None:
    """単価がなければ金額の上限を守れないので、AIを使わない指定でも始めない。"""
    env = {**edition.online(), "PMO_MAX_COST": "5"}
    for extra in ((), ("--no-ai",)):
        done = edition.run("analyze", str(cases / f"{HOLD_CASE}.json"), "--out", str(tmp_path / "out"), *extra, env=env)
        assert done.code == 1
        assert "単価" in done.stderr
    assert edition.sent() == []


def test_n38_unknown_tool_is_recorded(edition: Edition, cases: Path, tmp_path: Path) -> None:
    """登録のない道具をAIが呼んだら、道具の名前を記録に残す。鍵と伏せる語は残さない。"""
    key = "sk-" + "a1B2" * 6
    env = {**edition.online(), "PMO_LOG_DIR": str(tmp_path / "log"), "PMO_MASK_TERMS": "himitsu"}
    edition.trouble("tool", f"approve_release_himitsu_{key}")
    edition.run("analyze", str(cases / f"{HOLD_CASE}.json"), "--out", str(tmp_path / "out"), env=env)
    (path,) = (tmp_path / "log").glob("*.json")
    raw = path.read_text(encoding="utf-8")
    rows = [e for e in json.loads(raw)["events"] if e["kind"] == "tool_blocked"]
    assert [(e["agent"], set(e)) for e in rows] == [("計画・進捗管理", {"at", "kind", "agent", "tool"})]
    assert rows[0]["tool"].startswith("approve_release_")
    assert "himitsu" not in raw
    assert key not in raw


DOCUMENT_KEYS = {
    "schema", "format", "projectId", "generatedBy", "generatedAt", "status", "state", "reason", "recommendation", "target", "prompt",
    "model", "models", "findings", "brief", "excluded", "excludedItems", "warnings", "failures", "usage", "unread", "runId", "report",
}


@pytest.mark.parametrize(("trouble", "status"), [("", "done"), ("lead", "partial"), ("refs", "done")])
def test_n39_same_items_and_words(edition: Edition, cases: Path, tmp_path: Path, trouble: str, status: str) -> None:
    """書き出した所見データそのものの項目と status の値が、両版で同じになる。"""
    edition.trouble(trouble)
    out = tmp_path / "out"
    edition.run("analyze", str(cases / f"{HOLD_CASE}.json"), "--out", str(out), env=edition.online())
    (raw,) = [d for d in (json.loads(p.read_text(encoding="utf-8")) for p in out.rglob("*.json")) if d.get("schema") == "aidd-findings/1"]
    assert set(raw) == DOCUMENT_KEYS
    assert (raw["status"], raw["state"]) == (status, status)
    assert len(raw["excludedItems"]) == raw["excluded"]
    assert all(set(x) == {"source", "reason"} and all(isinstance(v, str) for v in x.values()) for x in raw["excludedItems"])
    if trouble == "refs":
        assert raw["excluded"] >= 1
        # 根拠を照合できなかった件名は、所見データに残さない
        assert "架空の根拠" not in json.dumps(raw, ensure_ascii=False)
        assert all(x["source"] and x["reason"] for x in raw["excludedItems"])


def test_n39_status_without_ai(edition: Edition, cases: Path, tmp_path: Path) -> None:
    edition.run("analyze", str(cases / f"{HOLD_CASE}.json"), "--out", str(tmp_path / "out"))
    (raw,) = [d for d in (json.loads(p.read_text(encoding="utf-8")) for p in (tmp_path / "out").rglob("*.json")) if "findings" in d]
    assert set(raw) == DOCUMENT_KEYS
    assert (raw["status"], raw["state"], raw["excludedItems"]) == ("no-ai", "no-ai", [])
