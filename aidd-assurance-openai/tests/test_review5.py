"""5回目の別担当の確認で見つかった不具合の再発を防ぐ試験。"""

from __future__ import annotations

import os
import time
from pathlib import Path

import pytest

from pmo_agents.config import ConfigError, load_env_file, load_settings
from pmo_agents.redact import redact


@pytest.fixture
def env_file(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Path:
    monkeypatch.delenv("PMO_NO_ENV_FILE")
    for name in ("OPENAI_API_KEY", "OPENAI_MODEL", "OPENAI_BASE_URL", "PMO_MAX_TURNS", "PMO_MAX_CALLS", "OTHER"):
        monkeypatch.setenv(name, "元の値")  # 試験の後で、読み込んだ値も取り消すため
        monkeypatch.delenv(name)
    return tmp_path / ".env"


def test_env_file_is_read(env_file: Path) -> None:
    lines = ["\ufeff# 注釈", "OPENAI_API_KEY=dummy-1", "export OPENAI_MODEL='m 1'", 'OPENAI_BASE_URL="https://example.test/v1"',
             "PMO_MAX_TURNS=3  # 注釈", "PMO_MAX_CALLS=", "OTHER=読まない"]
    env_file.write_bytes("\r\n".join(lines).encode())
    load_env_file(env_file)
    s = load_settings()
    assert (s.api_key, s.model, s.base_url, s.max_turns, s.max_calls) == ("dummy-1", "m 1", "https://example.test/v1", 3, 40)
    assert "OTHER" not in os.environ


def test_env_file_keeps_existing_values(env_file: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    env_file.write_text("OPENAI_MODEL=file\n", encoding="utf-8")
    monkeypatch.setenv("OPENAI_MODEL", "shell")
    load_env_file(env_file)
    assert load_settings().model == "shell"


def test_env_file_example_has_no_effect(env_file: Path) -> None:
    load_env_file(Path(__file__).resolve().parent.parent / ".env.example")
    assert load_settings().api_key == ""
    load_env_file(env_file)  # ファイルがなくても止まらない


def test_env_file_in_other_encoding(env_file: Path) -> None:
    env_file.write_bytes("OPENAI_MODEL=モデル".encode("cp932"))
    with pytest.raises(ConfigError, match="UTF-8"):
        load_env_file(env_file)


@pytest.mark.parametrize("value", ["token" * 12_000, "password-" * 8_000, "a" * 60_000, "A1" * 30_000])
def test_redaction_time_is_proportional(value: str) -> None:
    start = time.perf_counter()
    redact(value)
    assert time.perf_counter() - start < 1.0


def test_requirements_are_ascii() -> None:
    """日本語Windowsの古い pip は、英数字以外を含む一覧を読めない。"""
    for path in Path(__file__).resolve().parent.parent.glob("requirements*.txt"):
        path.read_text(encoding="ascii")
