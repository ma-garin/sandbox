"""環境変数と .env から読む設定。APIキーはこの2つだけから受け取る。"""

from __future__ import annotations

import math
import os
import re
from collections.abc import Mapping, Sequence
from dataclasses import dataclass, field
from pathlib import Path
from urllib.parse import urlsplit

from common import masking, usage

DEFAULT_MODEL = "gpt-6.2-sol"
DEFAULT_BASE_URL = "https://api.openai.com/v1"
ENV_FILE = Path(__file__).resolve().parent.parent / ".env"
# 名前=値。値は引用符で囲んでもよい。囲まない値の後ろの「 #」以降は注釈
_ENV_LINE = re.compile(r"""\s*(?:export\s+)?((?:OPENAI|PMO)_[A-Z_]+)\s*=\s*"""
                       r"""(?:"([^"]*)"|'([^']*)'|([^\s"'#]\S*))?\s*(?:\s#.*)?\Z""")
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
    terms: tuple[masking.Term, ...] = field(default=(), repr=False)
    """伏せる語。"""
    exclude: tuple[str, ...] = ()
    """送らない項目の名前。"""
    prices: Mapping[str, usage.Price] = field(default_factory=dict)
    """モデルごとの単価。空なら金額は不明。"""
    max_cost: float | None = None
    """金額の上限。単価の通貨で書く。"""
    no_ai: bool = False
    """AIを使わない。キーがあっても送信しない。"""
    max_retries: int = 2
    """429・5xx・時間切れのときに、1回の呼出しをやり直す回数。"""

    @property
    def has_key(self) -> bool:
        return bool(self.api_key)

    @property
    def secrets(self) -> tuple[str, ...]:
        """画面と出力で伏せる値。鍵と、利用者が指定した語。"""
        return (*((self.api_key,) if self.api_key else ()), *self.terms)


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


def load_env_file(path: Path = ENV_FILE) -> None:
    """プロジェクト直下の .env から OPENAI_ と PMO_ で始まる項目を読む。設定済みの環境変数は変えない。"""
    if os.environ.get("PMO_NO_ENV_FILE", "").strip() or not path.is_file():
        return
    try:
        lines = path.read_text(encoding="utf-8-sig").splitlines()
    except (OSError, UnicodeDecodeError) as e:
        raise ConfigError(f"{path.name} を読めません。UTF-8 で保存してください。") from e
    for line in lines:
        found = _ENV_LINE.match(line)
        if found and (value := found[2] or found[3] or found[4] or ""):
            os.environ.setdefault(found[1], value)


def load_settings(env: Mapping[str, str] | None = None, *, model: str = "", mask_file: Path | None = None,
                  exclude: Sequence[str] = (), no_ai: bool = False) -> Settings:
    """環境変数から読む。model などコマンド行の指定は、環境変数より優先する。"""
    env = os.environ if env is None else env
    d = Settings()
    try:
        terms = masking.load_terms(env, mask_file)
        excluded = masking.parse_exclude(",".join((env.get(masking.EXCLUDE_ENV, ""), *exclude)))
        prices = usage.load_prices(env.get(usage.PRICE_ENV, "").strip())
    except (masking.MaskError, usage.PriceError) as e:
        raise ConfigError(str(e)) from e
    chosen = model.strip() or env.get("OPENAI_MODEL", "").strip() or DEFAULT_MODEL
    max_cost = _number(env, usage.COST_ENV, 0, 0) or None
    if max_cost is not None and chosen not in prices:
        raise ConfigError(f"環境変数 {usage.COST_ENV} を使うには、"
                          f"指定したモデルの単価を {usage.PRICE_ENV} のファイルに書いてください。")
    return Settings(
        api_key=env.get("OPENAI_API_KEY", "").strip(),
        model=chosen, terms=terms, exclude=excluded, prices=prices, max_cost=max_cost, no_ai=no_ai,
        base_url=_base_url(env.get("OPENAI_BASE_URL", "")),
        max_turns=_integer(env, "PMO_MAX_TURNS", d.max_turns, 1),
        max_calls=_integer(env, "PMO_MAX_CALLS", d.max_calls, 1),
        max_tokens=_integer(env, "PMO_MAX_TOKENS", d.max_tokens, 1),
        max_output_tokens=_integer(env, "PMO_MAX_OUTPUT_TOKENS", d.max_output_tokens, 16),
        timeout_seconds=_number(env, "PMO_TIMEOUT_SECONDS", d.timeout_seconds, 0.1),
        request_timeout_seconds=_number(env, "PMO_REQUEST_TIMEOUT_SECONDS", d.request_timeout_seconds, 0.1),
        max_retries=_integer(env, "PMO_MAX_RETRIES", d.max_retries, 0),
    )
