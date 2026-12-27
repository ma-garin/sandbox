"""環境変数から読む設定。鍵の値は保持しない。"""

from __future__ import annotations

import os
from collections.abc import Mapping
from dataclasses import dataclass
from importlib import import_module
from pathlib import Path
from types import ModuleType

DEFAULT_MODEL = "gemini-3.5-flash"
PROJECT_ROOT = Path(__file__).resolve().parent.parent


class SettingsError(ValueError):
    """設定の誤り。"""


@dataclass(frozen=True)
class Settings:
    """AIの実行条件。上限に達したら中断する。"""

    model: str = DEFAULT_MODEL
    max_llm_calls: int = 30
    max_tool_calls: int = 10
    max_tokens: int = 400_000
    max_output_tokens: int = 8_192
    timeout: float = 300.0
    agent_timeout: float = 120.0
    http_attempts: int = 2

    @property
    def uses_litellm(self) -> bool:
        return "/" in self.model and not self.model.startswith("projects/")


_NUMBERS: dict[str, tuple[str, type[int] | type[float]]] = {
    "max_llm_calls": ("AIDD_MAX_LLM_CALLS", int),
    "max_tool_calls": ("AIDD_MAX_TOOL_CALLS", int),
    "max_tokens": ("AIDD_MAX_TOKENS", int),
    "max_output_tokens": ("AIDD_MAX_OUTPUT_TOKENS", int),
    "timeout": ("AIDD_TIMEOUT", float),
    "agent_timeout": ("AIDD_AGENT_TIMEOUT", float),
    "http_attempts": ("AIDD_HTTP_ATTEMPTS", int),
}


def load_dotenv_file() -> None:
    """プロジェクト直下の .env を読む。設定済みの環境変数は変えない。"""
    if os.environ.get("ADK_DISABLE_LOAD_DOTENV", "").lower() in ("1", "true"):
        return
    path = PROJECT_ROOT / ".env"
    if path.is_file():
        from dotenv import load_dotenv

        load_dotenv(path, override=False)


def _positive(name: str, raw: str, kind: type[int] | type[float]) -> int | float:
    try:
        value = kind(raw)
    except ValueError as e:
        raise SettingsError(f"{name} は数値にしてください: {raw}") from e
    if not 0 < value < 1e9:
        raise SettingsError(f"{name} は0より大きい値にしてください: {raw}")
    return value


def load_settings(env: Mapping[str, str] | None = None, model: str | None = None) -> Settings:
    """環境変数から設定を作る。"""
    source = os.environ if env is None else env
    numbers = {field: _positive(name, source[name], kind)
               for field, (name, kind) in _NUMBERS.items() if source.get(name, "").strip()}
    name = (model or source.get("ADK_MODEL", "")).strip() or DEFAULT_MODEL
    return Settings(model=name, **numbers)  # type: ignore[arg-type]


def missing_key(settings: Settings) -> str | None:
    """不足しているAPIキーの環境変数名を返す。そろっていれば None。"""
    if not settings.uses_litellm:
        has_key = any(os.environ.get(k, "").strip() for k in ("GOOGLE_API_KEY", "GEMINI_API_KEY"))
        return None if has_key else "GOOGLE_API_KEY"
    names = [str(n) for n in _litellm_environment(settings.model)]
    return "、".join(names) or None


def _litellm_environment(model: str) -> list[str]:
    provider = model.split("/", 1)[0]
    if provider == "openai":
        return [] if os.environ.get("OPENAI_API_KEY", "").strip() else ["OPENAI_API_KEY"]
    validate = import_litellm().validate_environment
    return list(validate(model=model).get("missing_keys") or [])


def import_litellm() -> ModuleType:
    """任意の依存 litellm を読み込む。"""
    # 起動時に外部の価格表を取りに行かせない
    os.environ.setdefault("LITELLM_LOCAL_MODEL_COST_MAP", "True")
    try:
        return import_module("litellm")
    except ImportError as e:
        raise SettingsError('このモデル名には litellm が必要。`pip install "litellm==1.115.1"` を実行する。') from e
