"""送らない項目（--exclude）の試験。両版の tests/ が `edition` を用意し、`from common.tests.exclusion import *` で取り込む。

欄の一覧は、案件データの全項目（assurance/project_io.py、標本3件、ブラウザ版の入力画面・取込み・記録）から、
除外の種類ごとに、その種類の値が入る欄を書き出したもの。実装の一覧は参照しない。欄を増やしたら、ここにも足す。
"""

from __future__ import annotations

import copy
import json
import re
from collections.abc import Iterator, Mapping
from pathlib import Path
from typing import Any

import pytest

from common.masking import EXCLUDABLE, excluded_terms, normalize, quoted_terms
from common.tests.contract import Edition

SAMPLES = ("PJ-LIB", "PJ-LIB2", "PJ-INV")
ALL = ",".join(EXCLUDABLE)
FIELDS: dict[str, tuple[str, ...]] = {
    "会社名": (
        "project.client", "vendors[].name", "vendors[].subs[]", "vendors[].contract.approvedSubs[]", "aiRuns[].company",
        "aiPolicy.allowedCompanies[]", "people[].org", "reportSettings.company", "reportSettings.recipient",
    ),
    "担当者": (
        "people[].id", "people[].evaluator", "aiRuns[].user", "aiPolicy.allowedUsers[]", "aiPolicy.approvedBy", "changes[].author",
        "changes[].reviewer", "changes[].controlApprovedBy", "requirements[].approvedBy", "requiredTests[].expectedBy",
        "exemptions[].approvedBy", "designs[].approvedBy", "defects[].closedBy", "risks[].owner", "risks[].verifiedBy", "issues[].owner",
        "release.residualRisks[].acceptedBy", "release.decision.by", "release.decisions[].by", "requiredBaseline.approvedBy",
        "requiredBaseline.log[].approvedBy", "decisionLog[].by", "denyChoices[].by", "thresholds.*.by", "declarations.*.by",
        "findingStatus.*.by", "findingStatus.*.assignee", "aiQuality.evaluations[].evaluator", "reportSettings.author",
        "meetings[].attendees", "meetings[].by", "meetings[].homework[].owner", "history[].by", "snapshots[].by", "evidence[].by",
        "evidence[].check.by", "standardsRecords.*.by", "coverageWaivers[].by",
    ),
    "AIツール": (
        "aiPolicy.allowedTools[]", "aiPolicy.allowedModels[]", "vendors[].contract.tools[]", "vendors[].declared.tools[]", "aiRuns[].tool",
        "aiRuns[].model", "aiQuality.model", "aiQuality.modelVersion", "aiQuality.evaluations[].model",
        "aiQuality.evaluations[].modelVersion",
    ),
    "案件名": ("project.name",),
    "要求本文": ("requirements[].text", "denyChoices[].text"),
}
STEMS = {"会社名": "目印社", "担当者": "目印人", "AIツール": "目印具", "案件名": "目印案", "要求本文": "目印要"}
_NEW_KEYS = {"thresholds": "fewChanges", "declarations": "risks", "findingStatus": "TA-05|results", "standardsRecords": "S1"}


def _put(node: dict[str, Any], parts: list[str], names: Iterator[str], parent: str = "") -> None:
    """欄に目印を入れる。行や欄がなければ作る。"""
    head, rest = parts[0], parts[1:]
    if head == "*":
        for key in list(node) or [_NEW_KEYS[parent]]:
            _put(node.setdefault(key, {}), rest, names)
    elif head.endswith("[]"):
        name = head[:-2]
        rows = node.get(name) or []
        node[name] = [*rows, next(names)] if not rest else rows or [{"id": "NEW-1", "testId": "NEW-1", "title": "追加"}]
        for row in node[name] if rest else ():
            _put(row, rest, names)
    elif rest:
        node[head] = node.get(head) or {}
        _put(node[head], rest, names, head)
    else:
        node[head] = next(names)


def _read(node: Any, parts: list[str]) -> list[str]:
    """欄に入っている値の一覧。"""
    if not parts:
        return [node] if isinstance(node, str) and node.strip() else []
    head, rest = parts[0], parts[1:]
    if not isinstance(node, dict):
        return []
    if head == "*":
        return [x for v in node.values() for x in _read(v, rest)]
    if head.endswith("[]"):
        return [x for v in node.get(head[:-2]) or [] for x in _read(v, rest)]
    return _read(node.get(head), rest)


def _names(kind: str, number: int) -> Iterator[str]:
    yield from (f"{STEMS[kind]}{number:02d}番{n:02d}" for n in range(100))


