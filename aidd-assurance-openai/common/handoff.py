"""GUI版との受渡し。1つのファイルで渡し、1つのファイルで返す。"""

from __future__ import annotations

import hashlib
import json
import math
import re
import tempfile
from collections.abc import Callable, Mapping
from dataclasses import dataclass
from pathlib import Path
from typing import Any

HANDOFF = "aidd-handoff/1"
# AIの所見と人の採否は、取り込むたびに変わる。判定の入力ではないので、入力データのハッシュに入れない
NOT_INPUT = ("aiFindings", "aiBrief", "aiReports", "findingStatus",
             # 判定にもAIにも渡さない記録
             "history", "snapshots", "evidence", "meetings", "reportSettings", "standardsRecords", "coverageWaivers")


def _number(value: float) -> str:
    """ブラウザの JSON.stringify と同じ数の書き方。"""
    if not math.isfinite(value):
        return "null"
    if value == int(value) and abs(value) < 1e21:
        return str(int(value))
    text = repr(value)
    mantissa, _, exponent = text.partition("e")
    if not exponent:
        return text
    power = int(exponent)
    if -7 < power < 0:
        digits = mantissa.replace(".", "").lstrip("-")
        return f"{'-' if value < 0 else ''}0.{'0' * (-power - 1)}{digits}"
    return f"{mantissa}e{'+' if power > 0 else '-'}{abs(power)}"


def canonical(value: Any) -> str:
    """項目の順によらない1通りの文字列。GUI版の同じ名前の処理と結果が一致する。"""
    if isinstance(value, Mapping):
        rows = sorted(((str(k), v) for k, v in value.items()), key=lambda r: r[0].encode("utf-16-be", "surrogatepass"))
        return "{" + ",".join(f"{_text(k)}:{canonical(v)}" for k, v in rows) + "}"
    if isinstance(value, (list, tuple)):
        return "[" + ",".join(canonical(v) for v in value) + "]"
    if isinstance(value, bool) or value is None:
        return json.dumps(value)
    if isinstance(value, (int, float)):
        return _number(float(value)) if isinstance(value, float) or abs(value) > 2**53 else str(value)
    return _text(str(value))


def _text(value: str) -> str:
    return re.sub("[\ud800-\udfff]", lambda m: f"\\u{ord(m[0]):04x}", json.dumps(value, ensure_ascii=False))


def text_hash(*parts: str) -> str:
    """指示文などの版を表すハッシュ。"""
    return "sha256:" + hashlib.sha256("\n\x00".join(parts).encode("utf-8", "surrogatepass")).hexdigest()


def input_hash(project: Mapping[str, Any]) -> str:
    """案件データのハッシュ。取り込んだAIの所見と採否は除く。"""
    return text_hash(canonical({k: v for k, v in project.items() if k not in NOT_INPUT}))


@dataclass(frozen=True)
class Opened:
    """読み込んだ入力。handoff は、GUI版が書き出した受渡しファイルか。"""

    data: Any
    input_hash: str
    handoff: bool


def open_input(path: Path) -> Opened:
    """案件データか受渡しファイルを読む。

    読めないときは空の結果を返す。誤りの説明は、続けて呼ぶ assurance の load_project に任せ、文を1つにそろえる。
    """
    try:
        data = json.loads(path.read_text(encoding="utf-8-sig"))
        handoff = isinstance(data, dict) and data.get("schema") == HANDOFF
        project = data.get("project") if handoff else data
        found = input_hash(project) if isinstance(project, dict) else ""
    except (OSError, ValueError, RecursionError):
        return Opened(None, "", handoff=False)
    if handoff and not isinstance(project, dict):
        raise ValueError(f"受渡しファイルに案件データがありません: {path}")
    return Opened(project, found, handoff)


def load_with[T](opened: Opened, path: Path, load: Callable[[Path], T]) -> T:
    """場所を受け取る読込み処理（load_project）に、受渡しファイルの中の案件データを渡す。"""
    if not opened.handoff:
        return load(path)
    with tempfile.TemporaryDirectory() as folder:
        inner = Path(folder) / "project.json"
        inner.write_text(json.dumps(opened.data, ensure_ascii=False), encoding="utf-8", errors="surrogatepass")
        return load(inner)


def safe_name(value: Any, empty: str) -> str:
    """ファイル名に使える形。"""
    return re.sub(r"[^\w-]+", "_", str(value or "")).strip("_")[:80] or empty


def result_name(project: Mapping[str, Any], edition: str) -> str:
    """結果のファイル名。案件IDと版を入れる。伏せ字を済ませた案件データを渡す。"""
    raw = project.get("project")
    info: Mapping[str, Any] = raw if isinstance(raw, Mapping) else {}
    return f"{safe_name(info.get('id'), 'project')}_{safe_name(info.get('candidateVersion'), 'no-version')}_{edition}-result.json"
