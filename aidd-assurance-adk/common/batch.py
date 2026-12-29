"""複数の案件の一括処理。1件失敗しても続ける。"""

from __future__ import annotations

import json
from collections.abc import Callable, Iterable
from dataclasses import asdict, dataclass
from pathlib import Path
from typing import Any

from . import exitcodes

SCHEMA = "aidd-batch/1"
_OUTPUT_SUFFIXES = ("-result.json", "-findings-openai.json", "-findings.json", "-findings-adk.json", "batch-summary.json")
_INPUT_SCHEMAS = ("aidd-assurance/1", "aidd-handoff/1")


@dataclass(frozen=True)
class Item:
    """1案件の結果。"""

    file: str
    code: int
    project_id: str = ""
    name: str = ""
    recommendation: str = ""
    valid: int | None = None
    needed: int | None = None
    critical: int | None = None
    high: int | None = None
    ai_status: str = ""
    findings: int | None = None
    cost: float | None = None
    currency: str = ""
    report: str = ""
    error: str = ""

    @property
    def failed(self) -> bool:
        return self.code not in (exitcodes.OK, exitcodes.HOLD, exitcodes.AI_REQUIRED)


def _is_input(path: Path) -> bool:
    """フォルダの中の案件データか。このツールの出力と、ほかのJSONは飛ばす。読めないものは失敗として数えるため残す。"""
    if path.name.endswith(_OUTPUT_SUFFIXES) or path.name.startswith("."):
        return False
    try:
        data = json.loads(path.read_text(encoding="utf-8-sig"))
    except (OSError, ValueError, RecursionError):
        return True
    return isinstance(data, dict) and (data.get("schema") in _INPUT_SCHEMAS or "project" in data)


def expand(paths: Iterable[Path]) -> list[Path]:
    """ファイルとフォルダの指定を、案件のファイルの一覧にする。フォルダは直下の *.json を名前順に読む。"""
    out: list[Path] = []
    for path in paths:
        if path.is_dir():
            found = [p for p in sorted(path.glob("*.json")) if _is_input(p)]
            if not found:
                raise ValueError(f"フォルダに案件データがありません: {path}")
            out += found
        else:
            out.append(path)
    return list({p.resolve() if p.exists() else p: p for p in out}.values())


def run(paths: Iterable[Path], one: Callable[[Path], Item], explain: Callable[[Exception], str] = str) -> list[Item]:
    """1件ずつ処理する。失敗は記録して次へ進む。Ctrl+C だけは全体を止める。"""
    items: list[Item] = []
    for path in paths:
        try:
            items.append(one(path))
        except Exception as e:  # noqa: BLE001 1件の失敗で残りを止めない
            items.append(Item(str(path), exitcodes.ERROR, error=explain(e)))
    return items


def _count(value: int | None) -> str:
    return "不明" if value is None else str(value)


def _cells(item: Item) -> tuple[str, ...]:
    state = f"失敗: {item.error}" if item.failed else item.recommendation
    filled = "" if item.failed else f"{_count(item.valid)}/{_count(item.needed)}"
    return (item.project_id or Path(item.file).name, state, filled, "" if item.failed else _count(item.critical),
            "" if item.failed else _count(item.high), item.ai_status, item.report)


HEAD = ("案件", "勧告か失敗の理由", "必須試験の充足", "Critical", "High", "AIの分析", "報告書")


def tally(items: list[Item]) -> dict[str, int]:
    return {"total": len(items), "ship": sum(i.recommendation == exitcodes.SHIP_OK for i in items),
            "hold": sum(not i.failed and i.recommendation != exitcodes.SHIP_OK for i in items),
            "failed": sum(i.failed for i in items)}


def _summary(items: list[Item]) -> str:
    t = tally(items)
    return f"{t['total']}件中、出荷可 {t['ship']}件、出荷保留 {t['hold']}件、失敗 {t['failed']}件"


def to_text(items: list[Item]) -> str:
    """画面に出す集計表。"""
    rows = [f"- {'　'.join(f'{h}: {c}' for h, c in zip(HEAD, _cells(i), strict=True) if c)}" for i in items]
    return "\n".join([f"一括処理の集計: {_summary(items)}", *rows])


def to_markdown(items: list[Item], escape: Callable[[str], str]) -> str:
    lines = ["# 一括処理の集計", "", _summary(items), "", f"| {' | '.join(HEAD)} |", f"|{'---|' * len(HEAD)}"]
    lines += [f"| {' | '.join(escape(c) if c else '—' for c in _cells(i))} |" for i in items]
    return "\n".join(lines) + "\n"


def to_json(items: list[Item], generated_at: str) -> dict[str, Any]:
    return {"schema": SCHEMA, "generatedAt": generated_at, "tally": tally(items), "exitCode": exitcodes.for_batch([i.code for i in items]),
            "items": [asdict(i) for i in items]}
