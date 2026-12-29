"""5回目の別担当の確認で見つかった不具合の再発を防ぐ試験。"""

from __future__ import annotations

import time
from pathlib import Path

import pytest

from pmo_agent.cli import main
from pmo_agent.redact import mask_text


def test_lone_report_is_kept(tmp_path: Path, capsys: pytest.CaptureFixture[str]) -> None:
    """所見データがなく報告書だけが残っている場合も、上書きせずに残す。"""
    (tmp_path / "report.md").write_text("前回の報告書", encoding="utf-8")
    assert main(["analyze", "PJ-LIB", "--no-ai", "--out", str(tmp_path)]) == 3
    kept = [p for p in tmp_path.glob("report-*.md")]
    assert [p.read_text(encoding="utf-8") for p in kept] == ["前回の報告書"]
    said = capsys.readouterr()
    assert kept[0].name in said.out + said.err
    assert "findings-" not in said.out + said.err


@pytest.mark.parametrize("value", ["token" * 12_000, "password-" * 8_000, "a" * 60_000, "A1" * 30_000])
def test_redaction_time_is_proportional(value: str) -> None:
    start = time.perf_counter()
    mask_text(value)
    assert time.perf_counter() - start < 2.0


def test_requirements_are_ascii() -> None:
    """日本語Windowsの古い pip は、英数字以外を含む一覧を読めない。"""
    for path in Path(__file__).resolve().parent.parent.glob("requirements*.txt"):
        path.read_text(encoding="ascii")