def wide(text: str) -> str:
    """全角にし、間に空白を入れた形。同じ名前として扱う必要がある。"""
    return " ".join(chr(ord(c) + 0xFEE0) if "0" <= c <= "9" else c for c in text)


def planted(sample: Mapping[str, Any]) -> dict[str, Any]:
    """すべての欄に別々の目印を入れ、同じ名前を文の中にも書いた案件。"""
    project: dict[str, Any] = copy.deepcopy(dict(sample))
    for kind, paths in FIELDS.items():
        for number, path in enumerate(paths):
            _put(project, path.split("."), _names(kind, number))
    project["requirements"][0]["text"] += "\n目印要50番00を利用者へ知らせる。\n目印要51番00を記録に残す。"
    project["defects"] = [*(project.get("defects") or []), {"id": "BUG-M", "severity": "High", "status": "open", "title": "「目印要50番00を利用者へ知らせる」が動かない"}]
    marks = [m for kind in FIELDS if kind != "要求本文" for m in sorted(set(marks_in(json.dumps(project, ensure_ascii=False), kind)))]
    for start in range(0, len(marks), 8):
        text = "、".join(f"{m}と{wide(m)}" for m in marks[start:start + 8])
        project["requirements"].append({"id": f"REQ-M{start}", "text": f"{text}に知らせる。", "version": "v1", "approvedBy": "業務責任者"})
        project["risks"] = [*(project.get("risks") or []), {"id": f"RK-M{start}", "title": f"{text}の遅れ"}]
    return project


def marks_in(text: str, kind: str) -> list[str]:
    return re.findall(rf"{STEMS[kind]}\d\d番\d\d", normalize(text))


@pytest.fixture(scope="module")
def originals() -> dict[str, dict[str, Any]]:
    from assurance.project_io import DATA_DIR

    return {s: json.loads((DATA_DIR / "samples" / f"{s}.json").read_text(encoding="utf-8")) for s in SAMPLES}


@pytest.fixture(autouse=True)
def every_tool_is_read(request: pytest.FixtureRequest) -> None:
    """道具で読める内容のすべてを送信に出す。読まない内容の漏れは見つからないため。"""
    if "edition" in request.fixturenames:
        request.getfixturevalue("edition").trouble("")


@pytest.fixture
def folder(originals: dict[str, dict[str, Any]], tmp_path: Path) -> Path:
    """目印を入れた3案件。"""
    made = tmp_path / "planted"
    made.mkdir()
    for name, project in originals.items():
        (made / f"{name}.json").write_text(json.dumps(planted(project), ensure_ascii=False), encoding="utf-8")
    return made


@pytest.mark.parametrize("sample", SAMPLES)
def test_n40_marks_are_sent_without_exclude(edition: Edition, folder: Path, sample: str, tmp_path: Path) -> None:
    """除かなければ、どの欄の名前も送信に出る。これが成り立たないと、下の試験は何も確かめていない。"""
    case = folder / f"{sample}.json"
    edition.run("analyze", str(case), "--out", str(tmp_path / "out"), env=edition.online())
    sent = "\n".join(edition.sent())
    for kind in EXCLUDABLE:
        placed = {m[:-2] for m in marks_in(case.read_text(encoding="utf-8"), kind)}
        assert len(placed) >= len(FIELDS[kind])
        missing = placed - {m[:-2] for m in marks_in(sent, kind)}
        assert missing <= ({"目印要01番"} if kind == "要求本文" else set()), kind


@pytest.mark.parametrize("sample", SAMPLES)
@pytest.mark.parametrize("kind", EXCLUDABLE)
def test_n40_every_field_of_the_kind_is_removed(edition: Edition, folder: Path, sample: str, kind: str, tmp_path: Path) -> None:
    """analyze・ask・--show-input のどれでも、その種類の欄の値と、文の中の同じ名前を送らない。"""
    case = str(folder / f"{sample}.json")
    env = edition.online()
    names = "、".join(next(_names(kind, n)) for n in range(len(FIELDS[kind])))
    assert edition.run("analyze", case, "--out", str(tmp_path / "out"), "--exclude", kind, env=env).code in (0, 3)
    analyzed = len(edition.sent())
    assert edition.run("ask", case, f"{names}は何をしたか", "--exclude", kind, env=env).code == 0
    sent = edition.sent()
    assert 0 < analyzed < len(sent)
    assert marks_in("\n".join(sent), kind) == []
    # ほかの種類は残る。全部を伏せて合格にしていないことを確かめる
    assert all(marks_in("\n".join(sent), other) for other in EXCLUDABLE if other != kind)
    shown = [edition.run("analyze", case, "--exclude", kind, "--show-input", env=env),
             edition.run("ask", case, f"{names}は何をしたか", "--exclude", kind, "--show-input", env=env)]
    assert [marks_in(x.stdout, kind) for x in shown] == [[], []]
    assert len(edition.sent()) == len(sent)


