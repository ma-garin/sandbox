"""トークンと金額の内訳。単価は設定ファイルからだけ受け取り、推測しない。"""

from __future__ import annotations

import json
import math
from collections.abc import Mapping
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

PRICE_ENV = "PMO_PRICE_FILE"
COST_ENV = "PMO_MAX_COST"


class PriceError(ValueError):
    """単価の設定の誤り。"""


@dataclass(frozen=True)
class Price:
    input: float
    output: float
    per: float
    currency: str

    def cost(self, tokens_in: int, tokens_out: int) -> float:
        return (tokens_in * self.input + tokens_out * self.output) / self.per


def _positive(value: Any, name: str, *, zero: bool) -> float:
    ok = isinstance(value, (int, float)) and not isinstance(value, bool) and math.isfinite(value)
    if not ok or value < 0 or (value == 0 and not zero):
        raise PriceError(f"単価の設定の {name} は{'0以上' if zero else '0より大きい'}数にしてください。")
    return float(value)


def load_prices(path: str | Path | None) -> dict[str, Price]:
    """単価の設定ファイルを読む。指定がなければ空（金額は不明になる）。"""
    if not path:
        return {}
    try:
        data = json.loads(Path(path).expanduser().read_text(encoding="utf-8-sig"))
    except (OSError, UnicodeDecodeError, json.JSONDecodeError) as e:
        raise PriceError("単価の設定ファイルを読めない。場所とJSONの形を確かめてください。") from e
    models = data.get("models") if isinstance(data, dict) else None
    if not isinstance(models, dict) or not isinstance(data.get("currency"), str) or not data["currency"].strip():
        raise PriceError("単価の設定ファイルには currency と models が要る。")
    per = _positive(data.get("per", 1_000_000), "per", zero=False)
    out: dict[str, Price] = {}
    for name, row in models.items():
        if not isinstance(row, dict):
            raise PriceError(f"単価の設定の models.{name} は input と output を持つ形にしてください。")
        out[str(name)] = Price(_positive(row.get("input"), f"models.{name}.input", zero=True),
                               _positive(row.get("output"), f"models.{name}.output", zero=True), per, data["currency"].strip())
    return out


@dataclass(frozen=True)
class Row:
    """1担当の合計。"""

    calls: int = 0
    input: int = 0
    output: int = 0
    unpriced: int = 0
    """単価の分からない応答の数。1件でもあれば金額は不明。"""
    cost: float = 0.0

    def plus(self, other: Row) -> Row:
        return Row(self.calls + other.calls, self.input + other.input, self.output + other.output,
                   self.unpriced + other.unpriced, self.cost + other.cost)


@dataclass
class Ledger:
    """担当別の呼出し・トークン・金額。requested は指定したモデル。"""

    prices: Mapping[str, Price] = field(default_factory=dict)
    requested: str = ""
    limit: float | None = None
    rows: dict[str, Row] = field(default_factory=dict)
    actual_models: list[str] = field(default_factory=list)

    def __post_init__(self) -> None:
        if self.limit is not None and self.price_of("") is None:
            raise PriceError("金額の上限を使うには、指定したモデルの単価を設定ファイルに書く必要がある。")

    def price_of(self, actual: str) -> Price | None:
        """実際に応答したモデルの単価。書いてなければ、指定したモデルの単価を使う。"""
        return self.prices.get(actual) or self.prices.get(self.requested)

    def add_call(self, agent: str) -> None:
        self._add(agent, Row(calls=1))

    def add_tokens(self, agent: str, tokens_in: int, tokens_out: int, model: str = "") -> None:
        if model and model not in self.actual_models:
            self.actual_models.append(model)
        price = self.price_of(model)
        self._add(agent, Row(0, tokens_in, tokens_out, int(price is None), price.cost(tokens_in, tokens_out) if price else 0.0))

    def _add(self, agent: str, row: Row) -> None:
        self.rows[agent] = self.rows.get(agent, Row()).plus(row)

    @property
    def total(self) -> Row:
        out = Row()
        for row in self.rows.values():
            out = out.plus(row)
        return out

    @property
    def currency(self) -> str:
        price = self.price_of("") or next(iter(self.prices.values()), None)
        return price.currency if price else ""

    def over(self) -> bool:
        """金額の上限に達したか。"""
        return self.limit is not None and self.total.cost >= self.limit

    def limit_reason(self) -> str:
        return f"金額の上限（{self.limit:g} {self.currency}）に達した"

    def to_dict(self) -> dict[str, Any]:
        def shape(row: Row) -> dict[str, Any]:
            known = not row.unpriced and bool(self.prices)
            return {"calls": row.calls, "inputTokens": row.input, "outputTokens": row.output,
                    "totalTokens": row.input + row.output, "cost": round(row.cost, 6) if known else None}

        return {"currency": self.currency or None, "limit": self.limit, "total": shape(self.total),
                "agents": [{"agent": name, **shape(row)} for name, row in self.rows.items()]}


def money(cost: Any, currency: Any) -> str:
    return f"{cost:.4f} {currency}" if isinstance(cost, (int, float)) and currency else "不明"


def table_rows(usage: Mapping[str, Any]) -> list[tuple[str, ...]]:
    """担当、呼出し、入力、出力、金額の行。最後の行は合計。"""
    rows = [*usage["agents"], {"agent": "合計", **usage["total"]}]
    return [(str(r["agent"]), f"{r['calls']}回", f"{r['inputTokens']:,}", f"{r['outputTokens']:,}",
             money(r["cost"], usage["currency"])) for r in rows]


def screen_lines(usage: Mapping[str, Any]) -> list[str]:
    """画面に出す内訳。"""
    lines = ["費用とトークンの内訳:"]
    lines += [f"- {name}: 呼出し{calls}、入力{tin}、出力{tout}、金額 {cost}" for name, calls, tin, tout, cost in table_rows(usage)]
    if usage["total"]["cost"] is None:
        lines.append(f"金額が不明なのは単価の設定がないため（{PRICE_ENV}）。")
    return lines
