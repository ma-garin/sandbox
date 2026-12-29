"""環境変数から読む設定。鍵の値は保持しない。"""

from __future__ import annotations

import os
from collections.abc import Iterable, Mapping
from dataclasses import dataclass, field
from importlib import import_module
from pathlib import Path
from types import ModuleType

from common.limits import LimitError, read_number, read_whole
from common.masking import load_exclude, load_terms
from common.usage import COST_ENV, PRICE_ENV, Ledger, Price, load_prices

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
    max_cost: float | None = None
    prices: Mapping[str, Price] = field(default_factory=dict)
    mask_terms: tuple[str, ...] = ()
    exclude: tuple[str, ...] = ()

    def new_ledger(self) -> Ledger:
        """1回の実行の費用の集計。上限があるのに単価がなければ、ここで誤りになる。"""
        return Ledger(self.prices, self.model, self.max_cost)

    @property
    def uses_litellm(self) -> bool:
        return "/" in self.model and not self.model.startswith("projects/")


# 項目ごとの環境変数の名前と、受け付ける最小の値
_WHOLE = {
    "max_llm_calls": ("AIDD_MAX_LLM_CALLS", 1), "max_tool_calls": ("AIDD_MAX_TOOL_CALLS", 1), "max_tokens": ("AIDD_MAX_TOKENS", 1),
    "max_output_tokens": ("AIDD_MAX_OUTPUT_TOKENS", 16), "http_attempts": ("AIDD_HTTP_ATTEMPTS", 1),
}
_SECONDS = {"timeout": "AIDD_TIMEOUT", "agent_timeout": "AIDD_AGENT_TIMEOUT"}


def load_dotenv_file() -> None:
    """プロジェクト直下の .env を読む。設定済みの環境変数は変えない。"""
    if os.environ.get("ADK_DISABLE_LOAD_DOTENV", "").lower() in ("1", "true"):
        return
    path = PROJECT_ROOT / ".env"
    if path.is_file():
        from dotenv import load_dotenv

        load_dotenv(path, override=False)


def load_settings(env: Mapping[str, str] | None = None, model: str | None = None,
                  mask_file: str | Iterable[str] | None = None, exclude: Iterable[str] = ()) -> Settings:
    """環境変数から設定を作る。model は引数の指定を優先する。伏せる語と送らない項目は、環境変数と引数のすべてを合わせる。"""
    source = os.environ if env is None else env
    d = Settings()
    try:
        numbers = {field: read_whole(source, name, getattr(d, field), low) for field, (name, low) in _WHOLE.items()}
        seconds = {field: read_number(source, name, getattr(d, field), 0.1) for field, name in _SECONDS.items()}
        max_cost = read_number(source, COST_ENV, None)
    except LimitError as e:
        raise SettingsError(str(e)) from e
    settings = Settings(
        model=(model or source.get("ADK_MODEL", "")).strip() or DEFAULT_MODEL, max_cost=max_cost,
        prices=load_prices(source.get(PRICE_ENV, "").strip() or None), mask_terms=load_terms(source, mask_file),
        exclude=load_exclude(source, exclude), **numbers, **seconds)  # type: ignore[arg-type]
    settings.new_ledger()  # 上限があるのに単価がなければ、AIを使わない指定でも始めない
    return settings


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