def test_n40_nothing_leaks_on_retry_batch_and_resume(edition: Edition, folder: Path, tmp_path: Path) -> None:
    """再送、一括、途中からの再開でも、どの目印も送らない。"""
    env = {**edition.online(), **edition.retry}
    edition.trouble("once")
    one = str(folder / "PJ-LIB.json")
    assert edition.run("analyze", one, "--out", str(tmp_path / "retry"), "--exclude", ALL, env=env).code == 3
    retried = edition.sent()
    assert len(retried) > len(set(retried))
    edition.trouble("")
    assert edition.run("analyze", str(folder), "--out", str(tmp_path / "batch"), "--exclude", ALL, env=env).code in (0, 3)
    assert len(json.loads((tmp_path / "batch" / "batch-summary.json").read_text(encoding="utf-8"))["items"]) == 3
    edition.trouble("lead")
    edition.run("analyze", one, "--out", str(tmp_path / "resume"), "--exclude", ALL, env=env)
    before = len(edition.sent())
    edition.trouble("")
    assert edition.run("analyze", one, "--out", str(tmp_path / "resume"), "--exclude", ALL, env=env).code == 3
    # 再開では、完了した4担当を呼び直さない
    assert 0 < len(edition.sent()) - before <= 2
    sent = "\n".join(edition.sent())
    assert {kind: marks_in(sent, kind) for kind in EXCLUDABLE} == {kind: [] for kind in EXCLUDABLE}


@pytest.mark.parametrize("sample", SAMPLES)
def test_n40_sample_values_are_not_sent(edition: Edition, cases: Path, sample: str, tmp_path: Path) -> None:
    """標本の値そのもの。会社と担当者の対応が崩れないので、名前を並べる所見も出る。"""
    from assurance import load_catalog

    path = cases / f"{sample}.json"
    project = json.loads(path.read_text(encoding="utf-8"))
    env = edition.online()
    assert edition.run("analyze", str(path), "--out", str(tmp_path / "out"), "--exclude", ALL, env=env).code in (0, 3)
    assert edition.run("ask", str(path), "再委託先と担当者は誰か", "--exclude", ALL, env=env).code == 0
    sent = normalize("\n".join(edition.sent()))
    catalog = load_catalog()
    roles = {*(r["name"] for r in catalog["roles"]), *(g["decider"] for g in catalog["gates"])}
    values = {v for paths in FIELDS.values() for p in paths for v in _read(project, p.split("."))} - roles
    assert len(values) >= 15
    assert sorted(v for v in values if normalize(v) in sent) == []


def _pieces(text: str, size: int = 6) -> set[str]:
    flat = normalize(text)
    return {flat[i:i + size] for i in range(len(flat) - size + 1)}


@pytest.mark.parametrize("sample", SAMPLES)
def test_n40_no_piece_of_the_requirements_is_sent(edition: Edition, cases: Path, sample: str, tmp_path: Path) -> None:
    """要求本文を除くと、6文字以上続く一部も送らない。ほかの欄にもともとある文字の並びは数えない。"""
    path = cases / f"{sample}.json"
    project = json.loads(path.read_text(encoding="utf-8"))
    texts = [r["text"] for r in project["requirements"]]
    bare = tmp_path / "bare.json"
    bare.write_text(json.dumps({**project, "requirements": [{**r, "text": "置換"} for r in project["requirements"]]}, ensure_ascii=False), encoding="utf-8")
    env = edition.online()
    edition.run("analyze", str(bare), "--out", str(tmp_path / "bare"), env=env)
    usual = _pieces("\n".join(edition.sent()))
    start = len(edition.sent())
    edition.run("analyze", str(path), "--out", str(tmp_path / "out"), "--exclude", "要求本文", env=env)
    edition.run("ask", str(path), "要求を示せ", "--exclude", "要求本文", env=env)
    sent = _pieces("\n".join(edition.sent()[start:]))
    assert sorted(p for t in texts for p in _pieces(t) if p in sent and p not in usual) == []


