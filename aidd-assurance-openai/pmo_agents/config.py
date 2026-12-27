"""環境変数から読む設定。APIキーは環境変数だけから受け取る。"""

from __future__ import annotations

import math
import os
from collections.abc import Mapping
from dataclasses import dataclass, field
from urllib.parse import urlsplit

DEFAULT_MODEL = "gpt-6.2-sol"
DEFAULT_BASE_URL = "https://api.openai.com/v1"
_LOCAL_HOSTS = {"localhost", "127.0.0.1", "::1"}


class ConfigError(ValueError):
    """設定値の誤り。"""


@dataclass(frozen=True)
class Settings:
    api_key: str = field(default="", repr=False)
    model: str = DEFAULT_MODEL
    base_url: str = DEFAULT_BASE_URL
    max_turns: int = 6
    """1担当が1回の実行で使える応答の回数。"""
    max_calls: int = 40
    """全担当を合わせたAPI呼出しの回数。再試行も数える。"""
    max_tokens: int = 400_000
    """全担当を合わせた入出力トークン数。"""
    max_output_tokens: int = 8_000
    """1応答の出力トークン数。"""
    timeout_seconds: float = 300.0
    """全体の時間。"""
    request_timeout_seconds: float = 90.0
    """1回の応答を待つ時間。"""
    max_retries: int = 2
    """429・5xx・時間切れのときに、1回の呼出しをやり直す回数。"""

    @property
    def has_key(self) -> bool:
        return bool(self.api_key)


def _number(env: Mapping[str, str], name: str, default: float, low: float) -> float:
    raw = env.get(name, "").strip()
    if not raw:
        return default
    try:
        value = float(raw)
    except ValueError as e:
        raise ConfigError(f"環境変数 {name} は数値にしてください。") from e
    if not math.isfinite(value) or value < low:
        raise ConfigError(f"環境変数 {name} は {low:g} 以上にしてください。")
    return value


def _integer(env: Mapping[str, str], name: str, default: int, low: int) -> int:
    value = _number(env, name, default, low)
    if value != int(value):
        raise ConfigError(f"環境変数 {name} は整数にしてください。")
    return int(value)


def _base_url(raw: str) -> str:
    url = raw.strip() or DEFAULT_BASE_URL
    parts = urlsplit(url)
    if parts.scheme not in ("http", "https") or not parts.hostname:
        raise ConfigError("環境変数 OPENAI_BASE_URL は https:// で始まるURLにしてください。")
    if parts.scheme == "http" and parts.hostname not in _LOCAL_HOSTS:
        raise ConfigError("環境変数 OPENAI_BASE_URL に http:// を使えるのは、このPC内の接続先だけです。")
    return url


def load_settings(env: Mapping[str, str] | None = None) -> Settings:
    env = os.environ if env is None else env
    d = Settings()
    return Settings(
        api_key=env.get("OPENAI_API_KEY", "").strip(),
        model=env.get("OPENAI_MODEL", "").strip() or DEFAULT_MODEL,
        base_url=_base_url(env.get("OPENAI_BASE_URL", "")),
        max_turns=_integer(env, "PMO_MAX_TURNS", d.max_turns, 1),
        max_calls=_integer(env, "PMO_MAX_CALLS", d.max_calls, 1),
        max_tokens=_integer(env, "PMO_MAX_TOKENS", d.max_tokens, 1),
        max_output_tokens=_integer(env, "PMO_MAX_OUTPUT_TOKENS", d.max_output_tokens, 16),
        timeout_seconds=_number(env, "PMO_TIMEOUT_SECONDS", d.timeout_seconds, 0.1),
        request_timeout_seconds=_number(env, "PMO_REQUEST_TIMEOUT_SECONDS", d.request_timeout_seconds, 0.1),
        max_retries=_integer(env, "PMO_MAX_RETRIES", d.max_retries, 0),
    )