def test_n40_requirement_words_in_findings_are_not_sent(edition: Edition, originals: dict[str, dict[str, Any]], tmp_path: Path) -> None:
    """所見が要求から組み立てた文（数値の食い違い、許可と拒否の食い違い、入れ子の引用）にも、要求の語を残さない。"""
    project = copy.deepcopy(originals["PJ-LIB"])
    texts = ["目印要60番00の上限は1,000件とする。", "目印要60番00の上限は2,000件とする。", "目印要61番00は目印要62番00の閲覧を許可する。",
             "目印要61番00は目印要62番00の閲覧を拒否する。", "「目印要63番00」を適切に表示する。"]
    project["requirements"] += [{"id": f"REQ-Q{n}", "text": t, "version": "v1", "approvedBy": "業務責任者"} for n, t in enumerate(texts)]
    path = tmp_path / "words.json"
    path.write_text(json.dumps(project, ensure_ascii=False), encoding="utf-8")
    env = edition.online()
    edition.run("analyze", str(path), "--out", str(tmp_path / "plain"), env=env)
    plain = "\n".join(edition.sent())
    assert "目印要60番00の上限: REQ-Q0＝1000件" in plain
    assert "目印要61番00・目印要62番00" in plain
    start = len(edition.sent())
    edition.run("analyze", str(path), "--out", str(tmp_path / "out"), "--exclude", "要求本文", env=env)
    sent = "\n".join(edition.sent()[start:])
    assert marks_in(sent, "要求本文") == []
    assert "＝1000件" not in sent
    assert "＝2000件" not in sent


def test_n40_repeated_options_are_all_used(edition: Edition, folder: Path, tmp_path: Path) -> None:
    """N39・N40: --exclude を重ねても、PMO_EXCLUDE と一緒でも、指定した項目をすべて除く。--mask-file も同じ。"""
    case = str(folder / "PJ-LIB.json")
    env = {**edition.online(), "PMO_EXCLUDE": "AIツール"}
    edition.run("analyze", case, "--out", str(tmp_path / "out"), "--exclude", "会社名", "--exclude", "担当者", env=env)
    sent = "\n".join(edition.sent())
    assert {k: bool(marks_in(sent, k)) for k in EXCLUDABLE} == {
        "会社名": False, "担当者": False, "AIツール": False, "案件名": True, "要求本文": True}
    words = {"env": "目印案00番00", "file": "目印社00番00", "one": "目印人00番00", "two": "目印具00番00"}
    for name in ("file", "one", "two"):
        (tmp_path / f"{name}.txt").write_text(f"{words[name]}\n", encoding="utf-8")
    start = len(edition.sent())
    env = {**edition.online(), "PMO_MASK_TERMS": words["env"], "PMO_MASK_FILE": str(tmp_path / "file.txt")}
    edition.run("analyze", case, "--out", str(tmp_path / "out2"), "--mask-file", str(tmp_path / "one.txt"),
                "--mask-file", str(tmp_path / "two.txt"), env=env)
    sent = normalize("\n".join(edition.sent()[start:]))
    assert sent
    assert [w for w in words.values() if normalize(w) in sent] == []


def test_n40_names_written_together_are_split() -> None:
    """1つの欄に並べた名前と、かっこの前の名前は、分けた形でも除く。空欄の代わりの語と役割名は除かない。"""
    project = {"changes": [{"author": "山川太郎（A社）、海野花子", "reviewer": "未定"}, {"author": "元請PM", "reviewer": "AI（検証担当）"}],
               "vendors": [{"name": "青空商会/白波工業", "subs": ["緑丘電算（二次）"]}],
               "aiRuns": [{"user": "Copilot", "tool": "ToolX", "model": ""}], "aiQuality": {"model": "m-9", "modelVersion": "3"}}
    people = set(excluded_terms(project, ["担当者"], keep=["元請PM"]))
    assert {"山川太郎", "海野花子", "AI（検証担当）", "Copilot"} <= people
    assert not {"未定", "元請PM", "AI"} & people
    assert {"青空商会", "白波工業", "緑丘電算"} <= set(excluded_terms(project, ["会社名"]))
    # 作成者や利用者の欄に書いたAIの製品名も、AIツールとして除く。版の番号だけの値は名前ではない
    assert set(excluded_terms(project, ["AIツール"])) == {"ToolX", "Copilot", "m-9"}


def test_n40_quotes_of_other_texts_are_kept() -> None:
    """要求にない引用まで伏せない。"""
    project = {"requirements": [{"id": "R1", "text": "強制取消を記録する。"}]}
    rows = [{"evidence": "R1: 「強制取消」と「影響度」", "title": "（A・B）の件"}]
    assert quoted_terms(project, ["要求本文"], rows) == ("強制取消",)
    assert quoted_terms(project, ["会社名"], rows) == ()
